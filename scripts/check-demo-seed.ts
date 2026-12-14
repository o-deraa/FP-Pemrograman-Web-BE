import "dotenv/config";
import argon2 from "argon2";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import sharp from "sharp";
import { REPORT_TRANSITIONS } from "../src/constants/domain";
import type { ReportStatus } from "../src/generated/prisma/enums";
import { db } from "../src/lib/prisma";
import { storage, storageConfig } from "../src/lib/storage";
import { assertTarget } from "./seed-demo";
import { NOW, SEED, STATUS_QUOTA } from "./demo-data";

const STATUSES: readonly ReportStatus[] = [
  "DIAJUKAN", "DITINJAU", "TERVERIFIKASI", "DITUGASKAN",
  "DITINDAKLANJUTI", "SELESAI", "DITOLAK",
];
const PUBLIC_STATUSES = new Set<ReportStatus>(["TERVERIFIKASI", "DITUGASKAN", "DITINDAKLANJUTI", "SELESAI"]);
const CANONICAL_STATUSES = PUBLIC_STATUSES;

const FORBIDDEN = [
  "simulasi", "fiktif", "demo", "qa", "test", "dummy", "data ini",
  "terbukti", "pelanggar", "bersalah", "sanksi",
];
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const FORBIDDEN_RE = new RegExp(`\\b(${FORBIDDEN.map(escape).join("|")})\\b`, "i");

type Row = { name: string; expected: string; actual: string; pass: boolean };
const rows: Row[] = [];
const add = (name: string, expected: string, actual: string, pass: boolean) =>
  rows.push({ name, expected, actual, pass });

const prisma = db();

