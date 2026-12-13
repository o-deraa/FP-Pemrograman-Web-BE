# Jaga Parkir — PROJECT.md

> **Status:** pedoman kerja lintas dua repository, disusun 5 Desember 2026.  
> **Jenis proyek:** Final Project Pemrograman Web, prototipe akademik dengan data simulasi.  
> **Nama resmi:** **Jaga Parkir**.  
> **Judul laporan:** *Jaga Parkir: Sistem Informasi Verifikasi Juru Parkir dan Monitoring Pengaduan Dugaan Pelanggaran Parkir Berbasis Lokasi di Kota Surabaya*.  
> **Penting:** bukan sistem resmi Pemerintah/Dishub Surabaya dan bukan sumber verifikasi petugas lapangan yang otoritatif.

## 0. GERBANG WAJIB SAAT CODING AGENT MEMBACA REPOSITORY

**Instruksi ini berlaku untuk agent semua anggota (01–04), baik agent menemukan dokumen melalui scan repository, menerima task di chat, maupun membaca `AGENTS.md`.** Melakukan scan file dan `git status` secara read-only diperbolehkan; **tidak boleh mulai mengubah file, mengganti branch, membuat branch, atau menjalankan perintah yang menulis data sebelum identitas operator, branch, dan tugas dikonfirmasi.**

### 0.1 Pertanyaan pertama yang WAJIB diajukan jika jawabannya belum tersedia

> Saya sudah membaca `PROJECT.md` dan file tugas anggota. Sebelum mulai: **Anda anggota nomor berapa (01/02/03/04), nama branch pribadi apa yang akan digunakan di repo ini, dan apa tugas/modul yang ingin dikerjakan sekarang?** Jika branch itu belum ada, **bolehkah saya membuatnya dari `origin/main` terbaru?** Saya akan memeriksa status repository secara read-only lebih dahulu, lalu menyampaikan rencana implementasi dan pengujiannya. Saya tidak akan commit, push, membuat PR, atau merge sebelum izin yang sesuai diberikan.

- Untuk **01 Ode**, `ode` adalah branch yang direkomendasikan dan sudah pernah digunakan, **tetapi tetap verifikasi operator dan branch aktif**; jangan memilih `ode` untuk anggota lain.
- Untuk 02/03/04, contoh `andi`, `budi`, `citra` **bukan** branch default. Tanyakan nama branch aktual. Jangan menebak dari username komputer/Git author.
- Bila ketiga jawaban sudah eksplisit di task aktif, **jangan tanyakan ulang**; ulangi dalam rencana preflight dan validasi di Git.
- Jika pengguna belum memberi nama branch, **STOP pada mode baca saja**. Jangan otomatis memakai `main`, `ode`, `dev`, `feature/...`, atau `anggota/...`.
- Jika scope tugas bertentangan dengan kepemilikan file/modul, ajukan ke PIC/Ode dahulu. Jangan mengambil file bersama hanya demi menyelesaikan task.

### 0.2 Urutan tindakan yang wajib diikuti

**Clone kedua repo jika belum tersedia (dengan izin operator) → scan/read-only → konfirmasi anggota + branch + tugas → preflight Git → rencana dan izin implementasi → implementasi terbatas → testing & audit → laporan hasil → izin commit/push/PR → PR ke `main` → review/merge oleh ketua → pengumuman tim → sinkronisasi ulang.**

**Gate persetujuan:** izin implementasi **tidak** otomatis menjadi izin commit/push/PR; izin commit/push/PR **tidak** menjadi izin merge. Jangan menganggap task selesai hanya karena kode sudah dibuat atau push berhasil.

**Penting agar agent otomatis menemukan dokumen:** `PROJECT.md` biasa **tidak selalu dibaca otomatis** oleh coding agent. Oleh sebab itu, `AGENTS.md` yang sudah ada di **masing-masing repository** harus ditambah rujukan singkat berikut (gabungkan, jangan timpa instruksi AGENTS yang ada):

```md
## Mandatory Jaga Parkir onboarding
Before editing, read `/PROJECT.md` and your assigned `/docs/team/0X-....md`.
Follow `PROJECT.md` §0 and §8 strictly. If member identity, personal branch name,
or current task is not explicitly provided, ask the user first and remain read-only.
Never work directly on `main`; never commit, push, create PR, or merge without
appropriate explicit approval. Repo scan does not authorize changes.
```

Setelah dokumen ini ditambahkan ke GitHub, **ketua/PIC harus memeriksa integrasi rujukan di `AGENTS.md` BE dan FE** supaya guardrail berlaku sejak agent memindai repository; jangan berasumsi penambahan `PROJECT.md` saja sudah cukup.

