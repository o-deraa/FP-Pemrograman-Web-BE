import "dotenv/config";
import argon2 from "argon2";
import { pathToFileURL } from "node:url";
import { DeleteObjectsCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import type { PrismaClient } from "../src/generated/prisma/client";
import { storage, storageConfig } from "../src/lib/storage";
import { stripExifAndNormalize } from "../src/modules/reports/evidence";
import {
  NOW, TARGET, TRUNCATE_TABLES, buildDemoDataset, type DemoDataset,
} from "./demo-data";
import { renderPlaceholder } from "./demo-image";

const MODEL_OF_TABLE: Record<string, string> = {
  ReportEvidence: "reportEvidence",
  EnforcementAction: "enforcementAction",
  ReportStatusLog: "reportStatusLog",
  ReportTeamAssignment: "reportTeamAssignment",
  Report: "report",
  AttendantAssignment: "attendantAssignment",
  AttendantCard: "attendantCard",
  ParkingAttendant: "parkingAttendant",
  ParkingLocation: "parkingLocation",
  ReportCategory: "reportCategory",
  Team: "team",
  AuditLog: "auditLog",
  AuthSession: "authSession",
  PreAuthCsrf: "preAuthCsrf",
  RateLimitBucket: "rateLimitBucket",
  User: "user",
};

export async function assertTarget(prisma: PrismaClient) {
  const rows = await prisma.$queryRaw<Array<{ project: string; branch: string; database: string }>>`
    SELECT current_setting('neon.project_id', true) AS project,
           current_setting('neon.branch_id', true) AS branch,
           current_database() AS database`;
  const row = rows[0];
  if (!row || row.project !== TARGET.project || row.branch !== TARGET.branch || row.database !== TARGET.database) {
    throw new Error(
      `Target bukan ${TARGET.project}/${TARGET.branch}/${TARGET.database}. Tidak ada perubahan yang dilakukan.`,
    );
  }
  return { project: row.project, branch: row.branch, database: row.database };
}

export async function tableCounts(prisma: PrismaClient) {
  const counts: Record<string, number> = {};
  for (const table of TRUNCATE_TABLES) {
    const model = (prisma as unknown as Record<string, { count: () => Promise<number> }>)[MODEL_OF_TABLE[table]];
    counts[table] = await model.count();
  }
  return counts;
}

function plannedCounts(dataset: DemoDataset) {
  return {
    ReportEvidence: dataset.evidence.length,
    EnforcementAction: dataset.enforcement.length,
    ReportStatusLog: dataset.logs.length,
    ReportTeamAssignment: dataset.assignments.length,
    Report: dataset.reports.length,
    AttendantAssignment: dataset.placements.length,
    AttendantCard: dataset.cards.length,
    ParkingAttendant: dataset.attendants.length,
    ParkingLocation: dataset.locations.length,
    ReportCategory: dataset.categories.length,
    Team: dataset.teams.length,
    AuditLog: 0,
    AuthSession: 0,
    PreAuthCsrf: 0,
    RateLimitBucket: 0,
    User: dataset.users.length,
  } as Record<string, number>;
}

async function uploadObjects(dataset: DemoDataset) {
  const client = storage();
  const bucket = storageConfig().bucket;
  const uploaded: string[] = [];
  for (let i = 0; i < dataset.evidence.length; i++) {
    const item = dataset.evidence[i];
    const raw = await renderPlaceholder(i + 1);
    const cleaned = await stripExifAndNormalize(raw, "image/jpeg");
    await client.send(new PutObjectCommand({
      Bucket: bucket, Key: item.row.storageKey, Body: cleaned.buffer,
      ContentType: cleaned.mimeType,
    }));
    item.row.sizeBytes = cleaned.buffer.length;
    uploaded.push(item.row.storageKey);
  }
  return uploaded;
}

async function deleteObjects(keys: string[]) {
  if (keys.length === 0) return;
  const client = storage();
  await client.send(new DeleteObjectsCommand({
    Bucket: storageConfig().bucket,
    Delete: { Objects: keys.map(Key => ({ Key })) },
  }));
}

async function insertDataset(prisma: PrismaClient, dataset: DemoDataset) {
  const truncate = TRUNCATE_TABLES.map(t => `"${t}"`).join(", ");
  await prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe(`TRUNCATE TABLE ${truncate} RESTART IDENTITY CASCADE`);
    await tx.user.createMany({ data: dataset.users });
    await tx.reportCategory.createMany({ data: dataset.categories });
    await tx.parkingLocation.createMany({ data: dataset.locations });
    await tx.team.createMany({ data: dataset.teams });
    await tx.parkingAttendant.createMany({ data: dataset.attendants });
    await tx.attendantCard.createMany({ data: dataset.cards });
    await tx.attendantAssignment.createMany({ data: dataset.placements });
    await tx.report.createMany({ data: dataset.reports });
    await tx.reportStatusLog.createMany({ data: dataset.logs });
    await tx.reportTeamAssignment.createMany({ data: dataset.assignments });
    await tx.reportEvidence.createMany({ data: dataset.evidence.map(e => e.row) });
    await tx.enforcementAction.createMany({ data: dataset.enforcement });
  }, { timeout: 60_000 });
}