try {
  const identity = await assertTarget(prisma);
  const now = new Date();

  const users = await prisma.user.findMany();
  const reports = await prisma.report.findMany({
    include: {
      statusLogs: { orderBy: { createdAt: "asc" } },
      evidence: true,
      teamAssignments: true,
    },
  });
  const teams = await prisma.team.findMany({ where: { isActive: true } });
  const activeByTeam = await prisma.reportTeamAssignment.groupBy({
    by: ["teamId"], where: { status: "AKTIF" }, _count: { _all: true },
  });

  // 1. Counts
  const admin = users.filter(u => u.role === "ADMIN").length;
  const masyarakat = users.filter(u => u.role === "MASYARAKAT").length;
  add("1a akun ADMIN", "3", String(admin), admin === 3);
  add("1b akun MASYARAKAT", "10", String(masyarakat), masyarakat === 10);
  const statusCounts = Object.fromEntries(STATUSES.map(s => [s, reports.filter(r => r.status === s).length]));
  const countsOk = STATUSES.every(s => statusCounts[s] === STATUS_QUOTA[s]);
  add("1c jumlah laporan", ">=50 dan tepat per status",
    `${reports.length} (${STATUSES.map(s => `${s}:${statusCounts[s]}`).join(" ")})`,
    reports.length >= 50 && countsOk);

  // 2. Status log paths
  const logProblems: string[] = [];
  for (const report of reports) {
    const logs = report.statusLogs;
    if (logs.length === 0) { logProblems.push(`${report.publicCode}: tanpa log`); continue; }
    if (logs[0].fromStatus !== null || logs[0].toStatus !== "DIAJUKAN") {
      logProblems.push(`${report.publicCode}: log awal bukan DIAJUKAN`);
    }
    for (let i = 1; i < logs.length; i++) {
      const prev = logs[i - 1].toStatus;
      const next = logs[i].toStatus;
      if (logs[i].fromStatus !== prev) logProblems.push(`${report.publicCode}: fromStatus ${logs[i].fromStatus} != ${prev}`);
      if (!REPORT_TRANSITIONS[prev].includes(next)) logProblems.push(`${report.publicCode}: transisi ${prev}->${next}`);
      if (logs[i].createdAt <= logs[i - 1].createdAt) logProblems.push(`${report.publicCode}: waktu log tidak naik`);
    }
    if (logs[logs.length - 1].toStatus !== report.status) {
      logProblems.push(`${report.publicCode}: log akhir ${logs[logs.length - 1].toStatus} != ${report.status}`);
    }
    if (logs[0].createdAt < report.occurredAt) logProblems.push(`${report.publicCode}: log sebelum occurredAt`);
  }
  add("2 riwayat status legal dan cocok", "0 pelanggaran", logProblems.length === 0 ? "0" : `${logProblems.length}: ${logProblems.slice(0, 3).join("; ")}`, logProblems.length === 0);

  // 3. Team capacity
  const activeOf = (teamId: string) => activeByTeam.find(x => x.teamId === teamId)?._count._all ?? 0;
  const overCapacity = teams.filter(t => activeOf(t.id) > t.maxActiveAssignments);
  const full = teams.filter(t => activeOf(t.id) === t.maxActiveAssignments);
  const capacityOk = overCapacity.length === 0 && full.length === 1;
  add("3 kapasitas tim", "tidak ada yang melebihi, tepat 1 tim penuh",
    `tim:${teams.length} penuh:${full.length} lebih:${overCapacity.length}`, capacityOk);

  // 4. Publication
  const publishProblems: string[] = [];
  const published = reports.filter(r => r.publishLocation);
  for (const report of reports) {
    if (report.publishLocation && !PUBLIC_STATUSES.has(report.status)) publishProblems.push(`${report.publicCode}: status ${report.status}`);
    if (report.publishLocation && !report.publicLocationApprovedAt) publishProblems.push(`${report.publicCode}: tanpa approvedAt`);
    if (report.publishLocation && !report.publicDescription) publishProblems.push(`${report.publicCode}: tanpa publicDescription`);
  }
  const eligible = reports.filter(r => PUBLIC_STATUSES.has(r.status));
  add("4 publikasi", `hanya status publik, approvedAt terisi, sekitar setengah dari ${eligible.length}`,
    `${published.length} publikasi, ${publishProblems.length} pelanggaran`,
    publishProblems.length === 0 && published.length >= Math.floor(eligible.length * 0.4) && published.length <= Math.ceil(eligible.length * 0.6));

  // 5. Duplicate rejections
  const duplicateProblems: string[] = [];
  const dupRejects = reports.filter(r => r.status === "DITOLAK" && r.rejectionReason === "DUPLIKAT");
  const byId = new Map(reports.map(r => [r.id, r]));
  for (const report of dupRejects) {
    const canonical = report.duplicateOfReportId ? byId.get(report.duplicateOfReportId) : undefined;
    if (!canonical) duplicateProblems.push(`${report.publicCode}: kanonis tidak ada`);
    else if (!CANONICAL_STATUSES.has(canonical.status)) duplicateProblems.push(`${report.publicCode}: kanonis berstatus ${canonical.status}`);
    else if (canonical.duplicateOfReportId !== null) duplicateProblems.push(`${report.publicCode}: kanonis adalah duplikat`);
    else if (canonical.id === report.id) duplicateProblems.push(`${report.publicCode}: merujuk dirinya`);
  }
  const nonDupRejects = reports.filter(r => r.status === "DITOLAK" && r.rejectionReason !== "DUPLIKAT");
  add("5 penolakan duplikat", "3 duplikat sah, 5 alasan lain",
    `${dupRejects.length} duplikat, ${nonDupRejects.length} lainnya, ${duplicateProblems.length} pelanggaran`,
    dupRejects.length === 3 && nonDupRejects.length === 5 && duplicateProblems.length === 0);

  // 6. occurredAt
  const future = reports.filter(r => r.occurredAt > now);
  add("6 occurredAt", "tidak ada di masa depan", `${future.length} laporan melewati sekarang`, future.length === 0);

  // 7 + 8. Evidence presence, object existence, metadata, text
  const evidenceProblems: string[] = [];
  const missingObjects: string[] = [];
  const exifObjects: string[] = [];
  const bucket = storageConfig().bucket;
  const client = storage();
  const sizes = new Map<string, number>();
  for (const report of reports) {
    if (report.evidence.length < 1 || report.evidence.length > 3) {
      evidenceProblems.push(`${report.publicCode}: ${report.evidence.length} bukti`);
    }
  }
  for (const item of reports.flatMap(r => r.evidence)) {
    if (sizes.has(item.storageKey)) continue;
    try {
      const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: item.storageKey }));
      const bytes = await object.Body!.transformToByteArray();
      sizes.set(item.storageKey, bytes.length);
      if (item.sizeBytes !== bytes.length) evidenceProblems.push(`${item.storageKey}: sizeBytes ${item.sizeBytes} != ${bytes.length}`);
      const meta = await sharp(Buffer.from(bytes)).metadata();
      if (meta.exif || meta.xmp) exifObjects.push(item.storageKey);
    } catch {
      missingObjects.push(item.storageKey);
    }
  }
  add("7 bukti 1-3 dan ada di bucket", "setiap laporan 1-3, semua kunci ada",
    `${evidenceProblems.length} masalah jumlah, ${missingObjects.length} kunci hilang`,
    evidenceProblems.length === 0 && missingObjects.length === 0);

  const texts: Array<[string, string]> = [];
  for (const u of users) texts.push([`User:${u.email}`, u.name]);
  for (const c of await prisma.reportCategory.findMany()) texts.push([`Category:${c.name}`, `${c.name}`]);
  for (const l of await prisma.parkingLocation.findMany()) texts.push([`Location:${l.code}`, `${l.name} ${l.addressNote ?? ""}`]);
  for (const t of teams) texts.push([`Team:${t.name}`, t.name]);
  for (const a of await prisma.parkingAttendant.findMany()) texts.push([`Attendant:${a.code}`, `${a.name} ${a.code}`]);
  for (const r of reports) {
    texts.push([`Report:${r.publicCode}`, r.title]);
    texts.push([`Report:${r.publicCode}`, r.description]);
    if (r.publicDescription) texts.push([`Report:${r.publicCode}`, r.publicDescription]);
    if (r.rejectionNote) texts.push([`Report:${r.publicCode}`, r.rejectionNote]);
    if (r.locationNote) texts.push([`Report:${r.publicCode}`, r.locationNote]);
    for (const log of r.statusLogs) if (log.note) texts.push([`Log:${r.publicCode}`, log.note]);
    for (const a of r.teamAssignments) if (a.note) texts.push([`Assign:${r.publicCode}`, a.note]);
  }
  for (const e of await prisma.enforcementAction.findMany()) texts.push([`Action:${e.id}`, e.summary]);
  const hits = texts.filter(([, value]) => FORBIDDEN_RE.test(value));
  add("8a kata terlarang", "0 baris", hits.length === 0 ? "0" : `${hits.length} baris, mis. ${hits.slice(0, 2).map(h => h[0]).join(", ")}`, hits.length === 0);
  add("8b EXIF/GPS bukti", "0 objek bermetadata", exifObjects.length === 0 ? "0" : `${exifObjects.length}: ${exifObjects.slice(0, 2).join(", ")}`, exifObjects.length === 0);

  // 9. Accounts
  const password = process.env.DEMO_SEED_PASSWORD;
  const demoUsers = users.filter(u => u.email.endsWith("@jagaparkir.test"));
  const badLogin: string[] = [];
  if (!password || password.length < 12) {
    badLogin.push("DEMO_SEED_PASSWORD tidak tersedia");
  } else {
    for (const user of demoUsers) {
      if (!await argon2.verify(user.passwordHash, password)) badLogin.push(`${user.email}: password gagal`);
    }
    if (await argon2.verify(demoUsers[0]?.passwordHash ?? "", `${password}-salah`)) badLogin.push("password salah justru diterima");
  }
  add("9 login 13 akun", "13 akun cocok, password salah ditolak",
    `${demoUsers.length} akun, ${badLogin.length} masalah`, demoUsers.length === 13 && badLogin.length === 0);

  console.log(`target: project=${identity.project} branch=${identity.branch} database=${identity.database} (verified)`);
  console.log(`seed tetap: ${SEED}; acuan waktu: ${NOW.toISOString()}`);
  console.log("");
  console.log(`${"pemeriksaan".padEnd(34)} ${"diharapkan".padEnd(44)} ${"hasil".padEnd(44)} status`);
  for (const row of rows) {
    console.log(`${row.name.padEnd(34)} ${row.expected.padEnd(44)} ${row.actual.padEnd(44)} ${row.pass ? "PASS" : "FAIL"}`);
  }
  const failed = rows.filter(r => !r.pass).length;
  console.log("");
  console.log(failed === 0 ? `SEMUA LULUS (${rows.length}/${rows.length})` : `GAGAL (${failed}/${rows.length} tidak lulus)`);
  if (failed > 0) process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
