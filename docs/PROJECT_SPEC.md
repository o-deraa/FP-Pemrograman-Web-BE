# SPESIFIKASI KEBUTUHAN PROYEK — JAGA PARKIR

**Versi:** 0.1 — 4 Desember 2026  
**Status:** Draft untuk disepakati kelompok; baseline implementasi akademik  
**Nama proyek:** Jaga Parkir: Sistem Informasi Verifikasi Juru Parkir dan Monitoring Pengaduan Dugaan Pelanggaran Parkir Berbasis Lokasi di Kota Surabaya

## 1. Ringkasan eksekutif
Jaga Parkir adalah prototipe akademik aplikasi web terintegrasi untuk (a) pencarian informasi jukir dan titik parkir berdasarkan data simulasi, (b) pelaporan dugaan pelanggaran oleh masyarakat, (c) verifikasi, penugasan, penanganan, dan audit log oleh admin pemerintah simulasi, serta (d) evaluasi indikasi laporan berulang di satu lokasi. Tujuan **bukan** mengganti WargaKu atau mengklaim integrasi resmi Dishub.

**Batasan fakta:** adanya masalah parkir di Surabaya tidak membuktikan data KTA/penugasan bisa diakses publik secara langsung. MVP menggunakan **seed fiktif** dengan label jelas; integrasi data resmi mensyaratkan izin dan sumber sah.

## 2. Masalah nyata dan justifikasi
- Keluhan parkir dan penindakan jukir merupakan isu layanan publik; kanal pengaduan umum sudah tersedia.
- Pengguna membutuhkan alur yang memudahkan pengecekan **status administratif dan penempatan** jukir, lalu melaporkan dugaan ketidaksesuaian tanpa menyimpulkan ilegalitas seseorang.
- Admin membutuhkan hubungan antara titik parkir, petugas terdaftar, kartu/izin, laporan, tugas tim, bukti tindak lanjut, dan kejadian berulang.
- Gap implementasi yang **dihipotesiskan**, belum terbukti: pengalaman publik yang menghubungkan verifikasi petugas ke pengaduan serta pengawasan kasus berulang. Wajib divalidasi bila ingin klaim implementasi nyata.

## 3. Aktor dan hak akses
| Aktor | Kewenangan |
|---|---|
| Pengunjung (tanpa login) | Cari jukir/lokasi dan lihat ringkasan laporan yang aman dipublikasikan. |
| Masyarakat (akun) | Login, cari/verifikasi jukir, membuat laporan dengan foto dan koordinat, melihat status laporan publik dan detail laporan miliknya. |
| Pemerintah simulasi (ADMIN) | CRUD master data, memverifikasi/menolak laporan, menugaskan tim, mencatat penindakan, mengakhiri kasus, melihat dashboard agregasi dan audit. |
| Tim lapangan | **Bukan akun/role terpisah** di MVP; disimpan sebagai data penugasan yang dikelola admin. |

Aplikasi memiliki **dua role akun**: `MASYARAKAT`, `ADMIN`. Pengunjung tidak mempunyai akun. Tidak ada role petugas jukir dalam MVP.

## 4. Tujuan dan ukuran keberhasilan
1. Alur dari laporan warga hingga `SELESAI` dapat dijalankan melalui antarmuka dan tersimpan dalam PostgreSQL.
2. Pencarian mendukung ID jukir, nama, lokasi penugasan berlaku; hasil verifikasi mempertimbangkan KTA, penempatan pada waktu kejadian, dan status titik parkir.
3. Laporan kejadian sama ditolak sebagai `DITOLAK` dengan `rejectionReason=DUPLIKAT` dan tautan **langsung ke laporan kanonis**.
4. Laporan kejadian baru di lokasi yang sudah selesai sebelumnya **tidak** otomatis dianggap duplikat; dapat ditandai sebagai indikasi berulang.
5. Data admin, status, tugas, bukti, dan audit konsisten; transaksi multi-record atomik dan rollback dapat dibuktikan.
6. Dashboard dihitung dari seluruh baris yang cocok filter, bukan hanya halaman yang sedang ditampilkan.

