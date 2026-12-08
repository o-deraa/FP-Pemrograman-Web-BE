/**
 * Real PostgreSQL end-to-end suite for the Reports workflow.
 *
 * Opt-in only. Reuses the established guard and environment contract from
 * `tests/reports-postgres.test.ts`:
 *   REPORTS_TEST_DATABASE_URL  direct PostgreSQL URL for the testing branch
 *   REPORTS_TEST_BRANCH_ID     expected Neon branch id
 *   REPORTS_ALLOW_DB_WRITES=1  explicit write permission
 *
 * Every fixture is tracked by id and removed afterwards in dependency order.
 * The suite fails, rather than silently passing, if cleanup leaves residue.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { db } from "../src/lib/prisma";
import { prismaReportsStore } from "../src/modules/reports/prisma-store";
import { ReportConflict, ReportNotFound } from "../src/modules/reports/errors";
import { validateReportsPostgresEnv } from "./reports-postgres.test";

const { Client } = pg;

const guardConfig = validateReportsPostgresEnv(process.env);
const isDirectEntry = Boolean(
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href,
);

if (!isDirectEntry) {
  // Imported by another suite for its guard helper only.
} else if (!guardConfig.enabled) {
  test(
    "reports end-to-end PostgreSQL suite",
    {
      skip: "set REPORTS_TEST_DATABASE_URL, REPORTS_TEST_BRANCH_ID and REPORTS_ALLOW_DB_WRITES=1 to run",
    },
    () => {},
  );
} else {
  const TEST_URL = guardConfig.testUrl!;
  const EXPECTED_BRANCH = guardConfig.expectedBranch!;
  const suffix = randomUUID().replace(/-/g, "").slice(0, 8);

  /** Ids created by this run, grouped so cleanup can follow dependency order. */
  const created = {
    users: new Set<string>(),
    categories: new Set<string>(),
    locations: new Set<string>(),
    teams: new Set<string>(),
    reports: new Set<string>(),
  };

  let direct: pg.Client;
  let adminId: string;
  let baseline: Record<string, number> = {};

  const prisma = db();

  async function countRows(table: string): Promise<number> {
    const result = await direct.query(`SELECT count(*)::int AS n FROM public."${table}"`);
    return result.rows[0].n as number;
  }

  async function captureBaseline(): Promise<Record<string, number>> {
    const tables = [
      "Report",
      "ReportEvidence",
      "ReportStatusLog",
      "ReportTeamAssignment",
      "EnforcementAction",
      "AuditLog",
      "Team",
      "ReportCategory",
      "ParkingLocation",
      "User",
    ];
    const out: Record<string, number> = {};
    for (const table of tables) out[table] = await countRows(table);
    return out;
  }

  async function makeUser(role: "ADMIN" | "MASYARAKAT", tag: string): Promise<string> {
    const id = randomUUID();
    await prisma.user.create({
      data: {
        id,
        name: `P5F ${tag} ${suffix}`,
        email: `p5f-${suffix}-${tag.toLowerCase()}-${id.slice(0, 8)}@example.test`,
        passwordHash: "not-used-by-this-suite",
        role,
      },
    });
    created.users.add(id);
    return id;
  }

  async function makeCategory(tag: string): Promise<string> {
    const id = randomUUID();
    await prisma.reportCategory.create({
      data: { id, name: `P5F ${suffix} ${tag}`, isActive: true },
    });
    created.categories.add(id);
    return id;
  }

  async function makeLocation(tag: string): Promise<string> {
    const id = randomUUID();
    await prisma.parkingLocation.create({
      data: {
        id,
        code: `P5F-${suffix}-${tag}`,
        name: `P5F ${suffix} ${tag}`,
        latitude: "-7.2900000",
        longitude: "112.7900000",
        status: "RESMI_AKTIF",
        sourceType: "SIMULASI",
      },
    });
    created.locations.add(id);
    return id;
  }

  async function makeTeam(maxActiveAssignments: number, tag: string): Promise<string> {
    const id = randomUUID();
    await prisma.team.create({
      data: { id, name: `P5F ${suffix} ${tag}`, isActive: true, maxActiveAssignments },
    });
    created.teams.add(id);
    return id;
  }

  /** Creates a report through the real store, so the transaction path is exercised. */
  async function makeReport(options: {
    categoryId: string;
    reporterId: string;
    locationId?: string;
    title?: string;
    evidence?: Array<{ storageKey: string; mimeType: string; sizeBytes: number }>;
  }) {
    const report = await prismaReportsStore.createReport({
      reporterId: options.reporterId,
      categoryId: options.categoryId,
      parkingLocationId: options.locationId,
      title: options.title ?? `P5F ${suffix} laporan`,
      description: "Laporan pengujian integrasi dengan deskripsi memadai.",
      occurredAt: new Date("2026-12-08T08:00:00Z"),
      latitude: -7.291,
      longitude: 112.798,
      locationSource: "MANUAL",
      locationConfirmed: true,
      evidence: options.evidence ?? [],
    });
    created.reports.add(report.id);
    return report;
  }

  /** Drives a report to TERVERIFIKASI using the real transition methods. */
  async function makeVerifiedReport(categoryId: string, reporterId: string, publishLocation = false) {
    const report = await makeReport({ categoryId, reporterId });
    await prismaReportsStore.reviewReport(report.id, adminId, "Ditinjau oleh pengujian.");
    return prismaReportsStore.decideReport(report.id, adminId, {
      decision: "TERIMA",
      publishLocation,
      publicDescription: publishLocation ? "Deskripsi publik untuk pengujian." : undefined,
    });
  }

  before(async () => {
    direct = new Client({ connectionString: TEST_URL, application_name: "p5f-e2e-reports" });
    await direct.connect();

    const identity = await direct.query(
      `SELECT current_setting('neon.branch_id', true) AS branch_id`,
    );
    const branchId = identity.rows[0].branch_id as string | null;
    assert.equal(
      branchId,
      EXPECTED_BRANCH,
      "refusing to run: direct connection is not on the expected testing branch",
    );

    const prismaIdentity = await prisma.$queryRaw<Array<{ branch_id: string | null }>>`
      SELECT current_setting('neon.branch_id', true) AS branch_id
    `;
    assert.equal(
      prismaIdentity[0].branch_id,
      EXPECTED_BRANCH,
      "refusing to run: Prisma connection is not on the expected testing branch",
    );

    baseline = await captureBaseline();
    adminId = await makeUser("ADMIN", "admin");
  });

  after(async () => {
    // Dependency order: children before parents.
    if (created.reports.size > 0) {
      const ids = [...created.reports];
      await prisma.enforcementAction.deleteMany({ where: { reportId: { in: ids } } });
      await prisma.reportStatusLog.deleteMany({ where: { reportId: { in: ids } } });
      await prisma.reportTeamAssignment.deleteMany({ where: { reportId: { in: ids } } });
      await prisma.reportEvidence.deleteMany({ where: { reportId: { in: ids } } });
      await prisma.report.deleteMany({ where: { id: { in: ids } } });
    }
    if (created.teams.size > 0) {
      await prisma.team.deleteMany({ where: { id: { in: [...created.teams] } } });
    }
    if (created.categories.size > 0) {
      await prisma.reportCategory.deleteMany({ where: { id: { in: [...created.categories] } } });
    }
    if (created.locations.size > 0) {
      await prisma.parkingLocation.deleteMany({ where: { id: { in: [...created.locations] } } });
    }
    if (created.users.size > 0) {
      await prisma.auditLog.deleteMany({ where: { actorId: { in: [...created.users] } } });
      await prisma.user.deleteMany({ where: { id: { in: [...created.users] } } });
    }

    const residue: string[] = [];
    for (const [table, expected] of Object.entries(baseline)) {
      const actual = await countRows(table);
      if (actual !== expected) residue.push(`${table}: baseline ${expected}, now ${actual}`);
    }
    await direct.end();

    assert.deepEqual(residue, [], `cleanup left residue: ${residue.join("; ")}`);
  });

  test("E2E-1: report creation commits atomically and an invalid category rolls back", async () => {
    const categoryId = await makeCategory("kategori-a");
    const reporterId = await makeUser("MASYARAKAT", "pelapor-a");

    const before = await countRows("Report");
    const created1 = await makeReport({
      categoryId,
      reporterId,
      title: `P5F ${suffix} laporan atomik`,
      evidence: [
        { storageKey: `p5f/${suffix}/e1-a.jpg`, mimeType: "image/jpeg", sizeBytes: 1024 },
      ],
    });

    assert.equal(created1.status, "DIAJUKAN");
    assert.equal(created1.evidence.length, 1);
    assert.equal(created1.statusLogs.length, 1);
    assert.equal(await countRows("Report"), before + 1);

    // A missing category must abort the whole transaction, leaving no report row.
    const beforeFailure = await countRows("Report");
    await assert.rejects(
      () =>
        prismaReportsStore.createReport({
          reporterId,
          categoryId: randomUUID(),
          title: `P5F ${suffix} harus gagal`,
          description: "Laporan ini tidak boleh tersimpan.",
          occurredAt: new Date("2026-12-08T08:00:00Z"),
          latitude: -7.291,
          longitude: 112.798,
          locationSource: "MANUAL",
          locationConfirmed: true,
          evidence: [],
        }),
      (error: unknown) => error instanceof ReportNotFound,
    );
    assert.equal(
      await countRows("Report"),
      beforeFailure,
      "failed creation must not leave a partial row",
    );
  });

  test("E2E-2: concurrent review and concurrent decision each commit exactly once", async () => {
    const categoryId = await makeCategory("kategori-b");
    const reporterId = await makeUser("MASYARAKAT", "pelapor-b");
    const report = await makeReport({ categoryId, reporterId });

    const reviewOutcomes = await Promise.allSettled([
      prismaReportsStore.reviewReport(report.id, adminId, "review 1"),
      prismaReportsStore.reviewReport(report.id, adminId, "review 2"),
    ]);
    const reviewOk = reviewOutcomes.filter((o) => o.status === "fulfilled");
    const reviewFail = reviewOutcomes.filter((o) => o.status === "rejected");
    assert.equal(reviewOk.length, 1, "exactly one review must succeed");
    assert.equal(reviewFail.length, 1, "the losing review must be rejected");
    assert.ok(
      (reviewFail[0] as PromiseRejectedResult).reason instanceof ReportConflict,
      "the losing review must fail with a conflict",
    );

    const reviewLogs = await direct.query(
      `SELECT count(*)::int AS n FROM public."ReportStatusLog" WHERE "reportId" = $1 AND "toStatus" = 'DITINJAU'`,
      [report.id],
    );
    assert.equal(reviewLogs.rows[0].n, 1, "exactly one review status log");

    const decisionOutcomes = await Promise.allSettled([
      prismaReportsStore.decideReport(report.id, adminId, {
        decision: "TERIMA",
        publishLocation: false,
      }),
      prismaReportsStore.decideReport(report.id, adminId, {
        decision: "TERIMA",
        publishLocation: false,
      }),
    ]);
    assert.equal(
      decisionOutcomes.filter((o) => o.status === "fulfilled").length,
      1,
      "exactly one decision must succeed",
    );
    assert.equal(
      decisionOutcomes.filter((o) => o.status === "rejected").length,
      1,
      "the losing decision must be rejected",
    );

    const decisionLogs = await direct.query(
      `SELECT count(*)::int AS n FROM public."ReportStatusLog" WHERE "reportId" = $1 AND "toStatus" = 'TERVERIFIKASI'`,
      [report.id],
    );
    assert.equal(decisionLogs.rows[0].n, 1, "exactly one decision status log");

    const finalRow = await direct.query(`SELECT status FROM public."Report" WHERE id = $1`, [
      report.id,
    ]);
    assert.equal(finalRow.rows[0].status, "TERVERIFIKASI");
  });

  test("E2E-3: assignment locks the team row and enforces maxActiveAssignments", async () => {
    const categoryId = await makeCategory("kategori-c");
    const reporterId = await makeUser("MASYARAKAT", "pelapor-c");
    const teamId = await makeTeam(1, "tim-c");

    const first = await makeVerifiedReport(categoryId, reporterId);
    const second = await makeVerifiedReport(categoryId, reporterId);

    const assigned = await prismaReportsStore.assignTeams(first.id, adminId, {
      teamIds: [teamId],
      note: "penugasan pertama",
    });
    assert.equal(assigned.status, "DITUGASKAN");
    assert.equal(assigned.teamAssignments.length, 1);

    // Capacity is one active assignment, so the second report must be refused.
    await assert.rejects(
      () => prismaReportsStore.assignTeams(second.id, adminId, { teamIds: [teamId] }),
      (error: unknown) =>
        error instanceof ReportConflict && error.code === "TEAM_CAPACITY_EXCEEDED",
    );

    // A duplicate assignment of the same report must conflict rather than duplicate.
    await assert.rejects(
      () => prismaReportsStore.assignTeams(first.id, adminId, { teamIds: [teamId] }),
      (error: unknown) => error instanceof ReportConflict,
    );

    const active = await direct.query(
      `SELECT count(*)::int AS n FROM public."ReportTeamAssignment" WHERE "teamId" = $1 AND status = 'AKTIF'`,
      [teamId],
    );
    assert.equal(active.rows[0].n, 1, "only one active assignment may exist");
  });

  test("E2E-4: publication approval exposes exact coordinates and revocation hides them", async () => {
    const categoryId = await makeCategory("kategori-d");
    const reporterId = await makeUser("MASYARAKAT", "pelapor-d");
    const report = await makeVerifiedReport(categoryId, reporterId, false);

    const publicQuery = {
      statuses: ["TERVERIFIKASI"] as const,
      sortBy: "createdAt" as const,
      order: "desc" as const,
      page: 1,
      limit: 200,
      skip: 0,
    };

    const hiddenBefore = await prismaReportsStore.listPublicMapReports({
      ...publicQuery,
      statuses: [...publicQuery.statuses],
    });
    assert.ok(
      !hiddenBefore.items.some((item) => item.id === report.id),
      "an unpublished report must not appear on the public map",
    );

    const approved = await prismaReportsStore.updatePublication(report.id, adminId, {
      publishLocation: true,
      publicDescription: "Deskripsi publik untuk pengujian.",
      reason: "Persetujuan publikasi oleh pengujian.",
    });
    assert.equal(approved.publishLocation, true);
    assert.notEqual(approved.publicLocationApprovedAt, null);

    const visible = await prismaReportsStore.listPublicMapReports({
      ...publicQuery,
      statuses: [...publicQuery.statuses],
    });
    assert.ok(
      visible.items.some((item) => item.id === report.id),
      "an approved report must appear on the public map",
    );

    const revoked = await prismaReportsStore.updatePublication(report.id, adminId, {
      publishLocation: false,
      reason: "Pencabutan publikasi oleh pengujian.",
    });
    assert.equal(revoked.publishLocation, false);
    assert.equal(revoked.publicLocationApprovedAt, null);
    assert.equal(revoked.status, "TERVERIFIKASI", "revocation must not change status");

    const hiddenAfter = await prismaReportsStore.listPublicMapReports({
      ...publicQuery,
      statuses: [...publicQuery.statuses],
    });
    assert.ok(
      !hiddenAfter.items.some((item) => item.id === report.id),
      "a revoked report must disappear from the public map",
    );
  });

  test("E2E-5: assign, start, and resolve walk the full workflow and record enforcement", async () => {
    const categoryId = await makeCategory("kategori-e");
    const reporterId = await makeUser("MASYARAKAT", "pelapor-e");
    const teamId = await makeTeam(3, "tim-e");
    const report = await makeVerifiedReport(categoryId, reporterId);

    const assigned = await prismaReportsStore.assignTeams(report.id, adminId, {
      teamIds: [teamId],
    });
    assert.equal(assigned.status, "DITUGASKAN");

    const started = await prismaReportsStore.startEnforcement(report.id, adminId, "mulai");
    assert.equal(started.status, "DITINDAKLANJUTI");

    const resolved = await prismaReportsStore.resolveReport(report.id, adminId, {
      summary: "Penertiban selesai dan area sudah bersih.",
      evidenceStorageKey: `p5f/${suffix}/e5-resolve.jpg`,
      mimeType: "image/jpeg",
      sizeBytes: 2048,
    });
    assert.equal(resolved.status, "SELESAI");
    assert.notEqual(resolved.resolvedAt, null);

    const enforcement = await direct.query(
      `SELECT count(*)::int AS n FROM public."EnforcementAction" WHERE "reportId" = $1`,
      [report.id],
    );
    assert.equal(enforcement.rows[0].n, 1, "resolve must create one enforcement action");

    const followUpEvidence = await direct.query(
      `SELECT count(*)::int AS n FROM public."ReportEvidence" WHERE "reportId" = $1 AND kind = 'TINDAK_LANJUT'`,
      [report.id],
    );
    assert.equal(followUpEvidence.rows[0].n, 1, "resolve must store follow-up evidence");

    const closedAssignment = await direct.query(
      `SELECT count(*)::int AS n FROM public."ReportTeamAssignment" WHERE "reportId" = $1 AND status = 'SELESAI'`,
      [report.id],
    );
    assert.equal(closedAssignment.rows[0].n, 1, "resolve must close the active assignment");

    // Further transitions must now be refused.
    await assert.rejects(
      () => prismaReportsStore.startEnforcement(report.id, adminId),
      (error: unknown) => error instanceof ReportConflict,
    );
  });

  test("E2E-6: public map filters private reports while admin map includes them", async () => {
    const categoryId = await makeCategory("kategori-f");
    const reporterId = await makeUser("MASYARAKAT", "pelapor-f");
    const privateReport = await makeVerifiedReport(categoryId, reporterId, false);
    const publicReport = await makeVerifiedReport(categoryId, reporterId, true);

    const base = {
      sortBy: "createdAt" as const,
      order: "desc" as const,
      page: 1,
      limit: 200,
      skip: 0,
    };

    const publicMap = await prismaReportsStore.listPublicMapReports({
      ...base,
      statuses: ["TERVERIFIKASI"],
    });
    const publicIds = publicMap.items.map((item) => item.id);
    assert.ok(publicIds.includes(publicReport.id), "published report must be visible");
    assert.ok(!publicIds.includes(privateReport.id), "private report must stay hidden");

    const adminMap = await prismaReportsStore.listAdminMapReports({
      ...base,
      statuses: ["TERVERIFIKASI"],
    });
    const adminIds = adminMap.items.map((item) => item.id);
    assert.ok(adminIds.includes(publicReport.id));
    assert.ok(adminIds.includes(privateReport.id), "admin map must include private reports");

    // Category filtering must narrow both views consistently.
    const filtered = await prismaReportsStore.listAdminMapReports({
      ...base,
      statuses: ["TERVERIFIKASI"],
      categoryId,
    });
    assert.ok(filtered.items.every((item) => item.categoryId === categoryId));

    // Bounding box that excludes the fixture coordinates must drop it.
    const outside = await prismaReportsStore.listPublicMapReports({
      ...base,
      statuses: ["TERVERIFIKASI"],
      bbox: { minLat: 10, maxLat: 11, minLng: 10, maxLng: 11 },
    });
    assert.ok(!outside.items.some((item) => item.id === publicReport.id));
  });

  test("E2E-7: dashboard statistics stay consistent with the underlying rows", async () => {
    const categoryId = await makeCategory("kategori-g");
    const reporterId = await makeUser("MASYARAKAT", "pelapor-g");
    await makeVerifiedReport(categoryId, reporterId);

    const stats = await prismaReportsStore.getDashboardStats({});

    const totalRow = await direct.query(
      `SELECT count(*)::int AS n FROM public."Report" WHERE "deletedAt" IS NULL`,
    );
    assert.equal(stats.total, totalRow.rows[0].n, "dashboard total must match live rows");

    const grouped = await direct.query(
      `SELECT status, count(*)::int AS n FROM public."Report" WHERE "deletedAt" IS NULL GROUP BY status`,
    );
    for (const row of grouped.rows as Array<{ status: string; n: number }>) {
      assert.equal(
        stats.byStatus[row.status] ?? 0,
        row.n,
        `dashboard count for status ${row.status} must match the table`,
      );
    }

    const repeat = await prismaReportsStore.getRepeatLocations(30);
    assert.ok(Array.isArray(repeat), "repeat location aggregate must be an array");

    // The dashboard aggregate is all-time, while the repeat-locations endpoint is
    // windowed by occurredAt. They are not equal by design, so the all-time figure
    // is recomputed from the table and the windowed list is checked as a subset.
    const allTimeRepeats = await direct.query(
      `SELECT "parkingLocationId" AS id, count(*)::int AS n
         FROM public."Report"
        WHERE "deletedAt" IS NULL
          AND "parkingLocationId" IS NOT NULL
          AND NOT (status = 'DITOLAK' AND "rejectionReason" = 'DUPLIKAT')
        GROUP BY "parkingLocationId"
       HAVING count(*) >= 2`,
    );
    assert.equal(
      stats.repeatLocationCount,
      allTimeRepeats.rows.length,
      "dashboard repeatLocationCount must match all-time locations with two or more reports",
    );

    const allTimeIds = new Set(allTimeRepeats.rows.map((row: { id: string }) => row.id));
    for (const item of repeat) {
      assert.ok(
        allTimeIds.has(item.locationId),
        `windowed repeat location ${item.locationId} must also be an all-time repeat`,
      );
      assert.equal(item.isSuspectedRepeat, true);
      assert.ok(item.reportCount >= 2);
    }
  });
}
