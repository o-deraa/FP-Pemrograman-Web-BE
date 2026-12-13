import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import argon2 from "argon2";
import express from "express";
import type { RateBucket, RateLimitStore } from "../src/modules/auth/rate-limit";
import { createAuthRouter, type AuthConfig } from "../src/modules/auth/routes";
import type { AuthStore, PreAuthRecord, SessionRecord, UserRecord } from "../src/modules/auth/store";
import { createReportsRouter } from "../src/modules/reports";
import { MemoryReportsStore } from "../src/modules/reports/store";
import { validateReportsPostgresEnv } from "./reports-postgres.test";

class MemoryAuthStore implements AuthStore {
  users = new Map<string, UserRecord>();
  pre = new Map<string, PreAuthRecord>();
  sessions = new Map<string, SessionRecord>();

  async findUser(email: string) {
    return Array.from(this.users.values()).find((u) => u.email === email) ?? null;
  }
  async getUser(id: string) {
    return this.users.get(id) ?? null;
  }
  async getPre(idHash: string) {
    return this.pre.get(idHash) ?? null;
  }
  async putPre(idHash: string, tokenHash: string, expiresAt: Date) {
    this.pre.set(idHash, { idHash, tokenHash, expiresAt });
  }
  async rotatePre(idHash: string, tokenHash: string, expiresAt: Date, now: Date) {
    const cur = this.pre.get(idHash);
    if (!cur || cur.expiresAt <= now) return false;
    this.pre.set(idHash, { idHash, tokenHash, expiresAt });
    return true;
  }
  async getSession(jtiHash: string) {
    return this.sessions.get(jtiHash) ?? null;
  }
  async rotateSession(jtiHash: string, csrfTokenHash: string, now: Date) {
    const s = this.sessions.get(jtiHash);
    if (!s || s.revokedAt || s.expiresAt <= now) return false;
    s.csrfTokenHash = csrfTokenHash;
    return true;
  }
  async register() {
    return null;
  }
  async login(
    preIdHash: string,
    _csrfHash: string,
    _now: Date,
    session: { jtiHash: string; userId: string; expiresAt: Date },
  ) {
    this.pre.delete(preIdHash);
    this.sessions.set(session.jtiHash, {
      jtiHash: session.jtiHash,
      userId: session.userId,
      csrfTokenHash: null,
      expiresAt: session.expiresAt,
      revokedAt: null,
    });
    return true;
  }
  async logoutSession(jtiHash: string) {
    const s = this.sessions.get(jtiHash);
    if (s) s.revokedAt = new Date();
    return true;
  }
  async logoutPre(preIdHash: string) {
    this.pre.delete(preIdHash);
    return true;
  }
}

class MemoryRateLimitStore implements RateLimitStore {
  private readonly buckets = new Map<string, RateBucket>();

  async withAccountLock<T>(_key: string, action: () => Promise<T>): Promise<T> {
    return action();
  }

  async read(key: string, now: Date): Promise<RateBucket | null> {
    const existing = this.buckets.get(key);
    if (!existing || existing.expiresAt <= now) {
      this.buckets.delete(key);
      return null;
    }
    return existing;
  }

  async increment(key: string, now: Date, windowMs: number): Promise<RateBucket> {
    const existing = await this.read(key, now);
    if (existing) {
      existing.count += 1;
      return existing;
    }
    const created: RateBucket = {
      count: 1,
      expiresAt: new Date(now.getTime() + windowMs),
    };
    this.buckets.set(key, created);
    return created;
  }
}