### Non-goals MVP
Integrasi API resmi Dishub; pelacakan GPS real-time jukir; pembayaran parkir; identifikasi wajah otomatis; profiling/blacklist publik; AI penentu bersalah; aplikasi native; notifikasi WhatsApp berbayar; geofencing otomatis; portal jukir dengan login; optimasi rute tim.

## 5. Fitur dan kebutuhan fungsional (prioritas)
| ID | P | Kebutuhan | Kriteria selesai |
|---|---|---|---|
| FR-01 | Must | Login/register dan RBAC dua role | Admin endpoint 403 bagi masyarakat. |
| FR-02 | Must | Cari jukir dengan ID/kode, nama, dan filter lokasi | Query gabungan, pagination, hasil kosong. |
| FR-03 | Must | Verifikasi status administratif | Status KTA, validitas waktu, penempatan, lokasi; bukan klaim keberadaan real-time. |
| FR-04 | Must | CRUD jukir, KTA, titik dan penempatan oleh admin | Riwayat penempatan tidak tertimpa; perubahan tercatat. |
| FR-05 | Must | Buat laporan foto+koordinat terkonfirmasi+kejadian+deskripsi+kategori | Pelapor memeriksa/mengoreksi lokasi sebelum submit; validasi payload/file, pesan gagal/memuat. |
| FR-06 | Must | Cari/filter/urutkan/pagination daftar laporan | Filter status, kategori, lokasi, tanggal. |
| FR-07 | Must | State machine laporan dan log | Tindakan ilegal menghasilkan 409, tanpa perubahan DB. |
| FR-08 | Must | Penolakan duplikat dengan tautan ke laporan pertama | `duplicateOfReportId` kanonis, anti self-ref/cycle. |
| FR-09 | Must | Penugasan tim & tindakan lapangan | Transaksi status + assignment + log; kapasitas dari DB. |
| FR-10 | Must | Penyelesaian dengan bukti dan catatan tindakan | Tidak bisa selesai tanpa bukti/catatan sesuai kebijakan. |
| FR-11 | Must | Dashboard ringkasan & indikator lokasi berulang | Data global berdasarkan filter, auto-refresh 30 detik. |
| FR-12 | Must | CRUD master data kategori/tim sesuai kebutuhan admin | Dropdown bersumber endpoint; validasi/hak akses. |
| FR-13 | Must | Seed, migrasi, ERD dan README | Fresh DB dapat disiapkan dari instruksi. |
| FR-14 | Should | Deteksi kandidat duplikat untuk admin | Hanya saran berdasarkan lokasi, kategori, waktu, bukan putusan otomatis. |
| FR-15 | Should | Peta titik parkir/laporan | Hanya data lokasi yang aman dipublikasikan. |
| FR-16 | Could | QR ID validasi dari titik parkir | Sebatas QR internal demo; bukan QR resmi Dishub. |

## 6. Alur bisnis A — Cari/verifikasi petugas
1. Pengunjung membuka Cari Jukir dan memilih filter ID, nama, atau lokasi (kombinasi diperbolehkan).
2. Backend mencari katalog dan penempatan aktif secara **administratif**, dengan sort dan pagination; tidak memakai posisi GPS jukir.
3. Pengguna memilih petugas; jika lokasi dipilih, backend memeriksa status KTA dan periode penempatan pada waktu `at` (default: sekarang).
4. Backend memberikan status verifikasi:
   - `COCOK`: KTA aktif, tanggal berlaku, lokasi aktif, penempatan cocok;
   - `TERDAFTAR_LOKASI_LAIN`: KTA aktif, tetapi tak ada penempatan valid di lokasi yang dipilih;
   - `KTA_TIDAK_AKTIF`: dicabut/dibekukan/kedaluwarsa;
   - `LOKASI_TIDAK_AKTIF`: lokasi tak terdaftar aktif;
   - `DATA_TIDAK_MEMADAI`: data penting tidak tersedia;
   - `TIDAK_DITEMUKAN`: tidak ditemukan rekaman cocok.
