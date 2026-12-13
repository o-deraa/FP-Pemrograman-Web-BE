import assert from "node:assert/strict";
import { after, test } from "node:test";
import express from "express";
import { createServer } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import { createMasterRouter } from "../src/modules/master";
import { MasterConflict, MasterNotFound } from "../src/modules/master/errors";
import { FIELD_LIMITS } from "../src/modules/master/limits";
import { notImplementedHistory } from "./support/master-fakes";
import type {
  AttendantDetailRecord,
  AttendantPublicRecord,
  AttendantQuery,
  AttendantSummaryRecord,
  CategoryRecord,
  LocationQuery,
  LocationRecord,
  LocationSummaryRecord,
  MasterStore,
  TeamRecord,
} from "../src/modules/master/store";
import type { AuthStore, PreRecord, SessionRecord, UserRecord } from "../src/modules/auth/store";

// ------------------------------------------------------------------ fake data

type AuditRow = {
  actorId: string;
  entityType: string;
  entityId: string;
  action: string;
  before: unknown;
  after: unknown;
};

const categories = new Map<string, CategoryRecord>();
const locations = new Map<string, LocationRecord>();
const attendants = new Map<string, AttendantDetailRecord>();
const teams = new Map<string, TeamRecord>();
/** teamId -> number of AKTIF report-team assignments, as the reports module would report. */
const activeAssignments = new Map<string, number>();
const audits: AuditRow[] = [];

const audit = (row: AuditRow) => {
  audits.push(row);
};
const auditsFor = (entityId: string) => audits.filter(row => row.entityId === entityId);

const locationSummary = (row: LocationRecord): LocationSummaryRecord => ({
  id: row.id,
  name: row.name,
  status: row.status,
});

const toPublic = (row: AttendantDetailRecord): AttendantPublicRecord => {
  const now = new Date();
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    isActive: row.isActive,
    sourceType: row.sourceType,
    cardStatus: row.cards[0]?.status ?? null,
    currentLocations: row.assignments
      .filter(a => a.startAt <= now && (a.endAt === null || a.endAt > now))
      .map(a => a.location),
  };
};

