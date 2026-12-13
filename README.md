# Jaga Parkir Backend — Neon-ready bootstrap v0.3

**Status P4 (merged):** Autentikasi backend sudah tersedia - JWT di cookie HttpOnly `jp_session` (60 menit, DEC-017), CSRF pre-auth dan sesi, revokasi sesi di PostgreSQL, serta rate limiting bersama. Migration `20261205_p4_auth_state` dan `20261205_p4_auth_rate_limit` sudah diterapkan. CRUD laporan, upload foto, workflow/admin, dan dashboard **belum** diimplementasikan. Aplikasi **belum** production-ready (lihat bagian risiko deployment).

## Prasyarat
- Node.js 24 LTS dan npm; Internet untuk `npm install`
- Project Neon development terpisah dari data produksi; Neon PostgreSQL + private Object Storage bucket

## Masukkan kredensial
1. Salin `.env.example` menjadi `.env` **di folder backend**.
2. Neon Console > Project > **Connect** > PostgreSQL: isi `DATABASE_URL` (runtime) dan opsional `DATABASE_URL_POOLED` (diprioritaskan runtime), serta `DIRECT_URL` (**direct** untuk migrasi; fallback ke `DATABASE_URL`).
3. Neon Console > **Connect > Storage**: buat/pilih **private** bucket, isi `STORAGE_S3_ENDPOINT`, `STORAGE_S3_REGION`, `STORAGE_S3_BUCKET`, `STORAGE_S3_ACCESS_KEY_ID`, `STORAGE_S3_SECRET_ACCESS_KEY`. Alias `AWS_*`/`S3_BUCKET` dari Neon juga diterima.
4. Jangan mengirim `.env` ke grup/chat atau commit file tersebut. Storage credential harus memiliki scope `storage:read` & `storage:write` untuk tes PUT/GET/DELETE.
5. Jika butuh seed pada target development yang disetujui, set `ALLOW_DEMO_SEED=yes` saat menjalankan perintah. `DEMO_SEED_PASSWORD` opsional (minimal 12 karakter); tanpa itu akun fixture mendapat password acak yang tidak diketahui. Seed menolak project/branch/database selain target P3 yang diverifikasi.
6. P4 auth: isi `JWT_SECRET` hanya di `.env` lokal atau secret manager, minimal 32 byte acak dalam hex/base64url (contoh aman: hasil generator kriptografis, jangan salin contoh ini menjadi secret). Tetapkan `APP_ORIGIN` pada origin aplikasi yang tepat (`http://localhost:5173` saat Vite dev proxy; HTTPS wajib di production). `JWT_EXPIRES_IN` harus `60m`. Gunakan secret berbeda di development dan production; backend gagal start jika tidak valid.
7. Endpoint `/api/v1/dev/neon-status` nonaktif secara default. Set `ENABLE_DEV_ENDPOINTS=true` hanya di development; endpoint tetap 404 di production.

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

## Alur auth P4
1. Browser same-origin memanggil `GET /api/v1/auth/csrf` dan menyimpan `data.csrfToken` hanya dalam memori. Cookie `jp_csrf` HttpOnly berisi ID pre-session, bukan token mentah.
2. Kirim `Origin` yang sesuai dan `X-CSRF-Token` pada register/login. Registrasi tidak login otomatis. Login sukses memasang `jp_session` HttpOnly, menghapus pre-session, lalu FE **wajib** memanggil `GET /auth/csrf` lagi untuk token baru terikat sesi sebelum mutasi berikutnya.
3. Logout membutuhkan token sesi (atau token pre-auth bila belum login), membatalkan sesi pada PostgreSQL, dan menghapus kedua cookie. JWT lama ditolak oleh `/auth/me` setelah logout.
4. Semua auth response `no-store`. FE hanya boleh memiliki satu permintaan `GET /auth/csrf` aktif untuk konteks sesi yang sama; dua GET paralel merotasi hash sehingga respons yang datang lebih awal bisa kedaluwarsa. Setelah login, ambil token sesi baru; setelah logout, panggil GET lagi untuk token pra-auth baru. State CSRF disimpan sebagai hash SHA-256 pada PostgreSQL; cleanup expired berjalan dalam batch maksimal 100 baris per tabel per menit, tetapi validasi expiry tidak bergantung pada cleanup. Middleware `requireSession`, `requireSessionCsrf`, dan `requireRole` tersedia bagi modul BE berikutnya. Origin tetap diverifikasi server-side; CORS tidak menggantikannya.
5. Rate limit awal memakai PostgreSQL bersama antar instance dengan fixed window sejak request pertama: login 10 kegagalan per email ternormalisasi/15 menit dan 30 percobaan per IP/15 menit, register 5 permintaan per IP/jam, CSRF GET 60 permintaan per IP/menit. Kuota akun dan IP terpisah; request ke-31/6/61 ditolak, sedangkan kegagalan kata sandi ke-10 diblokir. Semua percobaan login, termasuk berhasil atau CSRF tidak valid, menghitung kuota IP; register dan CSRF menghitung request termasuk yang tidak valid. Respons `429 RATE_LIMITED` membawa `Retry-After`, gangguan store menghasilkan 503. Key bucket adalah HMAC, bukan IP/email plaintext. Default Express tidak percaya proxy: atur `TRUSTED_PROXY_CIDRS` hanya ke CIDR ingress yang benar-benar tepercaya dan yang mengganti X-Forwarded-For; jika tidak diatur, semua pengguna di belakang proxy berbagi IP proxy.