5. Pengguna boleh membuat laporan dan mengaitkan petugas/lokasi jika relevan.

**Aturan:** `TIDAK_DITEMUKAN` atau `TERDAFTAR_LOKASI_LAIN` **bukan vonis ilegal**. Tampilkan label sumber data: `DATA SIMULASI / BUKAN VERIFIKASI RESMI` untuk MVP.

## 7. Alur bisnis B — Laporan warga
1. Warga login → mengirim kategori, waktu kejadian, uraian, foto pendukung, lokasi koordinat (dapat mengaitkan titik resmi dan jukir jika ada) → laporan `DIAJUKAN`.
2. Selama `DIAJUKAN`, pemilik boleh mengedit atau mengarsipkan (soft delete) laporannya sebelum ditinjau. Admin membuka laporan aktif → `DITINJAU`.
3. Hasil pemeriksaan:
   - valid → `TERVERIFIKASI`;
   - tidak valid → `DITOLAK` + alasan wajib;
   - kejadian sama → `DITOLAK`, `DUPLIKAT`, `duplicateOfReportId` diarahkan ke laporan kanonis yang pertama valid **untuk kejadian yang sama**.
4. Admin menugaskan tim → `DITUGASKAN`; di dalam satu transaksi update report, create assignment, create log. Validasi kapasitas tim dari data tersimpan dan cegah permintaan ganda.
5. Admin menandai pekerjaan dimulai → `DITINDAKLANJUTI`.
6. Admin mencatat hasil dan bukti → `SELESAI` + log serta tindakan.
7. Jika lokasi yang sama dilaporkan lagi setelah kasus lama selesai **untuk kejadian baru**, terima laporan baru; dashboard dapat menandai indikasi berulang.

### State machine (satu-satunya alur yang diizinkan)
| Dari | Aksi | Ke | Role |
|---|---|---|---|
| DIAJUKAN | Mulai tinjau | DITINJAU | ADMIN |
| DITINJAU | Terima valid | TERVERIFIKASI | ADMIN |
| DITINJAU | Tolak valid/duplikat | DITOLAK | ADMIN |
| TERVERIFIKASI | Tugaskan tim | DITUGASKAN | ADMIN |
| DITUGASKAN | Mulai tindak lanjut | DITINDAKLANJUTI | ADMIN |
| DITINDAKLANJUTI | Selesaikan + bukti | SELESAI | ADMIN |

`DITOLAK` dan `SELESAI` terminal untuk MVP. Perubahan detail milik pelapor hanya diperbolehkan pada `DIAJUKAN`; pengarsipan soft-delete juga hanya pada `DIAJUKAN` dan mengecualikan laporan dari rekap aktif. Perubahan setelah peninjauan ditunda.

