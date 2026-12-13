import "dotenv/config";
import { createHash, randomBytes } from "node:crypto";
import argon2 from "argon2";
import { db } from "../src/lib/prisma";

// Stable UUID-format IDs derived only from fictional fixture keys.
const id = (key: string) => {
  const hex = createHash("sha256").update(`jaga-parkir-p3:${key}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};

// FICTIONAL dataset. Idempotent via upsert. DO NOT run on production database.
async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Seed demo dilarang pada NODE_ENV=production");
  if (process.env.ALLOW_DEMO_SEED !== "yes") throw new Error("Set ALLOW_DEMO_SEED=yes untuk mengizinkan seed di branch development");
  const pwd = process.env.DEMO_SEED_PASSWORD;
  if (pwd && pwd.length < 12) throw new Error("DEMO_SEED_PASSWORD harus minimal 12 karakter");
  const prisma = db();
  const target = await prisma.$queryRaw<Array<{ project: string; branch: string; database: string }>>`
    SELECT current_setting('neon.project_id', true) AS project,
           current_setting('neon.branch_id', true) AS branch,
           current_database() AS database`;
  if (target[0]?.project !== "falling-pine-56793455" || target[0]?.branch !== "br-summer-feather-biw5tzqf" || target[0]?.database !== "neondb") {
    throw new Error("Target seed bukan branch development Jaga Parkir yang disetujui");
  }
  // Without an explicit demo password, accounts get an unknown random password.
  const hash = await argon2.hash(pwd ?? randomBytes(32).toString("hex"), { type: argon2.argon2id });
  const u = [
    { id: id("user-admin"), name: "Admin Simulasi", email: "admin@jagaparkir.test", role: "ADMIN" as const },
    ...[1, 2, 3].map(n => ({ id: id(`user-${n}`), name: `Warga Simulasi ${n}`, email: `warga${n}@jagaparkir.test`, role: "MASYARAKAT" as const })),
  ];
  for (const x of u) await prisma.user.upsert({ where: { id: x.id }, create: { ...x, passwordHash: hash }, update: {} });
  const categories = ["Pungutan tidak resmi", "Tarif tidak sesuai", "Pembayaran tidak sesuai ketentuan", "Parkir menghalangi akses", "Dugaan intimidasi"];
  // Only these five fixtures are published; QA/test categories created by other teams
  // stay hidden because nothing sets isPublic on them.
  for (let i=0;i<categories.length;i++) await prisma.reportCategory.upsert({
    where: { id: id(`category-${i+1}`) },
    create: { id:id(`category-${i+1}`), name: categories[i], isPublic: true },
    update: { isPublic: true },
  });
  for (let i=1;i<=8;i++) {
    const locationId = id(`location-${i}`);
    await prisma.parkingLocation.upsert({ where: { id: locationId }, create: {
      id:locationId, code:`LOC-DEMO-${String(i).padStart(2,'0')}`, name:`Titik Parkir Simulasi ${i}`,
      addressNote: "Data fiktif untuk keperluan akademik; bukan titik resmi Dishub",
      latitude: -7.26 - (i * 0.003), longitude: 112.72 + (i*0.002), status: i===8 ? "MENUNGGU_VERIFIKASI" : "RESMI_AKTIF", sourceType: "SIMULASI",
      // Only the active demo locations are meant to be seen publicly (fail-closed default).
      isPublic: i !== 8,
    }, update: { isPublic: i !== 8 } });
  }
  for (let i=1;i<=12;i++) {
    const attendantId = id(`attendant-${i}`);
    await prisma.parkingAttendant.upsert({ where: { id:attendantId }, create: { id:attendantId, code:`JKS-DEMO-${String(i).padStart(3,'0')}`, name:`Petugas Simulasi ${i}`, sourceType:"SIMULASI", isPublic: true }, update: { isPublic: true } });
    await prisma.attendantCard.upsert({ where: { id:id(`card-${i}`) }, create: {
      id:id(`card-${i}`), attendantId, cardNumber:`KTA-DEMO-${String(i).padStart(3,'0')}`,
      status: i===11 ? "DIBEKUKAN" : i===12 ? "DICABUT" : "AKTIF",
      validFrom: new Date('2026-01-01T00:00:00Z'), validUntil: new Date(i===10?'2026-06-30T00:00:00Z':'2027-12-31T00:00:00Z'),
    }, update: {} });
    const locNum=((i-1)%8)+1;
    await prisma.attendantAssignment.upsert({ where: { id:id(`placement-${i}`) }, create: { id:id(`placement-${i}`), attendantId, locationId:id(`location-${locNum}`), startAt:new Date('2026-01-01T00:00:00Z') }, update: {} });
  }
  for (let i=1;i<=3;i++) await prisma.team.upsert({ where: { id:id(`team-${i}`) }, create:{ id:id(`team-${i}`), name:`Tim Pemeriksaan Simulasi ${i}`, maxActiveAssignments:5 }, update:{} });
  const statuses = ["DIAJUKAN", "DITINJAU", "TERVERIFIKASI", "DITUGASKAN", "DITINDAKLANJUTI", "SELESAI", "DITOLAK"] as const;
  for (let i=1;i<=30;i++) {
    const reportId=id(`report-${i}`);
    const status=statuses[(i-1)%statuses.length];
    const duplicate=(status==="DITOLAK" && i>7);
    const canonical=duplicate ? i-2 : i;
    const reference=duplicate ? id(`report-${canonical}`) : null;
    const publishable = ["TERVERIFIKASI", "DITUGASKAN", "DITINDAKLANJUTI", "SELESAI"].includes(status);
    const approvedAt = new Date(Date.UTC(2026, 10, 2 + (canonical % 20), 9, 0));
    const info={ title:`Dugaan pelanggaran parkir simulasi ${i}`, description:`Data demo fiktif untuk pengujian proses bisnis dan dashboard (${i}).`,
      status, rejectionReason: duplicate ? "DUPLIKAT" as const : status==="DITOLAK" ? "BUKTI_TIDAK_MEMADAI" as const : null,
      duplicateOfReportId: reference, parkingLocationId:id(`location-${((canonical-1)%8)+1}`),
      categoryId:id(`category-${((canonical-1)%5)+1}`), reporterId:id(`user-${((i-1)%3)+1}`),
      latitude:-7.26,longitude:112.72,occurredAt:new Date(Date.UTC(2026,10,1+canonical%27,10,0)),
      locationSource:"MANUAL" as const, locationConfirmed:true,
      // Published fixtures are exactly the ones whose status is eligible for publication;
      // DIAJUKAN, DITINJAU, and DITOLAK stay private (no publication approval).
      publishLocation: publishable,
      publicLocationApprovedAt: publishable ? approvedAt : null,
      publicDescription: publishable ? `Ringkasan publik simulasi ${i}: laporan ini telah diverifikasi dan ditayangkan sebagai dugaan pelanggaran.` : null,
    };
    await prisma.report.upsert({ where:{id:reportId}, create:{id:reportId, publicCode:`PW-DEMO-${String(i).padStart(3,'0')}`,...info}, update:{
      publishLocation: info.publishLocation,
      publicLocationApprovedAt: info.publicLocationApprovedAt,
      publicDescription: info.publicDescription,
    }});
    // Build realistic status history (no illegal status jumps in fixtures).
    const transitions = status === "DITOLAK"
      ? ["DIAJUKAN", "DITINJAU", "DITOLAK"] as const
      : (["DIAJUKAN", "DITINJAU", "TERVERIFIKASI", "DITUGASKAN", "DITINDAKLANJUTI", "SELESAI"] as const)
          .slice(0, ["DIAJUKAN", "DITINJAU", "TERVERIFIKASI", "DITUGASKAN", "DITINDAKLANJUTI", "SELESAI"].indexOf(status)+1);
    for (let j=0;j<transitions.length;j++) {
      await prisma.reportStatusLog.upsert({where:{id:id(`log-${i}-${j}`)},create:{
        id:id(`log-${i}-${j}`), reportId, actorId: id("user-admin"),
        fromStatus: j===0 ? null : transitions[j-1], toStatus:transitions[j],
        note: status==='DITOLAK' && j===transitions.length-1 ? (duplicate ? `Simulasi duplikat dari laporan kanonis #${canonical}`:'Bukti tidak memadai (simulasi)') : 'Perubahan status simulasi',
      },update:{}});
    }
    if (["DITUGASKAN", "DITINDAKLANJUTI", "SELESAI"].includes(status)) {
      await prisma.reportTeamAssignment.upsert({where:{id:id(`assign-${i}`)}, create:{
        id:id(`assign-${i}`),reportId,teamId:id(`team-${((i-1)%3)+1}`),
        status: status==='SELESAI' ? 'SELESAI':'AKTIF',
        completedAt: status==='SELESAI' ? new Date('2026-12-01T10:00:00Z') : null,
        note:'Penugasan fiktif seed',
      },update:{}});
    }
  }
  console.log("Seed simulasi: 4 users, 5 categories, 8 locations, 12 attendants/KTA/placements, 3 teams, 30 reports + timeline/assignments. Fixture laporan tidak memiliki foto fisik.");
  await prisma.$disconnect();
}
main().catch(() => { console.error("Seed gagal. Pastikan database development sudah dimigrasi dan semua variabel sudah benar."); process.exitCode=1; });
