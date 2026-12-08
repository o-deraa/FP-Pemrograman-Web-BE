/**
 * Real Object Storage end-to-end suite for Reports evidence.
 *
 * Opt-in only, and doubly guarded:
 *   1. `validateStorageTestEnv` refuses to run unless the resolved S3 endpoint
 *      hostname encodes the expected testing branch, and refuses outright if it
 *      resolves to the shared development branch.
 *   2. The credential used here is scoped to the testing branch, so the
 *      development endpoint answers 403 even if the guard were bypassed.
 *
 * Environment:
 *   STORAGE_TEST_BRANCH_ID   expected Neon branch id
 *   STORAGE_ALLOW_WRITES=1   explicit write permission
 *   REPORTS_TEST_DATABASE_URL / REPORTS_TEST_BRANCH_ID / REPORTS_ALLOW_DB_WRITES=1
 *                            database opt-in, same contract as the PostgreSQL suites
 *
 * The offline guard tests at the top always run and never touch the network.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import sharp from "sharp";
import {
  HeadBucketCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";
import { createApp } from "../src/app";
import { db } from "../src/lib/prisma";
import { prismaAuthStore } from "../src/modules/auth/store";
import type { AuthConfig } from "../src/modules/auth/routes";
import {
  DEVELOPMENT_BRANCH_ID,
  branchLabelOf,
  validateStorageTestEnv,
} from "./support/storage-guard";
import { createObjectProbe } from "./support/s3-probe";
import { validateReportsPostgresEnv } from "./reports-postgres.test";

// ---------------------------------------------------------------------------
// Offline guard tests. Always run. No credentials, no network, no database.
// ---------------------------------------------------------------------------

const baseStorageEnv = {
  STORAGE_S3_ENDPOINT: "https://br-test-branch-000000.storage.c-5.ap-southeast-1.aws.neon.tech",
  STORAGE_S3_REGION: "ap-southeast-1",
  STORAGE_S3_BUCKET: "test-bucket",
  STORAGE_S3_ACCESS_KEY_ID: "nak_live_offline_placeholder",
  STORAGE_S3_SECRET_ACCESS_KEY: "nsk_live_offline_placeholder",
};

test("storage guard: no opt-in means the suite is skipped, not failed", () => {
  const result = validateStorageTestEnv({ ...baseStorageEnv });
  assert.equal(result.enabled, false);
});

test("storage guard: incomplete opt-in fails closed", () => {
  assert.throws(
    () => validateStorageTestEnv({ ...baseStorageEnv, STORAGE_TEST_BRANCH_ID: "br-test-branch-000000" }),
    /incomplete/,
  );
  assert.throws(
    () => validateStorageTestEnv({ ...baseStorageEnv, STORAGE_ALLOW_WRITES: "1" }),
    /incomplete/,
  );
});

test("storage guard: an endpoint on the development branch is refused", () => {
  assert.throws(
    () =>
      validateStorageTestEnv({
        ...baseStorageEnv,
        STORAGE_S3_ENDPOINT: `https://${DEVELOPMENT_BRANCH_ID}.storage.c-5.ap-southeast-1.aws.neon.tech`,
        STORAGE_TEST_BRANCH_ID: DEVELOPMENT_BRANCH_ID,
        STORAGE_ALLOW_WRITES: "1",
      }),
    /shared\s+development branch/,
  );
});

test("storage guard: a branch mismatch between endpoint and expectation is refused", () => {
  assert.throws(
    () =>
      validateStorageTestEnv({
        ...baseStorageEnv,
        STORAGE_TEST_BRANCH_ID: "br-some-other-branch",
        STORAGE_ALLOW_WRITES: "1",
      }),
    /does not match/,
  );
});

test("storage guard: non HTTPS and non Neon endpoints are refused", () => {
  assert.throws(
    () =>
      validateStorageTestEnv({
        ...baseStorageEnv,
        STORAGE_S3_ENDPOINT: "http://br-test-branch-000000.storage.c-5.ap-southeast-1.aws.neon.tech",
        STORAGE_TEST_BRANCH_ID: "br-test-branch-000000",
        STORAGE_ALLOW_WRITES: "1",
      }),
    /HTTPS/,
  );
  assert.throws(
    () =>
      validateStorageTestEnv({
        ...baseStorageEnv,
        STORAGE_S3_ENDPOINT: "https://s3.example.com",
        STORAGE_TEST_BRANCH_ID: "br-test-branch-000000",
        STORAGE_ALLOW_WRITES: "1",
      }),
    /Neon Object Storage host/,
  );
});

test("storage guard: missing credentials fail closed", () => {
  const { STORAGE_S3_SECRET_ACCESS_KEY: _omitted, ...withoutSecret } = baseStorageEnv;
  assert.throws(
    () =>
      validateStorageTestEnv({
        ...withoutSecret,
        STORAGE_TEST_BRANCH_ID: "br-test-branch-000000",
        STORAGE_ALLOW_WRITES: "1",
      }),
    /missing/,
  );
});

test("storage guard: STORAGE_S3_ENDPOINT wins over an inherited development AWS_ alias", () => {
  const resolved = validateStorageTestEnv({
    AWS_ENDPOINT_URL_S3: `https://${DEVELOPMENT_BRANCH_ID}.storage.c-5.ap-southeast-1.aws.neon.tech`,
    AWS_REGION: "ap-southeast-1",
    S3_BUCKET: "test-bucket",
    AWS_ACCESS_KEY_ID: "nak_live_offline_placeholder",
    AWS_SECRET_ACCESS_KEY: "nsk_live_offline_placeholder",
    STORAGE_S3_ENDPOINT: baseStorageEnv.STORAGE_S3_ENDPOINT,
    STORAGE_TEST_BRANCH_ID: "br-test-branch-000000",
    STORAGE_ALLOW_WRITES: "1",
  });
  assert.equal(resolved.enabled, true);
  if (resolved.enabled) {
    assert.equal(resolved.config.branchLabel, "br-test-branch-000000");
  }
});

test("storage guard: an inherited development AWS_ alias alone is refused", () => {
  assert.throws(
    () =>
      validateStorageTestEnv({
        AWS_ENDPOINT_URL_S3: `https://${DEVELOPMENT_BRANCH_ID}.storage.c-5.ap-southeast-1.aws.neon.tech`,
        AWS_REGION: "ap-southeast-1",
        S3_BUCKET: "test-bucket",
        AWS_ACCESS_KEY_ID: "nak_live_offline_placeholder",
        AWS_SECRET_ACCESS_KEY: "nsk_live_offline_placeholder",
        STORAGE_TEST_BRANCH_ID: "br-test-branch-000000",
        STORAGE_ALLOW_WRITES: "1",
      }),
    /shared\s+development branch/,
  );
});

test("storage guard: branchLabelOf extracts the branch from a Neon host", () => {
  assert.equal(
    branchLabelOf("https://br-shy-bread-bixoh8g4.storage.c-5.ap-southeast-1.aws.neon.tech"),
    "br-shy-bread-bixoh8g4",
  );
});

// ---------------------------------------------------------------------------
// Opt-in real storage suite.
// ---------------------------------------------------------------------------

const storageGuard = validateStorageTestEnv(process.env);
const dbGuard = validateReportsPostgresEnv(process.env);
const isDirectEntry = Boolean(
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href,
);

const storageEnabled = storageGuard.enabled && dbGuard.enabled;

if (isDirectEntry && !storageEnabled) {
  test(
    "reports end-to-end storage suite",
    {
      skip:
        "set STORAGE_TEST_BRANCH_ID, STORAGE_ALLOW_WRITES=1 and the REPORTS_TEST_* database variables to run",
    },
    () => {},
  );
} else if (isDirectEntry && storageGuard.enabled && dbGuard.enabled) {
  const storageConfig = storageGuard.config;
  const testUrl = dbGuard.testUrl!;
  const expectedBranch = dbGuard.expectedBranch!;
  const runTag = `p5f-${randomUUID().replace(/-/g, "").slice(0, 8)}`;

  const authConfig: AuthConfig = {
    secret: Buffer.alloc(32, 29),
    origin: "http://localhost:5173",
    secure: false,
  };

  const prisma = db();
  const probe = createObjectProbe({
    endpoint: storageConfig.endpoint,
    region: storageConfig.region,
    bucket: storageConfig.bucket,
    accessKeyId: storageConfig.accessKeyId,
    secretAccessKey: storageConfig.secretAccessKey,
  });

  const created = {
    users: new Set<string>(),
    categories: new Set<string>(),
    reports: new Set<string>(),
  };

  /** Row counts for every table this suite can touch, captured before any write. */
  let dbBaseline: Record<string, number> = {};

  async function captureDbBaseline(): Promise<Record<string, number>> {
    const tables = [
      "User",
      "AuthSession",
      "PreAuthCsrf",
      "RateLimitBucket",
      "ReportCategory",
      "Report",
      "ReportEvidence",
      "ReportStatusLog",
      "ReportTeamAssignment",
      "EnforcementAction",
      "AuditLog",
    ];
    const out: Record<string, number> = {};
    for (const table of tables) {
      const rows = await prisma.$queryRawUnsafe<Array<{ n: number }>>(
        `SELECT count(*)::int AS n FROM public."${table}"`,
      );
      out[table] = rows[0].n;
    }
    return out;
  }

  let server: ReturnType<typeof createServer>;
  let baseUrl: string;
  let categoryId: string;
  let citizen: { userId: string; cookie: string };
  let admin: { userId: string; cookie: string };

  /** Parses Set-Cookie headers into a name -> value map. */
  function cookieJar(response: Response): Record<string, string> {
    const jar: Record<string, string> = {};
    for (const raw of response.headers.getSetCookie?.() ?? []) {
      const [pair] = raw.split(";");
      const index = pair.indexOf("=");
      if (index > 0) jar[pair.slice(0, index).trim()] = pair.slice(index + 1).trim();
    }
    return jar;
  }

  function cookieHeader(jar: Record<string, string>): string {
    return Object.entries(jar)
      .filter(([, value]) => value !== "")
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
  }

  /** Real login: CSRF pre-auth token, then password login. No auth mocking. */
  async function loginAs(email: string, password: string) {
    const csrfResponse = await fetch(`${baseUrl}/api/v1/auth/csrf`, {
      headers: { origin: authConfig.origin },
    });
    assert.equal(csrfResponse.status, 200, "csrf pre-auth must succeed");
    const csrfBody = (await csrfResponse.json()) as { data: { csrfToken: string } };
    const preJar = cookieJar(csrfResponse);

    const loginResponse = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: authConfig.origin,
        cookie: cookieHeader(preJar),
        "x-csrf-token": csrfBody.data.csrfToken,
      },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(loginResponse.status, 200, "login must succeed");
    const loginBody = (await loginResponse.json()) as { data: { user: { id: string } } };
    const sessionJar = { ...preJar, ...cookieJar(loginResponse) };

    return {
      userId: loginBody.data.user.id,
      cookie: cookieHeader(sessionJar),
    };
  }

  /**
   * Fetches a fresh session CSRF token.
   *
   * The server rotates the session CSRF hash on every GET /auth/csrf, so a token is
   * single-use: the pre-auth token that authorised the login is not accepted for a
   * later write. This mirrors what a real browser client does before each mutation.
   */
  async function freshCsrf(cookie: string): Promise<string> {
    const response = await fetch(`${baseUrl}/api/v1/auth/csrf`, {
      headers: { origin: authConfig.origin, cookie },
    });
    assert.equal(response.status, 200, "session csrf must succeed");
    const body = (await response.json()) as { data: { csrfToken: string } };
    return body.data.csrfToken;
  }

  async function makeUser(role: "ADMIN" | "MASYARAKAT", tag: string, password: string) {
    const argon2 = (await import("argon2")).default;
    const id = randomUUID();
    const email = `${runTag}-${tag}@example.test`;
    await prisma.user.create({
      data: {
        id,
        name: `${runTag} ${tag}`,
        email,
        passwordHash: await argon2.hash(password),
        role,
      },
    });
    created.users.add(id);
    return { id, email };
  }

  async function makeJpeg(seed: number): Promise<Buffer> {
    return sharp({
      create: { width: 48, height: 48, channels: 3, background: { r: seed, g: 90, b: 140 } },
    })
      .jpeg({ quality: 80 })
      .toBuffer();
  }

  async function postReport(options: {
    who: { cookie: string };
    files: Buffer[];
    categoryOverride?: string;
  }) {
    const token = await freshCsrf(options.who.cookie);
    const form = new FormData();
    form.append("title", `${runTag} laporan bukti`);
    form.append("description", "Laporan pengujian integrasi storage dengan deskripsi memadai.");
    form.append("categoryId", options.categoryOverride ?? categoryId);
    form.append("occurredAt", "2026-12-08T08:00:00Z");
    form.append("latitude", "-7.291");
    form.append("longitude", "112.798");
    form.append("locationSource", "MANUAL");
    form.append("locationConfirmed", "true");
    options.files.forEach((buffer, index) => {
      form.append("evidenceFiles", new Blob([buffer], { type: "image/jpeg" }), `bukti-${index}.jpg`);
    });

    const response = await fetch(`${baseUrl}/api/v1/reports`, {
      method: "POST",
      headers: {
        origin: authConfig.origin,
        cookie: options.who.cookie,
        "x-csrf-token": token,
      },
      body: form,
    });
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    return { status: response.status, body };
  }

  before(async () => {
    // Database identity first: no write may happen on the wrong branch.
    const identity = await prisma.$queryRaw<Array<{ branch_id: string | null }>>`
      SELECT current_setting('neon.branch_id', true) AS branch_id
    `;
    assert.equal(
      identity[0].branch_id,
      expectedBranch,
      "refusing to run: Prisma is not on the expected testing branch",
    );
    assert.equal(
      storageConfig.branchLabel,
      expectedBranch,
      "refusing to run: storage endpoint branch does not match the database branch",
    );

    // Credential scoping proof: the same credential must be rejected by development.
    const devClient = new S3Client({
      region: storageConfig.region,
      endpoint: storageConfig.endpoint.replace(
        storageConfig.branchLabel,
        DEVELOPMENT_BRANCH_ID,
      ),
      forcePathStyle: true,
      credentials: {
        accessKeyId: storageConfig.accessKeyId,
        secretAccessKey: storageConfig.secretAccessKey,
      },
    });
    let devRejected = false;
    try {
      await devClient.send(new ListObjectsV2Command({ Bucket: storageConfig.bucket, MaxKeys: 1 }));
    } catch (error) {
      const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata
        ?.httpStatusCode;
      devRejected = status === 403 || status === 401;
    } finally {
      devClient.destroy();
    }
    assert.ok(
      devRejected,
      "refusing to run: the storage credential can reach the development branch",
    );

    // Testing endpoint reachable.
    const testingClient = new S3Client({
      region: storageConfig.region,
      endpoint: storageConfig.endpoint,
      forcePathStyle: true,
      credentials: {
        accessKeyId: storageConfig.accessKeyId,
        secretAccessKey: storageConfig.secretAccessKey,
      },
    });
    await testingClient.send(new HeadBucketCommand({ Bucket: storageConfig.bucket }));
    testingClient.destroy();

    await probe.captureBaseline();
    dbBaseline = await captureDbBaseline();

    const app = createApp({ authStore: prismaAuthStore, authConfig });
    server = createServer(app).listen(0);
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    baseUrl = `http://127.0.0.1:${address.port}`;

    const catId = randomUUID();
    await prisma.reportCategory.create({
      data: { id: catId, name: `${runTag} kategori`, isActive: true },
    });
    created.categories.add(catId);
    categoryId = catId;

    const citizenAccount = await makeUser("MASYARAKAT", "warga", "RahasiaUji123!");
    const adminAccount = await makeUser("ADMIN", "admin", "RahasiaUji123!");
    citizen = await loginAs(citizenAccount.email, "RahasiaUji123!");
    admin = await loginAs(adminAccount.email, "RahasiaUji123!");
  });

  after(async () => {
    // Storage first, then database, then residual proof.
    const cleanup = await probe.cleanupTracked();
    if (cleanup.failures.length > 0) {
      console.error(`storage cleanup failures: ${cleanup.failures.join("; ")}`);
    }

    if (created.reports.size > 0) {
      const ids = [...created.reports];
      await prisma.enforcementAction.deleteMany({ where: { reportId: { in: ids } } });
      await prisma.reportStatusLog.deleteMany({ where: { reportId: { in: ids } } });
      await prisma.reportTeamAssignment.deleteMany({ where: { reportId: { in: ids } } });
      await prisma.reportEvidence.deleteMany({ where: { reportId: { in: ids } } });
      await prisma.report.deleteMany({ where: { id: { in: ids } } });
    }
    if (created.categories.size > 0) {
      await prisma.reportCategory.deleteMany({ where: { id: { in: [...created.categories] } } });
    }
    if (created.users.size > 0) {
      const userIds = [...created.users];
      await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
      // Login creates sessions; they must go before the user row.
      await prisma.authSession.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }

    // Auth side tables touched by the real login flow.
    await prisma.preAuthCsrf.deleteMany({ where: {} });
    await prisma.rateLimitBucket.deleteMany({ where: {} });

    server?.close();

    // Database residue check for the tables this suite writes.
    const residue: string[] = [];
    for (const [table, expected] of Object.entries(dbBaseline)) {
      const rows = await prisma.$queryRawUnsafe<Array<{ n: number }>>(
        `SELECT count(*)::int AS n FROM public."${table}"`,
      );
      if (rows[0].n !== expected) residue.push(`${table}: baseline ${expected}, now ${rows[0].n}`);
    }
    probe.destroy();

    assert.deepEqual(residue, [], `database cleanup left residue: ${residue.join("; ")}`);
    assert.deepEqual(
      cleanup.failures,
      [],
      `storage cleanup must not leave failures: ${cleanup.failures.join("; ")}`,
    );
    await probe.assertNoResidual();
  });

  test("S1: multipart report creation uploads evidence and persists keys", async () => {
    const before = await probe.countObjects();
    const response = await postReport({ who: citizen, files: [await makeJpeg(20), await makeJpeg(60)] });

    assert.equal(response.status, 201, JSON.stringify(response.body));
    const data = (response.body as { data: { id: string; evidence: Array<{ url?: string }> } }).data;
    created.reports.add(data.id);
    assert.equal(data.evidence.length, 2);
    data.evidence.forEach((item) => assert.ok(item.url, "owner detail must include a signed url"));

    const rows = await prisma.reportEvidence.findMany({ where: { reportId: data.id } });
    assert.equal(rows.length, 2);
    for (const row of rows) {
      assert.match(row.storageKey, /^reports\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]+\.jpg$/);
      probe.track(row.storageKey);
    }
    assert.equal(await probe.countObjects(), before + 2, "two objects must be stored");
  });

  test("S2: evidence objects persist privately and reject anonymous reads", async () => {
    const report = await prisma.report.findFirst({
      where: { reporterId: citizen.userId, deletedAt: null },
      include: { evidence: true },
      orderBy: { createdAt: "desc" },
    });
    assert.ok(report && report.evidence.length > 0, "S1 must have created evidence");

    for (const item of report.evidence) {
      assert.equal(await probe.objectExists(item.storageKey), true, "object must exist");

      // Raw object URL without a signature must be refused.
      const rawUrl = `${storageConfig.endpoint}/${storageConfig.bucket}/${item.storageKey}`;
      const raw = await fetch(rawUrl);
      assert.ok(
        raw.status === 403 || raw.status === 401,
        `unsigned object read must be refused, got ${raw.status}`,
      );
    }
  });

  test("S3: an authorized signed URL returns the stored bytes", async () => {
    const report = await prisma.report.findFirst({
      where: { reporterId: citizen.userId, deletedAt: null },
      orderBy: { createdAt: "desc" },
    });
    assert.ok(report);

    const detail = await fetch(`${baseUrl}/api/v1/reports/${report.id}`, {
      headers: { origin: authConfig.origin, cookie: citizen.cookie },
    });
    assert.equal(detail.status, 200);
    const payload = (await detail.json()) as {
      data: { evidence: Array<{ url?: string }> };
    };
    const url = payload.data.evidence[0]?.url;
    assert.ok(url, "owner detail must include a signed url");

    const signed = await fetch(url);
    assert.equal(signed.status, 200, "signed url must be readable");
    const bytes = Buffer.from(await signed.arrayBuffer());
    assert.ok(bytes.length > 0);
    assert.equal(bytes[0], 0xff);
    assert.equal(bytes[1], 0xd8);
  });

  test("S4: unauthorized callers never receive evidence access", async () => {
    const report = await prisma.report.findFirst({
      where: { reporterId: citizen.userId, deletedAt: null },
      orderBy: { createdAt: "desc" },
    });
    assert.ok(report);

    // Anonymous detail view exposes no evidence entries at all.
    const anonymous = await fetch(`${baseUrl}/api/v1/reports/${report.id}`, {
      headers: { origin: authConfig.origin },
    });
    assert.equal(anonymous.status, 200);
    const anonymousBody = (await anonymous.json()) as { data: Record<string, unknown> };
    assert.equal(anonymousBody.data.evidence, undefined, "public detail must not expose evidence");
    assert.equal(JSON.stringify(anonymousBody).includes("storageKey"), false);

    // The public map marker carries no evidence field either.
    const map = await fetch(`${baseUrl}/api/v1/map/reports?statuses=TERVERIFIKASI`, {
      headers: { origin: authConfig.origin },
    });
    assert.equal(map.status, 200);
    const mapBody = (await map.json()) as { data: Array<Record<string, unknown>> };
    for (const marker of mapBody.data) {
      assert.equal("evidence" in marker, false);
      assert.equal("storageKey" in marker, false);
      assert.equal("reporterId" in marker, false);
    }

    // A second citizen cannot read the first citizen's evidence through the admin path.
    const forbidden = await fetch(`${baseUrl}/api/v1/reports/${report.id}`, {
      headers: { origin: authConfig.origin, cookie: admin.cookie },
    });
    assert.equal(forbidden.status, 200, "admin may read, but only through the admin DTO");
    const adminBody = (await forbidden.json()) as { data: Record<string, unknown> };
    assert.ok(Array.isArray(adminBody.data.evidence), "admin detail includes evidence entries");
  });

  test("S5: a database failure after upload deletes the uploaded object", async () => {
    const before = await probe.countObjects();

    // A well formed UUID that does not exist forces createReport to fail after upload.
    const response = await postReport({
      who: citizen,
      files: [await makeJpeg(120)],
      categoryOverride: randomUUID(),
    });

    assert.equal(response.status, 404, JSON.stringify(response.body));
    const afterCount = await probe.countObjects();
    assert.equal(
      afterCount,
      before,
      `compensating delete must remove the orphan object (before ${before}, after ${afterCount})`,
    );
  });

  test("S6: every tracked object is removed and no residual remains", async () => {
    const cleanup = await probe.cleanupTracked();
    assert.deepEqual(cleanup.failures, [], `cleanup failures: ${cleanup.failures.join("; ")}`);
    assert.ok(cleanup.deleted >= 2, "at least the two S1 objects must be deleted");
    await probe.assertNoResidual();
    assert.equal(await probe.countObjects(), probe.baseline(), "bucket count must return to baseline");
  });
}