### Lokasi dan publikasi laporan (keputusan P2)
- Titik presisi publik memerlukan `publishLocation=true` yang tersimpan dan status yang memenuhi syarat; default false. Admin dapat menyetujui saat keputusan `TERIMA`, lalu menarik/menyetujui ulang via `PATCH /reports/{id}/publication` tanpa mengubah status. P3 menambah flag dan `publicLocationApprovedAt` (nullable, null bila dicabut); koordinat asli tidak dibulatkan/diubah untuk publikasi. Semua perubahan flag disimpan atomik bersama `AuditLog` actor/waktu/nilai lama-baru/alasan.
- Deskripsi asli hanya untuk pemilik/admin; `publicDescription` nullable berisi teks yang telah disunting dan ditinjau admin. Detail publik tidak mengirim `description` asli, dan menghilangkan `publicDescription` sampai tersedia. Perubahan deskripsi asli membatalkan teks publik lama; keputusan moderasi dicatat di audit.
- Lokasi kejadian wajib dikonfirmasi pelapor sebelum submit. Sumber lokasi: `CAMERA_GPS`, `PHOTO_EXIF`, `DEVICE_GPS`, `MANUAL`. Jika pengguna mengoreksi lokasi secara manual, koordinat final dan `locationSource=MANUAL` menang atas GPS/EXIF; simpan catatan lokasi/konfirmasi sesuai kontrak P3. EXIF tidak otomatis menjadi lokasi laporan.
- Koordinat presisi dapat dibaca pemilik laporan dan admin dengan otorisasi per objek. Publik hanya boleh mendapat koordinat presisi pada status `TERVERIFIKASI`, `DITUGASKAN`, `DITINDAKLANJUTI`, `SELESAI` **setelah** kebijakan publikasi/moderasi dipenuhi. `DIAJUKAN` dan `DITINJAU` tidak menampilkan koordinat presisi; `DITOLAK` bukan pin publik terverifikasi. Respons list, detail, dan peta wajib konsisten. Jangan sekadar menyembunyikan pin di UI jika API masih mengirim koordinat.
- Bukti foto asli tetap privat, termasuk setelah verifikasi/selesai. Hanya pemilik dan admin yang berizin boleh memperoleh signed read sementara; setiap publikasi turunan bukti memerlukan redaksi dan keputusan moderasi terpisah.

## 8. Definisi duplikat vs. berulang
- Duplikat = **kejadian sama**: lokasi dekat, kategori sama, waktu kejadian berdekatan, uraian/bukti mendukung, disimpulkan **admin**. Sistem boleh menawarkan kandidat, tidak menolak otomatis.
- Berulang = **kejadian baru** di titik yang pernah ditangani; berbeda waktu atau setelah kasus terdahulu selesai. Tetap laporan mandiri.
- Kanonis = laporan pertama yang **tidak ditolak** untuk kejadian tersebut. Simpan pointer langsung ke laporan tersebut, bukan rantai.
- Jika induk kanonis masih `DIAJUKAN`/`DITINJAU`, jangan menyimpulkan valid otomatis; admin boleh menghubungkan hanya setelah verifikasi yang sah.
- Reject duplikat melakukan update status, alasan, pointer kanonis, dan log **secara atomik**.

## 9. Model data relasional
Lihat `ERD.mmd` dan draft `prisma/schema.prisma` di repo backend. Entitas inti:
1. `User`: akun dan role.
2. `ReportCategory`: dropdown kategori.
3. `ParkingLocation`: titik resmi/simulasi, koordinat, status.
4. `ParkingAttendant`: profil jukir (data publik diminimalkan).
5. `AttendantCard`: nomor KTA, masa berlaku, status administrasi.
6. `AttendantAssignment`: junction jukir↔lokasi beserta `startAt/endAt`; many-to-many eksplisit.
7. `Report`: laporan dan FK `duplicateOfReportId` ke dirinya sendiri; P3 menambah `locationSource` dan `locationNote`/penanda konfirmasi lokasi final.
8. `ReportEvidence`: induk-detail `Report`→foto bukti.
9. `Team`: kapasitas `maxActiveAssignments` tersimpan.
10. `ReportTeamAssignment`: junction laporan↔tim, waktu penugasan/selesai.
11. `ReportStatusLog`: dari→ke, aktor, waktu, catatan.
12. `EnforcementAction`: catatan tindakan lapangan & foto hasil.
13. `AuditLog`: perubahan master jukir/KTA/lokasi/penempatan yang berimplikasi pada verifikasi.

Kunci: FK, indeks lokasi/status/waktu, unique ID/kode jukir, nomor KTA, kode laporan, unique report/team, dan **validasi no-overlap periode penempatan** melalui service atau constraint SQL bila memungkinkan. Jangan expose atribut pribadi tanpa dasar yang sah.