## 1. Tujuan dokumen dan urutan prioritas

Dokumen ini adalah **acuan global** yang harus dibaca oleh semua anggota dan coding agent sebelum mengerjakan modul. Simpan salinan **identik** pada root repo BE dan FE; sinkronkan perubahan melalui review lintas repo.

Urutan sumber kebenaran jika ada perbedaan:

1. Keputusan final ketua kelompok yang dikomunikasikan secara eksplisit.
2. `docs/DECISIONS.md` dan `docs/PROJECT_SPEC.md` terbaru yang sudah disetujui di repo terkait.
3. **Kontrak API kanonis:** `FP-Pemrograman-Web-BE/docs/openapi.yaml` (v0.2.0 pada akhir P2; cek versi aktual).
4. `prisma/schema.prisma` + riwayat migration untuk struktur database yang diterapkan.
5. Dokumen `PROJECT.md` ini dan `docs/team/*.md` sebagai arahan eksekusi kerja.
6. `AGENTS.md` dan pedoman implementasi repo.

Bila menemukan kontradiksi, **jangan menebak atau mengubah kontrak sepihak**; catat dan minta keputusan ketua. File tugas anggota menjelaskan pembagian tanggung jawab, bukan izin mengganti aturan produk.

## 2. Ringkasan produk

### Permasalahan

Masyarakat sulit memastikan apakah seorang juru parkir tercatat dalam **data administrasi simulasi**, apakah KTA-nya aktif, dan apakah penempatannya sesuai dengan suatu lokasi parkir. Pelaporan dugaan pelanggaran juga memerlukan status proses yang transparan dan monitoring lokasi kasus. **Data tidak ditemukan tidak berarti orang tersebut ilegal.**

### Pengguna dan hak akses

| Aktor | Kegunaan | Hak utama |
|---|---|---|
| Pengunjung | Melihat katalog lokasi/jukir dan informasi publik yang disetujui | Read-only publik |
| `MASYARAKAT` | Melapor dan memantau laporan sendiri | Mengirim laporan, membaca detail milik sendiri |
| `ADMIN` | Petugas pemerintah **simulasi** | Verifikasi administrasi dan laporan, publikasi, penugasan, tindakan, dashboard, audit |
| Tim lapangan | **Entitas data**, bukan role login | Menerima penugasan yang dicatat admin |

### Fitur utama

- Cari dan verifikasi jukir berdasarkan kode/identitas, nama, serta lokasi/periode penempatan.
- Cek KTA dan penempatan **pada waktu yang relevan**, bukan menyimpulkan pelanggaran hanya dari hasil pencarian.
- Buat laporan dugaan pelanggaran dengan waktu, kategori, uraian, titik koordinat terkonfirmasi, serta foto.
- Moderasi laporan oleh admin; status terstruktur dengan jejak audit dan penugasan.
- Kelola master data jukir, KTA, penempatan, lokasi, kategori, dan tim.
- Peta titik dugaan pelanggaran yang telah disetujui publikasinya; statistik kasus berulang dan dashboard.

## 3. Arsitektur, repository, dan lingkungan

| Lapisan | Teknologi dan konvensi |
|---|---|
| Backend | Node.js 24, Express 5, TypeScript, Prisma 7 + `@prisma/adapter-pg` |
| Database | PostgreSQL di Neon; migration versioned via Prisma |
| Storage foto | Private Neon Object Storage (S3-compatible), metadata saja di PostgreSQL |
| Frontend | React 19, React Router 7, Vite 8, Tailwind CSS 4, TypeScript |
| API | Same-origin `/api/v1`; development Vite `/api` proxy ke Express `http://localhost:3000` |
| Peta | Leaflet, titik yang dapat dipilih/dikoreksi oleh pengguna |
| Repository BE | `https://github.com/o-deraa/FP-Pemrograman-Web-BE` |
| Repository FE | `https://github.com/o-deraa/FP-Pemrograman-Web-FE` |

**Jangan:** mengubah nama repositori, membuka bucket foto untuk publik, menaruh JWT di `localStorage`, mengklaim keterhubungan resmi Dishub, atau memasukkan data nyata tanpa dasar/izin.

### 3.1 Onboarding pertama — clone KEDUA repository

**Aturan tim:** keempat anggota dianjurkan memiliki clone lokal **kedua repository** supaya dapat membaca kontrak BE/FE dan menjalankan aplikasi end-to-end. **Clone tidak berarti boleh mengubah keduanya.** Jika repository sudah ada, jangan clone ulang atau menimpa working tree; periksa clone yang ada lebih dahulu. Agent meminta izin sebelum membuat folder/clone apabila belum diizinkan.