const store: MasterStore = {
  ...notImplementedHistory,
  async listCategories({ publicOnly = false } = {}) {
    const rows = [...categories.values()];
    return publicOnly ? rows.filter(row => row.isPublic) : rows;
  },
  async listLocations({ search, status, page, limit }: LocationQuery) {
    const rows = [...locations.values()].filter(row =>
      (!status || row.status === status) &&
      (!search || row.name.toLowerCase().includes(search.toLowerCase())),
    );
    return { rows: rows.slice((page - 1) * limit, page * limit), total: rows.length };
  },
  async findLocation(id) { return locations.get(id) ?? null; },
  async listAttendants({ code, name, page, limit }: AttendantQuery) {
    const rows: AttendantSummaryRecord[] = [...attendants.values()]
      .filter(row =>
        (!code || row.code.toLowerCase().includes(code.toLowerCase())) &&
        (!name || row.name.toLowerCase().includes(name.toLowerCase())),
      )
      .map(row => ({ ...toPublic(row) }));
    return { rows: rows.slice((page - 1) * limit, page * limit), total: rows.length };
  },
  async findAttendant(id) { return attendants.get(id) ?? null; },
  async listTeams() { return [...teams.values()]; },

  async createCategory(input, actorId) {
    if ([...categories.values()].some(row => row.name === input.name)) {
      throw new MasterConflict("Nama kategori sudah digunakan.");
    }
    // Fail-closed: a newly created category starts unpublished, matching the DB default.
    const row: CategoryRecord = { id: randomUUID(), name: input.name, isActive: true, isPublic: false };
    categories.set(row.id, row);
    audit({ actorId, entityType: "ReportCategory", entityId: row.id, action: "CREATE", before: null, after: row });
    return row;
  },

  async updateCategory(id, input, actorId) {
    const before = categories.get(id);
    if (!before) throw new MasterNotFound("Kategori tidak ditemukan.");
    if (input.name !== undefined && [...categories.values()].some(row => row.id !== id && row.name === input.name)) {
      throw new MasterConflict("Nama kategori sudah digunakan.");
    }
    const after: CategoryRecord = {
      ...before,
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      ...(input.isPublic !== undefined ? { isPublic: input.isPublic } : {}),
    };
    categories.set(id, after);
    audit({ actorId, entityType: "ReportCategory", entityId: id, action: "UPDATE", before, after });
    return after;
  },

  async createLocation(input, actorId) {
    if ([...locations.values()].some(row => row.code === input.code)) {
      throw new MasterConflict("Kode lokasi sudah digunakan.");
    }
    const row: LocationRecord = {
      id: randomUUID(),
      code: input.code,
      name: input.name,
      status: input.status,
      sourceType: "SIMULASI",
      latitude: input.latitude,
      longitude: input.longitude,
      addressNote: null,
    };
    locations.set(row.id, row);
    audit({ actorId, entityType: "ParkingLocation", entityId: row.id, action: "CREATE", before: null, after: row });
    return row;
  },

  async updateLocation(id, input, actorId) {
    const before = locations.get(id);
    if (!before) throw new MasterNotFound("Lokasi tidak ditemukan.");
    const after: LocationRecord = {
      ...before,
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.addressNote !== undefined ? { addressNote: input.addressNote } : {}),
    };
    locations.set(id, after);
    audit({ actorId, entityType: "ParkingLocation", entityId: id, action: "UPDATE", before, after });
    return after;
  },

  async createAttendant(input, actorId) {
    if ([...attendants.values()].some(row => row.code === input.code)) {
      throw new MasterConflict("Kode jukir sudah digunakan.");
    }
    const row: AttendantDetailRecord = {
      id: randomUUID(),
      code: input.code,
      name: input.name,
      isActive: true,
      sourceType: "SIMULASI",
      cards: [],
      assignments: [],
    };
    attendants.set(row.id, row);
    const created = toPublic(row);
    audit({ actorId, entityType: "ParkingAttendant", entityId: row.id, action: "CREATE", before: null, after: created });
    return created;
  },

  async updateAttendant(id, input, actorId) {
    const before = attendants.get(id);
    if (!before) throw new MasterNotFound("Jukir tidak ditemukan.");
    const after: AttendantDetailRecord = {
      ...before,
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      // cards and assignments are carried over untouched: deactivation is not deletion
    };
    attendants.set(id, after);
    const publicBefore = toPublic(before);
    const publicAfter = toPublic(after);
    audit({ actorId, entityType: "ParkingAttendant", entityId: id, action: "UPDATE", before: publicBefore, after: publicAfter });
    return publicAfter;
  },

  async createTeam(input, actorId) {
    if ([...teams.values()].some(row => row.name === input.name)) {
      throw new MasterConflict("Nama tim sudah digunakan.");
    }
    const row: TeamRecord = {
      id: randomUUID(),
      name: input.name,
      isActive: true,
      maxActiveAssignments: input.maxActiveAssignments,
      activeAssignmentCount: 0,
    };
    teams.set(row.id, row);
    audit({ actorId, entityType: "Team", entityId: row.id, action: "CREATE", before: null, after: row });
    return row;
  },

  async updateTeam(id, input, actorId) {
    const before = teams.get(id);
    if (!before) throw new MasterNotFound("Tim tidak ditemukan.");
    if (input.maxActiveAssignments !== undefined) {
      const active = activeAssignments.get(id) ?? 0;
      if (input.maxActiveAssignments < active) {
        throw new MasterConflict(
          `Kapasitas tim tidak boleh lebih kecil dari jumlah penugasan aktif saat ini (${active}).`,
          "TEAM_AT_CAPACITY",
        );
      }
    }
    const after: TeamRecord = {
      ...before,
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      ...(input.maxActiveAssignments !== undefined ? { maxActiveAssignments: input.maxActiveAssignments } : {}),
      activeAssignmentCount: activeAssignments.get(id) ?? 0,
    };
    teams.set(id, after);
    audit({ actorId, entityType: "Team", entityId: id, action: "UPDATE", before, after });
    return after;
  },
};

// ------------------------------------------------------------------ fake auth

const config = { secret: Buffer.alloc(32, 11), origin: "http://localhost:5173", secure: false };
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

const sessions = new Map<string, SessionRecord>();
const users = new Map<string, UserRecord>();
const pre = new Map<string, PreRecord>();

const authStore: AuthStore = {
  async getSession(id) { return sessions.get(id) ?? null; },
  async rotateSession() { return false; },
  async getPre(id) { return pre.get(id) ?? null; },
  async rotatePre() { return false; },
  async putPre(id, tokenHash, expiresAt) { pre.set(id, { idHash: id, tokenHash, expiresAt }); },
  async findUser() { return null; },
  async getUser(id) { return users.get(id) ?? null; },
  async register() { return null; },
  async login() { return false; },
  async logoutSession() { return false; },
  async logoutPre() { return false; },
};

