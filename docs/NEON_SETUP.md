# Neon hookup — untuk ketua kelompok

1. Login ke https://console.neon.tech di browsermu sendiri.
2. Buat project **parkirwarga-dev** (atau nama bebas). Untuk testing, gunakan branch development/disposable. Jangan memakai database pekerjaan lain.
3. Di **Connect** ambil dua string PostgreSQL: pooled (runtime `DATABASE_URL_POOLED`; fallback `DATABASE_URL`) dan direct (migrasi `DIRECT_URL`; fallback `DATABASE_URL`). Jika UI hanya memberikan satu, gunakan direct untuk keduanya pada development kecil; pastikan SSL sesuai string dari Neon.
4. Di **Connect > Storage**, buat bucket **PRIVATE**, mis. `parkirwarga-evidence`, lalu ambil endpoint, region, scoped credential. Isi file backend `.env` dari `.env.example`. `STORAGE_S3_*` adalah nama kanonis; alias `AWS_*`/`S3_BUCKET` dari Neon juga diterima. Kredensial dengan akses read/write diperlukan untuk smoke test; jangan memberi permission lebih luas dari kebutuhan.
5. Untuk P3 gunakan `npm install`, `npm run db:generate`, `./node_modules/.bin/prisma validate`, dan `./node_modules/.bin/prisma migrate status`. Cocokkan project/branch/database direct dan pooled dengan Neon Console sebelum operasi tulis. Review SQL `prisma/migrations/20261205_p3_initial/migration.sql`, lalu `npm run db:deploy` hanya pada target development yang disetujui; periksa status ulang. Jalankan `ALLOW_DEMO_SEED=yes npm run db:seed` dua kali dan bandingkan jumlah fixture. Jangan memakai `migrate reset`, `db push`, atau shadow database yang belum disetujui. `neon:smoke` menulis dan menghapus Object Storage, jadi tidak termasuk P3.
6. Buka terminal lain untuk frontend: `.env.local` opsional; tanpa file itu frontend memakai `/api/v1` dan Vite mem-proxy `/api` ke `http://localhost:3000`. Jalankan `npm install` & `npm run dev`. Halaman awal menunjukkan status HTTP, Neon DB, dan data seed.
7. Jangan masukkan NEON_API_KEY, connection string DB, atau storage key ke FE. Tidak perlu memberiku akses akun, password, atau kartu kredit.

## Troubleshooting
- `DATABASE_UNAVAILABLE`: cek `.env`, URL koneksi, jaringan/SSL, migrasi.
- `/api/v1/dev/neon-status` 404: set `ENABLE_DEV_ENDPOINTS=true` pada development; endpoint tetap 404 di production.
- Prisma generate gagal: pastikan install lengkap dan Prisma CLI/Client menggunakan **versi 7.10.1 yang sama**.
- S3 signature/bucket error: pastikan endpoint berasal dari **branch sama**, `forcePathStyle=true` sudah dikonfigurasi, scope `storage:read` & `storage:write`, serta bucket private benar-benar ada.
- Secret berisi karakter khusus di URL PostgreSQL: gunakan URL yang disalin dari Neon Console (password biasanya sudah ter-encode); jangan mengubah secara sembarangan.
- `npm run neon:smoke` melakukan PUT/GET/DELETE pada object unik di `smoke-tests/`, bukan upload laporan nyata.
- Tidak ada pengaturan tagihan atau billing yang dilakukan oleh starter. Pantau penggunaan dan batas paket di akunmu sendiri.

Sumber: https://neon.com/blog/building-neon-object-storage dan https://www.prisma.io/docs/orm/v7