```bash
mkdir JagaParkir
cd JagaParkir
git clone https://github.com/o-deraa/FP-Pemrograman-Web-BE.git
git clone https://github.com/o-deraa/FP-Pemrograman-Web-FE.git
```

Contoh struktur lokal:

```text
JagaParkir/
├── FP-Pemrograman-Web-BE/
└── FP-Pemrograman-Web-FE/
```

| Anggota | Repo utama untuk coding & PR | Repo pendamping (baca/jalankan/test; jangan edit) |
|---|---|---|
| 01 — Ode | BE; FE hanya bila integrasi disetujui | FE |
| 02 — Backend Reports | BE | FE |
| 03 — Frontend Citizen | FE | BE |
| 04 — Frontend Admin | FE | BE |

- Di **repo utama**, agent wajib menanyakan **nama branch pribadi** kepada operator. Jika branch belum ada, minta izin membuat dari `origin/main` terbaru: `git fetch origin` lalu `git switch -c <nama-branch> origin/main`. Jangan otomatis memakai contoh nama dari dokumen.
- Di **repo pendamping**, cukup gunakan `main` untuk membaca API/kontrak atau menjalankan aplikasi; tidak wajib membuat branch pribadi. Setelah ada merge, update `main` pendamping secara fast-forward. Jika suatu tugas sungguh perlu mengubah repo pendamping, minta izin Ode dan buat branch/PR terpisah di repo itu.
- Jalankan `git status --short`, `git branch --show-current`, `git remote -v` **di masing-masing repo**; dua repository memiliki riwayat, branch dan PR yang independen. **Jangan menjalankan perintah Git di direktori `JagaParkir/` induk dengan asumsi itu mengubah keduanya.**
- Untuk menjalankan kedua server, gunakan terminal berbeda dan ikuti README masing-masing. Jangan mengirim `.env`, secret Neon, token, atau kredensial anggota lain. Akun dan akses database development diatur oleh Ode; membaca source BE tidak memerlukan akses tulis DB.
- Sebelum membagikan dokumen ini, ketua harus membuat PR dokumentasi dan memastikan `PROJECT.md`, `docs/team/*` serta rujukan pada `AGENTS.md` **sudah tersedia di `main` masing-masing repo**. Dokumen lokal yang belum di-merge tidak akan otomatis muncul ketika anggota clone.

### Progress baseline saat dokumen disusun

- **P0–P3** selesai dan dilaporkan sudah masuk `main` (P3: Prisma schema, migrasi awal, seed, endpoint lokasi/jukir).
- **P4 autentikasi backend** telah diimplementasikan, diuji (29 tes lulus), dan diajukan sebagai **BE PR #6** pada laporan terakhir. **Status merge PR #6 belum dikonfirmasi dalam percakapan saat dokumen ini disusun**: verifikasi status sebelum mengintegrasikan frontend dengan autentikasi.
- Endpoint laporan, penugasan, upload dan dashboard **belum boleh dianggap sudah tersedia**. Halaman FE dapat dibangun memakai mock response sesuai OpenAPI, tetapi harus menampilkan state yang jelas.
- Seluruh klaim progres harus dicek pada commit `main` terbaru; jangan menganggap dokumen status sebagai hasil uji runtime saat ini.

### Seed development P3 (bukan data resmi)

| Entitas | Row |
|---|---:|
| User | 4 |
| ReportCategory | 5 |
| ParkingLocation | 8 |
| ParkingAttendant | 12 |
| AttendantCard/KTA | 12 |
| AttendantAssignment/penempatan | 12 |
| Team | 3 |
| Report | 30 |
| ReportStatusLog | 99 |
| ReportTeamAssignment | 12 |
| ReportEvidence / EnforcementAction / AuditLog | 0 pada hasil seed P3 |

Seed menggunakan ID deterministik dan data fiktif. Laporan fixture tanpa foto **bukan** bukti bahwa alur upload berhasil. Jangan menghapus atau mengubah seluruh fixture saat pengujian modul.

## 4. Aturan bisnis yang tidak boleh diganti sepihak

### 4.1 State machine laporan

```text
DIAJUKAN → DITINJAU → TERVERIFIKASI → DITUGASKAN → DITINDAKLANJUTI → SELESAI
                 └─→ DITOLAK
```