async function loginCookie(baseUrl: string, email: string): Promise<string> {
  const csrfRes = await fetch(`${baseUrl}/auth/csrf`);
  assert.equal(csrfRes.status, 200, `GET /auth/csrf gagal (status ${csrfRes.status})`);

  const csrfCookies = csrfRes.headers.getSetCookie();
  const preCookieHeader = csrfCookies.find((c) => c.startsWith("jp_csrf="));
  assert.ok(preCookieHeader, "Cookie jp_csrf tidak ditemukan pada respons /auth/csrf");
  const preCookie = preCookieHeader.split(";")[0];

  const csrfJson = (await csrfRes.json()) as { data?: { csrfToken?: string } };
  const csrfToken = csrfJson.data?.csrfToken;
  assert.ok(typeof csrfToken === "string" && csrfToken.length > 0, "csrfToken tidak valid");

  const loginRes = await fetch(`${baseUrl}/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "http://localhost:5173",
      Cookie: preCookie,
      "X-CSRF-Token": csrfToken,
    },
    body: JSON.stringify({ email, password: "Password123!" }),
  });
  assert.equal(loginRes.status, 200, `Login gagal untuk ${email} (status ${loginRes.status})`);

  const sessionSetCookie = loginRes.headers
    .getSetCookie()
    .find((c) => c.startsWith("jp_session="));
  assert.ok(sessionSetCookie, `Cookie jp_session tidak ditemukan untuk ${email}`);
  return sessionSetCookie.split(";")[0];
}

async function setupServer() {
  const authStore = new MemoryAuthStore();
  const rateStore = new MemoryRateLimitStore();
  const reportsStore = new MemoryReportsStore();
  const authConfig: AuthConfig = {
    secret: randomBytes(32),
    origin: "http://localhost:5173",
    secure: false,
  };

  const catId = randomUUID();
  const locId = randomUUID();
  const teamId = randomUUID();
  reportsStore.categories.set(catId, { id: catId, name: "Pungli Parkir", isActive: true });
  reportsStore.locations.set(locId, { id: locId, name: "Jl. Keputih Tegal" });
  reportsStore.teams.set(teamId, {
    id: teamId,
    name: "Tim Timur A",
    isActive: true,
    maxActiveAssignments: 1,
  });

  const passwordHash = await argon2.hash("Password123!");
  const citizen: UserRecord = {
    id: randomUUID(),
    name: "Warga Satu",
    email: "warga@example.com",
    passwordHash,
    role: "MASYARAKAT",
  };
  const admin: UserRecord = {
    id: randomUUID(),
    name: "Admin Satu",
    email: "admin@example.com",
    passwordHash,
    role: "ADMIN",
  };
  authStore.users.set(citizen.id, citizen);
  authStore.users.set(admin.id, admin);

  const app = express();
  app.use(express.json());
  app.use("/api/v1/auth", createAuthRouter(authStore, authConfig, rateStore));
  app.use(
    "/api/v1",
    createReportsRouter({
      authStore,
      authConfig,
      store: reportsStore,
      signUrl: async (key) => `https://signed.example.test/${encodeURIComponent(key)}`,
    }),
  );

  const server = app.listen(0);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}/api/v1`;

  return { server, baseUrl, authStore, authConfig, reportsStore, catId, locId, teamId, citizen, admin };
}

test("public DTO hides coordinates until verified and publishLocation is approved", async () => {
  const { server, baseUrl, reportsStore, catId, locId, citizen, admin } = await setupServer();
  try {
    const report = await reportsStore.createReport({
      reporterId: citizen.id,
      categoryId: catId,
      parkingLocationId: locId,
      title: "Tarif parkir melebihi ketentuan resmi",
      description: "Diminta Rp10.000 untuk motor tanpa karcis resmi di depan minimarket.",
      occurredAt: new Date("2026-12-08T08:00:00Z"),
      latitude: -7.2912345,
      longitude: 112.7987654,
      locationSource: "MANUAL",
      locationConfirmed: true,
      evidence: [{ storageKey: "private/ev-1.jpg", mimeType: "image/jpeg", sizeBytes: 50000 }],
    });

    // DIAJUKAN is not a public record: an anonymous caller must not learn it exists.
    const initialRes = await fetch(`${baseUrl}/reports/${report.id}`);
    assert.equal(initialRes.status, 404);
    assert.equal(JSON.stringify(await initialRes.json()).includes("minimarket"), false);

    await reportsStore.reviewReport(report.id, admin.id, "Mulai pemeriksaan");
    await reportsStore.decideReport(report.id, admin.id, {
      decision: "TERIMA",
      publishLocation: false,
    });

    // Verified but not published is still private.
    const verifiedUnpublishedRes = await fetch(`${baseUrl}/reports/${report.id}`);
    assert.equal(verifiedUnpublishedRes.status, 404);

    await reportsStore.updatePublication(report.id, admin.id, {
      publishLocation: true,
      publicDescription: "Dugaan pungutan tidak sesuai tarif resmi.",
      reason: "Titik lokasi telah dikonfirmasi.",
    });

    const publishedRes = await fetch(`${baseUrl}/reports/${report.id}`);
    assert.equal(publishedRes.status, 200);
    const publishedJson = (await publishedRes.json()) as {
      data: {
        location?: { latitude: number; longitude: number };
        publicDescription?: string;
        parkingLocationId?: string;
        parkingLocationName?: string;
        reporterId?: unknown;
        evidence?: unknown;
        description?: unknown;
      };
    };
    // The published position comes from the canonical parking location record.
    assert.deepEqual(publishedJson.data.location, {
      latitude: -7.2912345,
      longitude: 112.7987654,
    });
    assert.equal(publishedJson.data.parkingLocationId, locId);
    assert.equal(publishedJson.data.parkingLocationName, "Jl. Keputih Tegal");
    assert.equal(publishedJson.data.publicDescription, "Dugaan pungutan tidak sesuai tarif resmi.");
    assert.equal(publishedJson.data.reporterId, undefined);
    assert.equal(publishedJson.data.evidence, undefined);
    assert.equal(publishedJson.data.description, undefined);
  } finally {
    server.close();
  }
});

test("state machine enforces transitions, duplicate canonical checks, and team capacity", async () => {
  const { server, reportsStore, catId, locId, teamId, citizen, admin } = await setupServer();
  try {
    const r1 = await reportsStore.createReport({
      reporterId: citizen.id,
      categoryId: catId,
      parkingLocationId: locId,
      title: "Laporan kanonis pertama",
      description: "Deskripsi lengkap minimal dua puluh karakter untuk laporan pertama.",
      occurredAt: new Date("2026-12-08T08:00:00Z"),
      latitude: -7.29,
      longitude: 112.79,
      locationSource: "DEVICE_GPS",
      locationConfirmed: true,
      evidence: [{ storageKey: "private/ev-a.jpg", mimeType: "image/jpeg", sizeBytes: 40000 }],
    });

    await assert.rejects(
      () => reportsStore.decideReport(r1.id, admin.id, { decision: "TERIMA", publishLocation: true }),
      /DITINJAU/,
    );

    await reportsStore.reviewReport(r1.id, admin.id);
    await reportsStore.decideReport(r1.id, admin.id, { decision: "TERIMA", publishLocation: true });

    const r2 = await reportsStore.createReport({
      reporterId: citizen.id,
      categoryId: catId,
      parkingLocationId: locId,
      title: "Laporan kedua untuk kapasitas tim",
      description: "Deskripsi lengkap minimal dua puluh karakter untuk laporan kedua.",
      occurredAt: new Date("2026-12-08T08:15:00Z"),
      latitude: -7.29,
      longitude: 112.79,
      locationSource: "DEVICE_GPS",
      locationConfirmed: true,
      evidence: [{ storageKey: "private/ev-b.jpg", mimeType: "image/jpeg", sizeBytes: 40000 }],
    });
    await reportsStore.reviewReport(r2.id, admin.id);
    await reportsStore.decideReport(r2.id, admin.id, { decision: "TERIMA", publishLocation: false });

    await reportsStore.assignTeams(r1.id, admin.id, {
      teamIds: [teamId],
      note: "Tim Timur A segera cek lokasi",
    });

    await assert.rejects(
      () => reportsStore.assignTeams(r2.id, admin.id, { teamIds: [teamId], note: "Penugasan kedua" }),
      /kapasitas/,
    );

    const r3 = await reportsStore.createReport({
      reporterId: citizen.id,
      categoryId: catId,
      parkingLocationId: locId,
      title: "Laporan duplikat ketiga",
      description: "Deskripsi lengkap minimal dua puluh karakter untuk laporan duplikat.",
      occurredAt: new Date("2026-12-08T08:30:00Z"),
      latitude: -7.29,
      longitude: 112.79,
      locationSource: "MANUAL",
      locationConfirmed: true,
      evidence: [{ storageKey: "private/ev-c.jpg", mimeType: "image/jpeg", sizeBytes: 40000 }],
    });
    await reportsStore.reviewReport(r3.id, admin.id);

    await assert.rejects(
      () =>
        reportsStore.decideReport(r3.id, admin.id, {
          decision: "TOLAK",
          rejectionReason: "DUPLIKAT",
          duplicateOfReportId: r3.id,
        }),
      /dirinya sendiri/,
    );

    const rejectedDup = await reportsStore.decideReport(r3.id, admin.id, {
      decision: "TOLAK",
      rejectionReason: "DUPLIKAT",
      duplicateOfReportId: r1.id,
    });
    assert.equal(rejectedDup.status, "DITOLAK");
    assert.equal(rejectedDup.duplicateOfReportId, r1.id);
  } finally {
    server.close();
  }
});

test("multipart POST /reports rejects request without CSRF token", async () => {
  const { server, baseUrl, catId } = await setupServer();
  try {
    const emptyForm = new FormData();
    emptyForm.append("title", "Laporan tanpa lampiran foto");
    emptyForm.append("description", "Deskripsi laporan minimal dua puluh karakter lengkap.");
    emptyForm.append("categoryId", catId);
    emptyForm.append("occurredAt", "2026-12-08T08:00:00Z");
    emptyForm.append("latitude", "-7.291");
    emptyForm.append("longitude", "112.798");
    emptyForm.append("locationSource", "MANUAL");
    emptyForm.append("locationConfirmed", "true");

    const noCsrfRes = await fetch(`${baseUrl}/reports`, {
      method: "POST",
      headers: { Origin: "http://localhost:5173" },
      body: emptyForm,
    });
    assert.equal(noCsrfRes.status, 403);
  } finally {
    server.close();
  }
});

test("publication toggle hides exact coordinates on revoke without changing status", async () => {
  const { server, baseUrl, reportsStore, catId, locId, citizen, admin } = await setupServer();
  try {
    const r = await reportsStore.createReport({
      reporterId: citizen.id,
      categoryId: catId,
      parkingLocationId: locId,
      title: "Parkir liar menutupi akses trotoar",
      description: "Kendaraan diparkir berlapis di atas jalur pejalan kaki.",
      occurredAt: new Date("2026-12-08T09:00:00Z"),
      latitude: -7.285,
      longitude: 112.795,
      locationSource: "MANUAL",
      locationConfirmed: true,
      evidence: [{ storageKey: "private/ev-pub.jpg", mimeType: "image/jpeg", sizeBytes: 40000 }],
    });

    await reportsStore.reviewReport(r.id, admin.id);
    await reportsStore.decideReport(r.id, admin.id, {
      decision: "TERIMA",
      publishLocation: true,
      publicDescription: "Dugaan pelanggaran parkir di trotoar.",
    });

    const revoked = await reportsStore.updatePublication(r.id, admin.id, {
      publishLocation: false,
      publicDescription: null,
      reason: "Menunggu verifikasi ulang titik koordinat.",
    });
    assert.equal(revoked.status, "TERVERIFIKASI");
    assert.equal(revoked.publishLocation, false);

    // Revoking publication removes the report from public view entirely.
    const pubRes = await fetch(`${baseUrl}/reports/${r.id}`);
    assert.equal(pubRes.status, 404);
    assert.equal(JSON.stringify(await pubRes.json()).includes("trotoar"), false);
  } finally {
    server.close();
  }
});

test("GET /reports supports multi-status CSV and rejects empty, duplicate, or invalid tokens", async () => {
  const { server, baseUrl, reportsStore, catId, citizen, admin } = await setupServer();
  try {
    const r1 = await reportsStore.createReport({
      reporterId: citizen.id,
      categoryId: catId,
      title: "Laporan status diajukan",
      description: "Deskripsi lengkap minimal dua puluh karakter untuk laporan pertama.",
      occurredAt: new Date("2026-12-08T07:00:00Z"),
      latitude: -7.291,
      longitude: 112.798,
      locationSource: "MANUAL",
      locationConfirmed: true,
      evidence: [{ storageKey: "private/s1.jpg", mimeType: "image/jpeg", sizeBytes: 1024 }],
    });
    const r2 = await reportsStore.createReport({
      reporterId: citizen.id,
      categoryId: catId,
      title: "Laporan status ditinjau",
      description: "Deskripsi lengkap minimal dua puluh karakter untuk laporan kedua.",
      occurredAt: new Date("2026-12-08T08:00:00Z"),
      latitude: -7.292,
      longitude: 112.799,
      locationSource: "MANUAL",
      locationConfirmed: true,
      evidence: [{ storageKey: "private/s2.jpg", mimeType: "image/jpeg", sizeBytes: 1024 }],
    });
    await reportsStore.reviewReport(r2.id, admin.id);

    // The query is parsed as before, but an anonymous caller only sees published statuses.
    // Internal statuses in the CSV are simply filtered out instead of being served.
    const csvRes = await fetch(`${baseUrl}/reports?status=DIAJUKAN,DITINJAU`);
    assert.equal(csvRes.status, 200);
    const csvJson = (await csvRes.json()) as { data: Array<{ id: string }>; meta: { pagination: { total: number } } };
    assert.equal(csvJson.meta.pagination.total, 0);
    assert.deepEqual(csvJson.data, []);

    // The same CSV is still served in full to an administrator.
    const adminCsvCookie = await loginCookie(baseUrl, admin.email);
    const adminCsvRes = await fetch(`${baseUrl}/reports?status=DIAJUKAN,DITINJAU`, { headers: { Cookie: adminCsvCookie } });
    assert.equal(adminCsvRes.status, 200);
    const adminCsv = (await adminCsvRes.json()) as { data: Array<{ id: string }>; meta: { pagination: { total: number } } };
    assert.equal(adminCsv.meta.pagination.total, 2);
    assert.deepEqual(new Set(adminCsv.data.map((item) => item.id)), new Set([r1.id, r2.id]));

    for (const invalidQuery of [
      "status=",
      "status=DIAJUKAN,,DITINJAU",
      "status=DIAJUKAN,DIAJUKAN",
      "status=TIDAK_ADA",
    ]) {
      const badRes = await fetch(`${baseUrl}/reports?${invalidQuery}`);
      assert.equal(badRes.status, 400, `Query ${invalidQuery} harus menghasilkan 400`);
    }
  } finally {
    server.close();
  }
});

test("Public and Admin Map APIs enforce status rules, bbox validation, pagination, and exact DTO fields", async () => {
  const { server, baseUrl, reportsStore, catId, locId, citizen, admin } = await setupServer();
  try {
    const adminCookie = await loginCookie(baseUrl, admin.email);
    const teamId = "44444444-4444-4444-8444-444444444444";
    reportsStore.teams.set(teamId, {
      id: teamId,
      name: "Tim Penertiban Pusat",
      isActive: true,
      maxActiveAssignments: 5,
    });

    const unapproved = await reportsStore.createReport({
      reporterId: citizen.id,
      categoryId: catId,
      parkingLocationId: locId,
      title: "Laporan masih diajukan belum publik",
      description: "Deskripsi lengkap minimal dua puluh karakter untuk laporan belum publik.",
      occurredAt: new Date("2026-12-08T06:00:00Z"),
      latitude: -7.285,
      longitude: 112.795,
      locationSource: "MANUAL",
      locationConfirmed: true,
      evidence: [{ storageKey: "private/m1.jpg", mimeType: "image/jpeg", sizeBytes: 1024 }],
    });

    const published = await reportsStore.createReport({
      reporterId: citizen.id,
      categoryId: catId,
      parkingLocationId: locId,
      title: "Laporan terverifikasi siap peta publik",
      description: "Deskripsi lengkap minimal dua puluh karakter untuk laporan peta publik.",
      occurredAt: new Date("2026-12-08T07:00:00Z"),
      latitude: -7.286,
      longitude: 112.796,
      locationSource: "MANUAL",
      locationConfirmed: true,
      evidence: [{ storageKey: "private/m2.jpg", mimeType: "image/jpeg", sizeBytes: 1024 }],
    });
    await reportsStore.reviewReport(published.id, admin.id);
    await reportsStore.decideReport(published.id, admin.id, {
      decision: "TERIMA",
      publishLocation: true,
      publicDescription: "Dugaan parkir liar di badan jalan.",
    });
    await reportsStore.assignTeams(published.id, admin.id, {
      teamIds: [teamId],
      note: "Tindak lanjuti segera",
    });

    const completed = await reportsStore.createReport({
      reporterId: citizen.id,
      categoryId: catId,
      parkingLocationId: locId,
      title: "Laporan historis selesai",
      description: "Deskripsi lengkap minimal dua puluh karakter untuk laporan selesai.",
      occurredAt: new Date("2026-12-08T05:00:00Z"),
      latitude: -7.287,
      longitude: 112.797,
      locationSource: "MANUAL",
      locationConfirmed: true,
      evidence: [{ storageKey: "private/m3.jpg", mimeType: "image/jpeg", sizeBytes: 1024 }],
    });
    await reportsStore.reviewReport(completed.id, admin.id);
    await reportsStore.decideReport(completed.id, admin.id, {
      decision: "TERIMA",
      publishLocation: true,
    });
    await reportsStore.assignTeams(completed.id, admin.id, { teamIds: [teamId], note: "Assign" });
    await reportsStore.startEnforcement(completed.id, admin.id);
    await reportsStore.resolveReport(completed.id, admin.id, {
      summary: "Penertiban telah dilaksanakan di lokasi.",
      evidenceStorageKey: "private/m3-resolve.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 2048,
    });

    const pubDefaultRes = await fetch(`${baseUrl}/map/reports`);
    assert.equal(pubDefaultRes.status, 200);
    const pubDefault = (await pubDefaultRes.json()) as {
      data: Array<Record<string, unknown>>;
      meta: { pagination: { total: number; limit: number } };
    };
    assert.equal(pubDefault.meta.pagination.limit, 200);
    assert.equal(pubDefault.meta.pagination.total, 1);
    assert.equal(pubDefault.data[0].id, published.id);
    assert.deepEqual(Object.keys(pubDefault.data[0]).sort(), [
      "categoryId",
      "id",
      "location",
      "occurredAt",
      "parkingLocationId",
      "parkingLocationName",
      "publicCode",
      "publicationLabel",
      "status",
      "title",
    ]);

    const pubHistoryRes = await fetch(`${baseUrl}/map/reports?status=TERVERIFIKASI,DITUGASKAN,SELESAI`);
    assert.equal(pubHistoryRes.status, 200);
    const pubHistory = (await pubHistoryRes.json()) as { meta: { pagination: { total: number } } };
    assert.equal(pubHistory.meta.pagination.total, 2);

    assert.equal((await fetch(`${baseUrl}/map/reports?status=DIAJUKAN`)).status, 400);
    assert.equal((await fetch(`${baseUrl}/map/reports?minLat=-7.3&maxLat=-7.2`)).status, 400);
    assert.equal(
      (await fetch(`${baseUrl}/map/reports?minLat=-7.2&minLng=112.7&maxLat=-7.3&maxLng=112.8`)).status,
      400,
    );
    assert.equal((await fetch(`${baseUrl}/map/reports?limit=501`)).status, 400);

    assert.equal((await fetch(`${baseUrl}/map/reports/admin`)).status, 401);

    const adminDefaultRes = await fetch(`${baseUrl}/map/reports/admin`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(adminDefaultRes.status, 200);
    const adminDefault = (await adminDefaultRes.json()) as {
      data: Array<Record<string, unknown>>;
      meta: { pagination: { total: number } };
    };
    assert.equal(adminDefault.meta.pagination.total, 2);
    const assignedMarker = adminDefault.data.find((m) => m.id === published.id)!;
    assert.equal(assignedMarker.teamId, teamId);
    assert.equal(assignedMarker.locationId, locId);
    assert.deepEqual(Object.keys(assignedMarker).sort(), [
      "categoryId",
      "createdAt",
      "id",
      "location",
      "locationApproved",
      "locationId",
      "occurredAt",
      "publicCode",
      "publishLocation",
      "status",
      "teamId",
      "title",
    ]);

    // The ADMIN list view carries the three admin-only fields; public and owner views do not.
    const adminListRes = await fetch(`${baseUrl}/reports?limit=100`, { headers: { Cookie: adminCookie } });
    assert.equal(adminListRes.status, 200);
    const adminList = (await adminListRes.json()) as { data: Array<Record<string, unknown>> };
    const adminRow = adminList.data.find((row) => row.id === published.id)!;
    assert.equal(adminRow.view, "ADMIN");
    assert.equal(adminRow.parkingLocationId, locId);
    assert.equal(adminRow.teamId, teamId);
    assert.equal(adminRow.publishLocation, true);
    assert.equal("description" in adminRow, false, "daftar admin tidak boleh membawa uraian asli");

    const publicListRes = await fetch(`${baseUrl}/reports?limit=100`);
    assert.equal(publicListRes.status, 200);
    const publicList = (await publicListRes.json()) as { data: Array<Record<string, unknown>> };
    const publicRow = publicList.data.find((row) => row.id === published.id)!;
    assert.equal(publicRow.view, "PUBLIC");
    // The public row names the canonical location but keeps every admin/private field out.
    assert.equal(publicRow.parkingLocationId, locId);
    assert.equal(publicRow.parkingLocationName, "Jl. Keputih Tegal");
    for (const field of ["teamId", "publishLocation", "description"]) {
      assert.equal(field in publicRow, false, `${field} tidak boleh muncul di daftar publik`);
    }

    const ownerCookie = await loginCookie(baseUrl, citizen.email);
    const ownerListRes = await fetch(`${baseUrl}/reports?mine=true&limit=100`, { headers: { Cookie: ownerCookie } });
    assert.equal(ownerListRes.status, 200);
    const ownerList = (await ownerListRes.json()) as { data: Array<Record<string, unknown>> };
    assert.equal(ownerList.data[0].view, "OWNER");
    assert.equal("teamId" in ownerList.data[0], false, "pelapor tidak boleh melihat tim yang ditugaskan");

    assert.equal(
      (await fetch(`${baseUrl}/map/reports/admin?status=SELESAI`, { headers: { Cookie: adminCookie } })).status,
      400,
    );

    const adminAllRes = await fetch(`${baseUrl}/map/reports/admin?includeHistory=true`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(adminAllRes.status, 200);
    const adminAll = (await adminAllRes.json()) as { meta: { pagination: { total: number } } };
    assert.equal(adminAll.meta.pagination.total, 3);
    assert.ok(unapproved.id);
  } finally {
    server.close();
  }
});

test("Authorized evidence signed URLs are returned to owner and admin, never to public", async () => {
  const { server, baseUrl, reportsStore, catId, citizen, admin } = await setupServer();
  try {
    const citizenCookie = await loginCookie(baseUrl, citizen.email);
    const adminCookie = await loginCookie(baseUrl, admin.email);

    const report = await reportsStore.createReport({
      reporterId: citizen.id,
      categoryId: catId,
      title: "Bukti foto pelanggaran parkir",
      description: "Deskripsi lengkap minimal dua puluh karakter untuk pengujian signed URL.",
      occurredAt: new Date("2026-12-08T10:00:00Z"),
      latitude: -7.291,
      longitude: 112.798,
      locationSource: "MANUAL",
      locationConfirmed: true,
      evidence: [{ storageKey: "private/secret-key.jpg", mimeType: "image/jpeg", sizeBytes: 2048 }],
    });

    const pubRes = await fetch(`${baseUrl}/reports/${report.id}`);
    // The report is still DIAJUKAN, so an anonymous caller gets 404 and no evidence key.
    assert.equal(pubRes.status, 404);
    assert.equal(JSON.stringify(await pubRes.json()).includes("secret-key.jpg"), false);

    const ownerRes = await fetch(`${baseUrl}/reports/${report.id}`, {
      headers: { Cookie: citizenCookie },
    });
    const ownerJson = (await ownerRes.json()) as { data: { evidence: Array<Record<string, unknown>> } };
    assert.equal(ownerJson.data.evidence.length, 1);
    assert.equal(typeof ownerJson.data.evidence[0].url, "string");
    assert.equal(ownerJson.data.evidence[0].storageKey, undefined);

    const adminRes = await fetch(`${baseUrl}/reports/${report.id}`, {
      headers: { Cookie: adminCookie },
    });
    const adminJson = (await adminRes.json()) as { data: { evidence: Array<Record<string, unknown>> } };
    assert.equal(adminJson.data.evidence.length, 1);
    assert.equal(typeof adminJson.data.evidence[0].url, "string");
    assert.equal(adminJson.data.evidence[0].storageKey, undefined);
  } finally {
    server.close();
  }
});

test("Dashboard stats repeatLocationCount stays consistent with repeat-locations", async () => {
  const { server, baseUrl, reportsStore, catId, locId, citizen, admin } = await setupServer();
  try {
    const adminCookie = await loginCookie(baseUrl, admin.email);

    for (let i = 0; i < 2; i++) {
      await reportsStore.createReport({
        reporterId: citizen.id,
        categoryId: catId,
        parkingLocationId: locId,
        title: `Kejadian berulang ke-${i + 1} di titik sama`,
        description: "Deskripsi lengkap minimal dua puluh karakter untuk kejadian berulang.",
        occurredAt: new Date(),
        latitude: -7.285,
        longitude: 112.795,
        locationSource: "MANUAL",
        locationConfirmed: true,
        evidence: [{ storageKey: `private/rep-${i}.jpg`, mimeType: "image/jpeg", sizeBytes: 1024 }],
      });
    }

    const statsRes = await fetch(`${baseUrl}/dashboard/stats`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(statsRes.status, 200);
    const statsJson = (await statsRes.json()) as { data: { repeatLocationCount: number } };
    assert.equal(statsJson.data.repeatLocationCount, 1);

    const repeatRes = await fetch(`${baseUrl}/dashboard/repeat-locations`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(repeatRes.status, 200);
    const repeatJson = (await repeatRes.json()) as { data: Array<{ locationId: string; reportCount: number }> };
    assert.equal(repeatJson.data.length, 1);
    assert.equal(repeatJson.data[0].locationId, locId);
    assert.equal(repeatJson.data[0].reportCount, 2);
  } finally {
    server.close();
  }
});

async function loginWithCsrf(baseUrl: string, email: string): Promise<{ cookie: string; csrfToken: string }> {
  const csrfRes = await fetch(`${baseUrl}/auth/csrf`);
  assert.equal(csrfRes.status, 200);
  const preCookie = csrfRes.headers.getSetCookie().find((c) => c.startsWith("jp_csrf="))!.split(";")[0];
  const csrfJson = (await csrfRes.json()) as { data: { csrfToken: string } };

  const loginRes = await fetch(`${baseUrl}/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "http://localhost:5173",
      Cookie: preCookie,
      "X-CSRF-Token": csrfJson.data.csrfToken,
    },
    body: JSON.stringify({ email, password: "Password123!" }),
  });
  assert.equal(loginRes.status, 200);
  const sessionCookie = loginRes.headers.getSetCookie().find((c) => c.startsWith("jp_session="))!.split(";")[0];

  const sessionCsrfRes = await fetch(`${baseUrl}/auth/csrf`, {
    headers: { Cookie: sessionCookie },
  });
  assert.equal(sessionCsrfRes.status, 200);
  const sessionCsrfJson = (await sessionCsrfRes.json()) as { data: { csrfToken: string } };

  return { cookie: sessionCookie, csrfToken: sessionCsrfJson.data.csrfToken };
}

