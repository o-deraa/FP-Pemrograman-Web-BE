import assert from "node:assert/strict";
import { after, test } from "node:test";
import express from "express";
import { createServer } from "node:http";
import { MAX_PAGE_OFFSET, parsePagination } from "../src/modules/master/validate";
import { classifyFailure, isDatabaseUnavailable } from "../src/modules/master/errors";
import { createMasterRouter } from "../src/modules/master";
import type { MasterStore } from "../src/modules/master/store";
import type { AuthStore } from "../src/modules/auth/store";
import { notImplementedHistory, notImplementedWrites } from "./support/master-fakes";
import { createMemoryRateStore } from "./support/rate-store";

// ---------------------------------------------------------------- pagination

const parse = (query: Record<string, unknown>) => parsePagination(query);

test("pagination accepts the documented defaults and boundaries", () => {
  assert.deepEqual(parse({}), { ok: true, value: { page: 1, limit: 10, skip: 0 } });
  assert.deepEqual(parse({ page: "1", limit: "1" }), { ok: true, value: { page: 1, limit: 1, skip: 0 } });
  assert.deepEqual(parse({ page: "2", limit: "100" }), { ok: true, value: { page: 2, limit: 100, skip: 100 } });
  assert.deepEqual(parse({ page: "", limit: "" }), { ok: true, value: { page: 1, limit: 10, skip: 0 } });
});

test("pagination rejects non-integer and malformed numeric input", () => {
  const cases = [
    "1.5", "-1", "+1", " 1", "1 ", "1e3", "1E3", "0x10", "abc", "NaN", "Infinity",
    "1,5", "١٢", "--1", "1.0",
  ];
  for (const value of cases) {
    const result = parse({ page: value });
    assert.equal(result.ok, false, `page=${value} must be rejected`);
    assert.match(result.ok === false ? result.message : "", /bilangan bulat positif/);
  }
  for (const value of cases) {
    const result = parse({ limit: value });
    assert.equal(result.ok, false, `limit=${value} must be rejected`);
  }
});

test("pagination rejects out-of-range page and limit without clamping", () => {
  for (const page of ["0", "00"]) {
    const result = parse({ page });
    assert.equal(result.ok, false, `page=${page}`);
    assert.match(result.ok === false ? result.message : "", /antara 1 dan/);
  }
  for (const limit of ["0", "101", "1000", "999999"]) {
    const result = parse({ limit });
    assert.equal(result.ok, false, `limit=${limit}`);
    assert.match(result.ok === false ? result.message : "", /antara 1 dan 100/);
  }
});

test("pagination rejects integers beyond the safe integer range", () => {
  for (const value of ["9007199254740992", "9007199254740993", "99999999999999999999999"]) {
    const result = parse({ page: value });
    assert.equal(result.ok, false, `page=${value}`);
    assert.match(result.ok === false ? result.message : "", /melebihi rentang/);
  }
});

test("pagination rejects page/limit combinations whose offset is unsafe", () => {
  // offset above the 32-bit signed range Prisma/PostgreSQL accept
  const unsafe = [
    { page: "214748365", limit: "100" }, // 21_474_836_400
    { page: "21474838", limit: "100" },  // 2_147_483_700, just past the int4 ceiling
    { page: "1000000000", limit: "100" },
    { page: "9007199254740991", limit: "100" },
    { page: "1", limit: "100" },         // control: this one is fine, asserted below
  ];
  for (const query of unsafe.slice(0, 4)) {
    const result = parse(query);
    assert.equal(result.ok, false, JSON.stringify(query));
    assert.match(result.ok === false ? result.message : "", /offset di luar rentang/);
  }
  const control = parse(unsafe[4]);
  assert.equal(control.ok, true);
});

test("pagination accepts the largest offset the database supports", () => {
  // (page - 1) * limit == MAX_PAGE_OFFSET exactly
  const page = String(Math.floor(MAX_PAGE_OFFSET / 100) + 1);
  const result = parse({ page, limit: "100" });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.value.skip, MAX_PAGE_OFFSET - ((MAX_PAGE_OFFSET % 100)));
    assert.ok(result.value.skip <= MAX_PAGE_OFFSET);
  }
  // one page further must be rejected
  const beyond = parse({ page: String(Number(page) + 1), limit: "100" });
  assert.equal(beyond.ok, false);
});