- Tidak ada status `DIGABUNGKAN`.
- Transisi tidak sah **ditolak backend**; frontend tidak boleh menjadi satu-satunya validator.
- Duplikat dari **kejadian yang sama** ditetapkan admin dengan `DITOLAK`, alasan `DUPLIKAT`, dan rujukan laporan kanonis yang valid.
- Kejadian **baru** di titik yang sama tidak otomatis duplikat; dapat ditandai indikasi berulang (recurrence).
- Transisi, tindakan, perubahan publikasi dan penugasan tercatat dalam log/audit; tidak boleh menghasilkan aksi ganda saat permintaan diulang.
- Penugasan memeriksa kapasitas tim dari database dan bersifat atomik bersama perubahan status/log; rollback jika gagal.
- Verifikasi jukir memperhitungkan KTA, waktu berlaku, lokasi, periode penempatan; `TIDAK_DITEMUKAN` ≠ ilegal.

### 4.2 Foto laporan dan tindak lanjut (keputusan final)

| Aturan | Nilai |
|---|---|
| `evidenceFiles` laporan | **1–3** foto |
| `evidenceFile` tindak lanjut admin | Maksimal **1** foto sesuai kontrak endpoint |
| Ukuran maksimum **per foto input** | **10 MiB = 10.485.760 byte** |
| Total ukuran berkas 3 foto laporan | **30 MiB = 31.457.280 byte**, di luar overhead multipart |
| Format | JPEG, PNG, WebP |
| File terlalu besar | HTTP 413 sesuai kontrak |

- Validasi jumlah, ukuran, MIME **dan magic bytes/konten** di BE; validasi FE hanya membantu UX.
- Foto private; hilangkan metadata sensitif menggunakan Sharp sebelum menyimpan. Batasi konsumsi memori/pixel untuk mencegah decompression bomb.
- PostgreSQL menyimpan metadata dan object key privat, **bukan** binary foto.
- Jika penyimpanan database gagal sesudah upload, gunakan compensating delete untuk objek baru request tersebut; jangan menghapus bukti lama.

### 4.3 Sumber lokasi dan privasi

Enum `locationSource`: `CAMERA_GPS`, `PHOTO_EXIF`, `DEVICE_GPS`, `MANUAL`.

- Kamera: coba izin GPS perangkat; galeri: coba membaca EXIF GPS. Selalu sediakan fallback manual.
- Titik awal boleh otomatis; pengguna **wajib mengonfirmasi** koordinat final dan bisa menggeser pin/mengisi manual.
- Setelah pengguna mengoreksi lokasi manual, hasil GPS/EXIF berikutnya **tidak boleh menimpa** pilihannya.
- Peroleh EXIF yang diperlukan **sebelum** optimasi/kompresi foto; EXIF tidak membuktikan autentisitas kejadian.
- Owner/admin berwenang melihat koordinat presisi. Publik **tidak** mendapat presisi pada `DIAJUKAN`, `DITINJAU`, `DITOLAK`.
- Publik hanya boleh memperoleh koordinat presisi pada `TERVERIFIKASI`, `DITUGASKAN`, `DITINDAKLANJUTI`, `SELESAI` **DAN** jika `publishLocation=true` telah disetujui admin.
- `publishLocation` default `false`. Admin bisa memberi atau mencabut persetujuan (dengan alasan dan audit) via kontrak `PATCH /reports/{id}/publication`, tanpa mengubah koordinat asli maupun status.
- Deskripsi mentah tidak pernah langsung diterbitkan; `publicDescription` harus dimoderasi. Respons publik tidak membocorkan identitas pelapor, foto asli, EXIF, maupun storage key.
- Setiap tampilan publik wajib menggunakan label **dugaan**, bukan putusan pelanggaran.

### 4.4 Authentication, CSRF, authorization

- Cookie sesi `jp_session`: JWT HS256, HttpOnly, SameSite=Lax, Path `/api/v1`, Secure pada HTTPS production; sesi 60 menit (DEC-017).
- CSRF token diperoleh dengan `GET /api/v1/auth/csrf` (JSON), dikirim via `X-CSRF-Token` untuk seluruh mutasi, termasuk login/register/logout; tidak membaca HttpOnly cookie.
- Pada akhir P4 dilaporkan store `PreAuthCsrf`, `AuthSession`, dan `RateLimitBucket` di PostgreSQL. Logout mencabut sesi; tidak cukup hanya menghapus cookie.
- FE **harus** menduplikasi permintaan `/auth/csrf` (*single-flight*) agar rotasi tidak membuat token sebelumnya stale; peroleh token baru setelah login/logout sesuai perilaku API.
- `credentials: 'include'` untuk request cookie apabila diperlukan; same-origin `/api/v1` tetap acuan.
- Role enforcement harus ada di BE. Tidak ada token JWT di URL, localStorage atau response yang dibocorkan ke publik.
- Rate limit awal: login 10 kegagalan per akun/15 menit + 30 percobaan/IP/15 menit; register 5/IP/jam; CSRF 60/IP/menit (cek konfigurasi aktual).
- Hanya `ADMIN` yang boleh melakukan operasi master data, moderasi, publikasi, penugasan, dan tindak lanjut.