## CI dan quality gate `main`

`main` dilindungi Ruleset `Protect main` (ID `28859641`). Setiap perubahan wajib melalui Pull Request dan required check **`Backend quality gates`** harus lulus sebelum merge; branch PR juga harus up-to-date dengan `main`. Tidak ada bypass untuk agent maupun admin, dan review/merge tetap manual oleh ketua.

Workflow `.github/workflows/backend-ci.yml` menjalankan `npm ci` → `prisma generate` → `npm run typecheck` → `npm test` (suite default) → `prisma validate` → `npx --yes @redocly/cli@2.87.0 lint docs/openapi.yaml`, memakai Node.js 24 sesuai `engines`.

Suite integrasi PostgreSQL nyata (`tests/master-postgres.test.ts`) tidak berjalan di CI karena bersifat opt-in. Jalankan hanya pada database testing terisolasi dengan `P5C2_TEST_DATABASE_URL`, `P5C2_TEST_BRANCH_ID`, dan `P5C2_ALLOW_DB_WRITES=1`. Laporkan hasil suite default dan hasil suite PostgreSQL secara terpisah; status `SKIPPED` bukan `PASS`.

Perubahan Ruleset atau repository settings memerlukan izin eksplisit.

## Catatan penting
- `npm install` membuat `package-lock.json`. **Commit lockfile** setelah instalasi benar-benar berhasil; jangan merekayasa lockfile.
- npm 12 memblokir install-script dependency secara default. `package.json` memuat `allowScripts` untuk `prisma`, `@prisma/engines`, `esbuild`, dan `argon2`; review ulang jika versi dependency berubah.
- `prisma migrate dev` dapat membuat shadow database; P3 memakai migration SQL lokal yang direview dan `migrate deploy` tanpa shadow. Pastikan `DIRECT_URL` (atau fallback `DATABASE_URL`) adalah host direct non-pooled milik branch development yang disetujui. Jangan menjalankan `migrate reset`, `db push`, atau migrasi destruktif pada target lain.
- Fixture P3: 4 akun fiktif, 5 kategori, 8 lokasi, 12 jukir/KTA/penempatan, 3 tim, 30 laporan, 99 status log, dan 12 penugasan. ID fixture berformat UUID; semua `sourceType=SIMULASI`, `publishLocation=false`. Laporan contoh tanpa foto fisik hanya untuk pengujian data, bukan hasil upload aplikasi.
- Schema menyimpan metadata bukti dan koordinat internal, tetapi batas foto 1-3, 10 MiB, validasi signature, status transition, kapasitas tim, dan kebijakan publikasi harus ditegakkan pada service P4+; belum ada endpoint yang menegakkannya.
- Storage dan PostgreSQL bukan satu transaksi bersama. Upload laporan nanti harus memakai compensating delete jika pencatatan database gagal.
- Kontrak lengkap untuk API akhir ada di `docs/openapi.yaml`. Saat ini yang **sudah** berjalan: health, parking-locations, attendants, dan seluruh `/auth/*` (P4). Endpoint laporan, upload bukti, dan dashboard masih **PLANNED** - jangan dianggap tersedia.
- Auth cookie dan token sudah tersambung pada endpoint `/auth/*`; fitur bisnis P4+ lain belum otomatis terlindungi sampai middleware auth/CSRF/RBAC diterapkan di setiap route privat.
- Panduan penyiapan infrastruktur dan konfigurasi Neon tersedia di `docs/NEON_SETUP.md`.