## 10. Aturan bisnis backend & transaksi
**BR-01 Transisi status:** transition matrix di server; request tidak valid → HTTP `409 INVALID_STATUS_TRANSITION`; frontend tidak boleh menjadi satu-satunya validator.

**BR-02 Batas berdasarkan data tersimpan:** `Team.maxActiveAssignments` dibandingkan jumlah assignment aktif dalam database saat penugasan. Pada race condition gunakan transaction isolation dan concurrency control yang cocok; tindakan ulang tidak boleh melewati kapasitas.

**BR-03 Cegah tindakan ganda/bertentangan:** assign hanya dari `TERVERIFIKASI`, gunakan conditional update/locking; unique `(reportId,teamId)`; `Idempotency-Key` belum dikontrak pada P2. Permintaan ulang setelah transisi menghasilkan 409 tanpa log atau tindakan ganda.

**TX-01 Assign:** validasi status & kapasitas → status `DITUGASKAN` + `ReportTeamAssignment` + `ReportStatusLog` → commit semua atau rollback semua.

**TX-02 Reject duplicate:** pastikan calon kanonis sah dan kejadian sama → status `DITOLAK` + alasan/pointer + log → commit/rollback.

**TX-03 Resolve:** simpan `EnforcementAction` + foto bukti + status `SELESAI` + log → atomik pada bagian data database. Penyimpanan file eksternal tidak bisa di-rollback oleh PostgreSQL; lakukan cleanup/compensation jika unggah file sukses tetapi transaksi gagal.

**TX-04 KTA revoke (opsional setelah core selesai):** update kartu + akhiri penempatan aktif + audit master pada satu transaksi.

## 11. API dan kontrak global
- **Sumber kontrak kanonis:** `docs/openapi.yaml` (OpenAPI 3.1.1); cookie/CSRF dan lokasi sudah diselaraskan pada P2 sebagai kontrak rencana, belum diimplementasikan pada runtime.
- Prefix: `/api/v1`.
- Keputusan P2 auth: JWT hanya dalam cookie HttpOnly `jp_session`, `Path=/api/v1`, `SameSite=Lax`, `Secure` pada HTTPS production, umur sesi 60 menit (`JWT_EXPIRES_IN=60m`, DEC-017). Browser tidak menyimpan token di localStorage atau mengirim Bearer header. Gunakan same-origin `/api/v1`; logout menghapus cookie.
- `GET /api/v1/auth/csrf` menyediakan token JSON. Setiap mutasi (termasuk register, login, logout, dan multipart) wajib header `X-CSRF-Token`; token pra-autentikasi digunakan untuk register/login, token terikat sesi untuk mutasi setelah login. Refresh token CSRF sesudah login/pergantian sesi; tangani penolakan CSRF tanpa mengulang mutasi secara otomatis.
- OpenAPI P2 mendeskripsikan alur cookie/CSRF; perubahan schema dan implementasi adalah pekerjaan berikutnya, bukan perilaku endpoint yang sudah berjalan.
- Respons sukses: `{ "data": ... }`, daftar `{ "data": [...], "meta": {"pagination": {...}}}`.
- Respons error: `{ "error": { "code": "...", "message": "...", "details": [...] } }`.
- Daftar laporan: `search`, `status`, `categoryId`, `locationId`, `occurredFrom`, `occurredTo`, `page`, `limit`, `sortBy`, `order`. Batas tanggal kejadian inklusif; whitelist sorting di backend.
- Pencarian jukir: `q` untuk nama/ID, `locationId` untuk lokasi, `at` untuk waktu verifikasi bila relevan.
- Kategori, tim, lokasi dropdown dibaca dari API.
- FE: env `VITE_API_BASE_URL`; backend env `DATABASE_URL`, `JWT_SECRET`, `CORS_ORIGIN`, `PORT`, dan kredensial storage S3 di backend saja (`STORAGE_S3_*`).
- Sebelum mengimplementasi endpoint baru, ubah kontrak lalu review silang FE/BE.

