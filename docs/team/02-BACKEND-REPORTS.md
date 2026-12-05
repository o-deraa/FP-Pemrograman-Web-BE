# Tugas 02 — Backend Engineer | Reports, Workflow, Assignment & Dashboard API

> **Repo utama:** `FP-Pemrograman-Web-BE`  
> **Branch:** **tanyakan ke operator**; nama pribadi langsung (contoh `andi` hanya ilustrasi).  
> **Baca dulu:** `/PROJECT.md`, `AGENTS.md`, `docs/openapi.yaml`, `docs/PROJECT_SPEC.md`, `docs/DECISIONS.md`, `docs/STATE_MACHINE.mmd` (jika tersedia), `prisma/schema.prisma`.

## 0. WAJIB DIBACA CODING AGENT — BRANCH & GIT WORKFLOW

- Identitas peran dokumen: **02 (Backend Reports); jangan mengambil `ode` atau menganggap contoh `andi` sebagai nama branch operator**.
- **Sebelum mengubah file, wajib menanyakan nama branch pribadi jika belum diberikan eksplisit dalam task aktif**, mengonfirmasi peran dan tugas, lalu memeriksa `git status`/`origin/main` dalam mode read-only. Jika branch belum ada, minta izin membuatnya dari `origin/main`; jika dirty/divergen, STOP. **Dilarang coding di `main`.**
- **Ikuti `/PROJECT.md` §0 dan §8 secara penuh:** scan → konfirmasi branch & task → preflight → rencana & izin implementasi → implementasi → testing & audit → laporan → **izin commit/push/PR** → commit pada branch pribadi → push tanpa force → PR ke `main` → **berhenti sebelum merge** → setelah merged, sinkronisasi aman.
- **Jangan menganggap instruksi kerja otomatis mengizinkan commit/push/PR atau merge.** Jika owner sudah memberi izin eksplisit dalam task saat ini, ikuti izin tersebut tanpa bertanya ulang.
- Saat agent baru memindai repo dan belum mendapat nama branch, pertanyaan wajib: **“Nama branch pribadi Anda untuk repository ini apa, dan modul yang ingin dikerjakan sekarang apa? Jika branch itu belum ada, apakah saya boleh membuatnya dari `origin/main` terbaru?”**
- Semua hasil tes harus dilaporkan sesuai yang benar-benar dieksekusi. PR harus memuat file berubah, tes, risiko, status endpoint live/mock, dan reviewer ketua. Jika `gh` tidak tersedia, berikan URL compare GitHub untuk dibuat manual.

### Setup lokal & perubahan setelah PR di-merge

- **Clone kedua repo BE dan FE** jika belum ada (dengan izin operator); lihat `PROJECT.md` §3.1. Untuk peran ini **BE adalah repo utama**, dan **FE adalah repo pendamping read-only** kecuali ada tugas lintas repo yang disetujui Ode. Tidak perlu membuat branch pribadi di repo pendamping.
- Agent **wajib meminta nama branch pribadi di BE** sebelum membuat atau berpindah branch; jangan mengubah `main`.
- Setelah Ode mengumumkan merge PR di grup, jalankan `git fetch origin` pada repo yang berubah, update `main` dengan `git pull --ff-only origin main` saat working tree aman, lalu pada branch pribadi di repo utama gunakan `git merge main` bila repo utama tersebut berubah. Periksa konflik dan jalankan ulang tes. **Tidak perlu fetch setiap menit**; cek saat mulai sesi kerja, setelah pengumuman merge, dan sebelum PR.
- Follow `PROJECT.md` §8 Fase E–F untuk langkah lengkap, pesan pengumuman, konflik, dan GitHub notification; `git fetch` tidak otomatis memperbarui source lokal.

## 1. Misi

Membangun **seluruh domain lifecycle laporan dugaan pelanggaran** dari pembuatan sampai selesai, termasuk duplikat, kejadian berulang, penugasan, tindak lanjut, dan statistik yang digunakan dashboard. Backend auth/CSRF/RBAC dan master data ditangani Ode, bukan dibuat ulang.

## 2. File ownership

