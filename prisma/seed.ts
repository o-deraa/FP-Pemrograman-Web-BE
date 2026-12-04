import "dotenv/config";
import argon2 from "argon2";
import { db } from "../src/lib/prisma";

// FICTIONAL dataset. Idempotent via upsert. DO NOT run on production database.
async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Seed demo dilarang pada NODE_ENV=production");
  if (process.env.ALLOW_DEMO_SEED !== "yes") throw new Error("Set ALLOW_DEMO_SEED=yes untuk mengizinkan seed di branch development");
  const pwd = process.env.DEMO_SEED_PASSWORD;
  if (!pwd || pwd.length < 12) throw new Error("Isi DEMO_SEED_PASSWORD dengan password demo >=12 karakter pada .env (jangan commit)");
  const prisma = db();
  const hash = await argon2.hash(pwd, { type: argon2.argon2id });
  const u = [
    { id: "demo-user-admin", name: "Admin Simulasi", email: "admin@jagaparkir.test", role: "ADMIN" as const },
    ...[1, 2, 3].map(n => ({ id: `demo-user-${n}`, name: `Warga Simulasi ${n}`, email: `warga${n}@jagaparkir.test`, role: "MASYARAKAT" as const })),
  ];
  for (const x of u) await prisma.user.upsert({ where: { id: x.id }, create: { ...x, passwordHash: hash }, update: { name: x.name, role: x.role } });
  const categories = ["Pungutan tidak resmi", "Tarif tidak sesuai", "Pembayaran tidak sesuai ketentuan", "Parkir menghalangi akses", "Dugaan intimidasi"];
  for (let i=0;i<categories.length;i++) await prisma.reportCategory.upsert({ where: { id: `demo-category-${i+1}` }, create: { id:`demo-category-${i+1}`, name: categories[i] }, update: { name: categories[i] } });
  for (let i=1;i<=8;i++) {
    const id = `demo-location-${String(i).padStart(2,'0')}`;
    await prisma.parkingLocation.upsert({ where: { id }, create: {
      id, code:`LOC-DEMO-${String(i).padStart(2,'0')}`, name:`Titik Parkir Simulasi ${i}`,
      addressNote: "Data fiktif untuk keperluan akademik; bukan titik resmi Dishub",
      latitude: -7.26 - (i * 0.003), longitude: 112.72 + (i*0.002), status: i===8 ? "MENUNGGU_VERIFIKASI" : "RESMI_AKTIF",
    }, update: { name:`Titik Parkir Simulasi ${i}` } });
  }
  for (let i=1;i<=12;i++) {
    const id = `demo-attendant-${String(i).padStart(2,'0')}`;
    await prisma.parkingAttendant.upsert({ where: { id }, create: { id, code:`JKS-DEMO-${String(i).padStart(3,'0')}`, name:`Petugas Simulasi ${i}` }, update: { name:`Petugas Simulasi ${i}` } });
    await prisma.attendantCard.upsert({ where: { id:`demo-card-${i}` }, create: {
      id:`demo-card-${i}`, attendantId:id, cardNumber:`KTA-DEMO-${String(i).padStart(3,'0')}`,
      status: i===11 ? "DIBEKUKAN" : i===12 ? "DICABUT" : "AKTIF",
      validFrom: new Date('2026-01-01T00:00:00Z'), validUntil: new Date(i===10?'2026-06-30T00:00:00Z':'2027-12-31T00:00:00Z'),
    }, update: {} });
    const locNum=((i-1)%8)+1;
    const assignmentId=`demo-placement-${i}`;
    await prisma.attendantAssignment.upsert({ where: { id:assignmentId }, create: { id:assignmentId, attendantId:id, locationId:`demo-location-${String(locNum).padStart(2,'0')}`, startAt:new Date('2026-01-01T00:00:00Z') }, update: {} });
  }
  for (let i=1;i<=3;i++) await prisma.team.upsert({ where: { id:`demo-team-${i}` }, create:{ id:`demo-team-${i}`, name:`Tim Pemeriksaan Simulasi ${i}`, maxActiveAssignments:5 }, update:{} });
  const statuses = ["DIAJUKAN", "DITINJAU", "TERVERIFIKASI", "DITUGASKAN", "DITINDAKLANJUTI", "SELESAI", "DITOLAK"] as const;
  for (let i=1;i<=30;i++) {
    const id=`demo-report-${String(i).padStart(3,'0')}`;
    const status=statuses[(i-1)%statuses.length];
    const duplicate=(status==="DITOLAK" && i>7);
    const reference=duplicate ? 'demo-report-001' : null;
    const sourceIndex = 1; // Semua duplikat simulasi menunjuk ke canonical valid #001
    const info={ title:`Dugaan pelanggaran parkir simulasi ${i}`, description:`Data demo fiktif untuk pengujian proses bisnis dan dashboard (${i}).`,
      status, rejectionReason: duplicate ? "DUPLIKAT" as const : status==="DITOLAK" ? "BUKTI_TIDAK_MEMADAI" as const : null,
      duplicateOfReportId: reference, parkingLocationId:`demo-location-${String((((duplicate?sourceIndex:i)-1)%8)+1).padStart(2,'0')}`,
      categoryId:`demo-category-${(((duplicate?sourceIndex:i)-1)%5)+1}`, reporterId:`demo-user-${((i-1)%3)+1}`,
      latitude:-7.26,longitude:112.72,occurredAt:new Date(Date.UTC(2026,10,1+(duplicate?sourceIndex:i)%27,10,0)),
    };
    await prisma.report.upsert({ where:{id}, create:{id, publicCode:`PW-DEMO-${String(i).padStart(3,'0')}`,...info}, update:{ title:info.title } });
    // Build realistic status history (no illegal status jumps in fixtures).
    const transitions = status === "DITOLAK"
      ? ["DIAJUKAN", "DITINJAU", "DITOLAK"] as const
      : (["DIAJUKAN", "DITINJAU", "TERVERIFIKASI", "DITUGASKAN", "DITINDAKLANJUTI", "SELESAI"] as const)
          .slice(0, ["DIAJUKAN", "DITINJAU", "TERVERIFIKASI", "DITUGASKAN", "DITINDAKLANJUTI", "SELESAI"].indexOf(status)+1);
    for (let j=0;j<transitions.length;j++) {
      await prisma.reportStatusLog.upsert({where:{id:`demo-log-${i}-${j}`},create:{
        id:`demo-log-${i}-${j}`, reportId:id, actorId: 'demo-user-admin',
        fromStatus: j===0 ? null : transitions[j-1], toStatus:transitions[j],
        note: status==='DITOLAK' && j===transitions.length-1 ? (duplicate ? 'Simulasi duplikat dari laporan kanonis #001':'Bukti tidak memadai (simulasi)') : 'Perubahan status simulasi',
      },update:{}});
    }
    if (["DITUGASKAN", "DITINDAKLANJUTI", "SELESAI"].includes(status)) {
      await prisma.reportTeamAssignment.upsert({where:{id:`demo-assign-${i}`}, create:{
        id:`demo-assign-${i}`,reportId:id,teamId:`demo-team-${((i-1)%3)+1}`,
        status: status==='SELESAI' ? 'SELESAI':'AKTIF',
        completedAt: status==='SELESAI' ? new Date('2026-12-01T10:00:00Z') : null,
        note:'Penugasan fiktif seed',
      },update:{}});
    }
  }
  console.log("Seed simulasi: 4 users, 8 locations, 12 attendants/KTA, 30 reports, status timeline + assignments (idempotent). Tidak ada akun resmi.");
  await prisma.$disconnect();
}
main().catch(() => { console.error("Seed gagal. Pastikan database development sudah dimigrasi dan semua variabel sudah benar."); process.exitCode=1; });