## 12. Frontend React (halaman minimum)
- Public: Beranda, Cari Jukir (ID/nama/lokasi), Detail Verifikasi Jukir, Daftar Titik Parkir, Daftar Laporan Publik (aman), Detail Laporan Publik (disanitasi).
- Auth: Login, Daftar.
- Masyarakat: Buat Laporan, Laporan Saya, Detail Laporan + timeline + tautan ke laporan kanonis jika ditolak duplikat.
- Admin: Dashboard, Antrian Laporan, Detail/Review/Duplicate Candidates, Penugasan & penyelesaian, CRUD Jukir/KTA/Penempatan, CRUD Lokasi, Kategori/Tim.
- UI states: loading/skeleton, empty, error, validation 400/422, forbidden 403, conflict 409, retry; aksesibel (label, keyboard, kontras).
- Dashboard: poll API setiap 30 detik saat halaman aktif dan refresh langsung sesudah tindakan berhasil; hitung agregat di backend secara global sesuai filter.

## 13. Security, privacy, etika
- Public UI **tidak** menampilkan NIK, alamat rumah, nomor pribadi, riwayat tuduhan personal, atau foto bukti yang menampakkan orang/plat tanpa moderasi.
- Data autentikasi di-hash dengan algoritma yang sesuai. Authorization pada backend setiap endpoint dan objek (pemilik laporan hanya akses detail sensitif miliknya).
- Batasi upload JPEG/PNG/WebP, 10 MiB (10.485.760 byte) per file input sebelum pemrosesan, total tiga foto paling banyak 30 MiB (31.457.280 byte) tanpa overhead multipart; `POST /reports` menerima `evidenceFiles` sebanyak 1-3, `POST /reports/{id}/resolve` menerima satu `evidenceFile`. Periksa MIME dan signature konten, gunakan key acak, cegah executable upload; pada P6 wajib gunakan Sharp untuk menghapus EXIF sensitif sebelum penyimpanan dengan batas resource pemrosesan gambar. Terapkan aturan koordinat/publikasi di atas pada API dan UI.
- Lindungi endpoint login dan pencarian dari abuse (rate limit), sanitasi error, tidak log token/PII, secret hanya di env.
- Data verifikasi MVP adalah fiktif/simulasi; **tidak** boleh menyatakan petugas tidak ditemukan = ilegal.
- Proses hukum, regulasi daerah, sumber KTA resmi, dan dasar pemrosesan data pribadi harus dikaji sebelum penggunaan nyata.

## 14. Pengujian minimum dan bukti
- E2E happy path: daftar/login warga → cari jukir → buat laporan → admin review → verifikasi → assign → mulai → selesai → seluruh data konsisten.
- Negative: transisi tidak sah, kapasitas tim penuh, unauthorized admin, duplikat berpointer tidak sah, file invalid, double request assignment.
- Rollback: injeksi kegagalan saat membuat log penugasan → tidak ada status/assignment baru.
- Duplikat: satu laporan ditolak, `duplicateOfReportId` menunjuk laporan pertama yang valid; tidak menghitung penanganan ganda.
- Berulang: kejadian baru setelah laporan sebelumnya selesai tetap dapat diajukan.
- Dashboard: uji 25 data/halaman 10, agregat tetap mencakup 25 data sesuai filter, bukan hanya 10 data halaman 1.
- README per repo: analisis, ERD, cara setup/run, seed credentials **demo only**, kontribusi, screenshot, link dua repo, URL deployment, hasil uji.

## 15. Non-functional & quality gates
- Ketersediaan dev: FE `localhost:5173`, BE `localhost:3000` (konvensi; boleh beda via env).
- Migrasi dan seed reproducible; `prisma migrate deploy` untuk deploy, jangan `migrate reset` di production.
- TypeScript strict/lint/test (setelah init), ESLint/Prettier. GitHub Actions CI **wajib untuk backend**: setiap PR ke `main` harus lulus required check `Backend quality gates` (lihat `docs/GIT_BRANCH_POLICY.md`).
- Error format seragam; response tidak mengandung stack trace; logging secukupnya dengan request id.
- Foto dan data privat dipisah; CORS bukan pengganti authorization.
- Performa: pagination server-side, indeks untuk pencarian umum; tidak ada angka SLA yang dibuat-buat.