test("POST /reports/:id/decision returns 409 INVALID_CANONICAL_REPORT for invalid duplicate references", async () => {
  const { server, baseUrl, reportsStore, catId, citizen, admin } = await setupServer();
  try {
    const session = await loginWithCsrf(baseUrl, admin.email);

    const pendingReport = await reportsStore.createReport({
      reporterId: citizen.id,
      categoryId: catId,
      title: "Laporan masih diajukan non-kanonis",
      description: "Deskripsi lengkap minimal dua puluh karakter untuk laporan diajukan.",
      occurredAt: new Date("2026-12-08T08:00:00Z"),
      latitude: -7.291,
      longitude: 112.798,
      locationSource: "MANUAL",
      locationConfirmed: true,
      evidence: [{ storageKey: "private/can-1.jpg", mimeType: "image/jpeg", sizeBytes: 1024 }],
    });

    const targetReport = await reportsStore.createReport({
      reporterId: citizen.id,
      categoryId: catId,
      title: "Laporan yang akan ditolak duplikat",
      description: "Deskripsi lengkap minimal dua puluh karakter untuk laporan target.",
      occurredAt: new Date("2026-12-08T08:10:00Z"),
      latitude: -7.291,
      longitude: 112.798,
      locationSource: "MANUAL",
      locationConfirmed: true,
      evidence: [{ storageKey: "private/can-2.jpg", mimeType: "image/jpeg", sizeBytes: 1024 }],
    });
    await reportsStore.reviewReport(targetReport.id, admin.id);

    const selfRefRes = await fetch(`${baseUrl}/reports/${targetReport.id}/decision`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: session.cookie,
        "X-CSRF-Token": session.csrfToken,
      },
      body: JSON.stringify({
        decision: "TOLAK",
        rejectionReason: "DUPLIKAT",
        duplicateOfReportId: targetReport.id,
      }),
    });
    assert.equal(selfRefRes.status, 409);
    const selfRefJson = (await selfRefRes.json()) as { error: { code: string } };
    assert.equal(selfRefJson.error.code, "INVALID_CANONICAL_REPORT");

    const nonCanonicalRes = await fetch(`${baseUrl}/reports/${targetReport.id}/decision`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: session.cookie,
        "X-CSRF-Token": session.csrfToken,
      },
      body: JSON.stringify({
        decision: "TOLAK",
        rejectionReason: "DUPLIKAT",
        duplicateOfReportId: pendingReport.id,
      }),
    });
    assert.equal(nonCanonicalRes.status, 409);
    const nonCanonicalJson = (await nonCanonicalRes.json()) as { error: { code: string } };
    assert.equal(nonCanonicalJson.error.code, "INVALID_CANONICAL_REPORT");
  } finally {
    server.close();
  }
});

