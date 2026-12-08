import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { db } from "../src/lib/prisma";
import { prismaReportsStore } from "../src/modules/reports/prisma-store";

const RUN_PG = process.env.REPORTS_ALLOW_DB_WRITES === "1";

test("PostgreSQL integration: concurrent team assignment respects maxActiveAssignments", { skip: !RUN_PG }, async () => {
  const prisma = db();
  const suffix = randomUUID().slice(0, 8);

  const user = await prisma.user.create({
    data: {
      name: `Test Citizen ${suffix}`,
      email: `citizen-${suffix}@example.test`,
      passwordHash: "unused",
      role: "MASYARAKAT",
    },
  });
  const admin = await prisma.user.create({
    data: {
      name: `Test Admin ${suffix}`,
      email: `admin-${suffix}@example.test`,
      passwordHash: "unused",
      role: "ADMIN",
    },
  });
  const category = await prisma.reportCategory.create({
    data: { name: `Kategori Uji ${suffix}`, isActive: true },
  });
  const team = await prisma.team.create({
    data: { name: `Tim Uji ${suffix}`, isActive: true, maxActiveAssignments: 1 },
  });

  const createdIds: string[] = [];
  try {
    const r1 = await prismaReportsStore.createReport({
      reporterId: user.id,
      categoryId: category.id,
      title: `Laporan Uji Konkurensi 1 ${suffix}`,
      description: "Deskripsi laporan pertama untuk pengujian konkurensi kapasitas tim.",
      occurredAt: new Date(),
      latitude: -7.291,
      longitude: 112.798,
      locationSource: "MANUAL",
      locationConfirmed: true,
      evidence: [{ storageKey: `test/${suffix}-1.jpg`, mimeType: "image/jpeg", sizeBytes: 1024 }],
    });
    const r2 = await prismaReportsStore.createReport({
      reporterId: user.id,
      categoryId: category.id,
      title: `Laporan Uji Konkurensi 2 ${suffix}`,
      description: "Deskripsi laporan kedua untuk pengujian konkurensi kapasitas tim.",
      occurredAt: new Date(),
      latitude: -7.292,
      longitude: 112.799,
      locationSource: "MANUAL",
      locationConfirmed: true,
      evidence: [{ storageKey: `test/${suffix}-2.jpg`, mimeType: "image/jpeg", sizeBytes: 1024 }],
    });
    createdIds.push(r1.id, r2.id);

    await prismaReportsStore.reviewReport(r1.id, admin.id);
    await prismaReportsStore.decideReport(r1.id, admin.id, { decision: "TERIMA", publishLocation: false });

    await prismaReportsStore.reviewReport(r2.id, admin.id);
    await prismaReportsStore.decideReport(r2.id, admin.id, { decision: "TERIMA", publishLocation: false });

    const results = await Promise.allSettled([
      prismaReportsStore.assignTeams(r1.id, admin.id, { teamIds: [team.id], note: "Tugas 1" }),
      prismaReportsStore.assignTeams(r2.id, admin.id, { teamIds: [team.id], note: "Tugas 2" }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    assert.equal(fulfilled.length, 1, "Tepat satu penugasan harus berhasil");
    assert.equal(rejected.length, 1, "Penugasan kedua harus ditolak karena kapasitas penuh");

    const activeCount = await prisma.reportTeamAssignment.count({
      where: { teamId: team.id, status: "AKTIF" },
    });
    assert.equal(activeCount, 1);
  } finally {
    await prisma.reportStatusLog.deleteMany({ where: { reportId: { in: createdIds } } });
    await prisma.reportTeamAssignment.deleteMany({ where: { reportId: { in: createdIds } } });
    await prisma.reportEvidence.deleteMany({ where: { reportId: { in: createdIds } } });
    await prisma.report.deleteMany({ where: { id: { in: createdIds } } });
    await prisma.team.delete({ where: { id: team.id } });
    await prisma.reportCategory.delete({ where: { id: category.id } });
    await prisma.user.deleteMany({ where: { id: { in: [user.id, admin.id] } } });
  }
});