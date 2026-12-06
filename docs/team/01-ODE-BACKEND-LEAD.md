# Tugas 01 — Ode | Backend Lead, Master Data, Integration & QA

> **Repo utama:** `FP-Pemrograman-Web-BE`  
> **Branch pribadi:** `ode` (rekomendasi untuk Ode; tetap verifikasi saat startup)  
> **Baca dulu:** `/PROJECT.md`, `AGENTS.md`, `docs/openapi.yaml`, `docs/DECISIONS.md`, `docs/PROJECT_SPEC.md`, `prisma/schema.prisma`.

## 0. WAJIB DIBACA CODING AGENT — BRANCH & GIT WORKFLOW

- Identitas peran dokumen: **01 (Ode); rekomendasi branch `ode`, tetapi tetap verifikasi branch yang diminta operator**.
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

Menjaga baseline arsitektur dan integrasi tim sambil menuntaskan **API master data dan verifikasi juru parkir**. Auth backend P4 sudah dikerjakan dan diajukan melalui BE PR #6 berdasarkan laporan; **cek apakah PR sudah merged** sebelum bergantung pada middleware auth yang baru. Jangan mengambil alih seluruh pekerjaan anggota lain.

## 2. Hak milik dan koordinasi file

**PIC utama:**

- `prisma/schema.prisma`, `prisma/migrations/**`, `prisma/seed.ts` (sebagai pengendali semua perubahan skema, bukan hak untuk migrasi tanpa review).
- `docs/openapi.yaml`, dokumen keputusan bisnis, ERD, dan `PROJECT.md` (sinkron salinan FE).
- Entry BE `src/app.ts`, `src/server.ts`, `src/config/**`, auth/RBAC/shared middleware serta konfigurasi DB/storage.
- Modul BE master data di bawah `src/modules/{parking-locations,attendants,cards,placements,categories,teams}/**` atau direktori ekuivalen aktual.
- Tests untuk auth/master data/integrasi.

**Jangan edit area milik anggota 02** (`src/modules/reports/**`, workflow, assignment service, tindakan, dashboard) tanpa koordinasi. Ambil router exports-nya untuk pemasangan di `src/app.ts`, bukan mengedit logika service miliknya.

## 3. Backlog implementasi terurut

### A. Selesaikan baseline P4 dan sinkronisasi

- [ ] Verifikasi status BE PR #6; review, merge bila disetujui ketua, sinkronkan `ode` dengan `origin/main`.
- [ ] Jalankan tes auth dan cek env development. Jangan membagikan `JWT_SECRET` atau koneksi Neon kepada anggota.
- [ ] Pastikan mekanisme CSRF, login/logout, RBAC, rate limiter terdokumentasi sebagai acuan FE.
- [ ] Berikan handoff kepada FE 03 untuk `GET /auth/csrf`, credentials, retry/pembaruan token yang sesuai kontrak.

### B. API katalog/master data publik

- [ ] Audit implementasi GET `/parking-locations` dan GET `/attendants` yang sudah ada, termasuk pagination dan `sourceType=SIMULASI`.
- [ ] Implementasikan endpoint katalog/detail/filter/sort yang **memang tercantum di OpenAPI**; cek path, query, DTO, status code aktual, jangan menambah URL sendiri.
- [ ] Pencarian jukir: kode/nama/lokasi, kombinasi filter, status aktif, dan pagination server-side.
- [ ] Verifikasi KTA: status, rentang berlaku, penempatan yang valid pada tanggal/waktu yang diminta, dan status lokasi.
- [ ] Hasil verifikasi yang tidak ada tetap netral: `TIDAK_DITEMUKAN` tidak membuktikan ilegalitas.
- [ ] Pastikan hasil publik menyertakan penanda sumber **SIMULASI** dan tidak membocorkan data sensitif.

### C. API master data admin

- [ ] Role `ADMIN` wajib untuk menambah/mengubah/nonaktifkan kategori, lokasi, jukir, KTA, penempatan, dan tim sesuai OpenAPI.
- [ ] Validasi kesesuaian data dan konflik rentang KTA/penempatan; enforce constraints di DB/service.
- [ ] Hindari delete destruktif terhadap entitas yang direferensikan laporan; gunakan nonaktif/soft-delete bila kontrak menyatakan demikian.
- [ ] Audit perubahan master data yang relevan melalui model log yang disetujui.
- [ ] Sediakan pengujian authorization, invalid body, pagination, tanggal, dan relasi.

### D. Integrasi backend lintas anggota

- [ ] Sepakati export router/route prefix dengan anggota 02 sebelum pemasangan ke app.
- [ ] Review transaksi database dan risiko race condition di modul laporan milik anggota 02.
- [ ] Menangani usulan perubahan OpenAPI dan Prisma: review + satu pemilik migrasi + announcement ke FE.
- [ ] Pastikan compatibility endpoint FE admin/citizen dengan skema publik/privat.
- [ ] Koordinasi QA end-to-end, deployment, dan perbaikan terakhir yang tidak melanggar kepemilikan modul.