test("POST /reports/:id/assign returns 409 ASSIGNMENT_CONFLICT on duplicate assignment and preserves TEAM_CAPACITY_EXCEEDED", async () => {
  const { server, baseUrl, reportsStore, catId, teamId, citizen, admin } = await setupServer();
  try {
    const session = await loginWithCsrf(baseUrl, admin.email);
    const secondTeamId = randomUUID();
    reportsStore.teams.set(secondTeamId, {
      id: secondTeamId,
      name: "Tim Timur B",
      isActive: true,
      maxActiveAssignments: 2,
    });

    const r1 = await reportsStore.createReport({
      reporterId: citizen.id,
      categoryId: catId,
      title: "Laporan terverifikasi pertama untuk penugasan",
      description: "Deskripsi lengkap minimal dua puluh karakter untuk penugasan pertama.",
      occurredAt: new Date("2026-12-08T08:00:00Z"),
      latitude: -7.291,
      longitude: 112.798,
      locationSource: "MANUAL",
      locationConfirmed: true,
      evidence: [{ storageKey: "private/asg-1.jpg", mimeType: "image/jpeg", sizeBytes: 1024 }],
    });
    await reportsStore.reviewReport(r1.id, admin.id);
    await reportsStore.decideReport(r1.id, admin.id, { decision: "TERIMA", publishLocation: true });

    const r2 = await reportsStore.createReport({
      reporterId: citizen.id,
      categoryId: catId,
      title: "Laporan terverifikasi kedua untuk uji kapasitas",
      description: "Deskripsi lengkap minimal dua puluh karakter untuk penugasan kedua.",
      occurredAt: new Date("2026-12-08T08:05:00Z"),
      latitude: -7.292,
      longitude: 112.799,
      locationSource: "MANUAL",
      locationConfirmed: true,
      evidence: [{ storageKey: "private/asg-2.jpg", mimeType: "image/jpeg", sizeBytes: 1024 }],
    });
    await reportsStore.reviewReport(r2.id, admin.id);
    await reportsStore.decideReport(r2.id, admin.id, { decision: "TERIMA", publishLocation: true });

    const firstAssignRes = await fetch(`${baseUrl}/reports/${r1.id}/assign`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: session.cookie,
        "X-CSRF-Token": session.csrfToken,
      },
      body: JSON.stringify({ teamIds: [teamId], note: "Penugasan awal" }),
    });
    assert.equal(firstAssignRes.status, 200);

    const conflictAssignRes = await fetch(`${baseUrl}/reports/${r1.id}/assign`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: session.cookie,
        "X-CSRF-Token": session.csrfToken,
      },
      body: JSON.stringify({ teamIds: [secondTeamId], note: "Penugasan ulang" }),
    });
    assert.equal(conflictAssignRes.status, 409);
    const conflictJson = (await conflictAssignRes.json()) as { error: { code: string } };
    assert.equal(conflictJson.error.code, "ASSIGNMENT_CONFLICT");

    const capacityRes = await fetch(`${baseUrl}/reports/${r2.id}/assign`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
        Cookie: session.cookie,
        "X-CSRF-Token": session.csrfToken,
      },
      body: JSON.stringify({ teamIds: [teamId], note: "Melebihi kapasitas" }),
    });
    assert.equal(capacityRes.status, 409);
    const capacityJson = (await capacityRes.json()) as { error: { code: string } };
    assert.equal(capacityJson.error.code, "TEAM_CAPACITY_EXCEEDED");
  } finally {
    server.close();
  }
});