**Utamakan folder modul milikmu**: `src/modules/reports/**`, dan jika sesuai struktur aktual: `src/modules/{report-workflow,assignments,enforcement,dashboard}/**` serta tests khusus di `tests/reports*.test.ts`, `tests/assignments*.test.ts` dan sejenisnya.

Boleh membuat route/controller/service/repository/validator/DTO di folder tersebut. **Jangan langsung edit:** `src/app.ts`, `src/server.ts`, `src/modules/auth/**`, `src/config/**`, `src/lib/prisma.ts`, `prisma/schema.prisma`, `prisma/migrations/**`, `prisma/seed.ts`, dan `docs/openapi.yaml` tanpa persetujuan Ode. Jika perlu mount route, ekspor `reportsRouter`/router ekuivalen lalu serahkan ke Ode untuk integrasi entrypoint.

Jika perlu field/constraint DB baru, kirim permintaan tertulis: model/field, tujuan, migrasi yang diusulkan, perubahan OpenAPI, dampak seed dan test. **Ode PIC schema dan migration.**

## 3. Backlog terurut (setiap modul PR terpisah)

### A. Report read/create dan kepemilikan

- [ ] Audit model `Report`, `ReportEvidence`, `ReportStatusLog`, `ReportTeamAssignment`, `EnforcementAction`, `AuditLog` yang tersedia; cek DTO dan path OpenAPI.
- [ ] Buat layanan laporan baru dengan kategori, waktu kejadian, deskripsi, koordinat presisi, `locationSource`, catatan lokasi, `locationConfirmed=true`, dan evidence metadata yang sah.
- [ ] Endpoint pembuatan laporan **mensyaratkan 1–3 foto nyata**, maksimum 10 MiB per file, bukan 0. Fixture P3 tanpa foto adalah data demo khusus.
- [ ] Validasi file server: tipe + konten/magic bytes, batas ukuran, pembatasan jumlah serta parsing resource-safe. Storage private, hapus EXIF dengan Sharp sebelum upload. Pastikan Object Storage task berada dalam cakupan report BE; jika pembagian upload berubah, konfirmasi dengan Ode.
- [ ] Pembuatan laporan + metadata bukti + log status bersifat konsisten; lakukan compensating delete objek yang baru dibuat bila DB gagal.
- [ ] Owner hanya dapat membaca detail miliknya; ADMIN melihat detail privat sesuai kewenangan. Public endpoint hanya mengembalikan DTO `PUBLIC` yang aman.
- [ ] Pagination, filter, sort, dan error sesuai OpenAPI. Jangan menganggap route `/reports` sudah ada hanya karena tertulis dalam kontrak.

### B. Review, state machine & duplikat

- [ ] Terapkan state machine **persis** dari `/PROJECT.md`; semua mutasi dijaga authorization, CSRF, validasi transisi, dan audit.
- [ ] Pindahkan `DIAJUKAN → DITINJAU` melalui aksi admin yang sah.
- [ ] Verifikasi admin `DITINJAU → TERVERIFIKASI` atau tolak `DITINJAU → DITOLAK`.
- [ ] Penolakan duplikat: alasan `DUPLIKAT` dan `duplicateOfReportId` hanya ke laporan kanonis valid (bukan diri sendiri, tidak berantai ke duplikat ditolak, sesuai keputusan kontrak).
- [ ] Kejadian di lokasi sama dengan waktu/kejadian berbeda dapat menjadi laporan baru; recurrence bukan otomatis duplikat.
- [ ] Hindari double-processing, stale-state update, race dua admin, dan tindakan berulang tanpa perubahan log yang benar.

### C. Penugasan dan tindak lanjut

- [ ] Penugasan tim hanya dari laporan memenuhi syarat, kapasitas dihitung berdasarkan data tersimpan pada saat transaksi.
- [ ] Operasi atomik: update status `DITUGASKAN` + insert `ReportTeamAssignment` + insert `ReportStatusLog` + cek kapasitas. Jika salah satu gagal, **semua rollback**.
- [ ] Cegah assignment ganda dan kapasitas race; unique/FK harus benar, bukan hanya pengecekan FE.
- [ ] Tindak lanjut `DITUGASKAN → DITINDAKLANJUTI → SELESAI` menghasilkan catatan tindakan, status log, dan bukti foto admin (`evidenceFile` maks. 10 MiB).
- [ ] Transaksi resolve dan penanganan kegagalan S3/DB mematuhi aturan kompensasi tanpa menghapus bukti yang sudah sah.