## 5. Kepemilikan modul — satu PIC untuk setiap area bersama

| Area / keputusan | PIC | Anggota lain |
|---|---|---|
| Backend auth, RBAC, common middleware, `src/app.ts`, `src/server.ts` | **01 Ode** | Menyediakan router yang bisa dipasang; jangan edit entrypoint sendiri |
| Prisma schema, migration, seed, Neon development | **01 Ode** | Ajukan kebutuhan schema; jangan migrate/reset sendiri |
| OpenAPI kanonis, keputusan bisnis dan cross-repo contract | **01 Ode** | Usulkan perubahan dulu; jangan ubah kontrak sepihak |
| Backend master data: jukir, KTA, penempatan, lokasi, kategori, tim; verifikasi | **01 Ode** | Anggota 02 hanya membaca API/data sesuai kontrak |
| Backend report lifecycle, duplicate/recurrence, assignment, action, dashboard data | **02 Backend Reports** | Ode review transaksi dan register router |
| FE auth dan citizen pages, common FE API client, router & shared layouts | **03 Frontend Citizen** | Anggota 04 meminta perubahan global via 03/review |
| FE admin pages, admin state, admin dashboard visual | **04 Frontend Admin** | Anggota 03 memasang export admin routes |
| Final review, merge, cross-module QA, deployment | **01 Ode** | Tiap anggota menguji modulnya sendiri |

Ini adalah **kepemilikan untuk mencegah konflik**, bukan larangan membantu. File yang masuk area PIC lain hanya boleh diedit setelah disepakati dalam PR/review. Jika hanya ada waktu untuk satu orang menangani cross-file integrasi, Ode menangani BE, Anggota 03 menangani FE.

### Konvensi direktori untuk pekerjaan baru (usulan organisasi, bukan klaim file sudah ada)

- BE Ode: `src/modules/{attendants,cards,placements,parking-locations,categories,teams}/**`, common middleware, integrasi router.
- BE 02: `src/modules/{reports,report-workflow,assignments,enforcement,dashboard}/**` atau subfolder ekuivalen di bawah modul laporan.
- FE 03: `src/features/{auth,citizen,shared}/**` dan file entrypoint/client/router bersama.
- FE 04: `src/features/admin/**` dan stylesheet/komponen lokal untuk admin.

Gunakan struktur aktual repo jika sudah ada dan **jangan menduplikasi modul**. Nama file path baru boleh disesuaikan oleh PIC setelah review.

## 6. Pembagian tugas dan dokumen anggota

| ID | Dokumen individual | Repo utama | Deliverable |
|---|---|---|---|
| 01 | `docs/team/01-ODE-BACKEND-LEAD.md` | BE | API master data, verifikasi, integrasi, QA |
| 02 | `docs/team/02-BACKEND-REPORTS.md` | BE | API laporan, transisi/duplikat, penugasan, tindakan, statistik |
| 03 | `docs/team/03-FRONTEND-CITIZEN.md` | FE | UI auth + warga, GPS/EXIF, upload UX, peta |
| 04 | `docs/team/04-FRONTEND-ADMIN.md` | FE | UI admin, master data, dashboard, moderasi |

Dokumen per anggota hanya ditempatkan di **repo tempat ia terutama bekerja**. Semua anggota tetap boleh membaca repo lain untuk memahami kontrak.

## 7. Urutan integrasi dan dependensi

1. **Gate awal:** pastikan BE PR #6 P4 sudah merged, kedua repo di `main` terbaru, dan tes auth lulus. Jika belum, BE 02 dan FE boleh membangun modul terisolasi/mocks; jangan mengaku integrasi login sudah siap.
2. Ode mengerjakan katalog dan verifikasi data admin/publik menurut OpenAPI. BE 02 membangun report service dan tests dalam modulnya, mengonsumsi auth middleware yang sudah disepakati.
3. FE 03 membangun client auth, citizen pages, dan kerangka router FE; FE 04 membangun halaman admin di folder terpisah dengan exports yang disepakati.
4. BE report + FE citizen mengintegrasikan create/list/detail/report evidence setelah endpoint benar-benar tersedia. FE admin mengintegrasikan review, assignment, publication, resolve dan dashboard bertahap.
5. Ode mengoordinasikan API contract, merge PR yang terisolasi, migrasi bila perlu, end-to-end checks, dan deployment.

