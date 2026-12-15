# Jaga Parkir Backend

API Express dan database PostgreSQL untuk aplikasi pelaporan dugaan pelanggaran parkir di Surabaya. Proyek akademik mata kuliah Pemrograman Web. Seluruh data jukir, kartu, lokasi, dan laporan adalah data simulasi, bukan data resmi Dishub.

| Bagian | Tautan |
| --- | --- |
| Frontend | https://github.com/o-deraa/FP-Pemrograman-Web-FE |
| Backend | https://github.com/o-deraa/FP-Pemrograman-Web-BE |
| Database | Neon PostgreSQL, branch development terpisah dari data produksi |
| Penyimpanan foto | Neon Object Storage, bucket privat |
| Kontrak API | `docs/openapi.yaml` |

## Kelompok

| No | Nama | NRP | Peran |
| --- | --- | --- | --- |
| 1 | Dewa Ngakan Gede Wira Adhimukti | 5027251063 | Team Lead, Backend Lead, QA |
| 2 | Ahmad Rabbani Fata | 5027241046 | Frontend React, Public Frontend |
| 3 | Muhammad Hugo Rayandra E | 5027251076 | Backend Reports |
| 4 | Dian Piramidiana Rachmatika | 5027251031 | Admin Frontend |

## Ringkasan analisis

**Pengguna**

1. Masyarakat: membuat laporan, mengunggah foto, dan memantau laporan sendiri.
2. Admin: meninjau, memutuskan, menugaskan tim, dan menyelesaikan laporan.
3. Publik: membaca laporan yang sudah dipublikasikan tanpa akun.

**Masalah**

Laporan parkir liar tidak punya alur yang dapat diaudit. Pelapor tidak tahu status laporannya, sementara petugas tidak punya antrean, bukti terverifikasi, dan catatan tindak lanjut yang konsisten. Tanpa aturan transisi, penugasan ganda dan laporan duplikat mudah terjadi.

**Hasil yang ingin dicapai**

API dengan status yang terkendali, kapasitas tim yang dibaca dari database, pencegahan aksi ganda, transaksi atomik untuk setiap perubahan multi record, serta endpoint agregasi untuk dashboard.

## 1. Proses bisnis

```mermaid
flowchart TD
  A[DIAJUKAN] -->|admin meninjau| B[DITINJAU]
  B -->|bukti memadai| C[TERVERIFIKASI]
  B -->|tidak memenuhi syarat| R[DITOLAK]
  C -->|admin menugaskan tim| D[DITUGASKAN]
  D -->|tim mulai bekerja| E[DITINDAKLANJUTI]
  E -->|bukti tindak lanjut| F[SELESAI]
```

Percabangan keputusan berada di DITINJAU. Laporan dapat menjadi TERVERIFIKASI atau DITOLAK. Alasan DITOLAK wajib diisi. Alasan DUPLIKAT wajib menunjuk laporan kanonis yang sudah terverifikasi dan bukan duplikat, tanpa rantai dan tanpa merujuk diri sendiri.

| Status | Aksi yang diizinkan | Pelaku | Berikutnya |
| --- | --- | --- | --- |
| DIAJUKAN | Tinjau laporan | ADMIN | DITINJAU |
| DIAJUKAN | Ubah atau hapus lunak laporan | Pemilik | DIAJUKAN |
| DITINJAU | Terima laporan | ADMIN | TERVERIFIKASI |
| DITINJAU | Tolak dengan alasan | ADMIN | DITOLAK |
| TERVERIFIKASI | Atur publikasi lokasi dan uraian | ADMIN | TERVERIFIKASI |
| TERVERIFIKASI | Tugaskan satu atau beberapa tim | ADMIN | DITUGASKAN |
| DITUGASKAN | Mulai tindak lanjut | ADMIN | DITINDAKLANJUTI |
| DITINDAKLANJUTI | Selesaikan dengan bukti | ADMIN | SELESAI |
| SELESAI | Tidak ada | - | - |
| DITOLAK | Tidak ada | - | - |

Setiap transisi menulis `ReportStatusLog` berisi aktor, status asal, status tujuan, catatan, dan waktu.