## 4. API/kontrak yang menjadi acuan

- OpenAPI BE `docs/openapi.yaml` **sumber endpoint dan DTO yang berlaku**. Jangan membuat path/sifat respons dari asumsi.
- `GET /api/v1/parking-locations` dan `GET /api/v1/attendants` dilaporkan berjalan pasca-P3.
- Auth P4: `/auth/csrf`, `/auth/register`, `/auth/login`, `/auth/logout`, `/auth/me` dengan prefix `/api/v1`.
- Untuk verifikasi jukir, katalog detail, dan CRUD admin: ambil path, skema, error, dan security **langsung dari OpenAPI**, bukan dari nama fungsi yang diusulkan dokumen ini.

## 5. Keputusan yang tidak boleh berubah

- 2 role (`MASYARAKAT`, `ADMIN`); tim lapangan bukan role akun.
- Status laporan dan aturan duplikat/berulang mengikuti `PROJECT.md`; jangan membuat aturan alternatif.
- Lokasi publik presisi hanya saat status memenuhi syarat **dan** `publishLocation=true`.
- Maksimal 3 foto laporan, 10 MiB per foto. Foto private di Object Storage; tidak perlu mengimplementasikan report upload milik anggota 02.
- Tidak ada migrasi/reset/seed paksa tanpa target development terverifikasi. Jangan menjalankan `migrate reset`.

## 6. Koordinasi kerja dengan 3 anggota

| Anggota | Handoff yang kamu berikan | Yang kamu tunggu |
|---|---|---|
| 02 Backend Reports | Auth middleware, Prisma models, OpenAPI/report contracts, router mount interface | Modul reports/workflow/assignment/tindak lanjut + tests |
| 03 Frontend Citizen | Auth + katalog/verifikasi API, error code, cookie/CSRF flow | FE client/auth integration dan temuan mismatch DTO |
| 04 Frontend Admin | CRUD master data, status/verifikasi endpoints, role behavior | UI admin dan kebutuhan field/form yang belum tercakup |

**Jika terjadi konflik merge:** jangan force push. Tentukan PIC file, minta anggota re-sync, review diff, atau buat PR integrasi kecil oleh PIC.

## 7. Acceptance criteria

- [ ] Semua endpoint master data yang ditugaskan sesuai OpenAPI dan hanya menerima role semestinya.
- [ ] Pencarian/validasi KTA + penempatan mempertimbangkan waktu dan lokasi.
- [ ] Invalid data dan konflik menghasilkan kode error yang konsisten; 401/403/404/409/422 tepat.
- [ ] Transaksi dan audit atas mutasi admin sesuai kebutuhan.
- [ ] Data seed P3 tetap utuh; status migrations tidak drift.
- [ ] BE typecheck, tes domain/auth/master data, FE build (untuk regression) lulus.
- [ ] Tidak ada secret atau file generated di diff staged; perubahan global telah disinkronkan.
- [ ] Semua endpoint yang diklaim berhasil memiliki bukti runtime; PR sudah direview.

## 8. Pelaporan/PR

Buat PR kecil per modul (misalnya verifikasi jukir, lalu master data, lalu integrasi). Setiap PR berisi: daftar endpoint, hasil tes, catatan migration/contract, keamanan, status DB, serta kebutuhan FE. **Jangan jadikan semua pekerjaan satu PR sangat besar.**

**Definition of Done mengikuti `/PROJECT.md`.**

## 9. Quality gate CI dan merge (berlaku sekarang)

- `main` backend dilindungi Ruleset `Protect main` (ID `28859641`). Setiap perubahan masuk lewat Pull Request; tidak ada commit langsung ke `main`, termasuk dari ketua.
- Required status check: **`Backend quality gates`** dari `.github/workflows/backend-ci.yml`. Isinya `npm ci`, `prisma generate`, `npm run typecheck`, `npm test` (suite default), `prisma validate`, dan Redocly lint `docs/openapi.yaml`.
- Branch PR harus up-to-date dengan `main`. Sinkronkan dengan `git merge origin/main` sebelum merge; bila `main` bergerak setelah CI hijau, jalankan ulang CI.
- Tidak ada bypass untuk agent maupun admin. Jangan menonaktifkan atau melewati required check agar merge bisa dipercepat.
- Review dan merge tetap manual oleh Ode. Agent berhenti setelah PR dibuat dan tidak melakukan merge.
- Perubahan Ruleset atau repository settings memerlukan izin eksplisit.
- Suite PostgreSQL nyata (`tests/master-postgres.test.ts`) bersifat opt-in dan hanya boleh dijalankan pada database testing terisolasi dengan `P5C2_TEST_DATABASE_URL`, `P5C2_TEST_BRANCH_ID`, dan `P5C2_ALLOW_DB_WRITES=1`. Laporkan hasil suite default dan hasil suite PostgreSQL secara terpisah; `SKIPPED` bukan `PASS`.
- CI memakai Node.js 24. Bila verifikasi lokal dijalankan pada Node 26, catat sebagai penyimpangan dari `engines` (`>=24 <25`).
