# Neon Object Storage — Jaga Parkir (DEC-010 ACCEPTED)

**Status: spesifikasi desain, belum implementation-tested.** Berlaku untuk kedua repo. Sistem adalah simulasi akademik, bukan layanan resmi Dishub.

## Arsitektur & ownership
1. **React frontend** memilih JPEG/PNG/WebP dan mengirim `FormData` ke Express sesuai `docs/openapi.yaml`. Tidak pernah menghubungi Neon secara langsung.
2. **Express backend** melakukan autentikasi/otorisasi, validasi jumlah, ukuran, dan konten file; menyimpan objek ke **Neon Object Storage** melalui SDK S3-compatible.
3. **Neon PostgreSQL + Prisma** menyimpan `Report`, `ReportEvidence.storageKey`, `ReportEvidence.mimeType`, dan `ReportStatusLog`, bukan gambar biner/permanent public URL.
4. Saat foto dibutuhkan, Express memastikan pemilik/admin berhak mengakses; respons detail boleh berisi **URL baca bertanda tangan yang sementara** dalam properti `ReportEvidence.url` bila diizinkan. Publik umum tidak mendapat bukti mentah.

## Provisioning
- Buat Neon project/branch development dan Postgres database dengan data simulasi.
- Aktifkan Neon Object Storage dan buat bucket **`parkirwarga-evidence` PRIVATE** pada branch yang benar. Konfigurasikan access lewat Neon Console atau `neon.ts`; **jangan** coba mengatur ACL S3 sebagai pengganti akses bucket Neon.
- Salin endpoint/region dan kredensial yang berlaku untuk branch tersebut dari Neon Console ke backend `.env` **secara lokal**. Nama `STORAGE_S3_*` adalah **konvensi konfigurasi Jaga Parkir**, bukan jaminan nama environment bawaan Neon. Backend membaca `STORAGE_S3_*` lebih dulu, lalu alias `AWS_ENDPOINT_URL_S3`, `AWS_REGION`, `S3_BUCKET`, `AWS_ACCESS_KEY_ID`, dan `AWS_SECRET_ACCESS_KEY`; jangan menyalin nilai itu ke FE.
- Gunakan bucket/branch terpisah untuk development/testing dan demo bersama jika memungkinkan; jangan uji delete/cleanup di data demo penting.
- Neon Free Plan (publikasi 2 Okt 2026) mengiklankan 5 GB Object Storage per project; pantau kuota dan ketentuan aktual.

## Environment backend saja
```dotenv
UPLOAD_PROVIDER=neon_object_storage
STORAGE_S3_ENDPOINT=https://REPLACE_WITH_NEON_BRANCH_STORAGE_ENDPOINT
STORAGE_S3_REGION=REPLACE_WITH_NEON_REGION
STORAGE_S3_BUCKET=parkirwarga-evidence
STORAGE_S3_ACCESS_KEY_ID=REPLACE_WITH_SERVER_SIDE_ACCESS_KEY
STORAGE_S3_SECRET_ACCESS_KEY=REPLACE_WITH_SERVER_SIDE_SECRET
STORAGE_PRESIGNED_URL_TTL_SECONDS=300
MAX_IMAGE_BYTES=10485760
MAX_REPORT_IMAGES=3
```
Simpan `DATABASE_URL`/`DATABASE_URL_POOLED` dan `DIRECT_URL` di backend seperti biasa; jangan memindahkan object-storage credentials ke Vite. Backend memvalidasi konfigurasi storage saat dipakai, bukan saat import, dan tidak mewajibkan `JWT_SECRET` pada P1.