const app = express();
app.use(express.json({ limit: "100kb" }));
app.use("/api/v1", createMasterRouter({ authStore, authConfig: config, store }));
const server = createServer(app).listen(0);
after(() => server.close());

const url = (path: string) => {
  const address = server.address();
  assert(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}${path}`;
};

async function adminSession(role: "ADMIN" | "MASYARAKAT" = "ADMIN") {
  const userId = randomUUID();
  users.set(userId, {
    id: userId,
    name: role === "ADMIN" ? "Admin Uji" : "Warga Uji",
    email: `${userId}@example.test`,
    role,
    passwordHash: "not-a-real-hash",
  });
  const jti = randomBytes(32).toString("hex");
  const csrfToken = randomBytes(32).toString("hex");
  sessions.set(digest(jti), {
    jtiHash: digest(jti),
    userId,
    csrfTokenHash: digest(csrfToken),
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
  return { userId, cookie: `jp_session=${jwt}`, token: csrfToken };
}

/** A pre-auth challenge: enough to pass the CSRF check while carrying no session. */
function preAuthChallenge() {
  const id = randomBytes(32).toString("hex");
  const token = randomBytes(32).toString("hex");
  pre.set(digest(id), { idHash: digest(id), tokenHash: digest(token), expiresAt: new Date(Date.now() + 600_000) });
  return { cookie: `jp_csrf=${id}`, token };
}

type CallOptions = {
  cookie?: string;
  token?: string;
  body?: unknown;
  origin?: string | null;
};

async function call(method: string, path: string, options: CallOptions = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.cookie) headers.cookie = options.cookie;
  if (options.token) headers["x-csrf-token"] = options.token;
  if (options.origin !== null) headers.origin = options.origin ?? config.origin;
  const response = await fetch(url(path), {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  let body: any = null;
  try { body = await response.json(); } catch { body = null; }
  return { status: response.status, body };
}

// --------------------------------------------------------------------- tests

test("admin creates a category and exactly one audit row is written", async () => {
  const admin = await adminSession();
  const before = audits.length;

  const created = await call("POST", "/api/v1/report-categories", {
    cookie: admin.cookie,
    token: admin.token,
    body: { name: "Pungutan tidak resmi" },
  });

  assert.equal(created.status, 201);
  assert.equal(created.body.data.name, "Pungutan tidak resmi");
  assert.equal(created.body.data.isActive, true);
  assert.deepEqual(Object.keys(created.body.data).sort(), ["id", "isActive", "isPublic", "name"]);
  assert.equal(created.body.data.isPublic, false, "a new category starts unpublished");

  assert.equal(audits.length, before + 1);
  const row = audits.at(-1)!;
  assert.equal(row.action, "CREATE");
  assert.equal(row.entityType, "ReportCategory");
  assert.equal(row.actorId, admin.userId);
  assert.equal(row.before, null);
});

test("duplicate category name returns 409 and writes no audit row", async () => {
  const admin = await adminSession();
  const first = await call("POST", "/api/v1/report-categories", {
    cookie: admin.cookie, token: admin.token, body: { name: "Kategori Unik" },
  });
  assert.equal(first.status, 201);

  const before = audits.length;
  const duplicate = await call("POST", "/api/v1/report-categories", {
    cookie: admin.cookie, token: admin.token, body: { name: "Kategori Unik" },
  });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.code, "CONFLICT");
  assert.equal(audits.length, before, "a rejected write must not be audited");
});

test("category update renames and deactivates without deleting the row", async () => {
  const admin = await adminSession();
  const created = await call("POST", "/api/v1/report-categories", {
    cookie: admin.cookie, token: admin.token, body: { name: "Kategori Awal" },
  });
  const id = created.body.data.id;

  const renamed = await call("PATCH", `/api/v1/report-categories/${id}`, {
    cookie: admin.cookie, token: admin.token, body: { name: "Kategori Baru" },
  });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.data.name, "Kategori Baru");

  const disabled = await call("PATCH", `/api/v1/report-categories/${id}`, {
    cookie: admin.cookie, token: admin.token, body: { isActive: false },
  });
  assert.equal(disabled.status, 200);
  assert.equal(disabled.body.data.isActive, false);

  assert.ok(categories.has(id), "soft-disable must keep the row");
  const rows = auditsFor(id);
  assert.equal(rows.length, 3, "create plus two updates");
  assert.deepEqual((rows[1].before as CategoryRecord).name, "Kategori Awal");
  assert.deepEqual((rows[1].after as CategoryRecord).name, "Kategori Baru");
});

test("unknown fields are rejected so actorId cannot be spoofed", async () => {
  const admin = await adminSession();
  const before = audits.length;

  for (const body of [
    { name: "Sah", actorId: randomUUID() },
    { name: "Sah", role: "ADMIN" },
    { name: "Sah", sourceType: "SIMULASI" },
  ]) {
    const response = await call("POST", "/api/v1/report-categories", {
      cookie: admin.cookie, token: admin.token, body,
    });
    assert.equal(response.status, 422, JSON.stringify(body));
    assert.equal(response.body.error.code, "VALIDATION_ERROR");
  }
  assert.equal(audits.length, before);
});

test("CSRF is checked before the session, and a missing token is rejected", async () => {
  const admin = await adminSession();

  const noToken = await call("POST", "/api/v1/report-categories", {
    cookie: admin.cookie, body: { name: "Tanpa CSRF" },
  });
  assert.equal(noToken.status, 403);
  assert.equal(noToken.body.error.code, "CSRF_INVALID");

  const wrongToken = await call("POST", "/api/v1/report-categories", {
    cookie: admin.cookie, token: randomBytes(32).toString("hex"), body: { name: "CSRF Salah" },
  });
  assert.equal(wrongToken.status, 403);
  assert.equal(wrongToken.body.error.code, "CSRF_INVALID");

  const crossOrigin = await call("POST", "/api/v1/report-categories", {
    cookie: admin.cookie, token: admin.token, origin: "http://evil.example", body: { name: "Cross" },
  });
  assert.equal(crossOrigin.status, 403);
  assert.equal(crossOrigin.body.error.code, "CSRF_INVALID");
});

test("a valid CSRF challenge without a session returns 401", async () => {
  const challenge = preAuthChallenge();
  const response = await call("POST", "/api/v1/report-categories", {
    cookie: challenge.cookie, token: challenge.token, body: { name: "Tanpa Sesi" },
  });
  assert.equal(response.status, 401);
  assert.equal(response.body.error.code, "UNAUTHENTICATED");
});

test("a MASYARAKAT session is forbidden from every mutation", async () => {
  const citizen = await adminSession("MASYARAKAT");
  const requests: Array<[string, string, unknown]> = [
    ["POST", "/api/v1/report-categories", { name: "X" }],
    ["PATCH", `/api/v1/report-categories/${randomUUID()}`, { isActive: false }],
    ["POST", "/api/v1/parking-locations", { code: "X", name: "X", latitude: 0, longitude: 0, status: "RESMI_AKTIF" }],
    ["PATCH", `/api/v1/parking-locations/${randomUUID()}`, { name: "X" }],
    ["POST", "/api/v1/attendants", { code: "X", name: "XX" }],
    ["PATCH", `/api/v1/attendants/${randomUUID()}`, { isActive: false }],
    ["POST", "/api/v1/teams", { name: "X", maxActiveAssignments: 1 }],
    ["PATCH", `/api/v1/teams/${randomUUID()}`, { isActive: false }],
  ];
  for (const [method, path, body] of requests) {
    const response = await call(method, path, { cookie: citizen.cookie, token: citizen.token, body });
    assert.equal(response.status, 403, `${method} ${path}`);
    assert.equal(response.body.error.code, "FORBIDDEN", `${method} ${path}`);
  }
});

test("malformed id is 400 and an unknown id is 404", async () => {
  const admin = await adminSession();

  const malformed = await call("PATCH", "/api/v1/report-categories/bukan-uuid", {
    cookie: admin.cookie, token: admin.token, body: { name: "X" },
  });
  assert.equal(malformed.status, 400);
  assert.equal(malformed.body.error.code, "VALIDATION_ERROR");

  const missing = await call("PATCH", `/api/v1/report-categories/${randomUUID()}`, {
    cookie: admin.cookie, token: admin.token, body: { name: "X" },
  });
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, "NOT_FOUND");
});

test("an empty PATCH body is rejected with 422", async () => {
  const admin = await adminSession();
  const created = await call("POST", "/api/v1/report-categories", {
    cookie: admin.cookie, token: admin.token, body: { name: "Kategori Kosong" },
  });

  const empty = await call("PATCH", `/api/v1/report-categories/${created.body.data.id}`, {
    cookie: admin.cookie, token: admin.token, body: {},
  });
  assert.equal(empty.status, 422);
  assert.match(empty.body.error.message, /Minimal satu field/);
});

test("location create validates coordinates and code uniqueness", async () => {
  const admin = await adminSession();

  const created = await call("POST", "/api/v1/parking-locations", {
    cookie: admin.cookie, token: admin.token,
    body: { code: "LOC-UJI-1", name: "Lokasi Uji", latitude: -6.2, longitude: 106.8166, status: "RESMI_AKTIF" },
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.data.code, "LOC-UJI-1");
  assert.equal(typeof created.body.data.latitude, "number");
  assert.equal(created.body.data.sourceType, "SIMULASI");

  const duplicate = await call("POST", "/api/v1/parking-locations", {
    cookie: admin.cookie, token: admin.token,
    body: { code: "LOC-UJI-1", name: "Lokasi Lain", latitude: 0, longitude: 0, status: "RESMI_AKTIF" },
  });
  assert.equal(duplicate.status, 409);

  const invalid = [
    { code: "L2", name: "N", latitude: 91, longitude: 0, status: "RESMI_AKTIF" },
    { code: "L3", name: "N", latitude: 0, longitude: 181, status: "RESMI_AKTIF" },
    { code: "L4", name: "N", latitude: -6.12345678, longitude: 0, status: "RESMI_AKTIF" },
    { code: "L5", name: "N", latitude: "0", longitude: 0, status: "RESMI_AKTIF" },
    { code: "L6", name: "N", latitude: 0, longitude: 0, status: "BUKAN_STATUS" },
    { code: "", name: "N", latitude: 0, longitude: 0, status: "RESMI_AKTIF" },
  ];
  for (const body of invalid) {
    const response = await call("POST", "/api/v1/parking-locations", {
      cookie: admin.cookie, token: admin.token, body,
    });
    assert.equal(response.status, 422, JSON.stringify(body));
  }
});

test("location deactivation keeps the row and clears addressNote with null", async () => {
  const admin = await adminSession();
  const created = await call("POST", "/api/v1/parking-locations", {
    cookie: admin.cookie, token: admin.token,
    body: { code: "LOC-UJI-2", name: "Lokasi Dua", latitude: -6.1, longitude: 106.9, status: "RESMI_AKTIF" },
  });
  const id = created.body.data.id;

  const noted = await call("PATCH", `/api/v1/parking-locations/${id}`, {
    cookie: admin.cookie, token: admin.token, body: { addressNote: "Dekat pintu timur" },
  });
  assert.equal(noted.status, 200);
  assert.equal(noted.body.data.addressNote, "Dekat pintu timur");

  const cleared = await call("PATCH", `/api/v1/parking-locations/${id}`, {
    cookie: admin.cookie, token: admin.token, body: { addressNote: null },
  });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.data.addressNote, null);

  const disabled = await call("PATCH", `/api/v1/parking-locations/${id}`, {
    cookie: admin.cookie, token: admin.token, body: { status: "NONAKTIF" },
  });
  assert.equal(disabled.status, 200);
  assert.equal(disabled.body.data.status, "NONAKTIF");
  assert.ok(locations.has(id), "deactivation must not delete the location");
});

test("attendant deactivation preserves cards and placements", async () => {
  const admin = await adminSession();
  const created = await call("POST", "/api/v1/attendants", {
    cookie: admin.cookie, token: admin.token, body: { code: "JK-UJI-1", name: "Jukir Uji" },
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.data.cardStatus, null);
  assert.deepEqual(created.body.data.currentLocations, []);

  // History that must survive deactivation.
  const id = created.body.data.id;
  const record = attendants.get(id)!;
  record.cards.push({
    cardNumber: "KTA-UJI-0001",
    status: "AKTIF",
    validFrom: new Date("2026-01-01T00:00:00Z"),
    validUntil: new Date("2027-12-31T00:00:00Z"),
  });
  record.assignments.push({
    id: randomUUID(),
    startAt: new Date("2026-01-01T00:00:00Z"),
    endAt: null,
    location: { id: randomUUID(), name: "Lokasi Riwayat", status: "RESMI_AKTIF" },
  });

  const disabled = await call("PATCH", `/api/v1/attendants/${id}`, {
    cookie: admin.cookie, token: admin.token, body: { isActive: false },
  });
  assert.equal(disabled.status, 200);
  assert.equal(disabled.body.data.isActive, false);
  assert.equal(disabled.body.data.cardStatus, "AKTIF", "card status is still reported");
  assert.equal(disabled.body.data.currentLocations.length, 1, "placement history is still reported");

  const stored = attendants.get(id)!;
  assert.equal(stored.cards.length, 1, "deactivation must not delete cards");
  assert.equal(stored.assignments.length, 1, "deactivation must not delete placements");

  const serialized = JSON.stringify(disabled.body);
  assert.equal(serialized.includes("KTA-UJI-0001"), false, "public response must not expose the full card number");
});

test("attendant name shorter than two characters is rejected", async () => {
  const admin = await adminSession();
  const response = await call("POST", "/api/v1/attendants", {
    cookie: admin.cookie, token: admin.token, body: { code: "JK-UJI-2", name: "A" },
  });
  assert.equal(response.status, 422);
});

test("team capacity cannot drop below the number of active assignments", async () => {
  const admin = await adminSession();
  const created = await call("POST", "/api/v1/teams", {
    cookie: admin.cookie, token: admin.token, body: { name: "Tim Uji", maxActiveAssignments: 5 },
  });
  assert.equal(created.status, 201);
  const id = created.body.data.id;

  activeAssignments.set(id, 3);

  const tooSmall = await call("PATCH", `/api/v1/teams/${id}`, {
    cookie: admin.cookie, token: admin.token, body: { maxActiveAssignments: 2 },
  });
  assert.equal(tooSmall.status, 409);
  assert.equal(tooSmall.body.error.code, "TEAM_AT_CAPACITY");

  const exact = await call("PATCH", `/api/v1/teams/${id}`, {
    cookie: admin.cookie, token: admin.token, body: { maxActiveAssignments: 3 },
  });
  assert.equal(exact.status, 200, "capacity equal to active assignments is allowed");
  assert.equal(exact.body.data.maxActiveAssignments, 3);
});

test("team create and update validate the capacity integer bounds", async () => {
  const admin = await adminSession();
  for (const value of [0, -1, 1.5, "3", null]) {
    const response = await call("POST", "/api/v1/teams", {
      cookie: admin.cookie, token: admin.token, body: { name: `Tim ${String(value)}`, maxActiveAssignments: value },
    });
    assert.equal(response.status, 422, `maxActiveAssignments=${String(value)}`);
  }

  const created = await call("POST", "/api/v1/teams", {
    cookie: admin.cookie, token: admin.token, body: { name: "Tim Batas", maxActiveAssignments: 2_147_483_648 },
  });
  assert.equal(created.status, 422, "above int4 must be rejected rather than truncated");

  const duplicate = await call("POST", "/api/v1/teams", {
    cookie: admin.cookie, token: admin.token, body: { name: "Tim Uji", maxActiveAssignments: 2 },
  });
  assert.equal(duplicate.status, 409);
});

test("audit records the authenticated admin, not any client-supplied value", async () => {
  const admin = await adminSession();
  const created = await call("POST", "/api/v1/teams", {
    cookie: admin.cookie, token: admin.token, body: { name: "Tim Audit", maxActiveAssignments: 3 },
  });
  assert.equal(created.status, 201);
  const row = audits.at(-1)!;
  assert.equal(row.actorId, admin.userId);
  assert.notEqual(row.actorId, "client-supplied");
});

test("every successful mutation writes exactly one audit row and failures write none", async () => {
  const admin = await adminSession();

  const cases: Array<[string, string, unknown]> = [
    ["POST", "/api/v1/report-categories", { name: "Kategori Audit" }],
    ["POST", "/api/v1/parking-locations", { code: "LOC-AUDIT", name: "Lokasi Audit", latitude: -6.3, longitude: 106.7, status: "MENUNGGU_VERIFIKASI" }],
    ["POST", "/api/v1/attendants", { code: "JK-AUDIT", name: "Jukir Audit" }],
    ["POST", "/api/v1/teams", { name: "Tim Audit Dua", maxActiveAssignments: 4 }],
  ];
  for (const [method, path, body] of cases) {
    const before = audits.length;
    const response = await call(method, path, { cookie: admin.cookie, token: admin.token, body });
    assert.equal(response.status, 201, `${method} ${path}`);
    assert.equal(audits.length, before + 1, `${method} ${path} must write exactly one audit row`);
  }

  const failing: Array<[string, string, unknown]> = [
    ["POST", "/api/v1/report-categories", { name: "Kategori Audit" }],
    ["POST", "/api/v1/attendants", { code: "JK-AUDIT", name: "Jukir Audit" }],
    ["PATCH", `/api/v1/teams/${randomUUID()}`, { name: "Tidak Ada" }],
    ["POST", "/api/v1/teams", { name: "Tim Gagal", maxActiveAssignments: 0 }],
  ];
  for (const [method, path, body] of failing) {
    const before = audits.length;
    await call(method, path, { cookie: admin.cookie, token: admin.token, body });
    assert.equal(audits.length, before, `${method} ${path} must not write an audit row`);
  }
});

// ------------------------------------------------------- maximum length rules

const fill = (length: number, prefix: string) => prefix.padEnd(length, "x");

test("the documented field limits are the values that were agreed", () => {
  assert.equal(FIELD_LIMITS.categoryName.max, 120);
  assert.equal(FIELD_LIMITS.locationName.max, 120);
  assert.equal(FIELD_LIMITS.locationCode.max, 64);
  assert.equal(FIELD_LIMITS.locationAddressNote.max, 500);
  assert.equal(FIELD_LIMITS.attendantName.max, 120);
  assert.equal(FIELD_LIMITS.attendantCode.max, 64);
  assert.equal(FIELD_LIMITS.teamName.max, 120);
  // minimums must be unchanged by the hardening
  assert.equal(FIELD_LIMITS.categoryName.min, 1);
  assert.equal(FIELD_LIMITS.locationCode.min, 1);
  assert.equal(FIELD_LIMITS.attendantName.min, 2);
  assert.equal(FIELD_LIMITS.locationAddressNote.min, 0);
});

test("category name accepts the maximum length and rejects one character more", async () => {
  const admin = await adminSession();

  const atLimit = await call("POST", "/api/v1/report-categories", {
    cookie: admin.cookie, token: admin.token, body: { name: fill(120, "Kategori ") },
  });
  assert.equal(atLimit.status, 201, "exactly 120 characters must be accepted");
  assert.equal(atLimit.body.data.name.length, 120);

  const before = audits.length;
  const overLimit = await call("POST", "/api/v1/report-categories", {
    cookie: admin.cookie, token: admin.token, body: { name: fill(121, "Kategori ") },
  });
  assert.equal(overLimit.status, 422);
  assert.equal(overLimit.body.error.code, "VALIDATION_ERROR");
  assert.match(overLimit.body.error.message, /maksimal 120 karakter/);
  assert.equal(audits.length, before, "rejected input must not be audited");
});

test("category PATCH also enforces the maximum length", async () => {
  const admin = await adminSession();
  const created = await call("POST", "/api/v1/report-categories", {
    cookie: admin.cookie, token: admin.token, body: { name: "Kategori Patch" },
  });

  const ok = await call("PATCH", `/api/v1/report-categories/${created.body.data.id}`, {
    cookie: admin.cookie, token: admin.token, body: { name: fill(120, "Ganti ") },
  });
  assert.equal(ok.status, 200);

  const tooLong = await call("PATCH", `/api/v1/report-categories/${created.body.data.id}`, {
    cookie: admin.cookie, token: admin.token, body: { name: fill(121, "Ganti ") },
  });
  assert.equal(tooLong.status, 422);
});

test("parking location code and name enforce their limits on create", async () => {
  const admin = await adminSession();

  const okCode = await call("POST", "/api/v1/parking-locations", {
    cookie: admin.cookie, token: admin.token,
    body: { code: fill(64, "LC-"), name: "Lokasi Batas", latitude: 0, longitude: 0, status: "RESMI_AKTIF" },
  });
  assert.equal(okCode.status, 201, "64-character code must be accepted");

  const longCode = await call("POST", "/api/v1/parking-locations", {
    cookie: admin.cookie, token: admin.token,
    body: { code: fill(65, "LC-"), name: "Lokasi Batas", latitude: 0, longitude: 0, status: "RESMI_AKTIF" },
  });
  assert.equal(longCode.status, 422);
  assert.match(longCode.body.error.message, /maksimal 64 karakter/);

  const okName = await call("POST", "/api/v1/parking-locations", {
    cookie: admin.cookie, token: admin.token,
    body: { code: "LOC-BATAS-NAME", name: fill(120, "Lokasi "), latitude: 0, longitude: 0, status: "RESMI_AKTIF" },
  });
  assert.equal(okName.status, 201, "120-character name must be accepted");

  const longName = await call("POST", "/api/v1/parking-locations", {
    cookie: admin.cookie, token: admin.token,
    body: { code: "LOC-BATAS-NAME-2", name: fill(121, "Lokasi "), latitude: 0, longitude: 0, status: "RESMI_AKTIF" },
  });
  assert.equal(longName.status, 422);
  assert.match(longName.body.error.message, /maksimal 120 karakter/);
});

test("parking location addressNote accepts 500 and rejects 501", async () => {
  const admin = await adminSession();
  const created = await call("POST", "/api/v1/parking-locations", {
    cookie: admin.cookie, token: admin.token,
    body: { code: "LOC-NOTE", name: "Lokasi Catatan", latitude: 0, longitude: 0, status: "RESMI_AKTIF" },
  });
  const id = created.body.data.id;

  const atLimit = await call("PATCH", `/api/v1/parking-locations/${id}`, {
    cookie: admin.cookie, token: admin.token, body: { addressNote: fill(500, "Catatan ") },
  });
  assert.equal(atLimit.status, 200, "exactly 500 characters must be accepted");
  assert.equal(atLimit.body.data.addressNote.length, 500);

  const overLimit = await call("PATCH", `/api/v1/parking-locations/${id}`, {
    cookie: admin.cookie, token: admin.token, body: { addressNote: fill(501, "Catatan ") },
  });
  assert.equal(overLimit.status, 422);
  assert.match(overLimit.body.error.message, /maksimal 500 karakter/);
});

test("attendant code and name enforce their limits", async () => {
  const admin = await adminSession();

  const ok = await call("POST", "/api/v1/attendants", {
    cookie: admin.cookie, token: admin.token, body: { code: fill(64, "JK-"), name: fill(120, "Jukir ") },
  });
  assert.equal(ok.status, 201, "64-character code and 120-character name must be accepted");

  const longCode = await call("POST", "/api/v1/attendants", {
    cookie: admin.cookie, token: admin.token, body: { code: fill(65, "JK-"), name: "Jukir Batas" },
  });
  assert.equal(longCode.status, 422);
  assert.match(longCode.body.error.message, /maksimal 64 karakter/);

  const longName = await call("POST", "/api/v1/attendants", {
    cookie: admin.cookie, token: admin.token, body: { code: "JK-BATAS-NAME", name: fill(121, "Jukir ") },
  });
  assert.equal(longName.status, 422);
  assert.match(longName.body.error.message, /maksimal 120 karakter/);
});

test("team name enforces its limit on both create and patch", async () => {
  const admin = await adminSession();

  const created = await call("POST", "/api/v1/teams", {
    cookie: admin.cookie, token: admin.token, body: { name: fill(120, "Tim "), maxActiveAssignments: 2 },
  });
  assert.equal(created.status, 201, "120-character team name must be accepted");

  const longCreate = await call("POST", "/api/v1/teams", {
    cookie: admin.cookie, token: admin.token, body: { name: fill(121, "Tim "), maxActiveAssignments: 2 },
  });
  assert.equal(longCreate.status, 422);

  const longPatch = await call("PATCH", `/api/v1/teams/${created.body.data.id}`, {
    cookie: admin.cookie, token: admin.token, body: { name: fill(121, "Ganti ") },
  });
  assert.equal(longPatch.status, 422);
  assert.match(longPatch.body.error.message, /maksimal 120 karakter/);
});

test("length is measured after trimming, and nothing reaches the store when over the limit", async () => {
  const admin = await adminSession();

  // 120 characters plus surrounding whitespace trims to exactly 120 and must pass.
  const padded = await call("POST", "/api/v1/report-categories", {
    cookie: admin.cookie, token: admin.token, body: { name: `   ${fill(120, "Trim ")}   ` },
  });
  assert.equal(padded.status, 201);
  assert.equal(padded.body.data.name.length, 120);

  const before = audits.length;
  const categoriesBefore = categories.size;
  await call("POST", "/api/v1/report-categories", {
    cookie: admin.cookie, token: admin.token, body: { name: fill(121, "Tidak ") },
  });
  assert.equal(audits.length, before, "validation must run before the store is touched");
  assert.equal(categories.size, categoriesBefore);
});
