import assert from "node:assert/strict";
import { after, test } from "node:test";
import express from "express";
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { SignJWT } from "jose";
import { createMasterRouter } from "../src/modules/master";
import type {
  AttendantDetailRecord,
  AttendantSummaryRecord,
  CategoryRecord,
  LocationRecord,
  MasterStore,
  TeamRecord,
} from "../src/modules/master/store";
import type { AuthStore, SessionRecord, UserRecord } from "../src/modules/auth/store";
import { notImplementedHistory, notImplementedWrites } from "./support/master-fakes";
import { createMemoryRateStore } from "./support/rate-store";
import { createMemoryStore } from "./support/memory-store";

const LOCATION_A = "11111111-1111-4111-8111-111111111111";
const LOCATION_B = "22222222-2222-4222-8222-222222222222";
const LOCATION_UNKNOWN = "99999999-9999-4999-8999-999999999999";
const ATTENDANT_A = "33333333-3333-4333-8333-333333333333";
const ATTENDANT_UNKNOWN = "88888888-8888-4888-8888-888888888888";

const categories: CategoryRecord[] = [
  { id: "cat-1", name: "Pungutan tidak resmi", isActive: true, isPublic: true },
  { id: "cat-2", name: "Kategori arsip", isActive: false, isPublic: true },
  // QA fixture: active and would otherwise reach the public filter.
  { id: "cat-qa", name: "QA-Ode-Kategori-151652", isActive: true, isPublic: false },
];

const locations: LocationRecord[] = [
  { id: LOCATION_A, code: "LP-001", name: "Pasar Baru", status: "RESMI_AKTIF", sourceType: "SIMULASI", latitude: -6.2, longitude: 106.8, addressNote: null, isPublic: true },
  { id: LOCATION_B, code: "LP-002", name: "Stasiun Kota", status: "NONAKTIF", sourceType: "SIMULASI", latitude: -6.1, longitude: 106.9, addressNote: "Pintu timur", isPublic: true },
  // QA fixture: active but never published, so the public endpoints must hide it.
  { id: "44444444-4444-4444-8444-444444444444", code: "QAODE151652", name: "QA-Ode-Lokasi-151652", status: "RESMI_AKTIF", sourceType: "SIMULASI", latitude: -6.3, longitude: 106.7, addressNote: null, isPublic: false },
];

const attendantSummary: AttendantSummaryRecord = {
  id: ATTENDANT_A,
  code: "JK-001",
  name: "Jukir Contoh",
  isActive: true,
  sourceType: "SIMULASI",
  isPublic: true,
  cardStatus: "AKTIF",
  ktaNumber: "KTA-2026-0001",
  validFrom: new Date("2026-01-01T00:00:00Z"),
  validUntil: new Date("2027-12-31T00:00:00Z"),
  currentLocations: [{ id: LOCATION_A, name: "Pasar Baru", status: "RESMI_AKTIF", isPublic: true }],
};

const attendantDetail: AttendantDetailRecord = {
  id: ATTENDANT_A,
  code: "JK-001",
  name: "Jukir Contoh",
  isActive: true,
  sourceType: "SIMULASI",
  isPublic: true,
  cards: [{ cardNumber: "KTA-2026-0001", status: "AKTIF", validFrom: new Date("2026-01-01T00:00:00Z"), validUntil: new Date("2027-12-31T00:00:00Z") }],
  assignments: [
    { id: "place-1", startAt: new Date("2026-01-01T00:00:00Z"), endAt: null, location: { id: LOCATION_A, name: "Pasar Baru", status: "RESMI_AKTIF", isPublic: true } },
  ],
};

const teams: TeamRecord[] = [
  { id: "team-1", name: "Tim Alpha", isActive: true, maxActiveAssignments: 5, activeAssignmentCount: 2 },
  { id: "team-2", name: "Tim Beta", isActive: false, maxActiveAssignments: 3, activeAssignmentCount: 0 },
];