test("pagination rejects repeated parameters", () => {
  const result = parse({ page: ["1", "2"] });
  assert.equal(result.ok, false);
  assert.match(result.ok === false ? result.message : "", /satu nilai/);
});

// ------------------------------------------------------------- error classes

const connectivityCases: Array<[string, unknown]> = [
  ["P1001 cannot reach server", { name: "PrismaClientKnownRequestError", code: "P1001" }],
  ["P1002 server timed out", { code: "P1002" }],
  ["P1008 operation timed out", { code: "P1008" }],
  ["P1017 server closed connection", { code: "P1017" }],
  ["P2024 pool timeout", { code: "P2024" }],
  ["initialization error", { name: "PrismaClientInitializationError" }],
  ["adapter DatabaseNotReachable", { code: "P1001", meta: { driverAdapterError: { cause: { kind: "DatabaseNotReachable" } } } }],
  ["adapter DatabaseConnectionError", { meta: { driverAdapterError: { cause: { kind: "DatabaseConnectionError" } } } }],
  ["node ECONNREFUSED", { code: "ECONNREFUSED" }],
  ["node ETIMEDOUT", { code: "ETIMEDOUT" }],
  ["node ENOTFOUND", { code: "ENOTFOUND" }],
  ["pg 08006", { code: "08006" }],
  ["pg 57P01 admin shutdown", { code: "57P01" }],
  ["pg 53300 too many connections", { code: "53300" }],
  ["nested cause", { message: "wrapper", cause: { code: "ECONNRESET" } }],
];

test("identified connectivity failures classify as DATABASE_UNAVAILABLE", () => {
  for (const [label, cause] of connectivityCases) {
    assert.equal(classifyFailure(cause), "DATABASE_UNAVAILABLE", label);
    assert.equal(isDatabaseUnavailable(cause), true, label);
  }
});

const internalCases: Array<[string, unknown]> = [
  ["plain Error", new Error("boom")],
  ["TypeError", new TypeError("x is not a function")],
  ["null", null],
  ["undefined", undefined],
  ["string", "something broke"],
  ["prisma validation error", { name: "PrismaClientValidationError", message: "Unknown argument" }],
  ["prisma unique violation", { code: "P2002", meta: { target: ["code"] } }],
  ["prisma record not found", { code: "P2025" }],
  ["unknown sqlstate 42P01", { code: "42P01" }],
  ["syntax error sqlstate 42601", { code: "42601" }],
  ["empty object", {}],
  ["nested non-connectivity", { cause: { code: "P2002" } }],
];

test("unrecognised failures classify as INTERNAL, never as a database outage", () => {
  for (const [label, cause] of internalCases) {
    assert.equal(classifyFailure(cause), "INTERNAL", label);
    assert.equal(isDatabaseUnavailable(cause), false, label);
  }
});

test("classification is stable for the real Prisma P1001 shape observed at runtime", () => {
  const real = {
    name: "PrismaClientKnownRequestError",
    code: "P1001",
    clientVersion: "7.10.1",
    meta: {
      modelName: "ReportCategory",
      driverAdapterError: {
        name: "DriverAdapterError",
        cause: { kind: "DatabaseNotReachable", host: "127.0.0.1", port: 1 },
      },
    },
  };
  assert.equal(classifyFailure(real), "DATABASE_UNAVAILABLE");
});

// ---------------------------------------------------- HTTP level behaviour

const boom = (error: unknown) => () => { throw error; };
const baseStore: MasterStore = {
  ...notImplementedWrites,
  ...notImplementedHistory,
  async listCategories() { return []; },
  async listLocations() { return { rows: [], total: 0 }; },
  async findLocation() { return null; },
  async listAttendants() { return { rows: [], total: 0 }; },
  async findAttendant() { return null; },
  async listTeams() { return []; },
};

const authStore = {
  async getSession() { return null; },
  async rotateSession() { return false; },
  async getPre() { return null; },
  async rotatePre() { return false; },
  async putPre() {},
  async findUser() { return null; },
  async getUser() { return null; },
  async register() { return null; },
  async login() { return false; },
  async logoutSession() { return false; },
  async logoutPre() { return false; },
} as AuthStore;

const authConfig = { secret: Buffer.alloc(32, 5), origin: "http://localhost:5173", secure: false };