export async function runDemoSeed(prisma: PrismaClient, argv: string[]) {
  const apply = argv.includes("--apply");
  const confirmWipe = argv.includes("--confirm-wipe");
  const confirmReset = argv.includes("--confirm-reset");

  if (process.env.NODE_ENV === "production") throw new Error("Seed dilarang pada NODE_ENV=production");
  if (process.env.ALLOW_DEMO_SEED !== "yes") {
    throw new Error("Set ALLOW_DEMO_SEED=yes untuk mengizinkan seed di branch development");
  }

  const identity = await assertTarget(prisma);
  const before = await tableCounts(prisma);

  const password = process.env.DEMO_SEED_PASSWORD;
  if (apply && (!password || password.length < 12)) {
    throw new Error("DEMO_SEED_PASSWORD minimal 12 karakter wajib diisi untuk membangun data");
  }

  const usernameHash = await argon2.hash(password ?? "nilai-tanpa-terpakai-seed", { type: argon2.argon2id });
  const dataset = buildDemoDataset({ passwordHash: usernameHash, now: NOW });
  const after = plannedCounts(dataset);

  console.log(`target: project=${identity.project} branch=${identity.branch} database=${identity.database} (verified)`);
  console.log(`waktu acuan tetap: ${NOW.toISOString()}`);
  console.log("tabel                                sekarang  setelah");
  for (const table of TRUNCATE_TABLES) {
    console.log(`${table.padEnd(36)} ${String(before[table] ?? 0).padStart(8)} ${String(after[table] ?? 0).padStart(8)}`);
  }

  if (!apply) {
    console.log("mode: dry-run. Tidak ada baris yang diubah dan tidak ada objek yang diunggah.");
    console.log("untuk menjalankan: --apply --confirm-wipe (tambahkan --confirm-reset bila tabel sudah berisi data)");
    return;
  }
  if (!confirmWipe) throw new Error("Penghapusan data lama memerlukan --confirm-wipe");

  const existing = Object.values(before).reduce((sum, n) => sum + n, 0);
  if (existing > 0 && !confirmReset) {
    throw new Error("Tabel sudah berisi data. Tambahkan --confirm-reset untuk menghapus dan membangun ulang.");
  }

  console.log("mengunggah bukti ke bucket privat ...");
  const uploaded = await uploadObjects(dataset);
  try {
    await insertDataset(prisma, dataset);
  } catch (error) {
    console.error("penulisan database gagal, membersihkan objek yang baru diunggah");
    await deleteObjects(uploaded).catch(() => console.error("pembersihan objek gagal; perlu rekonsiliasi manual"));
    throw error;
  }

  const removed = existing;
  console.log(`baris lama dihapus: ${removed}; objek diunggah: ${uploaded.length}`);
  const finalCounts = await tableCounts(prisma);
  for (const table of TRUNCATE_TABLES) {
    if ((finalCounts[table] ?? 0) !== (after[table] ?? 0)) {
      throw new Error(`jumlah ${table} tidak sesuai rencana: ${finalCounts[table]} != ${after[table]}`);
    }
  }
  console.log("selesai: semua jumlah baris sesuai rencana.");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const prisma = (await import("../src/lib/prisma")).db();
  runDemoSeed(prisma, process.argv.slice(2))
    .catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; })
    .finally(() => prisma.$disconnect());
}
