# Hasil verifikasi rebuild data presentasi

Perintah: `npx tsx scripts/check-demo-seed.ts`
Target: `falling-pine-56793455` / `br-summer-feather-biw5tzqf` / `neondb` (diverifikasi dari database).
Seed tetap `20261214`; acuan waktu `2026-12-13T23:00:00Z`.
Tidak ada password, connection string, atau kredensial bucket di output ini.

| Pemeriksaan | Diharapkan | Hasil | Status |
| --- | --- | --- | --- |
| 1a akun ADMIN | 3 | 3 | PASS |
| 1b akun MASYARAKAT | 10 | 10 | PASS |
| 1c jumlah laporan | >=50 dan tepat per status | 56 (`DIAJUKAN:8 DITINJAU:6 TERVERIFIKASI:10 DITUGASKAN:6 DITINDAKLANJUTI:6 SELESAI:12 DITOLAK:8`) | PASS |
| 2 riwayat status legal dan cocok | 0 pelanggaran | 0 | PASS |
| 3 kapasitas tim | tidak ada yang melebihi, tepat 1 tim penuh | tim:4 penuh:1 lebih:0 | PASS |
| 4 publikasi | hanya status publik, approvedAt terisi, sekitar setengah dari 34 | 17 publikasi, 0 pelanggaran | PASS |
| 5 penolakan duplikat | 3 duplikat sah, 5 alasan lain | 3 duplikat, 5 lainnya, 0 pelanggaran | PASS |
| 6 occurredAt | tidak ada di masa depan | 0 laporan melewati sekarang | PASS |
| 7 bukti 1-3 dan ada di bucket | setiap laporan 1-3, semua kunci ada | 0 masalah jumlah, 0 kunci hilang | PASS |
| 8a kata terlarang | 0 baris | 0 | PASS |
| 8b EXIF/GPS bukti | 0 objek bermetadata | 0 | PASS |
| 9 login 13 akun | 13 akun cocok, password salah ditolak | 13 akun, 0 masalah | PASS |

**SEMUA LULUS (12/12).**

## Jumlah baris: dry-run vs setelah rebuild

| Tabel | Sebelum | Dry-run / setelah |
| --- | --- | --- |
| User | 15 | 13 |
| Report | 48 | 56 |
| ReportStatusLog | 163 | 200 |
| ReportEvidence | 23 | 119 |
| EnforcementAction | 5 | 12 |
| ReportTeamAssignment | 19 | 24 |
| ParkingLocation | 10 | 12 |
| ParkingAttendant | 16 | 24 |
| AttendantCard | 15 | 24 |
| AttendantAssignment | 14 | 30 |
| ReportCategory | 10 | 8 |
| Team | 6 | 4 |
| AuditLog | 38 | 0 |
| AuthSession | 0 | 0 |
| PreAuthCsrf | 0 | 0 |
| RateLimitBucket | 0 | 0 |

Baris lama yang dihapus: 382. Objek bukti yang diunggah: 119.
