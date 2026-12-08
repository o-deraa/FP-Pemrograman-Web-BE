/**
 * Real PostgreSQL integration & concurrency suite for the Reports module.
 *
 * Opt-in only; refuses to run unless all three environment variables point to an
 * isolated Neon testing branch:
 *   REPORTS_TEST_DATABASE_URL  direct PostgreSQL URL for the testing branch (non-pooler)
 *   REPORTS_TEST_BRANCH_ID     expected Neon branch id
 *   REPORTS_ALLOW_DB_WRITES=1  explicit write permission
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { db } from "../src/lib/prisma";
import { prismaReportsStore } from "../src/modules/reports/prisma-store";

const { Client } = pg;

export function validateReportsPostgresEnv(env: NodeJS.ProcessEnv): {
  enabled: boolean;
  testUrl?: string;
  expectedBranch?: string;
} {
  const testUrl = env.REPORTS_TEST_DATABASE_URL?.trim();
  const expectedBranch = env.REPORTS_TEST_BRANCH_ID?.trim();
  const writePermission = env.REPORTS_ALLOW_DB_WRITES?.trim();
  const optInRequested = Boolean(testUrl || expectedBranch || writePermission);

  if (!optInRequested) {
    return { enabled: false };
  }

  const missing = [
    !testUrl ? "REPORTS_TEST_DATABASE_URL" : null,
    !expectedBranch ? "REPORTS_TEST_BRANCH_ID" : null,
    writePermission !== "1" ? "REPORTS_ALLOW_DB_WRITES=1" : null,
  ].filter((value): value is string => value !== null);

  if (missing.length > 0) {
    throw new Error(
      `reports PostgreSQL suite configuration is incomplete: ${missing.join(", ")}. ` +
        "Set all three variables together, or unset all three to skip.",
    );
  }

  let parsedTestUrl: URL;
  try {
    parsedTestUrl = new URL(testUrl!);
  } catch {
    throw new Error("REPORTS_TEST_DATABASE_URL must be a valid PostgreSQL URL.");
  }
  if (parsedTestUrl.hostname.includes("-pooler")) {
    throw new Error("REPORTS_TEST_DATABASE_URL must use the direct Neon endpoint, not the pooler.");
  }

  const appDbUrl = (env.DATABASE_URL_POOLED ?? env.DATABASE_URL)?.trim();
  if (!appDbUrl) {
    throw new Error(
      "DATABASE_URL or DATABASE_URL_POOLED must be set so Prisma writes target the verified testing branch.",
    );
  }

  let parsedAppUrl: URL;
  try {
    parsedAppUrl = new URL(appDbUrl);
  } catch {
    throw new Error("Application DATABASE_URL / DATABASE_URL_POOLED must be a valid PostgreSQL URL.");
  }

  const appDbName = parsedAppUrl.pathname.replace(/^\//, "");
  const testDbName = parsedTestUrl.pathname.replace(/^\//, "");
  if (appDbName !== testDbName) {
    throw new Error(
      `Database name mismatch between Prisma (${appDbName}) and REPORTS_TEST_DATABASE_URL (${testDbName}).`,
    );
  }

  return { enabled: true, testUrl: testUrl!, expectedBranch: expectedBranch! };
}

const guardConfig = validateReportsPostgresEnv(process.env);

const isDirectEntry = Boolean(process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href);

if (!isDirectEntry) {
  // Imported for helper validation only
} else if (!guardConfig.enabled) {
  test(
    "reports PostgreSQL integration suite",
    {
      skip: "set REPORTS_TEST_DATABASE_URL, REPORTS_TEST_BRANCH_ID and REPORTS_ALLOW_DB_WRITES=1 to run",
    },
    () => {},
  );
} else {
  const TEST_URL = guardConfig.testUrl!;
  const EXPECTED_BRANCH = guardConfig.expectedBranch!;
  const prisma = db();
  const suffix = randomUUID().replace(/-/g, "").slice(0, 10);
  const tracked = {
    reportIds: new Set<string>(),
    teamIds: new Set<string>(),
    categoryIds: new Set<string>(),
    locationIds: new Set<string>(),
    userIds: new Set<string>(),
  };

  async function openDirect() {
    const client = new Client({
      connectionString: TEST_URL,
      application_name: "reports-pg-integration",
    });
    await client.connect();
    const { rows } = await client.query(
      "SELECT current_setting('neon.branch_id', true) AS branch_id",
    );
    if (rows[0]?.branch_id !== EXPECTED_BRANCH) {
      await client.end();
      throw new Error(
        "refusing direct connection: neon.branch_id does not match REPORTS_TEST_BRANCH_ID",
      );
    }
    return client;
  }

  async function cleanup() {
    const reportIds = [...tracked.reportIds];
    const teamIds = [...tracked.teamIds];
    const categoryIds = [...tracked.categoryIds];
    const locationIds = [...tracked.locationIds];
    const userIds = [...tracked.userIds];
    const entityIds = [...reportIds, ...teamIds, ...categoryIds, ...locationIds, ...userIds];

    if (entityIds.length > 0 || userIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: {
          OR: [
            ...(userIds.length > 0 ? [{ actorId: { in: userIds } }] : []),
            ...(entityIds.length > 0 ? [{ entityId: { in: entityIds } }] : []),
          ],
        },
      });
    }

    if (reportIds.length > 0) {
      await prisma.enforcementAction.deleteMany({
        where: { reportId: { in: reportIds } },
      });
      await prisma.reportStatusLog.deleteMany({
        where: { reportId: { in: reportIds } },
      });
      await prisma.reportTeamAssignment.deleteMany({
        where: { reportId: { in: reportIds } },
      });
      await prisma.reportEvidence.deleteMany({
        where: { reportId: { in: reportIds } },
      });
      await prisma.report.deleteMany({
        where: { id: { in: reportIds } },
      });
    }

    if (teamIds.length > 0) {
      await prisma.team.deleteMany({ where: { id: { in: teamIds } } });
    }
    if (locationIds.length > 0) {
      await prisma.parkingLocation.deleteMany({ where: { id: { in: locationIds } } });
    }
    if (categoryIds.length > 0) {
      await prisma.reportCategory.deleteMany({ where: { id: { in: categoryIds } } });
    }
    if (userIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
  }

  before(async () => {
    const appIdentity = await prisma.$queryRaw<Array<{ branch_id: string | null }>>`
      SELECT current_setting('neon.branch_id', true) AS branch_id
    `;
    assert.equal(
      appIdentity[0]?.branch_id,
      EXPECTED_BRANCH,
      "refusing to write: Prisma application connection neon.branch_id does not match REPORTS_TEST_BRANCH_ID",
    );

    const directClient = await openDirect();
    await directClient.end();
  });

  after(async () => {
    let cleanupError: unknown;
    try {
      await cleanup();
    } catch (error) {
      cleanupError = error;
      console.error(
        "Reports PG cleanup failed; fixture ids:",
        JSON.stringify({
          reportIds: [...tracked.reportIds],
          teamIds: [...tracked.teamIds],
          categoryIds: [...tracked.categoryIds],
          locationIds: [...tracked.locationIds],
          userIds: [...tracked.userIds],
        }),
      );
    } finally {
      await prisma.$disconnect();
    }
    if (cleanupError) throw cleanupError;
  });

  test("PostgreSQL: parallel decideReport produces exactly one success, one 409, and one status log", async () => {
    const user = await prisma.user.create({
      data: {
        name: `PG Citizen ${suffix}`,
        email: `pg-citizen-dec-${suffix}@example.test`,
        passwordHash: "unused",
        role: "MASYARAKAT",
      },
    });
    const admin = await prisma.user.create({
      data: {
        name: `PG Admin ${suffix}`,
        email: `pg-admin-dec-${suffix}@example.test`,
        passwordHash: "unused",
        role: "ADMIN",
      },
    });
    const category = await prisma.reportCategory.create({
      data: { name: `PG Cat Dec ${suffix}`, isActive: true },
    });
    tracked.userIds.add(user.id);
    tracked.userIds.add(admin.id);
    tracked.categoryIds.add(category.id);

    const report = await prismaReportsStore.createReport({
      reporterId: user.id,
      categoryId: category.id,
      title: `Laporan Uji Keputusan Paralel ${suffix}`,
      description: "Deskripsi lengkap untuk pengujian konkurensi keputusan laporan pada PostgreSQL.",
      occurredAt: new Date(),
      latitude: -7.291,
      longitude: 112.798,
      locationSource: "MANUAL",
      locationConfirmed: true,
      evidence: [{ storageKey: `pg-test/${suffix}-dec.jpg`, mimeType: "image/jpeg", sizeBytes: 1024 }],
    });
    tracked.reportIds.add(report.id);

    await prismaReportsStore.reviewReport(report.id, admin.id);

    const results = await Promise.allSettled([
      prismaReportsStore.decideReport(report.id, admin.id, {
        decision: "TERIMA",
        publishLocation: true,
      }),
      prismaReportsStore.decideReport(report.id, admin.id, {
        decision: "TOLAK",
        rejectionReason: "BUKAN_PELANGGARAN",
      }),
    ]);

    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(results.filter((r) => r.status === "rejected").length, 1);

    const logs = await prisma.reportStatusLog.findMany({
      where: { reportId: report.id, fromStatus: "DITINJAU" },
    });
    assert.equal(logs.length, 1);
  });

  test("PostgreSQL: concurrent team assignment respects maxActiveAssignments using independent connections", async () => {
    const probe = await openDirect();
    try {
      const user = await prisma.user.create({
        data: {
          name: `PG Citizen Assign ${suffix}`,
          email: `pg-citizen-asg-${suffix}@example.test`,
          passwordHash: "unused",
          role: "MASYARAKAT",
        },
      });
      const admin = await prisma.user.create({
        data: {
          name: `PG Admin Assign ${suffix}`,
          email: `pg-admin-asg-${suffix}@example.test`,
          passwordHash: "unused",
          role: "ADMIN",
        },
      });
      const category = await prisma.reportCategory.create({
        data: { name: `PG Cat Asg ${suffix}`, isActive: true },
      });
      const team = await prisma.team.create({
        data: { name: `PG Team Asg ${suffix}`, isActive: true, maxActiveAssignments: 1 },
      });
      tracked.userIds.add(user.id);
      tracked.userIds.add(admin.id);
      tracked.categoryIds.add(category.id);
      tracked.teamIds.add(team.id);

      const r1 = await prismaReportsStore.createReport({
        reporterId: user.id,
        categoryId: category.id,
        title: `Laporan Uji Kapasitas 1 ${suffix}`,
        description: "Deskripsi laporan pertama untuk pengujian kapasitas tim atomik.",
        occurredAt: new Date(),
        latitude: -7.291,
        longitude: 112.798,
        locationSource: "MANUAL",
        locationConfirmed: true,
        evidence: [{ storageKey: `pg-test/${suffix}-1.jpg`, mimeType: "image/jpeg", sizeBytes: 1024 }],
      });
      const r2 = await prismaReportsStore.createReport({
        reporterId: user.id,
        categoryId: category.id,
        title: `Laporan Uji Kapasitas 2 ${suffix}`,
        description: "Deskripsi laporan kedua untuk pengujian kapasitas tim atomik.",
        occurredAt: new Date(),
        latitude: -7.292,
        longitude: 112.799,
        locationSource: "MANUAL",
        locationConfirmed: true,
        evidence: [{ storageKey: `pg-test/${suffix}-2.jpg`, mimeType: "image/jpeg", sizeBytes: 1024 }],
      });
      tracked.reportIds.add(r1.id);
      tracked.reportIds.add(r2.id);

      await prismaReportsStore.reviewReport(r1.id, admin.id);
      await prismaReportsStore.decideReport(r1.id, admin.id, { decision: "TERIMA", publishLocation: false });

      await prismaReportsStore.reviewReport(r2.id, admin.id);
      await prismaReportsStore.decideReport(r2.id, admin.id, { decision: "TERIMA", publishLocation: false });

      const results = await Promise.allSettled([
        prismaReportsStore.assignTeams(r1.id, admin.id, { teamIds: [team.id], note: "Tugas 1" }),
        prismaReportsStore.assignTeams(r2.id, admin.id, { teamIds: [team.id], note: "Tugas 2" }),
      ]);

      assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
      assert.equal(results.filter((r) => r.status === "rejected").length, 1);

      const { rows } = await probe.query(
        'SELECT count(*)::int AS n FROM "ReportTeamAssignment" WHERE "teamId" = $1 AND status = \'AKTIF\'',
        [team.id],
      );
      assert.equal(rows[0].n, 1);
    } finally {
      await probe.end();
    }
  });
}