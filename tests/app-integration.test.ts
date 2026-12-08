import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { createAppHarness, createProductionWiredHarness } from "./support/app-harness";

/**
 * Application-level integration tests.
 *
 * These go through `createApp`, the same factory `src/server.ts` uses, so they
 * prove the routers are actually mounted on the real Express application rather
 * than only inside a module-local test router.
 *
 * The global 404 handler answers with the message "Endpoint belum tersedia".
 * A handler-level 404 uses domain wording instead, which lets us distinguish
 * "route exists" from "route missing" without touching the database.
 */
const harness = createAppHarness();
after(() => harness.server.close());

const GLOBAL_404_MESSAGE = "Endpoint belum tersedia";

/** The 17 operations the Reports module registers. */
const REPORTS_OPERATIONS: Array<{ method: string; path: string }> = [
  { method: "GET", path: "/api/v1/reports" },
  { method: "POST", path: "/api/v1/reports" },
  { method: "GET", path: "/api/v1/reports/duplicate-candidates" },
  { method: "GET", path: `/api/v1/reports/${randomUUID()}` },
  { method: "GET", path: `/api/v1/reports/${randomUUID()}/logs` },
  { method: "PATCH", path: `/api/v1/reports/${randomUUID()}` },
  { method: "DELETE", path: `/api/v1/reports/${randomUUID()}` },
  { method: "POST", path: `/api/v1/reports/${randomUUID()}/review` },
  { method: "POST", path: `/api/v1/reports/${randomUUID()}/decision` },
  { method: "PATCH", path: `/api/v1/reports/${randomUUID()}/publication` },
  { method: "POST", path: `/api/v1/reports/${randomUUID()}/assign` },
  { method: "POST", path: `/api/v1/reports/${randomUUID()}/start` },
  { method: "POST", path: `/api/v1/reports/${randomUUID()}/resolve` },
  { method: "GET", path: "/api/v1/dashboard/stats" },
  { method: "GET", path: "/api/v1/dashboard/repeat-locations" },
  { method: "GET", path: "/api/v1/map/reports" },
  { method: "GET", path: "/api/v1/map/reports/admin" },
];

const errorMessage = (body: unknown): string | undefined => {
  if (typeof body !== "object" || body === null) return undefined;
  const error = (body as { error?: { message?: unknown } }).error;
  return typeof error?.message === "string" ? error.message : undefined;
};

test("all 17 Reports, Dashboard, and Map operations are mounted on the application", async () => {
  assert.equal(REPORTS_OPERATIONS.length, 17);

  for (const operation of REPORTS_OPERATIONS) {
    const response = await harness.call(operation.method, operation.path);
    assert.notEqual(
      errorMessage(response.body),
      GLOBAL_404_MESSAGE,
      `${operation.method} ${operation.path} fell through to the global 404 handler`,
    );
  }
});

test("GET /reports is publicly reachable and returns the paginated envelope", async () => {
  const response = await harness.call("GET", "/api/v1/reports");

  assert.equal(response.status, 200);
  const body = response.body as { data: unknown[]; meta: { pagination: { total: number } } };
  assert.ok(Array.isArray(body.data));
  assert.equal(typeof body.meta.pagination.total, "number");
});

test("GET /map/reports is publicly reachable without a session", async () => {
  const response = await harness.call("GET", "/api/v1/map/reports");

  assert.equal(response.status, 200);
  const body = response.body as { data: unknown[]; meta: { pagination: unknown } };
  assert.ok(Array.isArray(body.data));
  assert.ok(body.meta.pagination);
});

test("GET /map/reports/admin enforces 401, 403, and 200", async () => {
  const anonymous = await harness.call("GET", "/api/v1/map/reports/admin");
  assert.equal(anonymous.status, 401);
  assert.equal((anonymous.body as { error: { code: string } }).error.code, "UNAUTHENTICATED");

  const citizen = await harness.session("MASYARAKAT");
  const forbidden = await harness.call("GET", "/api/v1/map/reports/admin", { cookie: citizen.cookie });
  assert.equal(forbidden.status, 403);
  assert.equal((forbidden.body as { error: { code: string } }).error.code, "FORBIDDEN");

  const admin = await harness.session("ADMIN");
  const allowed = await harness.call("GET", "/api/v1/map/reports/admin", { cookie: admin.cookie });
  assert.equal(allowed.status, 200);
  assert.ok(Array.isArray((allowed.body as { data: unknown[] }).data));
});

