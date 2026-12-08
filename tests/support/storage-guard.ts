/**
 * Fail-closed guard for real Object Storage integration tests.
 *
 * The application itself performs no storage branch validation: `requireStorageConfig()`
 * only checks that five fields are present and that the endpoint is HTTPS. Pointing
 * STORAGE_S3_ENDPOINT at the shared development branch therefore writes there
 * silently. This guard closes that gap for tests, and must run before any upload.
 *
 * Design rules:
 *  - No side effects: pure environment inspection, no network, no filesystem.
 *  - Fail closed: a partially configured environment throws instead of skipping.
 *  - No fallback: resolution mirrors `src/config/env.ts` precedence, so an inherited
 *    development value is detected rather than trusted.
 *  - Never echoes secrets: errors name variables, never values.
 */

/** Branch id of the shared development branch. Storage writes here are forbidden. */
export const DEVELOPMENT_BRANCH_ID = "br-summer-feather-biw5tzqf";

/** Neon Object Storage hosts look like `<branch>.storage.<cell>.<region>.aws.neon.tech`. */
const NEON_STORAGE_HOST = /^[a-z0-9-]+\.storage\.[a-z0-9-]+\.[a-z0-9-]+\.aws\.neon\.tech$/;

export type StorageTestConfig = {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** First hostname label, which Neon uses to encode the branch. */
  branchLabel: string;
  /** Branch id the test expects to be talking to. */
  expectedBranch: string;
};

export type StorageGuardResult =
  | { enabled: false; reason: string }
  | { enabled: true; config: StorageTestConfig };

const clean = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
};

const firstDefined = (...values: Array<string | undefined>): string | undefined =>
  values.find((value) => value !== undefined && value !== "");

/** Extracts the branch label from a Neon storage endpoint hostname. */
export function branchLabelOf(endpoint: string): string {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error("Storage test endpoint is not a valid URL.");
  }
  if (url.protocol !== "https:") {
    throw new Error("Storage test endpoint must use HTTPS.");
  }
  if (!NEON_STORAGE_HOST.test(url.hostname)) {
    throw new Error(
      "Storage test endpoint is not a Neon Object Storage host " +
        "(expected <branch>.storage.<cell>.<region>.aws.neon.tech).",
    );
  }
  return url.hostname.split(".")[0];
}

/**
 * Validates the storage environment for an opt-in integration run.
 *
 * Opt-in variables:
 *   STORAGE_TEST_BRANCH_ID   the Neon branch id the tests are allowed to write to
 *   STORAGE_ALLOW_WRITES=1   explicit write permission
 *
 * Endpoint, region, bucket and credentials resolve exactly like production does,
 * so `STORAGE_S3_*` wins over the `AWS_*` aliases.
 */
export function validateStorageTestEnv(env: NodeJS.ProcessEnv): StorageGuardResult {
  const expectedBranch = clean(env.STORAGE_TEST_BRANCH_ID);
  const writePermission = clean(env.STORAGE_ALLOW_WRITES);
  const optInRequested = Boolean(expectedBranch || writePermission);

  if (!optInRequested) {
    return {
      enabled: false,
      reason:
        "set STORAGE_TEST_BRANCH_ID and STORAGE_ALLOW_WRITES=1 to run the storage suite",
    };
  }

  const missing = [
    !expectedBranch ? "STORAGE_TEST_BRANCH_ID" : null,
    writePermission !== "1" ? "STORAGE_ALLOW_WRITES=1" : null,
  ].filter((value): value is string => value !== null);

  if (missing.length > 0) {
    throw new Error(
      `storage suite configuration is incomplete: ${missing.join(", ")}. ` +
        "Set both variables together, or unset both to skip.",
    );
  }

  // Mirror src/config/env.ts precedence exactly.
  const endpoint = firstDefined(
    clean(env.STORAGE_S3_ENDPOINT),
    clean(env.AWS_ENDPOINT_URL_S3),
    clean(env.AWS_ENDPOINT_URL),
  );
  const region = firstDefined(clean(env.STORAGE_S3_REGION), clean(env.AWS_REGION));
  const bucket = firstDefined(
    clean(env.STORAGE_S3_BUCKET),
    clean(env.S3_BUCKET),
    clean(env.AWS_S3_BUCKET),
  );
  const accessKeyId = firstDefined(
    clean(env.STORAGE_S3_ACCESS_KEY_ID),
    clean(env.AWS_ACCESS_KEY_ID),
  );
  const secretAccessKey = firstDefined(
    clean(env.STORAGE_S3_SECRET_ACCESS_KEY),
    clean(env.AWS_SECRET_ACCESS_KEY),
  );

  const absent = [
    !endpoint ? "STORAGE_S3_ENDPOINT" : null,
    !region ? "STORAGE_S3_REGION" : null,
    !bucket ? "STORAGE_S3_BUCKET" : null,
    !accessKeyId ? "STORAGE_S3_ACCESS_KEY_ID" : null,
    !secretAccessKey ? "STORAGE_S3_SECRET_ACCESS_KEY" : null,
  ].filter((value): value is string => value !== null);

  if (absent.length > 0) {
    throw new Error(
      `storage suite configuration is missing: ${absent.join(", ")}. ` +
        "Storage tests must never run against an incomplete configuration.",
    );
  }

  const branchLabel = branchLabelOf(endpoint!);

  if (branchLabel === DEVELOPMENT_BRANCH_ID) {
    throw new Error(
      "Refusing to run: the resolved storage endpoint targets the shared " +
        "development branch. Point STORAGE_S3_ENDPOINT at the testing branch.",
    );
  }

  if (branchLabel !== expectedBranch) {
    throw new Error(
      `Refusing to run: resolved storage endpoint branch does not match ` +
        `STORAGE_TEST_BRANCH_ID. Expected ${expectedBranch}, resolved a different branch.`,
    );
  }

  return {
    enabled: true,
    config: {
      endpoint: endpoint!,
      region: region!,
      bucket: bucket!,
      accessKeyId: accessKeyId!,
      secretAccessKey: secretAccessKey!,
      branchLabel,
      expectedBranch: expectedBranch!,
    },
  };
}

/**
 * Confirms the database branch and the storage branch are the same logical target
 * before any integration write. A mismatch means the two resources would diverge.
 */
export function assertBranchConsistency(
  databaseBranchId: string | null,
  storageBranchLabel: string,
  expectedBranch: string,
): void {
  if (databaseBranchId === null) {
    throw new Error(
      "Refusing to run: neon.branch_id is unavailable on the database connection.",
    );
  }
  if (databaseBranchId !== expectedBranch) {
    throw new Error(
      "Refusing to run: database branch does not match STORAGE_TEST_BRANCH_ID.",
    );
  }
  if (storageBranchLabel !== expectedBranch) {
    throw new Error(
      "Refusing to run: storage branch does not match STORAGE_TEST_BRANCH_ID.",
    );
  }
}
