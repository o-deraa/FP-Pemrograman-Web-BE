# Jaga Parkir Backend — Neon-ready bootstrap v0.3

**Status:** Starter implementasi koneksi. API health, database probe, daftar lokasi dan daftar jukir tersedia dalam kode. Fitur auth, CRUD laporan, upload foto melalui UI, workflow/admin, dan dashboard **belum** diimplementasikan. Koneksi live belum bisa diverifikasi sampai kredensial Neon diisi dan `npm install` berhasil dijalankan.

## Prasyarat
- Node.js 24 LTS dan npm; Internet untuk `npm install`
- Project Neon development terpisah dari data produksi; Neon PostgreSQL + private Object Storage bucket

## Masukkan kredensial
1. Salin `.env.example` menjadi `.env` **di folder backend**.
2. Neon Console > Project > **Connect** > PostgreSQL: isi `DATABASE_URL` (boleh pooled) dan `DIRECT_URL` (**direct** untuk migrasi).
3. Neon Console > **Connect > Storage**: buat/pilih **private** bucket, isi `STORAGE_S3_ENDPOINT`, `STORAGE_S3_REGION`, `STORAGE_S3_BUCKET`, `STORAGE_S3_ACCESS_KEY_ID`, `STORAGE_S3_SECRET_ACCESS_KEY`.
4. Jangan mengirim `.env` ke grup/chat atau commit file tersebut. Storage credential harus memiliki scope `storage:read` & `storage:write` untuk tes PUT/GET/DELETE.
5. Jika butuh seed, set `ALLOW_DEMO_SEED=yes` dan `DEMO_SEED_PASSWORD` minimal 12 karakter di `.env` development saja.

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

`GET /api/v1/dev/neon-status` hanya aktif jika `NODE_ENV` bukan `production`; tidak melakukan operasi write. `npm run neon:smoke` akan membuat **satu** object tes privat lalu menghapusnya. Jangan jalankan tes itu pada bucket produksi yang memiliki kebijakan ketat tanpa pemeriksaan.

## Catatan penting
- `npm install` membuat `package-lock.json`. **Commit lockfile** setelah instalasi benar-benar berhasil; paket starter disiapkan offline sehingga lockfile tidak dibuat atau direkayasa.
- `prisma migrate dev` mengubah database. Pastikan `DIRECT_URL` merujuk **branch kosong/development**, bukan produksi. Tidak ada `migrate reset` otomatis.
- Storage dan PostgreSQL bukan satu transaksi bersama. Upload laporan nanti harus memakai compensating delete jika pencatatan database gagal.
- Kontrak lengkap untuk API akhir ada di `docs/openapi.yaml`. Endpoint yang baru tercantum dalam kontrak tetapi belum diimplementasikan harus dianggap **PLANNED**.
- Auth dan token/cookie belum disambungkan; jangan menganggap demo endpoint sebagai contoh izin akses produksi.
- Panduan penyiapan infrastruktur dan konfigurasi Neon tersedia di `docs/NEON_SETUP.md`.

## Instruksi coding agent

`AGENTS.md` (utama), `AGENT.md` (pintasan), dan `docs/AGENT_PROMPTS.md` disimpan langsung di repository. Sesuai keputusan kelompok, dokumen ini boleh dikomit selama pengembangan; tidak perlu installer Local Agent Pack atau hook pembatasan file agent. Setiap anggota tetap wajib bekerja di branch pribadi `<nama>` dan hanya ketua yang melakukan merge ke `main`. Jangan commit `.env` atau credential.