const masterStore: MasterStore = {
  ...notImplementedWrites,
  ...notImplementedHistory,
  async listCategories({ publicOnly = false } = {}) {
    return publicOnly ? categories.filter(row => row.isPublic) : categories;
  },
  async listLocations({ search, status, page, limit, publicOnly }) {
    const filtered = locations.filter(row =>
      (publicOnly
        // The public rule is intersected with any requested status, never replaced by it.
        ? row.status === "RESMI_AKTIF" && row.isPublic && (!status || status === "RESMI_AKTIF")
        : !status || row.status === status) &&
      (!search || row.name.toLowerCase().includes(search.toLowerCase()) || row.code.toLowerCase().includes(search.toLowerCase())),
    );
    return { rows: filtered.slice((page - 1) * limit, page * limit), total: filtered.length };
  },
  async findLocation(id) { return locations.find(row => row.id === id) ?? null; },
  async listAttendants({ code, name, kta, location, locationId, page, limit, publicOnly }) {
    const rows = [attendantSummary].filter(row =>
      (!publicOnly || row.isPublic) &&
      (!code || row.code.toLowerCase().includes(code.toLowerCase())) &&
      (!name || row.name.toLowerCase().includes(name.toLowerCase())) &&
      (!kta || (row.ktaNumber ?? "").toLowerCase().includes(kta.toLowerCase())) &&
      (!location || row.currentLocations.some(l => l.name.toLowerCase().includes(location.toLowerCase()))) &&
      (!locationId || row.currentLocations.some(l => l.id === locationId)),
    );
    return { rows: rows.slice((page - 1) * limit, page * limit), total: rows.length };
  },
  async findAttendant(id) { return id === ATTENDANT_A ? attendantDetail : null; },
  async findAttendantByCode(code) { return code === attendantDetail.code ? attendantDetail : null; },
  async listTeams() { return teams; },
};

const config = { secret: Buffer.alloc(32, 3), origin: "http://localhost:5173", secure: false };
const sessions = new Map<string, SessionRecord>();
const users = new Map<string, UserRecord>();
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

const authStore: AuthStore = {
  async getSession(id) { return sessions.get(id) ?? null; },
  async rotateSession() { return false; },
  async getPre() { return null; },
  async rotatePre() { return false; },
  async putPre() {},
  async findUser() { return null; },
  async getUser(id) { return users.get(id) ?? null; },
  async register() { return null; },
  async login() { return false; },
  async logoutSession() { return false; },
  async logoutPre() { return false; },
};

const app = express();
app.use("/api/v1", createMasterRouter({ authStore, authConfig: config, store: masterStore, rateStore: createMemoryRateStore() }));
app.use((_req, res) => res.status(404).json({ error: { code: "NOT_FOUND", message: "Endpoint belum tersedia" } }));
const server = createServer(app).listen(0);
after(() => server.close());