test("reports PostgreSQL test guard fails closed on partial, pooler, or mismatched database configuration", () => {
  assert.deepEqual(validateReportsPostgresEnv({}), { enabled: false });

  assert.throws(
    () =>
      validateReportsPostgresEnv({
        REPORTS_TEST_DATABASE_URL: "postgresql://user:pass@ep-test.ap-southeast-1.aws.neon.tech/neondb_test",
      }),
    /incomplete/,
  );

  assert.throws(
    () =>
      validateReportsPostgresEnv({
        REPORTS_TEST_DATABASE_URL: "postgresql://user:pass@ep-test-pooler.ap-southeast-1.aws.neon.tech/neondb_test",
        REPORTS_TEST_BRANCH_ID: "br-test-123",
        REPORTS_ALLOW_DB_WRITES: "1",
        DATABASE_URL: "postgresql://user:pass@ep-test.ap-southeast-1.aws.neon.tech/neondb_test",
      }),
    /pooler/,
  );

  assert.throws(
    () =>
      validateReportsPostgresEnv({
        REPORTS_TEST_DATABASE_URL: "postgresql://user:pass@ep-test.ap-southeast-1.aws.neon.tech/neondb_test",
        REPORTS_TEST_BRANCH_ID: "br-test-123",
        REPORTS_ALLOW_DB_WRITES: "1",
        DATABASE_URL: "postgresql://user:pass@ep-prod.ap-southeast-1.aws.neon.tech/neondb_prod",
      }),
    /mismatch/,
  );
});

