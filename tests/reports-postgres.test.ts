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
import pg from "pg";
import { db } from "../src/lib/prisma";
import { prismaReportsStore } from "../src/modules/reports/prisma-store";

const { Client } = pg;

const TEST_URL = process.env.REPORTS_TEST_DATABASE_URL?.trim();
const EXPECTED_BRANCH = process.env.REPORTS_TEST_BRANCH_ID?.trim();
const WRITE_PERMISSION = process.env.REPORTS_ALLOW_DB_WRITES?.trim();
const OPT_IN_REQUESTED = Boolean(TEST_URL || EXPECTED_BRANCH || WRITE_PERMISSION);

if (!OPT_IN_REQUESTED) {
  test(
    "reports PostgreSQL integration suite",
    {
      skip: "set REPORTS_TEST_DATABASE_URL, REPORTS_TEST_BRANCH_ID and REPORTS_ALLOW_DB_WRITES=1 to run",
    },
    () => {},
  );
} else {
  const missing = [
    !TEST_URL ? "REPORTS_TEST_DATABASE_URL" : null,
    !EXPECTED_BRANCH ? "REPORTS_TEST_BRANCH_ID" : null,
    WRITE_PERMISSION !== "1" ? "REPORTS_ALLOW_DB_WRITES=1" : null,
  ].filter((value): value is string => value !== null);

  if (missing.length > 0) {
    throw new Error(
      `reports PostgreSQL suite configuration is incomplete: ${missing.join(", ")}. ` +
        "Set all three variables together, or unset all three to skip.",
    );
  }

  let testHost: string;
  try {
    testHost = new URL(TEST_URL!).hostname;
  } catch {
    throw new Error("REPORTS_TEST_DATABASE_URL must be a valid PostgreSQL URL.");
  }
  if (testHost.includes("-pooler")) {
    throw new Error("REPORTS_TEST_DATABASE_URL must use the direct Neon endpoint, not the pooler.");
  }

  const prisma = db();
  const suffix = randomUUID().replace(/-/g, "").slice(0, 10);
  const createdReportIds: string[] = [];
  const createdTeamIds: string[] = [];
  const createdCategoryIds: string[] = [];
  const createdUserIds: string[] = [];

  before(async () => {
    const client = new Client({
      connectionString: TEST_URL,
      application_name: "reports-pg-integration",
    });
    await client.connect();
    try {
      const { rows } = await client.query(
        "SELECT current_setting('neon.branch_id', true) AS branch_id",
      );
      if (rows[0]?.branch_id !== EXPECTED_BRANCH) {
        throw new Error(
          "refusing PostgreSQL write tests: neon.branch_id does not match REPORTS_TEST_BRANCH_ID",
        );
      }
    } finally {
      await client.end();
    }
  });

  after(async () => {
    if (createdReportIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: { entityType: "Report", entityId: { in: createdReportIds } },
      });
      await prisma.reportStatusLog.deleteMany({
        where: { reportId: { in: createdReportIds } },
      });
      await prisma.reportTeamAssignment.deleteMany({
        where: { reportId: { in: createdReportIds } },
      });
      await prisma.reportEvidence.deleteMany({
        where: { reportId: { in: createdReportIds } },
      });
      await prisma.report.deleteMany({
        where: { id: { in: createdReportIds } },
      });
    }
    if (createdTeamIds.length > 0) {
      await prisma.team.deleteMany({ where: { id: { in: createdTeamIds } } });
    }
    if (createdCategoryIds.length > 0) {
      await prisma.reportCategory.deleteMany({ where: { id: { in: createdCategoryIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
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
    createdUserIds.push(user.id, admin.id);
    createdCategoryIds.push(category.id);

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
    createdReportIds.push(report.id);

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

  test("PostgreSQL: concurrent team assignment respects maxActiveAssignments", async () => {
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
    createdUserIds.push(user.id, admin.id);
    createdCategoryIds.push(category.id);
    createdTeamIds.push(team.id);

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
    createdReportIds.push(r1.id, r2.id);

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

    const activeCount = await prisma.reportTeamAssignment.count({
      where: { teamId: team.id, status: "AKTIF" },
    });
    assert.equal(activeCount, 1);
  });
}