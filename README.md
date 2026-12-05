# Jaga Parkir Backend — Neon-ready bootstrap v0.3

**Status P3:** Migration `20261205_p3_initial` telah diterapkan pada branch Neon development yang disetujui; data simulasi sudah di-seed dan endpoint health/lokasi/jukir telah diuji. Auth, CRUD laporan, upload foto melalui UI, workflow/admin, dan dashboard **belum** diimplementasikan.

## Prasyarat
- Node.js 24 LTS dan npm; Internet untuk `npm install`
- Project Neon development terpisah dari data produksi; Neon PostgreSQL + private Object Storage bucket

## Masukkan kredensial
1. Salin `.env.example` menjadi `.env` **di folder backend**.
2. Neon Console > Project > **Connect** > PostgreSQL: isi `DATABASE_URL` (runtime) dan opsional `DATABASE_URL_POOLED` (diprioritaskan runtime), serta `DIRECT_URL` (**direct** untuk migrasi; fallback ke `DATABASE_URL`).
3. Neon Console > **Connect > Storage**: buat/pilih **private** bucket, isi `STORAGE_S3_ENDPOINT`, `STORAGE_S3_REGION`, `STORAGE_S3_BUCKET`, `STORAGE_S3_ACCESS_KEY_ID`, `STORAGE_S3_SECRET_ACCESS_KEY`. Alias `AWS_*`/`S3_BUCKET` dari Neon juga diterima.
4. Jangan mengirim `.env` ke grup/chat atau commit file tersebut. Storage credential harus memiliki scope `storage:read` & `storage:write` untuk tes PUT/GET/DELETE.
5. Jika butuh seed pada target development yang disetujui, set `ALLOW_DEMO_SEED=yes` saat menjalankan perintah. `DEMO_SEED_PASSWORD` opsional (minimal 12 karakter); tanpa itu akun fixture mendapat password acak yang tidak diketahui. Seed menolak project/branch/database selain target P3 yang diverifikasi.
6. Endpoint `/api/v1/dev/neon-status` nonaktif secara default. Set `ENABLE_DEV_ENDPOINTS=true` hanya di development; endpoint tetap 404 di production. `JWT_SECRET` belum diwajibkan sampai modul auth diimplementasikan.

## Perintah (jalankan dari repo BE)
```bash
npm install
npm run db:generate
./node_modules/.bin/prisma validate
./node_modules/.bin/prisma migrate status
npm run db:deploy        # hanya setelah identitas direct/pooled, SQL, dan kondisi target dicek
ALLOW_DEMO_SEED=yes npm run db:seed # hanya branch P3 development yang disetujui
npm run dev
```

Tes HTTP:
```bash
curl http://localhost:3000/api/v1/health
curl http://localhost:3000/api/v1/dev/neon-status
curl http://localhost:3000/api/v1/parking-locations
curl 'http://localhost:3000/api/v1/attendants?code=JKS-DEMO'
```

`GET /api/v1/dev/neon-status` hanya aktif jika `NODE_ENV` bukan `production` **dan** `ENABLE_DEV_ENDPOINTS=true`; tidak melakukan operasi write. `neon:smoke` melakukan PUT/GET/DELETE Object Storage dan **tidak termasuk P3**; jalankan hanya dengan persetujuan terpisah.

## Catatan penting
- `npm install` membuat `package-lock.json`. **Commit lockfile** setelah instalasi benar-benar berhasil; jangan merekayasa lockfile.
- npm 12 memblokir install-script dependency secara default. `package.json` memuat `allowScripts` untuk `prisma`, `@prisma/engines`, `esbuild`, dan `argon2`; review ulang jika versi dependency berubah.
- `prisma migrate dev` dapat membuat shadow database; P3 memakai migration SQL lokal yang direview dan `migrate deploy` tanpa shadow. Pastikan `DIRECT_URL` (atau fallback `DATABASE_URL`) adalah host direct non-pooled milik branch development yang disetujui. Jangan menjalankan `migrate reset`, `db push`, atau migrasi destruktif pada target lain.
- Fixture P3: 4 akun fiktif, 5 kategori, 8 lokasi, 12 jukir/KTA/penempatan, 3 tim, 30 laporan, 99 status log, dan 12 penugasan. ID fixture berformat UUID; semua `sourceType=SIMULASI`, `publishLocation=false`. Laporan contoh tanpa foto fisik hanya untuk pengujian data, bukan hasil upload aplikasi.
- Schema menyimpan metadata bukti dan koordinat internal, tetapi batas foto 1-3, 10 MiB, validasi signature, status transition, kapasitas tim, dan kebijakan publikasi harus ditegakkan pada service P4+; belum ada endpoint yang menegakkannya.
- Storage dan PostgreSQL bukan satu transaksi bersama. Upload laporan nanti harus memakai compensating delete jika pencatatan database gagal.
- Kontrak lengkap untuk API akhir ada di `docs/openapi.yaml`. Endpoint yang baru tercantum dalam kontrak tetapi belum diimplementasikan harus dianggap **PLANNED**.
- Auth dan token/cookie belum disambungkan; jangan menganggap demo endpoint sebagai contoh izin akses produksi.
- Panduan penyiapan infrastruktur dan konfigurasi Neon tersedia di `docs/NEON_SETUP.md`.