test("anonymous report list only returns published reports, never internal statuses or QA fixtures", async () => {
  const { server, baseUrl, reportsStore, catId, locId, citizen, admin } = await setupServer();
  try {
    const draft = async (title: string) =>
      reportsStore.createReport({
        reporterId: citizen.id,
        categoryId: catId,
        parkingLocationId: locId,
        title,
        description: "Deskripsi lengkap minimal dua puluh karakter untuk pengujian daftar publik.",
        occurredAt: new Date("2026-12-09T08:00:00Z"),
        latitude: -7.29,
        longitude: 112.79,
        locationSource: "MANUAL",
        locationConfirmed: true,
        evidence: [{ storageKey: `private/${title}.jpg`, mimeType: "image/jpeg", sizeBytes: 2048 }],
      });

    const published = await draft("Laporan tayang");
    await reportsStore.reviewReport(published.id, admin.id);
    await reportsStore.decideReport(published.id, admin.id, { decision: "TERIMA", publishLocation: true });

    // Verified but unpublished, mimicking a QA fixture that must stay hidden.
    const qaFixture = await draft("QA-Ode publikasi");
    await reportsStore.reviewReport(qaFixture.id, admin.id);
    await reportsStore.decideReport(qaFixture.id, admin.id, { decision: "TERIMA", publishLocation: false });

    // DIAJUKAN, DITINJAU, and DITOLAK must never appear.
    const submitted = await draft("Masih diajukan");
    const reviewed = await draft("Sedang ditinjau");
    await reportsStore.reviewReport(reviewed.id, admin.id);
    const rejected = await draft("Sudah ditolak");
    await reportsStore.reviewReport(rejected.id, admin.id);
    await reportsStore.decideReport(rejected.id, admin.id, { decision: "TOLAK", rejectionReason: "BUKTI_TIDAK_MEMADAI" });

    const response = await fetch(`${baseUrl}/reports?limit=50`);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { data: Array<Record<string, unknown>>; meta: { pagination: { total: number } } };
    assert.equal(body.meta.pagination.total, 1);
    assert.deepEqual(body.data.map((row) => row.id), [published.id]);

    const statuses = new Set(body.data.map((row) => row.status));
    for (const hidden of ["DIAJUKAN", "DITINJAU", "DITOLAK"]) {
      assert.equal(statuses.has(hidden), false, hidden);
    }
    const serialized = JSON.stringify(body);
    assert.equal(serialized.includes("QA-Ode"), false);
    assert.equal(serialized.includes(submitted.id), false);
    assert.equal(serialized.includes(reviewed.id), false);
    assert.equal(serialized.includes(rejected.id), false);

    // A status filter cannot widen the public rule.
    const bypass = await (await fetch(`${baseUrl}/reports?status=DIAJUKAN,DITINJAU,DITOLAK`)).json() as { meta: { pagination: { total: number } } };
    assert.equal(bypass.meta.pagination.total, 0);
  } finally {
    server.close();
  }
});