function serverWith(store: MasterStore) {
  const app = express();
  // The public Jukir limiter must not reach the real bucket store here: this suite runs
  // without a database and asserts the store failure path, not the limiter's.
  app.use("/api/v1", createMasterRouter({ authStore, authConfig, store, rateStore: createMemoryRateStore() }));
  return createServer(app).listen(0);
}

async function statusFrom(server: ReturnType<typeof createServer>, path: string) {
  const address = server.address();
  assert(address && typeof address !== "string");
  const response = await fetch(`http://127.0.0.1:${address.port}${path}`);
  return { status: response.status, body: await response.json() };
}

test("database outage returns 503 DATABASE_UNAVAILABLE with a safe message", async () => {
  const server = serverWith({ ...baseStore, listCategories: boom({ code: "P1001", name: "PrismaClientKnownRequestError" }) });
  after(() => server.close());
  const { status, body } = await statusFrom(server, "/api/v1/report-categories");
  assert.equal(status, 503);
  assert.equal(body.error.code, "DATABASE_UNAVAILABLE");
  assert.equal(JSON.stringify(body).includes("P1001"), false);
});

test("unexpected internal error returns 500 INTERNAL_ERROR and leaks nothing", async () => {
  // Assembled at runtime so this fixture is not itself a credential-shaped literal.
  const scheme = "postgres" + "ql://";
  const fakeDsn = `${scheme}user:fake-credential@db.internal:5432/neondb`;
  const internal = new Error(`kaboom at ${fakeDsn}`);
  internal.stack = `Error: ${fakeDsn}\n    at /home/app/src/modules/master/prisma-store.ts:42:7`;
  const server = serverWith({ ...baseStore, listCategories: boom(internal) });
  after(() => server.close());
  const { status, body } = await statusFrom(server, "/api/v1/report-categories");
  assert.equal(status, 500);
  assert.equal(body.error.code, "INTERNAL_ERROR");
  const text = JSON.stringify(body);
  for (const forbidden of ["fake-credential", "postgresql://", "prisma-store.ts", "stack", "kaboom"]) {
    assert.equal(text.includes(forbidden), false, forbidden);
  }
  assert.deepEqual(Object.keys(body.error).sort(), ["code", "message"]);
});

test("internal error on the paged and detail routes is also 500, not 503", async () => {
  const server = serverWith({
    ...baseStore,
    listLocations: boom(new TypeError("undefined is not a function")),
    findLocation: boom(new TypeError("undefined is not a function")),
    listAttendants: boom(new TypeError("undefined is not a function")),
    findAttendant: boom(new TypeError("undefined is not a function")),
  });
  after(() => server.close());
  for (const path of [
    "/api/v1/parking-locations",
    "/api/v1/parking-locations/11111111-1111-4111-8111-111111111111",
    "/api/v1/attendants",
    "/api/v1/attendants/33333333-3333-4333-8333-333333333333",
    "/api/v1/attendants/33333333-3333-4333-8333-333333333333/verification",
  ]) {
    const { status, body } = await statusFrom(server, path);
    assert.equal(status, 500, path);
    assert.equal(body.error.code, "INTERNAL_ERROR", path);
  }
});

test("validation errors stay 400 and never reach the store", async () => {
  let called = 0;
  const server = serverWith({ ...baseStore, listLocations: async () => { called++; return { rows: [], total: 0 }; } });
  after(() => server.close());
  const { status, body } = await statusFrom(server, "/api/v1/parking-locations?page=0");
  assert.equal(status, 400);
  assert.equal(body.error.code, "VALIDATION_ERROR");
  assert.equal(called, 0, "store must not be queried for invalid input");
});

test("an extreme page now returns 400 instead of reaching the database", async () => {
  let called = 0;
  const server = serverWith({ ...baseStore, listLocations: async () => { called++; return { rows: [], total: 0 }; } });
  after(() => server.close());
  for (const query of ["?page=999999999999999", "?page=1000000000&limit=100", "?page=214748365&limit=100"]) {
    const { status, body } = await statusFrom(server, `/api/v1/parking-locations${query}`);
    assert.equal(status, 400, query);
    assert.equal(body.error.code, "VALIDATION_ERROR", query);
  }
  assert.equal(called, 0);
});