## 2. Database relasional

PostgreSQL melalui Prisma. Skema ada di `prisma/schema.prisma`, migrasi di `prisma/migrations/`, dan data awal di `scripts/seed-demo.ts` dengan pemeriksaan di `scripts/check-demo-seed.ts`.

```mermaid
erDiagram
  User ||--o{ Report : melaporkan
  User ||--o{ ReportStatusLog : mencatat
  ReportCategory ||--o{ Report : mengategorikan
  ParkingLocation |o--o{ Report : lokasi
  ParkingAttendant |o--o{ Report : disebut
  Report ||--o{ ReportEvidence : memiliki
  Report ||--o{ ReportStatusLog : memiliki
  Report ||--o{ ReportTeamAssignment : ditugaskan
  Team ||--o{ ReportTeamAssignment : menangani
  ParkingAttendant ||--o{ AttendantAssignment : ditempatkan
  ParkingLocation ||--o{ AttendantAssignment : menampung
  ParkingAttendant ||--o{ AttendantCard : memiliki
  Report ||--o{ EnforcementAction : tindakan
```

**Tabel inti**

| Tabel | Peran |
| --- | --- |
| `User` | Akun MASYARAKAT dan ADMIN, kata sandi disimpan sebagai hash Argon2 |
| `Report` | Laporan dugaan pelanggaran, status, koordinat, rujukan duplikat |
| `ReportCategory` | Kategori laporan, dipakai sebagai pilihan dropdown |
| `ParkingLocation` | Lokasi parkir terdaftar |
| `ParkingAttendant` | Jukir simulasi |
| `AttendantCard` | Kartu KTA jukir, nomor unik |
| `Team` | Tim lapangan dengan `maxActiveAssignments` |
| `ReportEvidence` | Metadata foto bukti, kunci objek unik |
| `ReportStatusLog` | Riwayat status per laporan |
| `ReportTeamAssignment` | Tabel penghubung laporan dan tim |
| `AttendantAssignment` | Tabel penghubung jukir dan lokasi |
| `EnforcementAction` | Catatan tindak lanjut saat laporan selesai |
| `AuditLog` | Jejak perubahan pengaturan publikasi |

**Relasi induk dan detail**

- `Report` ke `ReportEvidence` (1 ke banyak).
- `Report` ke `ReportStatusLog` (1 ke banyak).
- `Report` ke `EnforcementAction` (1 ke banyak).

**Relasi banyak ke banyak melalui tabel penghubung**

- `ReportTeamAssignment` menghubungkan `Report` dan `Team`, dengan kunci unik `(reportId, teamId)`.
- `AttendantAssignment` menghubungkan `ParkingAttendant` dan `ParkingLocation`, dengan rentang waktu penempatan. Lokasi jukir adalah penempatan tercatat, bukan pelacakan GPS.

**Migrasi**

```bash
npm run db:generate
npx prisma migrate status
npm run db:deploy
```

Migrasi yang tersedia: `20261205_p3_initial`, `20261205_p4_auth_state`, `20261205_p4_auth_rate_limit`, `20261213_p6_public_visibility`, `20261213_p6b_category_visibility`, dan `20261213_p7_password_reset`. Pada branch development, migrasi p7 belum diterapkan sehingga tabel reset kata sandi belum ada.

**Data awal**

```bash
ALLOW_DEMO_SEED=yes npx tsx scripts/seed-demo.ts
ALLOW_DEMO_SEED=yes npx tsx scripts/seed-demo.ts --apply --confirm-wipe --confirm-reset
npx tsx scripts/check-demo-seed.ts
```

Perintah pertama hanya membaca dan mencetak rencana. Perintah kedua menghapus data aplikasi lalu mengisi ulang dalam satu transaksi, setelah 119 objek bukti diunggah ke bucket privat. Seed memakai seed tetap dan waktu acuan tetap sehingga hasilnya deterministik. Skrip menolak project, branch, atau database selain target development yang disetujui.