test("public map markers use the canonical parking location coordinates", async () => {
  const { server, baseUrl, reportsStore, catId, locId, citizen, admin } = await setupServer();
  try {
    // The location sits somewhere the reporter's own fix does not.
    reportsStore.locations.set(locId, {
      id: locId,
      name: "Jl. Keputih Tegal",
      latitude: -7.3,
      longitude: 112.8,
      status: "RESMI_AKTIF",
      isPublic: true,
    });

    const report = await reportsStore.createReport({
      reporterId: citizen.id,
      categoryId: catId,
      parkingLocationId: locId,
      title: "Marka parkir liar di badan jalan",
      description: "Deskripsi lengkap minimal dua puluh karakter untuk pengujian koordinat kanonis.",
      occurredAt: new Date("2026-12-10T08:00:00Z"),
      latitude: -7.2912345,
      longitude: 112.7987654,
      locationSource: "DEVICE_GPS",
      locationConfirmed: true,
      evidence: [{ storageKey: "private/ev-canon.jpg", mimeType: "image/jpeg", sizeBytes: 2048 }],
    });
    await reportsStore.reviewReport(report.id, admin.id);
    await reportsStore.decideReport(report.id, admin.id, { decision: "TERIMA", publishLocation: true });

    const response = await fetch(`${baseUrl}/map/reports`);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { data: Array<Record<string, unknown>> };
    assert.equal(body.data.length, 1);
    const marker = body.data[0];
    assert.deepEqual(marker.location, { latitude: -7.3, longitude: 112.8 });
    assert.equal(marker.parkingLocationId, locId);
    assert.equal(marker.parkingLocationName, "Jl. Keputih Tegal");
  } finally {
    server.close();
  }
});