**Integrasi bertahap:** UI dengan mocks boleh selesai lebih dulu; penanda `mock` harus jelas dan tidak boleh disajikan sebagai API live. Jangan menghambat pekerjaan FE karena endpoint laporan belum dibuat.

## 8. Git dan prosedur kolaborasi — RUNBOOK WAJIB CODING AGENT

**Semua agent harus membaca §0 dan menjalankan urutan berikut di setiap modul/PR.** Dokumen tugas individual juga menunjuk ke runbook ini.

### Fase A — Identitas, branch, dan scope (read-only sebelum persetujuan)

1. Baca `PROJECT.md`, `AGENTS.md`, file tugas `docs/team/0X-....md`, dan kontrak atau dokumentasi teknis terkait.
2. **Minta input nama branch pribadi** dan identitas anggota bila belum disebut eksplisit; nama branch harus nama langsung (`ode`, `andi`, dan sebagainya), **bukan** `anggota/<nama>`. Nama pada dokumen adalah petunjuk, **bukan izin memilih branch otomatis**.
3. Jalankan hanya audit baca awal, misalnya `git status --short`, `git branch --show-current`, `git remote -v`, `git fetch origin`, serta inspeksi `origin/main` dan branch yang diminta. `git fetch` mengubah remote-tracking metadata lokal, bukan source file; jangan stage/commit.
4. Jika branch sudah ada, cek apakah dapat digunakan dan statusnya aman. Jika belum ada, **minta izin eksplisit membuat branch** dari `origin/main` terbaru. Jangan membuat atau berpindah branch sebelum input/izin branch tersedia.
5. Working tree kotor, branch divergen, conflict, perubahan remote yang tidak dikenal, atau sedang berada di `main` → **STOP untuk operasi tulis** sampai diketahui cara yang aman; jangan reset, force push, atau menghapus perubahan.
6. Sampaikan ringkasan plan: modul, file PIC, dependensi, interface/endpoint, kriteria tes, dan perubahan yang membutuhkan approval Ode. **Minta izin implementasi jika belum diberikan.**

### Fase B — Implementasi terbatas di branch yang benar

1. Pastikan `git branch --show-current` adalah **branch yang disetujui**, bukan `main`.
2. Kerjakan hanya modul dan file milik anggota sesuai `docs/team/0X-....md`. Jika butuh schema/migration/OpenAPI, shared router/API client, secret, storage, dependency besar, atau operasi DB bersama, **STOP dan minta persetujuan PIC/Ode lebih dahulu**.
3. Implementasi mengikuti OpenAPI dan aturan bisnis; gunakan mocks yang diberi label jelas jika endpoint BE belum tersedia.
4. Buat commit kecil secara *logis* **hanya setelah** memperoleh izin commit; saat implementasi, biarkan perubahan belum di-commit sampai review.

### Fase C — Testing, review dan laporan hasil (sebelum commit)

1. Jalankan tes yang relevan: BE `npm run typecheck`, `npm test`, `npx prisma validate` bila menyentuh Prisma; FE `npm run typecheck`, `npm run build`, serta tes UI/unit jika tersedia.
2. Jalankan `git diff --check`, `git status --short`, review diff, dan cek file untracked. Uji endpoint runtime/happy path dan failure path yang diklaim; jangan mengklaim lulus bila tes tidak dijalankan.
3. Pastikan tidak ada `.env`, `.env.local`, secret/key, JWT, hash rahasia, `node_modules`, `dist`, `src/generated/`, foto privat, atau data nyata yang akan ter-commit. Audit secret **jangan mencetak isi temuan**.
4. Laporkan: perubahan file, tes beserta hasil, demo/response yang aman, blocker, potensi konflik, dan apakah implementasi siap review.
5. **STOP sebelum commit dan minta izin eksplisit untuk stage/commit, push, serta pembuatan PR.** Bila pengguna memberi izin yang menyebut semua tiga tindakan sekaligus, tidak perlu minta izin berulang; tetap wajib preflight keamanan.

### Fase D — Commit, push dan Pull Request (hanya setelah izin)