test("GET /dashboard/stats enforces ADMIN authorization", async () => {
  const anonymous = await harness.call("GET", "/api/v1/dashboard/stats");
  assert.equal(anonymous.status, 401);

  const citizen = await harness.session("MASYARAKAT");
  const forbidden = await harness.call("GET", "/api/v1/dashboard/stats", { cookie: citizen.cookie });
  assert.equal(forbidden.status, 403);

  const admin = await harness.session("ADMIN");
  const allowed = await harness.call("GET", "/api/v1/dashboard/stats", { cookie: admin.cookie });
  assert.equal(allowed.status, 200);
  const stats = (allowed.body as { data: Record<string, unknown> }).data;
  for (const key of ["total", "byStatus", "byCategory"]) {
    assert.ok(key in stats, `dashboard stats missing ${key}`);
  }
});

test("an ADMIN calling the public map receives the public payload", async () => {
  const admin = await harness.session("ADMIN");
  const response = await harness.call("GET", "/api/v1/map/reports", { cookie: admin.cookie });

  assert.equal(response.status, 200);
  const rows = (response.body as { data: Array<Record<string, unknown>> }).data;
  for (const row of rows) {
    assert.equal("reporterId" in row, false, "public marker must not carry reporterId");
    assert.equal("publishLocation" in row, false, "public marker must not carry admin-only fields");
    assert.equal("teamId" in row, false);
  }
});

test("existing auth and master data routes are still registered", async () => {
  const health = await harness.call("GET", "/api/v1/health");
  assert.equal(health.status, 200);
  assert.equal((health.body as { data: { status: string } }).data.status, "OK");

  for (const path of ["/api/v1/parking-locations", "/api/v1/attendants", "/api/v1/report-categories"]) {
    const response = await harness.call("GET", path);
    assert.equal(response.status, 200, `${path} should stay reachable`);
    assert.ok(Array.isArray((response.body as { data: unknown[] }).data), `${path} should return data`);
  }

  const csrf = await harness.call("GET", "/api/v1/auth/csrf");
  assert.equal(csrf.status, 200);
});

test("the global 404 handler still runs last for unknown paths", async () => {
  const response = await harness.call("GET", "/api/v1/definitely-not-a-route");

  assert.equal(response.status, 404);
  assert.equal(errorMessage(response.body), GLOBAL_404_MESSAGE);
});

test("mutating Reports routes require a valid CSRF token", async () => {
  const admin = await harness.session("ADMIN");
  const id = randomUUID();

  const withoutToken = await harness.call("POST", `/api/v1/reports/${id}/review`, {
    cookie: admin.cookie,
  });
  assert.equal(withoutToken.status, 403);
  assert.equal((withoutToken.body as { error: { code: string } }).error.code, "CSRF_INVALID");
});

test("a Reports handler-level 404 is distinguishable from the global 404", async () => {
  const response = await harness.call("GET", `/api/v1/reports/${randomUUID()}`);

  assert.equal(response.status, 404);
  assert.notEqual(errorMessage(response.body), GLOBAL_404_MESSAGE, "should be the handler, not the fallback");
  assert.equal((response.body as { error: { code: string } }).error.code, "NOT_FOUND");
});

/**
 * Production wiring regression.
 *
 * Builds the application the way `src/server.ts` does: the real Prisma auth store
 * and no store overrides, so master and reports fall back to their Prisma
 * implementations. Each probe is answered either by middleware (401/403) or by
 * request validation (400) before any query runs, so this test proves route
 * registration without touching a database or object storage.
 */