### D. Publikasi dan dashboard API

- [ ] Kontrak `PATCH /reports/{id}/publication`: hanya admin, membutuhkan alasan, audit, mengubah `publishLocation`/`publicDescription` sesuai P2 tanpa mengubah status/koordinat asli.
- [ ] Respons `PUBLIC` tidak memuat koordinat presisi jika status tidak layak **atau** `publishLocation=false`; jangan mengirim field lalu mengandalkan FE untuk menyembunyikannya.
- [ ] Deskripsi publik adalah teks hasil moderasi; jangan mengirim teks mentah, identitas pelapor, EXIF, private storage key atau file asli.
- [ ] Dashboard API menyediakan agregasi yang **memang ada di OpenAPI**: status, kategori, tren, penugasan, dan indikasi lokasi berulang. Statistik dihitung dari DB, bukan fixture statis.

## 4. Acceptance tests prioritas

- [ ] Buat laporan sah dengan bukti nyata dan lokasi terkonfirmasi berhasil; tanpa bukti, >3 foto, >10 MiB, format buruk → ditolak.
- [ ] USER A tidak bisa melihat detail USER B, admin bisa sesuai aturan; publik tidak melihat PII atau koordinat prematur.
- [ ] Semua status valid bisa dicapai dengan transisi berurutan; *skip* atau transisi ilegal → konflik/error sesuai kontrak.
- [ ] Duplikat sama kejadian ditolak dengan referensi kanonis valid; kejadian baru di lokasi sama tetap bisa diproses.
- [ ] Two-admin concurrent assignment tidak melebihi kapasitas; gagal → status, assignment dan log tetap tidak berubah.
- [ ] Resolve berulang tidak membuat action/log ganda; kegagalan DB/S3 tidak meninggalkan orphan tanpa mekanisme pembersihan.
- [ ] Persetujuan/pencabutan publikasi menghasilkan audit dengan alasan; publicDescription dimoderasi.
- [ ] Dashboard API menghitung jumlah nyata, tidak menganggap fixture kosong foto sebagai upload valid.
- [ ] `npm run typecheck`, `npm test` / tes tambahan, Prisma validate, `git diff --check` lulus.

## 5. Dependensi dan koordinasi

- Dari Ode: auth middleware/role enforcement, Prisma schema P3/P4, OpenAPI, API master data tim/lokasi, kebijakan migrasi.
- Ke FE 03: endpoint create/list/detail/report private dan kebutuhan multipart; sediakan contoh request/response **sanitized**.
- Ke FE 04: endpoint review, reject duplicate, publication, assignment, resolve, dashboard agregat; dokumentasikan error 409/413 dll.
- **Jangan mengubah `/docs/openapi.yaml` sendiri**; bila butuh revisi kontrak, ajukan dahulu ke Ode lalu beritahu dua FE.

## 6. Keamanan DB/storage

- DB development Neon bersama bukan sandbox bebas reset. Gunakan data pengujian khusus ber-ID unik dan hapus hanya data buatan tes.
- Data real warga/jukir tidak digunakan. Bucket foto private; jangan membuat URL publik permanen.
- Jangan mengirim secret, JWT, hash, geotag EXIF, atau isi bukti ke log/PR.
- Tidak ada `migrate reset`, force push, perubahan migration lama atau seed destructive.

## 7. PR/delivery

Pisahkan PR: (1) create/list/detail, (2) review + duplicate/recurrence, (3) assignment/action + transaction tests, (4) publikasi + dashboard. Jika dua modul berbagi constraint, diskusikan sebelum coding. Tiap PR harus menautkan kontrak, daftar tes (beserta hasil aktual), dan demo minimal.

**Definition of Done mengikuti `/PROJECT.md`.**