Dataset: 13 akun (3 ADMIN, 10 MASYARAKAT), 8 kategori, 12 lokasi, 4 tim, 24 jukir dengan kartu, 30 penempatan, 56 laporan, 200 riwayat status, 24 penugasan tim, dan 119 bukti foto.

## 3. Aturan bisnis dan transaksi basis data

**Aturan 1: batasi perpindahan status**

Aksi memakai pembaruan bersyarat di dalam transaksi, misalnya review hanya berjalan bila status masih DIAJUKAN. Jika tidak ada baris yang berubah, API mengembalikan `409 INVALID_STATUS_TRANSITION` dan tidak menulis log. Implementasi di `src/modules/reports/prisma-store.ts`.

**Aturan 2: periksa batas berdasarkan data tersimpan**

Kapasitas tim dibaca dari `Team.maxActiveAssignments` di database. Tim dikunci dengan `SELECT ... FOR UPDATE` sesuai urutan id, lalu jumlah `ReportTeamAssignment` berstatus AKTIF dihitung. Bila batas tercapai, API mengembalikan `409 TEAM_CAPACITY_EXCEEDED`.

**Aturan 3: cegah tindakan ganda atau bertentangan**

- Penugasan hanya dari status TERVERIFIKASI dan menolak tim yang sudah pernah ditugaskan pada laporan yang sama (`409 ASSIGNMENT_CONFLICT`, dijaga juga oleh kunci unik gabungan).
- Rujukan duplikat harus laporan terverifikasi, bukan duplikat, dan bukan dirinya sendiri (`INVALID_CANONICAL_REPORT`).
- Publikasi tanpa perubahan ditolak (`PUBLICATION_UNCHANGED`).
- Laporan yang sudah SELESAI atau DITOLAK tidak dapat ditinjau ulang.

**Transaksi multi record**

Tinjau, keputusan, publikasi, penugasan, mulai tindak lanjut, dan penyelesaian memakai `prisma.$transaction`. Contoh penyelesaian laporan dalam satu transaksi:

1. `Report` menjadi SELESAI dan `resolvedAt` diisi.
2. Semua penugasan aktif menjadi SELESAI.
3. `EnforcementAction` dibuat.
4. `ReportEvidence` jenis TINDAK_LANJUT dicatat.
5. `ReportStatusLog` ditulis.

Jika satu langkah gagal, seluruh perubahan dibatalkan. Upload objek terjadi sebelum transaksi. Bila transaksi gagal, objek yang baru diunggah dihapus, dan kegagalan pembersihan dicatat tanpa mencetak kredensial.

## 4. API Express

Base path `/api/v1`. Autentikasi memakai cookie HttpOnly `jp_session` berumur 60 menit dan token CSRF yang wajib pada setiap mutasi. Respons berhasil `{ "data": ... }`, daftar menyertakan `meta.pagination`, galat `{ "error": { "code", "message" } }`.

| Kelompok | Endpoint | Akses |
| --- | --- | --- |
| Auth | `GET /auth/csrf`, `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` | publik dan sesi |
| Laporan | `GET /reports`, `POST /reports`, `GET /reports/:id`, `PATCH /reports/:id`, `DELETE /reports/:id` | publik, MASYARAKAT |
| Riwayat | `GET /reports/:id/logs` | publik tersanitasi, pemilik, ADMIN |
| Alur admin | `POST /reports/:id/review`, `POST /reports/:id/decision`, `PATCH /reports/:id/publication`, `POST /reports/:id/assign`, `POST /reports/:id/start`, `POST /reports/:id/resolve` | ADMIN |
| Kandidat duplikat | `GET /reports/duplicate-candidates` | ADMIN |
| Kategori | `GET/POST /report-categories`, `PATCH /report-categories/:id` | publik baca, ADMIN tulis |
| Lokasi | `GET/POST /parking-locations`, `GET/PATCH /parking-locations/:id` | publik baca, ADMIN tulis |
| Jukir | `GET/POST /attendants`, `GET/PATCH /attendants/:id`, `GET /attendants/code/:code`, `GET /attendants/:id/verification` | publik baca, ADMIN tulis |
| Kartu | `GET/POST /attendants/:id/cards`, `PATCH /attendants/:id/cards/:cardId` | ADMIN |
| Penempatan | `GET/POST /attendants/:id/placements`, `POST /attendants/:id/placements/:placementId/end` | ADMIN |
| Tim | `GET/POST /teams`, `PATCH /teams/:id` | ADMIN |
| Peta | `GET /map/reports`, `GET /map/reports/admin` | publik, ADMIN |
| Dashboard | `GET /dashboard/stats`, `GET /dashboard/repeat-locations` | ADMIN |
| Kesehatan | `GET /health` | publik |