test("public report payloads carry no reporter identity, private coordinates, or evidence", async () => {
  const { server, baseUrl, reportsStore, catId, locId, citizen, admin } = await setupServer();
  try {
    const report = await reportsStore.createReport({
      reporterId: citizen.id,
      categoryId: catId,
      parkingLocationId: locId,
      title: "Pungutan liar di lahan kosong",
      description: "Deskripsi privat yang tidak boleh tampil di halaman publik mana pun.",
      occurredAt: new Date("2026-12-11T08:00:00Z"),
      latitude: -7.2912345,
      longitude: 112.7987654,
      locationSource: "DEVICE_GPS",
      locationConfirmed: true,
      evidence: [{ storageKey: "private/ev-private.jpg", mimeType: "image/jpeg", sizeBytes: 2048 }],
    });
    await reportsStore.reviewReport(report.id, admin.id);
    await reportsStore.decideReport(report.id, admin.id, { decision: "TERIMA", publishLocation: true });

    const forDetail = await (await fetch(`${baseUrl}/reports/${report.id}`)).text();
    const forList = await (await fetch(`${baseUrl}/reports?limit=10`)).text();
    const forMap = await (await fetch(`${baseUrl}/map/reports`)).text();
    for (const payload of [forDetail, forList, forMap]) {
      for (const forbidden of [citizen.id, citizen.email, "ev-private.jpg", "Deskripsi privat", "locationNote"]) {
        assert.equal(payload.includes(forbidden), false, forbidden);
      }
    }
  } finally {
    server.close();
  }
});