1. Periksa kembali branch dan status; stage **hanya** file yang sudah direview, bukan `git add .` secara membabi buta. Periksa `git diff --cached --name-only`, `git diff --cached --check`, dan scan keamanan output tanpa mencetak nilai secret.
2. Commit dengan pesan spesifik per modul menggunakan Git author yang benar. **Tidak pernah commit/push langsung ke `main`.**
3. `git fetch origin` dan cek keadaan remote; push hanya branch pribadi: `git push -u origin <branch-yang-disetujui>` (tanpa `--force`). Jika ditolak/divergen, STOP dan lapor, jangan reset/rebase destruktif.
4. Buat PR kecil dengan **base `main`, compare branch pribadi**, judul/isi sesuai deliverable; sertakan perubahan, tes aktual, screenshot jika FE, risiko, dan dependensi. Bila `gh`/token tidak tersedia, berikan URL compare yang benar: `https://github.com/o-deraa/<REPO>/compare/main...<BRANCH>?expand=1` (gunakan nama repo dan branch **aktual**, bukan literal placeholder).
5. Setelah push dan PR, berikan URL PR/compare, hash commit, ringkasan tes, dan status Git. **STOP sebelum merge.** Hanya ketua yang mengizinkan dan melakukan merge setelah review.

### Fase E — Setelah PR merged: ketua mengumumkan, semua anggota sinkronisasi

1. **Hanya ketua yang merge** PR yang telah direview. Setelah merge, ketua mengumumkan di grup tim (chat/kanal proyek): repo **BE atau FE**, nomor/link PR, ringkasan perubahan, serta apakah ada perubahan API/schema/shared FE yang mengharuskan anggota lain menyesuaikan kode. Notifikasi GitHub (Watch/Subscribe PR) boleh diaktifkan, tetapi **pengumuman ketua adalah sumber koordinasi tim**; jangan menganggap GitHub otomatis meng-update folder lokal.
2. **Semua anggota yang berkepentingan** melakukan `git fetch origin` **di repo yang berubah**, bukan pada dua repo secara membabi buta. `fetch` memperbarui informasi remote (`origin/main`), **tidak mengganti source yang sedang dikerjakan**.
3. Jika working tree belum bersih atau ada operasi merge/rebase yang belum selesai, **STOP**. Jangan membuang perubahan; koordinasikan penyimpanan/commit yang aman sebelum update. Setelah aman, update `main` lokal:

```bash
git fetch origin
git switch main
git pull --ff-only origin main
```

4. Anggota yang memiliki **branch pribadi di repo yang berubah** kemudian menyinkronkannya setelah memastikan perubahan lokal aman:

```bash
git switch <branch-pribadi>
git merge main
```

`git merge main` dapat menghasilkan merge commit jika branch pribadi sudah punya commit sendiri; itu normal. **Jangan memaksakan `--ff-only` pada branch pribadi yang memiliki commit berbeda dari `main`**. Jika terjadi konflik, STOP; pelajari file yang konflik, koordinasikan dengan PIC/Ode, lalu resolve dan uji kembali. Jangan `reset --hard`, force push, atau rebase destruktif.

5. Pada **repo pendamping** yang hanya dipakai read-only (misalnya FE mengamati BE), cukup update `main` di sana. Tidak perlu membuat branch baru maupun push.
6. Jika PR sendiri baru di-merge, sinkronkan branch pribadi dengan langkah yang sama, lalu **push branch pribadi hanya jika disetujui**. Mulai modul berikutnya setelah scope disetujui. Jika merge GitHub memakai **squash/rebase**, riwayat mungkin berbeda dan perlu koordinasi; default yang memudahkan branch pribadi jangka panjang adalah GitHub **Create a merge commit**, bukan squash.
7. Setelah sinkronisasi, jalankan tes regresi relevan; jangan menganggap perubahan BE membuat FE otomatis kompatibel. Bila OpenAPI, schema, auth, atau shared FE berubah, PIC harus memberitahu anggota yang bergantung pada bagian tersebut.

### Fase F — Kapan harus fetch? (tanpa polling terus-menerus)

- **Wajib cek pembaruan** saat memulai sesi coding/hari kerja, segera setelah pengumuman PR yang relevan sudah di-merge, dan sebelum menyiapkan PR atau mengintegrasikan perubahan bersama.
- **Tidak perlu fetch setiap beberapa menit.** Fetch juga tidak otomatis memberitahu atau memodifikasi file source; selalu tinjau apa yang berubah dan lakukan update sadar sesuai langkah Fase E.
- Jika anggota masih punya perubahan lokal yang belum disimpan atau PR yang sedang direview, **jangan mencampur perubahan tanpa mengecek branch/status lebih dulu**.
- Ketua dapat menggunakan format pengumuman:

```text
[MERGED][BE/FE] PR #<nomor> — <judul>
Yang berubah: <modul/endpoint/schema/shared files>
Yang terdampak: <anggota/peran>
Aksi: fetch repo <BE/FE>, update main, sync branch pribadi jika bekerja di repo tersebut, jalankan tes terkait.
```