const url = (path: string) => {
  const address = server.address();
  assert(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}${path}`;
};
const get = (path: string, cookie?: string) =>
  fetch(url(path), { headers: cookie ? { cookie } : {} });

async function sessionCookie(role: "ADMIN" | "MASYARAKAT") {
  const userId = randomBytes(8).toString("hex");
  users.set(userId, { id: userId, name: "Pengguna", email: `${userId}@example.test`, role, passwordHash: "not-a-real-hash" });
  const jti = randomBytes(32).toString("hex");
  sessions.set(digest(jti), {
    jtiHash: digest(jti),
    userId,
    csrfTokenHash: null,
    expiresAt: new Date(Date.now() + 600_000),
    revokedAt: null,
  });
  const jwt = await new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setJti(jti)
    .setIssuer("jaga-parkir")
    .setAudience("jaga-parkir-api")
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(config.secret);
  return `jp_session=${jwt}`;
}

test("the public category dropdown only lists published categories", async () => {
  const response = await get("/api/v1/report-categories");
  assert.equal(response.status, 200);
  const body = await response.json();
  // cat-qa is active but unpublished, so it must not reach the public filter.
  assert.equal(body.data.length, 2);
  assert.equal(body.data[0].name, "Pungutan tidak resmi");
  assert.equal(body.data[1].isActive, false);
  assert.equal(JSON.stringify(body).includes("QA-Ode"), false);
});

test("anonymous parking location list returns only active, published rows in the public shape", async () => {
  const response = await get("/api/v1/parking-locations?page=1&limit=10");
  assert.equal(response.status, 200);
  const body = await response.json();
  // LP-002 is NONAKTIF and the QA fixture is unpublished, so only LP-001 remains.
  assert.equal(body.data.length, 1);
  assert.deepEqual(body.meta.pagination, { page: 1, limit: 10, total: 1, totalPages: 1 });
  assert.deepEqual(Object.keys(body.data[0]).sort(), [
    "code", "id", "latitude", "longitude", "name", "status",
  ]);
  assert.equal(body.data[0].id, LOCATION_A);
  assert.equal(JSON.stringify(body).includes("QA-Ode"), false);
});

test("anonymous parking location filters cannot widen the public rule", async () => {
  const searched = await (await get("/api/v1/parking-locations?search=stasiun")).json();
  assert.equal(searched.data.length, 0);

  const filtered = await (await get("/api/v1/parking-locations?status=RESMI_AKTIF")).json();
  assert.equal(filtered.data.length, 1);
  assert.equal(filtered.data[0].id, LOCATION_A);

  for (const status of ["NONAKTIF", "MENUNGGU_VERIFIKASI"]) {
    const bypass = await (await get(`/api/v1/parking-locations?status=${status}`)).json();
    assert.equal(bypass.data.length, 0, status);
    assert.equal(bypass.meta.pagination.total, 0, status);
  }

  const empty = await (await get("/api/v1/parking-locations?search=tidak-ada")).json();
  assert.equal(empty.data.length, 0);
  assert.equal(empty.meta.pagination.total, 0);
});

test("an admin session keeps the full parking location list", async () => {
  const admin = await sessionCookie("ADMIN");
  const body = await (await get("/api/v1/parking-locations?limit=10", admin)).json();
  assert.equal(body.data.length, 3);
  assert.deepEqual(Object.keys(body.data[0]).sort(), [
    "addressNote", "code", "id", "isPublic", "latitude", "longitude", "name", "sourceType", "status",
  ]);

  const inactive = await (await get("/api/v1/parking-locations?status=NONAKTIF", admin)).json();
  assert.equal(inactive.data.length, 1);
  assert.equal(inactive.data[0].code, "LP-002");
});

test("invalid list parameters are rejected instead of silently defaulted", async () => {
  const cases = [
    "/api/v1/parking-locations?page=0",
    "/api/v1/parking-locations?page=abc",
    "/api/v1/parking-locations?limit=101",
    "/api/v1/parking-locations?limit=0",
    "/api/v1/parking-locations?status=BUKAN_STATUS",
    "/api/v1/parking-locations?page=1&page=2",
    "/api/v1/attendants?page=-1",
    "/api/v1/attendants?limit=1000",
    "/api/v1/attendants?locationId=bukan-uuid",
    `/api/v1/attendants/${ATTENDANT_A}/verification?at=bukan-tanggal`,
    `/api/v1/attendants/${ATTENDANT_A}/verification?locationId=bukan-uuid`,
  ];
  for (const path of cases) {
    const response = await get(path);
    assert.equal(response.status, 400, path);
    assert.equal((await response.json()).error.code, "VALIDATION_ERROR", path);
  }
});

test("location detail returns the row, 404 for unknown, 400 for malformed ids", async () => {
  const found = await get(`/api/v1/parking-locations/${LOCATION_A}`);
  assert.equal(found.status, 200);
  const foundBody = await found.json();
  assert.equal(foundBody.data.code, "LP-001");
  assert.deepEqual(Object.keys(foundBody.data).sort(), [
    "code", "id", "latitude", "longitude", "name", "status",
  ]);

  // An inactive location is not a public record, so it is reported exactly like a missing one.
  const inactive = await get(`/api/v1/parking-locations/${LOCATION_B}`);
  assert.equal(inactive.status, 404);
  const unpublished = await get("/api/v1/parking-locations/44444444-4444-4444-8444-444444444444");
  assert.equal(unpublished.status, 404);

  const missing = await get(`/api/v1/parking-locations/${LOCATION_UNKNOWN}`);
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error.code, "NOT_FOUND");

  const malformed = await get("/api/v1/parking-locations/abc");
  assert.equal(malformed.status, 400);
});

test("public attendant list returns the whitelisted fields, including the KTA number and validity", async () => {
  const response = await get("/api/v1/attendants?page=1&limit=10");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(Object.keys(body.data[0]).sort(), [
    "cardStatus", "code", "currentLocations", "id", "isActive", "ktaNumber", "name", "sourceType", "validFrom", "validUntil",
  ]);
  assert.equal(body.data[0].cardStatus, "AKTIF");
  assert.equal(body.data[0].ktaNumber, "KTA-2026-0001");
  assert.equal(body.data[0].validFrom, "2026-01-01");
  assert.equal(body.data[0].validUntil, "2027-12-31");
  const serialized = JSON.stringify(body);
  for (const forbidden of ["passwordHash", "@example.test", "addressNote", "latitude", "phone", "email", "nik"]) {
    assert.equal(serialized.includes(forbidden), false, forbidden);
  }
});

test("attendant detail resolves by id and by public code", async () => {
  const found = await get(`/api/v1/attendants/${ATTENDANT_A}`);
  assert.equal(found.status, 200);
  const body = await found.json();
  assert.equal(body.data.code, "JK-001");
  assert.equal(body.data.cardStatus, "AKTIF");
  assert.equal(body.data.currentLocations.length, 1);
  assert.equal(body.data.ktaNumber, "KTA-2026-0001");
  assert.equal(body.data.validFrom, "2026-01-01");
  assert.equal(body.data.validUntil, "2027-12-31");

  const byCode = await get("/api/v1/attendants/code/JK-001");
  assert.equal(byCode.status, 200);
  assert.equal((await byCode.json()).data.id, ATTENDANT_A);

  // The public detail route passes the code into the id-shaped path, so that must work too.
  const codeInPath = await get("/api/v1/attendants/JK-001");
  assert.equal(codeInPath.status, 200);
  assert.equal((await codeInPath.json()).data.id, ATTENDANT_A);

  const missing = await get(`/api/v1/attendants/${ATTENDANT_UNKNOWN}`);
  assert.equal(missing.status, 404);
  const unknownCode = await get("/api/v1/attendants/code/JK-999");
  assert.equal(unknownCode.status, 404);
});

test("public attendant search matches name, code, KTA number, and location name", async () => {
  const byName = await (await get("/api/v1/attendants?name=jukir")).json();
  assert.equal(byName.data.length, 1);
  const byCodeQuery = await (await get("/api/v1/attendants?code=JK-00")).json();
  assert.equal(byCodeQuery.data.length, 1);
  const byKta = await (await get("/api/v1/attendants?kta=2026-0001")).json();
  assert.equal(byKta.data.length, 1);
  const byLocationName = await (await get("/api/v1/attendants?location=pasar")).json();
  assert.equal(byLocationName.data.length, 1);
  const noMatch = await (await get("/api/v1/attendants?kta=KTA-TIDAK-ADA")).json();
  assert.equal(noMatch.data.length, 0);
});

test("public attendant lookup is rate limited per IP", async () => {
  // A dedicated server with the production default limit (30/min) proves the 429 path.
  const limitedStore = createMemoryStore();
  const admitted = express();
  const rateStore = createMemoryRateStore();
  admitted.use("/api/v1", createMasterRouter({
    authStore,
    authConfig: config,
    store: limitedStore,
    rateStore,
  }));
  const limitedServer = createServer(admitted).listen(0);
  try {
    const address = limitedServer.address();
    assert(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}/api/v1/attendants`;
    let last = 0;
    for (let i = 0; i < 30; i += 1) last = (await fetch(base)).status;
    assert.equal(last, 200);
    const response = await fetch(base);
    assert.equal(response.status, 429);
    assert.equal((await response.json()).error.code, "RATE_LIMITED");
    assert.ok(Number(response.headers.get("retry-after")) > 0);
  } finally {
    limitedServer.close();
  }
});

test("teams require an admin session", async () => {
  assert.equal((await get("/api/v1/teams")).status, 401);

  const citizen = await sessionCookie("MASYARAKAT");
  const forbidden = await get("/api/v1/teams", citizen);
  assert.equal(forbidden.status, 403);
  assert.equal((await forbidden.json()).error.code, "FORBIDDEN");

  const admin = await sessionCookie("ADMIN");
  const allowed = await get("/api/v1/teams", admin);
  assert.equal(allowed.status, 200);
  const body = await allowed.json();
  assert.equal(body.data.length, 2);
  assert.deepEqual(Object.keys(body.data[0]).sort(), ["activeAssignmentCount", "id", "isActive", "maxActiveAssignments", "name"]);
  assert.equal(body.data[0].activeAssignmentCount, 2);
});

test("public master endpoints stay reachable without a session", async () => {
  for (const path of ["/api/v1/report-categories", "/api/v1/parking-locations", "/api/v1/attendants", `/api/v1/attendants/${ATTENDANT_A}`, `/api/v1/attendants/${ATTENDANT_A}/verification`]) {
    assert.equal((await get(path)).status, 200, path);
  }
});