## Upload contract tetap sama
- `POST /api/v1/reports`: `multipart/form-data` dengan field `evidenceFiles` (array, 1–3 foto) serta field laporan lain menurut OpenAPI.
- `POST /api/v1/reports/{id}/resolve`: `multipart/form-data` dengan field `evidenceFile` tunggal dan `summary`.
- File input maksimum 10 MiB (10,485,760 bytes) sebelum kompresi/pemrosesan; total 1-3 foto maksimum 30 MiB (31,457,280 bytes), tidak termasuk overhead multipart. Bukti admin `evidenceFile` tunggal juga maksimum 10 MiB. Format JPEG, PNG, WebP. FE melakukan prevalidation; BE **wajib** memeriksa jumlah, ukuran, MIME, magic bytes, dan format hasil decode sebelum upload. File lebih besar ditolak HTTP 413.
- Saat P6, parser multipart harus mampu menerima tiga file 10 MiB beserta overhead request terpisah; batasi jumlah part dan penggunaan memori (streaming/penyimpanan sementara yang dibatasi). Batasi resource decode Sharp dan hapus metadata EXIF sensitif sebelum menyimpan foto ke bucket privat.
- Gunakan generated random object keys, misalnya `reports/<report-uuid>/evidence/<random-uuid>.webp`. Jangan gunakan nama asli/foto, email, atau data pribadi sebagai key.
- Pada P6, gunakan Sharp untuk menghapus EXIF/GPS sensitif sebelum penyimpanan; batasi dimensi, jumlah pixel, dan resource pemrosesan gambar. Jangan menyimpan metadata lokasi asli pada objek.

## Konsistensi & rollback
1. Pastikan input dan hak akses valid sebelum upload.
2. Upload object ke bucket private; catat semua key yang berhasil diunggah pada request.
3. Jalankan Prisma `$transaction` untuk menyimpan record aplikasi + referensi foto + status/log yang relevan.
4. Jika upload berikutnya atau operasi DB gagal, coba **hapus hanya object yang dibuat oleh request tersebut**. Jika cleanup gagal, catat peristiwa non-PII untuk audit dan siapkan prosedur manual pembersihan orphan objects.
5. Jangan pernah mengklaim satu transaksi atomic mencakup PostgreSQL **dan** S3 object storage. Bukti rollback penugasan tetap di domain database.

## Akses gambar dan privasi
- Bucket PRIVATE; admin dan pemilik laporan yang berizin dapat melihat bukti mentah. Jika kebijakan belum disepakati, publik hanya melihat metadata/status dan placeholder, **bukan** foto mentah.
- `ReportEvidence.url` boleh diisi backend dengan presigned GET TTL default 300 detik bagi viewer yang berizin. URL ini bisa kedaluwarsa dan tidak boleh disimpan permanen ke database atau localStorage.
- Tidak boleh memaparkan `storageKey`, Access Key ID, Secret Access Key, atau endpoint internal yang mengandung kredensial pada publik.
- Kebijakan penghapusan permanen dan retensi bukti perlu disetujui manusia; jangan implementasi delete massal otomatis.

## Test minimum (manual/local; gate CI backend wajib lulus)
- Uji storage dan upload foto belum tercakup gate `Backend quality gates` (gate hanya menjalankan suite default, typecheck, `prisma validate`, dan lint OpenAPI). Jalankan pemeriksaan berikut secara manual di lingkungan development.
- Upload foto valid dan cek record `ReportEvidence` tersimpan.
- Terima satu file valid di bawah 10 MiB dan tepat 10 MiB, serta tiga foto valid; tolak file di atas 10 MiB (413), file keempat, format tidak didukung, dan pengguna tanpa izin. Uji batas admin `evidenceFile` yang sama serta kesesuaian FE/BE.
- Simulasikan putusnya koneksi S3 serta gagal query DB: verifikasi tidak ada status/log setengah tersimpan dan object baru dibersihkan.
- Periksa foto hanya bisa diambil pengguna berizin; URL memiliki TTL.
- Bandingkan dashboard dengan seluruh data, bukan current page saja.

## Referensi
- Neon Object Storage S3-compatible dan kebijakan bucket: https://neon.com/blog/building-neon-object-storage
- Neon Free Plan 1 GB Postgres/5 GB Object Storage: https://neon.com/blog/neon-free-plan-1-gb-per-project