**Aturan tetap:** `AGENTS.md` boleh berada di repo selama pengembangan. Instruksinya harus merujuk `PROJECT.md` dan file tugas yang sesuai; jika terjadi konflik keputusan bisnis, eskalasi ke ketua, bukan mengubah kontrak sendiri.

### Tindakan yang memerlukan persetujuan ketua terlebih dahulu

- Mengubah Prisma schema, migration, seed, target database atau menjalankan operasi tulis di DB bersama yang tidak termasuk rencana uji terisolasi.
- Mengubah `docs/openapi.yaml`, enum/status/domain rules, limit foto, dan kebijakan privasi/CSRF.
- Menambah dependency mayor, mengubah auth middleware atau kontrak FE API client bersama.
- Mengubah `src/app.ts`, root FE router, shared config/entrypoint milik PIC lain.
- Menambahkan layanan/infrastruktur, mengubah Neon Object Storage, atau deploy publik.

### Keamanan dan testing dasar

- Jangan commit `.env`, `.env.local`, connection string, key storage, password, token, upload foto privat, generated Prisma Client, `node_modules`, maupun `dist`.
- Periksa `git diff --check`, `git status`, diff staged; audit secret **jangan mencetak isi secret/hash**.
- BE: `npm run typecheck`, `npm test` jika relevan, `npx prisma validate`; FE: `npm run typecheck`, `npm run build`. Tambahkan pengujian unit/integrasi untuk logika baru.
- Jangan menjalankan `prisma migrate reset`, `db push` pengganti migration, operasi delete storage, maupun mengubah DB production.
- Lakukan uji pada fixture unik dan cleanup aman, bukan menghapus seed milik bersama.

## 9. Definisi selesai (Definition of Done)

Sebuah tugas dianggap selesai hanya jika:

- [ ] Hasil sesuai requirement dan kontrak OpenAPI final; belum ada endpoint/field yang diarang.
- [ ] Security/privacy/authorization di BE diperiksa; FE menangani loading, error, empty, forbidden, dan mobile responsiveness.
- [ ] Pekerjaan area PIC lain tidak ditimpa; perubahan lintas modul mendapat persetujuan.
- [ ] Tes relevan dan typecheck/build lulus; tes yang belum dijalankan dilaporkan, bukan diklaim lulus.
- [ ] Dokumentasi/perubahan kontrak yang relevan disampaikan.
- [ ] Tidak ada secret atau file privat di commit.
- [ ] PR berisi cara uji, screenshot/demo bila UI, dan keterbatasan yang diketahui.
- [ ] Reviewer setuju dan PR di-merge ke `main`.

## 10. Matriks skenario demonstrasi final

- Pengunjung mencari jukir dan lokasi simulasi; mengecek kecocokan KTA/lokasi/waktu; label data simulasi jelas.
- Masyarakat register/login, memilih lokasi GPS/EXIF/manual dan mengoreksi pin, mengonfirmasi koordinat, mengunggah 1–3 foto (maks. 10 MiB/file), lalu menerima kode laporan.
- Masyarakat hanya bisa melihat detail privat miliknya; publik tidak melihat data laporan belum disetujui.
- Admin meninjau laporan, verifikasi atau tolak; kasus duplikat menunjuk kanonis, kasus berulang lokasi tidak otomatis ditolak.
- Admin menyetujui/mencabut publikasi lokasi/deskripsi dengan alasan, tanpa mengubah status; peta publik hanya menampilkan yang memenuhi syarat.
- Admin menugaskan tim sesuai kapasitas dengan transaksi atomik, mencatat tindak lanjut/bukti, menutup laporan, dan melihat audit trail.
- Dashboard memperlihatkan agregasi status, tren, kategori, dan lokasi indikasi berulang dari API aktual.
- Uji transisi tidak sah, akses role salah, tanpa CSRF, upload tidak valid, tugas ganda, dan rollback kegagalan.

## 11. Handoff / format laporan hasil pekerjaan

Saat menyerahkan pekerjaan ke ketua, sertakan:

1. Modul, branch, dan commit/PR URL.
2. Endpoint/halaman yang benar-benar bekerja (bedakan live vs mock).
3. Daftar file berubah; perubahan OpenAPI/schema yang diusulkan.
4. Langkah menjalankan dan perintah pengujian **beserta hasil aktualnya**.
5. Risiko, dependensi, dan blocker lintas anggota.
6. Bukti demo (screenshot/video atau contoh respons yang disanitasi), tanpa kredensial maupun PII.

**Prinsip kolaborasi:** kontrak jelas, kepemilikan jelas, PR kecil, data fiktif, keamanan dan privasi tidak dikompromikan demi demo.
