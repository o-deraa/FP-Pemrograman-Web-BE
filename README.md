# Jaga Parkir Backend — Neon-ready bootstrap v0.3

**Status:** Starter implementasi koneksi. API health, database probe, daftar lokasi dan daftar jukir tersedia dalam kode. Fitur auth, CRUD laporan, upload foto melalui UI, workflow/admin, dan dashboard **belum** diimplementasikan. Koneksi database development sudah diverifikasi dengan `SELECT 1`, tetapi migrasi/skema dan seed belum dijalankan; endpoint data akan mengembalikan 503 sampai migrasi disetujui.

## Prasyarat
- Node.js 24 LTS dan npm; Internet untuk `npm install`
- Project Neon development terpisah dari data produksi; Neon PostgreSQL + private Object Storage bucket

## Masukkan kredensial
1. Salin `.env.example` menjadi `.env` **di folder backend**.
2. Neon Console > Project > **Connect** > PostgreSQL: isi `DATABASE_URL` (runtime) dan opsional `DATABASE_URL_POOLED` (diprioritaskan runtime), serta `DIRECT_URL` (**direct** untuk migrasi; fallback ke `DATABASE_URL`).
3. Neon Console > **Connect > Storage**: buat/pilih **private** bucket, isi `STORAGE_S3_ENDPOINT`, `STORAGE_S3_REGION`, `STORAGE_S3_BUCKET`, `STORAGE_S3_ACCESS_KEY_ID`, `STORAGE_S3_SECRET_ACCESS_KEY`. Alias `AWS_*`/`S3_BUCKET` dari Neon juga diterima.
4. Jangan mengirim `.env` ke grup/chat atau commit file tersebut. Storage credential harus memiliki scope `storage:read` & `storage:write` untuk tes PUT/GET/DELETE.
5. Jika butuh seed, set `ALLOW_DEMO_SEED=yes` dan `DEMO_SEED_PASSWORD` minimal 12 karakter di `.env` development saja.
6. Endpoint `/api/v1/dev/neon-status` nonaktif secara default. Set `ENABLE_DEV_ENDPOINTS=true` hanya di development; endpoint tetap 404 di production. `JWT_SECRET` belum diwajibkan sampai modul auth diimplementasikan.

## Perintah (jalankan dari repo BE)
```bash
npm install
npm run db:generate
npm run db:migrate       # hanya branch Neon development yang boleh dimodifikasi
npm run db:seed          # opsional; memerlukan ALLOW_DEMO_SEED=yes
npm run neon:smoke       # SELECT 1 + PUT/GET/DELETE test object di prefix smoke-tests/
npm run dev
```

Tes HTTP:
```bash
curl http://localhost:3000/api/v1/health
curl http://localhost:3000/api/v1/dev/neon-status
curl http://localhost:3000/api/v1/parking-locations
curl 'http://localhost:3000/api/v1/attendants?code=JKS-DEMO'
```

`GET /api/v1/dev/neon-status` hanya aktif jika `NODE_ENV` bukan `production` **dan** `ENABLE_DEV_ENDPOINTS=true`; tidak melakukan operasi write. `npm run neon:smoke` akan membuat **satu** object tes privat lalu menghapusnya. Jangan jalankan tes itu pada bucket produksi yang memiliki kebijakan ketat tanpa pemeriksaan.

## Catatan penting
- `npm install` membuat `package-lock.json`. **Commit lockfile** setelah instalasi benar-benar berhasil; jangan merekayasa lockfile.
- npm 12 memblokir install-script dependency secara default. `package.json` memuat `allowScripts` untuk `prisma`, `@prisma/engines`, `esbuild`, dan `argon2`; review ulang jika versi dependency berubah.
- `prisma migrate dev` mengubah database. Pastikan `DIRECT_URL` merujuk **branch kosong/development**, bukan produksi. Tidak ada `migrate reset` otomatis.
- Storage dan PostgreSQL bukan satu transaksi bersama. Upload laporan nanti harus memakai compensating delete jika pencatatan database gagal.
- Kontrak lengkap untuk API akhir ada di `docs/openapi.yaml`. Endpoint yang baru tercantum dalam kontrak tetapi belum diimplementasikan harus dianggap **PLANNED**.
- Auth dan token/cookie belum disambungkan; jangan menganggap demo endpoint sebagai contoh izin akses produksi.
- Panduan penyiapan infrastruktur dan konfigurasi Neon tersedia di `docs/NEON_SETUP.md`.