test("all 17 contracted operations are registered under production wiring", async () => {
  const production = createProductionWiredHarness();
  try {
    const probes: Array<{ label: string; method: string; path: string; status: number; code: string }> = [
      // Public read: rejected by query validation before the store is reached.
      { label: "GET /reports", method: "GET", path: "/api/v1/reports?status=BUKAN_STATUS", status: 400, code: "VALIDATION_ERROR" },
      // Public read: invalid path id, rejected before the store is reached.
      { label: "GET /reports/{id}", method: "GET", path: "/api/v1/reports/bukan-uuid", status: 400, code: "VALIDATION_ERROR" },
      { label: "GET /reports/{id}/logs", method: "GET", path: "/api/v1/reports/bukan-uuid/logs", status: 400, code: "VALIDATION_ERROR" },
      // Public map: ineligible status, rejected before the store is reached.
      { label: "GET /map/reports", method: "GET", path: "/api/v1/map/reports?status=DITOLAK", status: 400, code: "VALIDATION_ERROR" },
      // ADMIN reads without a session.
      { label: "GET /reports/duplicate-candidates", method: "GET", path: "/api/v1/reports/duplicate-candidates", status: 401, code: "UNAUTHENTICATED" },
      { label: "GET /dashboard/stats", method: "GET", path: "/api/v1/dashboard/stats", status: 401, code: "UNAUTHENTICATED" },
      { label: "GET /dashboard/repeat-locations", method: "GET", path: "/api/v1/dashboard/repeat-locations", status: 401, code: "UNAUTHENTICATED" },
      { label: "GET /map/reports/admin", method: "GET", path: "/api/v1/map/reports/admin", status: 401, code: "UNAUTHENTICATED" },
      // Mutations without a CSRF token.
      { label: "POST /reports", method: "POST", path: "/api/v1/reports", status: 403, code: "CSRF_INVALID" },
      { label: "PATCH /reports/{id}", method: "PATCH", path: "/api/v1/reports/bukan-uuid", status: 403, code: "CSRF_INVALID" },
      { label: "DELETE /reports/{id}", method: "DELETE", path: "/api/v1/reports/bukan-uuid", status: 403, code: "CSRF_INVALID" },
      { label: "POST /reports/{id}/review", method: "POST", path: "/api/v1/reports/bukan-uuid/review", status: 403, code: "CSRF_INVALID" },
      { label: "POST /reports/{id}/decision", method: "POST", path: "/api/v1/reports/bukan-uuid/decision", status: 403, code: "CSRF_INVALID" },
      { label: "PATCH /reports/{id}/publication", method: "PATCH", path: "/api/v1/reports/bukan-uuid/publication", status: 403, code: "CSRF_INVALID" },
      { label: "POST /reports/{id}/assign", method: "POST", path: "/api/v1/reports/bukan-uuid/assign", status: 403, code: "CSRF_INVALID" },
      { label: "POST /reports/{id}/start", method: "POST", path: "/api/v1/reports/bukan-uuid/start", status: 403, code: "CSRF_INVALID" },
      { label: "POST /reports/{id}/resolve", method: "POST", path: "/api/v1/reports/bukan-uuid/resolve", status: 403, code: "CSRF_INVALID" },
    ];

    assert.equal(probes.length, 17, "the contracted Reports, Dashboard, and Map surface is 17 operations");

    for (const probe of probes) {
      const response = await production.call(probe.method, probe.path);
      assert.equal(response.status, probe.status, `${probe.label} returned an unexpected status`);
      const code = (response.body as { error?: { code?: string } })?.error?.code;
      assert.equal(code, probe.code, `${probe.label} returned an unexpected error code`);
      assert.notEqual(errorMessage(response.body), GLOBAL_404_MESSAGE, `${probe.label} fell through to the global 404`);
    }

    // Health stays reachable and needs no database access.
    const health = await production.call("GET", "/api/v1/health");
    assert.equal(health.status, 200);
    assert.equal((health.body as { data: { status: string } }).data.status, "OK");
  } finally {
    production.server.close();
  }
});