## 16. Organisasi kerja 4 orang / 2 repo
- Ketua: arsitektur, database, migrasi, master data / verifikasi, koordinasi integrasi, QA (QA bukan hanya ketua).
- Backend engineer: laporan, state machine, duplicate review, transaksi, log, dashboard.
- Frontend masyarakat: autentikasi UI, cari jukir/lokasi, buat dan pantau laporan.
- Frontend admin: dashboard, review & tindakan, CRUD master admin, komponen bersama.
- Tiap fitur satu PIC dan satu reviewer lintas anggota; setiap orang tes modul sendiri; CEO/ketua bukan pemilik semua bug.
- `main` dikelola ketua; setiap anggota wajib bekerja di branch pribadi `<nama>` + PR dan review minimal satu selain pembuat; ketua merge manual; jika kontrak berubah, ubah OpenAPI backend dahulu dan beri tahu FE. Lihat `docs/GIT_BRANCH_POLICY.md`.
- Repos terpisah; integrasi via HTTP API; tidak ada import silang file secara lokal.

## 17. Fase implementasi
1. Kontrak & diagram disetujui; dua repo dibuat; health FE↔BE.
2. Prisma schema/migration/seed + auth/RBAC + katalog jukir/lokasi; FE pencarian berfungsi.
3. Pembuatan laporan sampai detail tersimpan; upload proof.
4. Admin review, reject duplicate, transaksi assign/start/resolve + audit.
5. Monitoring, dashboard, filter, pagination, concurrency tests, deployment, README, screenshot.

## 18. Risiko dan keputusan terbuka
1. **Data resmi jukir/KTA/lokasi:** tidak boleh diklaim real-time tanpa akses resmi; seed fiktif.
2. **Wilayah:** kota Surabaya sebagai konteks, MVP hanya titik simulasi di beberapa kawasan agar manageable.
3. **Bukti foto (ACCEPTED):** Neon Object Storage private bucket + object key/metadata di Neon PostgreSQL; Express mengunggah, FE mengirim `FormData`, signed read hanya untuk pengguna berizin, rollback membutuhkan compensating cleanup. Detail: `docs/STORAGE_NEON.md`.
4. **Autentikasi (ACCEPTED P2):** JWT cookie HttpOnly + CSRF untuk seluruh mutasi sudah dideskripsikan OpenAPI; runtime auth belum ada dan harus diimplementasikan pada fase berikutnya.
5. **Kebijakan duplicate:** review manusia; kandidat berbasis jarak/waktu hanya hint, bukan keputusan otomatis.
6. **Kapasitas tim:** nilai configurable per tim di database; seeded contoh 5, bukan kebijakan Dishub.
7. **Status 'resmi':** hanya data yang memang menjadi bagian simulasi; UI publikasikan disclaimer.
8. **Observasi/wawancara Dishub/warga:** diperlukan bila proposal mengklaim implementasi nyata.

## 19. Sumber referensi teknis/publik untuk verifikasi
- OpenAPI Specification 3.1.1 — https://spec.openapis.org/oas/v3.1.1.html
- Prisma ORM version-specific docs — https://www.prisma.io/docs/orm
- Vite env — https://vite.dev/guide/env-and-mode.html
- Situs Dishub Surabaya — https://dishub.surabaya.go.id/
- Portal Pemerintah Surabaya — https://surabaya.go.id/

**Dokumen ini merupakan spesifikasi rancangan; data, izin, dan kebijakan resmi harus diverifikasi melalui sumber yang berwenang sebelum deployment publik.**