**Daftar utama**

`GET /reports` mendukung `search` (judul dan kode), `status` berupa daftar dipisah koma, `categoryId`, `locationId`, `mine`, `sortBy` (`createdAt`, `updatedAt`, `occurredAt`), `order` (`asc`, `desc`), `page`, dan `limit` dengan maksimum 100 dan default 10. Respons memuat `meta.pagination` berisi `page`, `limit`, `total`, dan `totalPages`.

`GET /attendants` mendukung `code`, `name`, `kta`, `location`, `locationId`, `page`, dan `limit`. `GET /parking-locations` mendukung `search`, `status`, `page`, dan `limit`.

**Pilihan dropdown**

Kategori dari `GET /report-categories`, lokasi dari `GET /parking-locations`, tim dari `GET /teams`, dan jukir dari `GET /attendants`. Frontend tidak menyimpan daftar pilihan secara tetap.

## 5. Frontend React

Frontend memakai React Router dan Tailwind CSS dengan halaman daftar, detail berparameter URL, formulir, dan dashboard. Data diambil dengan Fetch API melalui `src/api/client.ts`. Status memuat, kondisi kosong, galat API, dan validasi field ditampilkan di setiap halaman. Detail arsitektur dan tangkapan layar ada di README frontend.

## 6. Dashboard monitoring

`GET /dashboard/stats` menghitung total, jumlah per status, jumlah per kategori, jumlah laporan ditolak karena duplikat, dan jumlah lokasi dengan laporan berulang. Filter `categoryId`, `locationId`, `from`, dan `to` diterapkan pada seluruh data, bukan pada halaman tabel yang sedang terbuka.

`GET /dashboard/repeat-locations` mengelompokkan laporan per lokasi dalam jendela `windowDays` (default 90, maksimum 365) dan menandai lokasi dengan minimal dua laporan. Frontend memuat ulang dashboard setiap 30 detik selama tab aktif.

![Dashboard admin](assets/10-dashboard-admin.png)

## Menjalankan aplikasi

Prasyarat: Node.js 24 LTS, PostgreSQL, dan bucket privat Neon Object Storage.

1. Salin `.env.example` menjadi `.env`.
2. Isi `DATABASE_URL` dan `DIRECT_URL` untuk migrasi, kredensial `STORAGE_S3_*`, `JWT_SECRET` minimal 32 byte, dan `APP_ORIGIN` (`http://localhost:5173` saat development).
3. Jalankan:

```bash
npm install
npm run db:generate
npx prisma validate
npm run db:deploy
npm run dev
```

4. Uji kesehatan: `curl http://localhost:3000/api/v1/health`.

Perintah pengujian:

```bash
npm run typecheck
npm test
```

**Akun demo**

| Peran | Email |
| --- | --- |
| Admin | `admin@jagaparkir.test`, `admin2@jagaparkir.test`, `admin3@jagaparkir.test` |
| Masyarakat | `warga1@jagaparkir.test` sampai `warga10@jagaparkir.test` |

Kata sandi seluruh akun disimpan sebagai `DEMO_SEED_PASSWORD` di `.env` dan tidak ditulis di repositori.

## Pengujian dan bukti

### Skenario 1: alur berhasil

