# Rencana rebuild data presentasi

## Identitas target

Rebuild hanya boleh berjalan pada tiga nilai ini, diperiksa dari dalam database sebelum operasi apa pun:

| Nilai | Target |
| --- | --- |
| project | `falling-pine-56793455` |
| branch | `br-summer-feather-biw5tzqf` |
| database | `neondb` |

`scripts/seed-demo.ts` memanggil `assertTarget()` pada setiap mode. `prisma/seed.ts` juga memegang guard yang sama (tidak dihapus, tidak ada flag bypass global). Bila salah satu nilai berbeda, skrip berhenti tanpa menulis.

## Backup

| Item | Nilai |
| --- | --- |
| Nama branch | `backup-pre-demo-20261214-1000` |
| Branch id | `br-dawn-hall-bir25943` |
| Sumber | `br-summer-feather-biw5tzqf` |
| Status | dibuat lewat Neon Console atas persetujuan pemilik produk |
| Parent | `br-summer-feather-biw5tzqf` — dikonfirmasi pemilik produk di Neon Console |
| Verifikasi jumlah baris | dikonfirmasi pemilik: `User` 15, `Report` 48, `ParkingLocation` 10, `ParkingAttendant` 16; sama dengan dry-run |

Backup diverifikasi dengan membandingkan jumlah baris `User`, `Report`, `ParkingLocation`, dan `ParkingAttendant` pada branch backup dengan nilai sebelum rebuild (lihat `DEMO_SEED_DRYRUN.md`). Angka backup dibaca pemilik lewat Neon SQL Editor; agent tidak membaca, mencetak, atau menyimpan connection string. Branch backup tidak dihapus sampai pemilik memutuskan.

**Gerbang:** lulus. Backup dikonfirmasi, empat angka cocok dengan dry-run, rebuild dijalankan, dan `scripts/check-demo-seed.ts` lulus 12/12. Hasil lengkap ada di `DEMO_SEED_CHECK.md`.

## Urutan operasi

1. Backup (di atas). Bila gagal, tidak ada langkah berikutnya.
2. Dry-run: `ALLOW_DEMO_SEED=yes npx tsx scripts/seed-demo.ts` (tanpa flag tulis). Mencetak identitas, tabel yang akan di-truncate, jumlah sekarang, dan jumlah rencana. Hasil disimpan di `DEMO_SEED_DRYRUN.md`.
3. Hapus + bangun: `ALLOW_DEMO_SEED=yes npx tsx scripts/seed-demo.ts --apply --confirm-wipe --confirm-reset`.
   - Bukti diunggah dulu ke bucket privat.
   - Satu transaksi: `TRUNCATE` tabel aplikasi dengan `RESTART IDENTITY CASCADE`, lalu semua baris baru.
   - Bila transaksi gagal, objek yang baru diunggah dihapus kembali dan proses berhenti.
   - Skema, migration, dan extension tidak disentuh. `_prisma_migrations` tidak pernah di-truncate.
4. Verifikasi: `npx tsx scripts/check-demo-seed.ts`. Sembilan pemeriksaan dicetak sebagai tabel PASS/FAIL; kegagalan apa pun menghentikan proses pelaporan.

Jalankan ulang hanya dengan `--confirm-reset`; tanpa itu skrip menolak bila tabel sudah berisi data.

## Jumlah baris rencana

| Tabel | Jumlah |
| --- | --- |
| User | 13 (3 ADMIN, 10 MASYARAKAT) |
| ReportCategory | 8 (7 aktif, 1 nonaktif) |
| ParkingLocation | 12 (10 RESMI_AKTIF, 2 MENUNGGU_VERIFIKASI) |
| Team | 4 (kapasitas 3, 4, 5, 4) |
| ParkingAttendant | 24 |
| AttendantCard | 24 |
| AttendantAssignment | 30 (24 aktif, 6 historis tertutup) |
| Report | 56 |
| ReportStatusLog | 200 |
| ReportTeamAssignment | 24 (12 aktif, 12 selesai) |
| ReportEvidence | 119 |
| EnforcementAction | 12 |
| AuditLog, AuthSession, PreAuthCsrf, RateLimitBucket | dikosongkan |

Status laporan: DIAJUKAN 8, DITINJAU 6, TERVERIFIKASI 10, DITUGASKAN 6, DITINDAKLANJUTI 6, SELESAI 12, DITOLAK 8.

## Keputusan yang diambil tanpa persetujuan tambahan

1. **KTA duplikat: keputusan pemilik, opsi A.** `AttendantCard.cardNumber` tetap `@unique` dan skema tidak diubah. Kasus duplikat nomor KTA hanya ditampilkan sebagai teks penjelasan di UI, tanpa baris data duplikat. Sebagai gantinya dataset memuat 4 KTA kedaluwarsa (`validUntil` lampau, status tetap `AKTIF`) dan 1 KTA tidak valid (`DIBEKUKAN`).
2. **Pemeriksaan login memakai `argon2.verify` terhadap `passwordHash` tersimpan.** Ini inti pemeriksaan kredensial yang sama dengan jalur login, tanpa memerlukan server HTTP berjalan dan tanpa melewati rate limit.
3. **`PasswordResetToken` tidak ada di database development saat ini** (migration `20261213_p7_password_reset` belum diterapkan). Tabel itu tidak termasuk daftar truncate eksplisit; bila nanti ada, `TRUNCATE ... CASCADE` pada `User` akan ikut mengosongkannya.
4. **`prisma/seed.ts` menjadi pembungkus.** Tanpa flag ia hanya mencetak rencana; penghapusan tetap memerlukan `--apply --confirm-wipe`. Ini mencegah `npm run db:seed` menghapus data secara tidak sengaja.
5. **Bukti foto adalah placeholder abstrak** (bentuk jalan dan kendaraan tanpa wajah, pelat, atau teks). EXIF dihapus dengan `stripExifAndNormalize` milik aplikasi, sehingga tidak ada GPS.
6. **Rekurensi memakai `recurrenceOfReportId`** pada laporan kedua di lokasi yang sama; keduanya tidak ditandai duplikat.

## Perintah

```bash
ALLOW_DEMO_SEED=yes npx tsx scripts/seed-demo.ts
ALLOW_DEMO_SEED=yes npx tsx scripts/seed-demo.ts --apply --confirm-wipe --confirm-reset
npx tsx scripts/check-demo-seed.ts
```
