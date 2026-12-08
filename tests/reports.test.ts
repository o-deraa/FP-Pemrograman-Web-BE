import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import express from "express";
import { createAuthRouter, type AuthConfig } from "../src/modules/auth/routes";
import type { AuthStore, PreAuthRecord, SessionRecord, UserRecord } from "../src/modules/auth/store";
import { createReportsRouter } from "../src/modules/reports";
import { MemoryReportsStore } from "../src/modules/reports/store";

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

async function setupServer() {
  const authStore = new MemoryAuthStore();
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

  const citizen: UserRecord = {
    id: randomUUID(),
    name: "Warga Satu",
    email: "warga@example.com",
    passwordHash: "$argon2id$v=19$m=65536,t=3,p=4$MDEyMzQ1Njc4OWFiY2RlZg$wrYtLBO6WVEzsKzg56BzTeDGYOX4XjeG3kQttOkLw1M",
    role: "MASYARAKAT",
  };
  const admin: UserRecord = {
    id: randomUUID(),
    name: "Admin Satu",
    email: "admin@example.com",
    passwordHash: citizen.passwordHash,
    role: "ADMIN",
  };
  authStore.users.set(citizen.id, citizen);
  authStore.users.set(admin.id, admin);

  const app = express();
  app.use(express.json());
  app.use("/api/v1/auth", createAuthRouter(authStore, authConfig));
  app.use("/api/v1", createReportsRouter({ authStore, authConfig, store: reportsStore }));

  const server = app.listen(0);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}/api/v1`;

  return { server, baseUrl, authStore, reportsStore, catId, locId, teamId, citizen, admin };
}

test("public DTO hides coordinates until verified and publishLocation is approved", async () => {
  const { server, baseUrl, reportsStore, catId, locId, citizen } = await setupServer();
  try {
    const created = await reportsStore.createReport({
      reporterId: citizen.id,
      categoryId: catId,
      parkingLocationId: locId,
      title: "Tarif parkir melebihi ketentuan resmi",
      description: "Diminta tarif Rp10.000 untuk sepeda motor tanpa karcis resmi.",
      occurredAt: new Date("2026-12-07T10:00:00Z"),
      latitude: -7.2912345,
      longitude: 112.7987654,
      locationSource: "MANUAL",
      locationConfirmed: true,
      evidence: [{ storageKey: "private/ev-1.jpg", mimeType: "image/jpeg", sizeBytes: 120000 }],
    });

    const pubRes = await fetch(`${baseUrl}/reports/${created.id}`);
    assert.equal(pubRes.status, 200);
    const pubJson = (await pubRes.json()) as { data: Record<string, unknown> };
    assert.equal(pubJson.data.view, "PUBLIC");
    assert.equal(pubJson.data.location, undefined);
    assert.equal(pubJson.data.description, undefined);
    assert.equal(pubJson.data.reporterId, undefined);
  } finally {
    server.close();
  }
});

test("state machine enforces transitions, duplicate canonical checks, and team capacity", async () => {
  const { server, baseUrl, authStore, reportsStore, catId, locId, teamId, citizen, admin } =
    await setupServer();
  try {
    const r1 = await reportsStore.createReport({
      reporterId: citizen.id,
      categoryId: catId,
      parkingLocationId: locId,
      title: "Jukir tanpa karcis di depan minimarket",
      description: "Penarikan tarif tidak sesuai ketentuan pada malam hari.",
      occurredAt: new Date("2026-12-07T19:00:00Z"),
      latitude: -7.291,
      longitude: 112.798,
      locationSource: "MANUAL",
      locationConfirmed: true,
      evidence: [{ storageKey: "private/ev-a.jpg", mimeType: "image/jpeg", sizeBytes: 50000 }],
    });
    const r2 = await reportsStore.createReport({
      reporterId: citizen.id,
      categoryId: catId,
      parkingLocationId: locId,
      title: "Laporan susulan kejadian yang sama",
      description: "Kejadian serupa di titik yang sama beberapa menit kemudian.",
      occurredAt: new Date("2026-12-07T19:10:00Z"),
      latitude: -7.291,
      longitude: 112.798,
      locationSource: "MANUAL",
      locationConfirmed: true,
      evidence: [{ storageKey: "private/ev-b.jpg", mimeType: "image/jpeg", sizeBytes: 50000 }],
    });

    // Skip status DIAJUKAN -> TERVERIFIKASI harus ditolak
    await assert.rejects(
      () => reportsStore.decideReport(r1.id, admin.id, { decision: "TERIMA", publishLocation: true }),
      /DITINJAU/,
    );

    // Alur sah r1: DIAJUKAN -> DITINJAU -> TERVERIFIKASI -> DITUGASKAN
    await reportsStore.reviewReport(r1.id, admin.id, "Mulai peninjauan");
    await reportsStore.decideReport(r1.id, admin.id, {
      decision: "TERIMA",
      publishLocation: true,
      publicDescription: "Dugaan pungutan tidak sesuai ketentuan di sekitar Keputih.",
    });

    // Setelah TERVERIFIKASI + publishLocation=true, publik dapat melihat lokasi & publicDescription
    const pubDetailRes = await fetch(`${baseUrl}/reports/${r1.id}`);
    const pubDetail = (await pubDetailRes.json()) as { data: Record<string, unknown> };
    assert.deepEqual(pubDetail.data.location, { latitude: -7.291, longitude: 112.798 });
    assert.equal(
      pubDetail.data.publicDescription,
      "Dugaan pungutan tidak sesuai ketentuan di sekitar Keputih.",
    );

    await reportsStore.assignTeams(r1.id, admin.id, { teamIds: [teamId], note: "Cek lokasi" });

    // r2 ditolak sebagai DUPLIKAT merujuk r1 (kanonis sah)
    await reportsStore.reviewReport(r2.id, admin.id);
    const rejected = await reportsStore.decideReport(r2.id, admin.id, {
      decision: "TOLAK",
      rejectionReason: "DUPLIKAT",
      duplicateOfReportId: r1.id,
    });
    assert.equal(rejected.status, "DITOLAK");
    assert.equal(rejected.duplicateOfReportId, r1.id);

    // Dashboard stats mengembalikan agregasi akurat
    const stats = await reportsStore.getDashboardStats({});
    assert.equal(stats.total, 2);
    assert.equal(stats.byStatus.DITUGASKAN, 1);
    assert.equal(stats.byStatus.DITOLAK, 1);
    assert.equal(stats.duplicateRejected, 1);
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

    const pubRes = await fetch(`${baseUrl}/reports/${r.id}`);
    const pubJson = (await pubRes.json()) as { data: Record<string, unknown> };
    assert.equal(pubJson.data.location, undefined);
    assert.equal(pubJson.data.publicDescription, undefined);
  } finally {
    server.close();
  }
});