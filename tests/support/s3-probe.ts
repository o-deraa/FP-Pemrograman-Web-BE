/**
 * Object Storage probe for integration tests.
 *
 * Responsibilities:
 *  - identify a test run so every created object is attributable;
 *  - track object keys explicitly, one by one;
 *  - verify objects read-only;
 *  - delete only explicitly tracked keys, never a bucket prefix;
 *  - detect residual objects after cleanup;
 *  - report cleanup failures instead of swallowing them.
 *
 * `compensateDeleteObjects` in production swallows every error, so a green test
 * must never be taken as proof that cleanup succeeded. Everything here re-checks.
 */
import {
  DeleteObjectsCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";
import { randomUUID } from "node:crypto";

export type ProbeConfig = {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

/** Hard cap so a bug can never turn cleanup into a mass deletion. */
const MAX_DELETE_BATCH = 20;

export type ObjectProbe = ReturnType<typeof createObjectProbe>;

export function createObjectProbe(config: ProbeConfig) {
  const client = new S3Client({
    region: config.region,
    endpoint: config.endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });

  /** Unique marker for this run; recorded in the report, never in object keys. */
  const runId = `p5f-${randomUUID().replace(/-/g, "").slice(0, 10)}`;

  /** Keys created by this run. Cleanup iterates this set only. */
  const trackedKeys = new Set<string>();

  /** Baseline count captured before the first write. */
  let baselineCount: number | null = null;

  async function listKeys(prefix?: string): Promise<string[]> {
    const keys: string[] = [];
    let token: string | undefined;
    do {
      const page = await client.send(
        new ListObjectsV2Command({
          Bucket: config.bucket,
          Prefix: prefix,
          ContinuationToken: token,
          MaxKeys: 1000,
        }),
      );
      for (const item of page.Contents ?? []) {
        if (item.Key) keys.push(item.Key);
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return keys;
  }

  async function countObjects(): Promise<number> {
    return (await listKeys()).length;
  }

  async function captureBaseline(): Promise<number> {
    baselineCount = await countObjects();
    return baselineCount;
  }

  async function objectExists(key: string): Promise<boolean> {
    try {
      await client.send(new HeadObjectCommand({ Bucket: config.bucket, Key: key }));
      return true;
    } catch (error) {
      const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404 || status === 403) return false;
      throw error;
    }
  }

  /** Registers a key as owned by this run. Only tracked keys are ever deleted. */
  function track(key: string): string {
    if (!key || key.trim().length === 0) {
      throw new Error("Refusing to track an empty object key.");
    }
    if (key.includes("*")) {
      throw new Error("Refusing to track a wildcard object key.");
    }
    trackedKeys.add(key);
    return key;
  }

  function tracked(): string[] {
    return [...trackedKeys];
  }

  /**
   * Deletes only the given keys. Deliberately takes an explicit list: there is no
   * prefix based deletion path anywhere in this module.
   */
  async function deleteKeys(keys: string[]): Promise<{ deleted: number; failures: string[] }> {
    const unique = [...new Set(keys.filter((key) => key.trim().length > 0))];
    if (unique.length === 0) return { deleted: 0, failures: [] };
    if (unique.length > MAX_DELETE_BATCH) {
      throw new Error(
        `Refusing to delete ${unique.length} objects in one batch (limit ${MAX_DELETE_BATCH}).`,
      );
    }
    if (unique.some((key) => key.includes("*"))) {
      throw new Error("Refusing to delete wildcard keys.");
    }

    try {
      await client.send(
        new DeleteObjectsCommand({
          Bucket: config.bucket,
          Delete: { Objects: unique.map((Key) => ({ Key })), Quiet: true },
        }),
      );
    } catch (error) {
      return {
        deleted: 0,
        failures: unique.map(
          (key) => `${key}: ${(error as Error).name || "delete failed"}`,
        ),
      };
    }

    // Verify removal instead of trusting the API response.
    const failures: string[] = [];
    let deleted = 0;
    for (const key of unique) {
      if (await objectExists(key)) failures.push(`${key}: still present after delete`);
      else {
        deleted += 1;
        trackedKeys.delete(key);
      }
    }
    return { deleted, failures };
  }

  /** Cleanup of everything this run tracked, with explicit failure reporting. */
  async function cleanupTracked(): Promise<{ deleted: number; failures: string[] }> {
    const result = await deleteKeys(tracked());
    return result;
  }

  /** Residual check: every tracked key must be gone, and the count back to baseline. */
  async function assertNoResidual(): Promise<void> {
    const remaining = [];
    for (const key of trackedKeys) {
      if (await objectExists(key)) remaining.push(key);
    }
    if (remaining.length > 0) {
      throw new Error(
        `Cleanup incomplete: ${remaining.length} tracked object(s) still present: ${remaining.join(", ")}`,
      );
    }
    if (baselineCount !== null) {
      const current = await countObjects();
      if (current !== baselineCount) {
        throw new Error(
          `Residual objects detected: baseline ${baselineCount}, current ${current}.`,
        );
      }
    }
  }

  return {
    runId,
    bucket: config.bucket,
    endpoint: config.endpoint,
    listKeys,
    countObjects,
    captureBaseline,
    baseline: () => baselineCount,
    objectExists,
    track,
    tracked,
    deleteKeys,
    cleanupTracked,
    assertNoResidual,
    destroy: () => client.destroy(),
  };
}