| Langkah | Endpoint | Perubahan data |
| --- | --- | --- |
| 1 | `POST /reports` | `Report` DIAJUKAN, 1 sampai 3 `ReportEvidence`, log awal |
| 2 | `POST /reports/:id/review` | DITINJAU, log |
| 3 | `POST /reports/:id/decision` | TERVERIFIKASI atau DITOLAK, log, audit publikasi |
| 4 | `POST /reports/:id/assign` | DITUGASKAN, baris `ReportTeamAssignment`, log |
| 5 | `POST /reports/:id/start` | DITINDAKLANJUTI, log |
| 6 | `POST /reports/:id/resolve` | SELESAI, `EnforcementAction`, bukti, penugasan selesai, log |

Contoh yang diperiksa: `JP-2026-0048` berstatus SELESAI dengan 2 bukti, Tim Lapangan Barat, dan 5 transisi status lengkap. Rincian diperiksa langsung pada database development.

![Detail laporan selesai](assets/12-detail-laporan-selesai.png)

### Skenario 2: dashboard sesuai data

| Sumber | Total | DIAJUKAN | DITINJAU | TERVERIFIKASI | DITUGASKAN | DITINDAKLANJUTI | SELESAI | DITOLAK |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Agregasi database, filter 1 Okt sampai 13 Des 2026 | 56 | 8 | 6 | 10 | 6 | 6 | 12 | 8 |

| Kartu dashboard | Nilai | Isi |
| --- | --- | --- |
| Menunggu tinjauan | 14 | DIAJUKAN 8 + DITINJAU 6 |
| Menunggu penugasan | 10 | TERVERIFIKASI 10 |
| Dalam penanganan | 12 | DITUGASKAN 6 + DITINDAKLANJUTI 6 |
| Selesai | 12 | SELESAI 12 |
| Ditolak | 8 | DITOLAK 8 |

Angka kartu dan tabel status dijumlahkan kembali ke 56, termasuk laporan yang berada di halaman lain.

### Skenario 3: positive case dan negative case

| Kasus | Permintaan | Hasil |
| --- | --- | --- |
| Positive | Laporan baru dengan foto | Tersimpan, DIAJUKAN |
| Positive | Keputusan menerima laporan DITINJAU | TERVERIFIKASI |
| Negative | Tinjau ulang laporan SELESAI | `409 INVALID_STATUS_TRANSITION` |
| Negative | Tugaskan laporan yang sudah DITUGASKAN | `409 ASSIGNMENT_CONFLICT` |
| Negative | Tugaskan tim penuh 3 dari 3 | `409 TEAM_CAPACITY_EXCEEDED` |
| Negative | Login dengan kata sandi salah | `401 UNAUTHENTICATED` |

Ketiga permintaan negatif terakhir tidak mengubah status laporan, jumlah penugasan aktif, maupun riwayat status. Transaksi dibatalkan seluruhnya.

## Tangkapan layar

Berkas gambar berada di folder `assets` repositori ini dan diambil dari data development yang sama dengan transkrip pengujian.

<img src="assets/10-dashboard-admin.png" alt="Dashboard admin" width="760">
<img src="assets/11-antrean-laporan.png" alt="Antrean laporan" width="760">
<img src="assets/12-detail-laporan-selesai.png" alt="Detail laporan selesai" width="760">
<img src="assets/20-form-buat-laporan.png" alt="Formulir laporan" width="760">

## Kontribusi anggota

| Anggota | Kontribusi |
| --- | --- |
| Nama Anggota 1 | Skema Prisma, migrasi, transaksi status dan penugasan, API laporan |
| Nama Anggota 2 | Autentikasi, sesi, CSRF, pembatasan laju |
| Nama Anggota 3 | Data master, penyimpanan bukti, seed deterministik, pengujian |
| Nama Anggota 4 | Endpoint dashboard, dokumentasi, QA lintas peran |

## Keterbatasan

- Data 56 laporan adalah data simulasi dengan seed tetap. Satu laporan uji buatan pengguna tidak termasuk dalam dataset presentasi.
- Bukti foto adalah placeholder abstrak tanpa wajah, pelat, atau teks.
- Tabel reset kata sandi belum diterapkan pada branch development.
- `SourceType` masih hanya berisi `SIMULASI` sesuai batasan skema.
- Status laporan adalah tahap penanganan, bukan putusan hukum.
