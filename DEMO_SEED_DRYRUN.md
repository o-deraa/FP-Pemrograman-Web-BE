# Dry-run rebuild data presentasi

Perintah: `ALLOW_DEMO_SEED=yes npx tsx scripts/seed-demo.ts` (mode baca saja, tanpa flag tulis).
Tidak ada connection string, password, atau kredensial bucket di output ini.

```text
target: project=falling-pine-56793455 branch=br-summer-feather-biw5tzqf database=neondb (verified)
waktu acuan tetap: 2026-12-13T23:00:00.000Z
tabel                                sekarang  setelah
ReportEvidence                             23      119
EnforcementAction                           5       12
ReportStatusLog                           163      200
ReportTeamAssignment                       19       24
Report                                     48       56
AttendantAssignment                        14       30
AttendantCard                              15       24
ParkingAttendant                           16       24
ParkingLocation                            10       12
ReportCategory                             10        8
Team                                        6        4
AuditLog                                   38        0
AuthSession                                 0        0
PreAuthCsrf                                 0        0
RateLimitBucket                             0        0
User                                       15       13
mode: dry-run. Tidak ada baris yang diubah dan tidak ada objek yang diunggah.
untuk menjalankan: --apply --confirm-wipe (tambahkan --confirm-reset bila tabel sudah berisi data)
```

Tabel yang akan di-truncate adalah semua tabel di atas; skema, migration, dan `_prisma_migrations` tidak disentuh.
