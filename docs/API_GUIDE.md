# API Contract Guide — Jaga Parkir v0.2.0 (P2)

**Sumber kanonis:** `jaga-parkir-backend/docs/openapi.yaml`. Berkas ini ringkasan untuk manusia; jika berbeda, OpenAPI yang harus diperbaiki melalui PR disetujui kedua pihak.

## Base URL & transport
- Local: `http://localhost:3000/api/v1`
- Frontend default: `VITE_API_BASE_URL=/api/v1`; Vite dev mem-proxy `/api` ke `http://localhost:3000`.
- Backend env: `CORS_ORIGIN=http://localhost:5173`
- JSON untuk body biasa, `multipart/form-data` untuk membuat laporan dan menyelesaikan kasus (file upload).
- Target P2: JWT di cookie HttpOnly `jp_session` (`Path=/api/v1`, `SameSite=Lax`, `Secure` pada HTTPS production, TTL 60 menit sesuai DEC-017), bukan Bearer/localStorage. Semua request browser memakai same-origin `/api/v1`; backend tetap memeriksa role dan kepemilikan objek.
- **Status kontrak:** OpenAPI P2 sudah memuat cookie, CSRF, dan logout. Endpoint autentikasi **sudah diimplementasikan pada P4** (JWT cookie, CSRF pre-auth/sesi, revokasi sesi PostgreSQL, rate limiting). Endpoint laporan, upload bukti, dan dashboard **belum** diimplementasikan.

## Alur sesi dan CSRF (diimplementasikan P4)
1. Browser memanggil `GET /api/v1/auth/csrf`, membaca token dari respons JSON (bukan dari cookie HttpOnly). Token pra-login digunakan pada `POST /auth/register` dan `POST /auth/login` lewat `X-CSRF-Token`.
2. Login berhasil mengatur cookie `jp_session` HttpOnly, `Path=/api/v1`, `SameSite=Lax`, `Secure` hanya di HTTPS production. JWT kedaluwarsa setelah 60 menit menurut `JWT_EXPIRES_IN=60m`; FE tidak membaca token dan tidak menyimpannya di localStorage.
3. Ambil lagi token CSRF setelah login/pergantian sesi. Semua mutasi, termasuk PATCH/DELETE, upload multipart, dan `POST /auth/logout`, mengirim `X-CSRF-Token` terikat sesi saat terautentikasi. Server memvalidasi CSRF sebelum side effect. Logout menghapus cookie dengan atribut path yang sesuai; setelah logout gunakan token pra-login baru.
4. Server membuat ID pre-session acak pada `jp_csrf` HttpOnly (bukan token yang dibaca FE). Hash token CSRF acak + expiry 60 menit disimpan pada store server bersama lintas instance, dikaitkan dengan ID pre-session atau JWT `jti` sesi aktif. `GET /auth/csrf` merotasi token dan mengirim nilai mentah hanya di JSON; login menghapus pre-session dan token lama, logout menginvalidasi state aktif. Mutasi membandingkan hash secara constant-time, memeriksa expiry/konteks dan Origin (atau Referer jika Origin absen). Token hilang, salah, kedaluwarsa, atau origin salah menghasilkan 403 `CSRF_INVALID` tanpa side effect; panggil ulang GET untuk token baru. Register/login saat sesi valid masih aktif ditolak 409 `SESSION_ACTIVE`; logout dahulu.
5. Semua fetch memakai same-origin `/api/v1` (cookie otomatis pada same-origin). Jangan pakai wildcard credentialed CORS; `CORS_ORIGIN` bukan pengganti otorisasi atau CSRF. Respons CSRF/sesi tidak boleh di-cache publik.

## Format respons
Success single: `{"data": {"id":"..."}}`.

Success list: `{"data":[...],"meta":{"pagination":{"page":1,"limit":10,"total":25,"totalPages":3}}}`.

Error: `{"error":{"code":"INVALID_STATUS_TRANSITION","message":"Transisi status tidak diizinkan","details":[]}}`.

| HTTP | Pemakaian |
|---|---|
| 200/201 | Berhasil / dibuat |
| 204 | Logout atau arsip berhasil, tanpa body |
| 400/422 | Input/query atau file invalid |
| 401 | Belum login atau sesi tidak valid |
| 403 | Role/pemilik tidak berizin atau `CSRF_INVALID` |
| 404 | Tidak ditemukan atau disembunyikan demi privasi |
| 409 | Status salah, kapasitas penuh, duplikat aksi, pointer kanonis invalid |
| 413 | File terlalu besar |
| 429 | Terlalu banyak request |

## Endpoint kelompok inti
| Resource | Endpoint | Akses |
|---|---|---|
| Health | `GET /health` | Publik |
| Auth | `GET /auth/csrf`, `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` | CSRF publik/sesi, register/login pra-auth + CSRF, logout dengan CSRF, me login (diimplementasikan P4) |
| Kategori | `GET /report-categories`, `POST /report-categories`, `PATCH /report-categories/{id}` | Publik, admin, admin |
| Lokasi parkir | `GET /parking-locations`, `GET /parking-locations/{id}`, `POST /parking-locations`, `PATCH /parking-locations/{id}` | Publik baca, admin tulis |
| Jukir | `GET /attendants?code=&name=&locationId=`, `GET /attendants/{id}`, `GET /attendants/{id}/verification?locationId=&at=` | Publik |
| Master jukir | `POST /attendants`, `PATCH /attendants/{id}`, KTA & penempatan | Admin |
| Tim | `GET /teams`, `POST /teams`, `PATCH /teams/{id}` | Admin |
| Laporan | `GET /reports`, `POST /reports`, `GET /reports/{id}`, `PATCH /reports/{id}`, `DELETE /reports/{id}` | Publik list terbatas, warga create, pemilik edit/delete sebelum ditinjau |
| Publikasi | `PATCH /reports/{id}/publication` | Admin, ubah pin/teks publik tanpa transisi status; wajib CSRF dan audit |
| Moderasi | `POST /reports/{id}/review`, `/decision`, `/assign`, `/start`, `/resolve` | Admin |
| Audit laporan | `GET /reports/{id}/logs`, `GET /reports/duplicate-candidates?reportId=` | Sesuai privasi, calon duplikat admin |
| Dashboard | `GET /dashboard/stats`, `GET /dashboard/repeat-locations` | Admin |

## Query daftar
`GET /reports?search=parkir&status=DIAJUKAN&categoryId=<uuid>&locationId=<uuid>&page=1&limit=10&sortBy=createdAt&order=desc`

Filter `mine=true` mensyaratkan cookie sesi MASYARAKAT dan hanya mengambil laporan miliknya (admin memakai antrean publik atau detail admin). `occurredFrom`/`occurredTo` adalah batas inklusif waktu kejadian ISO 8601 (urutan terbalik ditolak 400). `sortBy` hanya `createdAt|updatedAt|occurredAt`, `order` hanya `asc|desc`; pagination di server.

List/detail/peta publik tidak mengirim koordinat presisi untuk `DIAJUKAN`/`DITINJAU`; `DITOLAK` bukan pin terverifikasi. Koordinat presisi publik hanya untuk `TERVERIFIKASI`, `DITUGASKAN`, `DITINDAKLANJUTI`, `SELESAI` setelah admin menyetujui publikasi titik (`publicLocationApprovedAt` tersimpan). Verifikasi saja tidak otomatis menerbitkan titik. Pemilik/admin dapat melihat koordinat lengkap sesuai otorisasi objek. `publicationLabel=DUGAAN_PELANGGARAN` selalu menyertai status penanganan. `PublicReportDetail` tidak memiliki `description` asli; `publicDescription` hanya muncul bila admin sudah menyunting dan meninjau teks, dan dihilangkan sebelum moderasi. Bukti asli dan URL signed read tidak tersedia pada respons publik; signed read hanya untuk pemilik/admin yang berizin. Jangan mengandalkan FE untuk menyaring data sensitif.

## Contoh keputusan laporan

```http
POST /api/v1/reports/<UUID>/decision
Cookie: jp_session=<JWT_COOKIE_SENT_BY_BROWSER>
X-CSRF-Token: <SESSION_BOUND_CSRF_TOKEN>
Content-Type: application/json
```

```json
{
  "decision": "TOLAK",
  "rejectionReason": "DUPLIKAT",
  "rejectionNote": "Laporan menunjuk kejadian yang sama, referensi ditemukan",
  "duplicateOfReportId": "11111111-1111-4111-8111-111111111111"
}
```

Untuk keputusan `TERIMA`, `publishLocation=true` secara eksplisit menyetujui publikasi koordinat kejadian (default false); backend mencatat flag dan `publicLocationApprovedAt`. `publicDescription` opsional pada TERIMA harus teks hasil moderasi admin, tidak disalin otomatis dari uraian asli. Keduanya tidak boleh dikirim untuk `TOLAK`. Admin dapat mengubah persetujuan setelah verifikasi melalui `PATCH /reports/{id}/publication` dengan `reason` dan salah satu `publishLocation` atau `publicDescription` (null mencabut teks). `publishLocation=false` segera menghapus pin dari respons publik tanpa mengubah status/koordinat. Semua perubahan tercatat pada `AuditLog`; permintaan tanpa perubahan mendapat 409 `PUBLICATION_UNCHANGED`. Bukti asli tetap privat.

Backend harus memastikan UUID rujukan adalah **laporan kanonis pertama yang valid untuk kejadian yang sama**; keputusan hanya boleh dari `DITINJAU`. Jika validasi gagal, kembali 409/422 tanpa perubahan DB.

## Contoh penugasan

```http
POST /api/v1/reports/<UUID>/assign
Cookie: jp_session=<JWT_COOKIE_SENT_BY_BROWSER>
X-CSRF-Token: <SESSION_BOUND_CSRF_TOKEN>
Content-Type: application/json
```

```json
{"teamIds":["22222222-2222-4222-8222-222222222222"],"note":"Periksa lokasi dan catat hasil"}
```

Lakukan transaksi atomik dengan pemeriksaan kapasitas tim dari DB dan guard concurrency. Permintaan ulang yang statusnya sudah berubah ditolak 409 tanpa tindakan ganda. Idempotency-Key belum menjadi bagian kontrak P2.

## Lokasi dan bukti foto
Lokasi pada form laporan harus dikonfirmasi pelapor sebelum submit. Sumber lokasi `CAMERA_GPS`, `PHOTO_EXIF`, `DEVICE_GPS`, `MANUAL`; koreksi manual menjadi koordinat final dan `locationSource=MANUAL`, mengalahkan nilai terdeteksi. Data EXIF bukan keputusan lokasi otomatis. Field `locationSource`, `locationNote`, dan `locationConfirmed` sudah ada pada OpenAPI P2 dan sudah dimigrasikan pada schema Prisma P3; endpoint laporan yang menegakkannya belum diimplementasikan.

`POST /reports` dan `POST /reports/{id}/resolve` memakai `FormData`, bukan body JSON. React tidak mengatur header `Content-Type` multipart secara manual. **Backend** mengunggah ke bucket **private Neon Object Storage** (S3-compatible), kemudian mencatat opaque object key pada `ReportEvidence.storageKey` di Neon PostgreSQL. `POST /reports` wajib field multipart `evidenceFiles` (1-3 foto) dan `POST /reports/{id}/resolve` wajib `evidenceFile` tunggal; **10 MiB (10.485.760 byte) per foto input sebelum pemrosesan; total tiga foto maksimal 30 MiB (31.457.280 byte) tanpa overhead multipart**, tipe JPEG/PNG/WebP. Prisma rollback **tidak membatalkan S3 upload**, jadi Express harus menjalankan compensating delete bila database gagal. FE tidak boleh melihat kredensial atau object key; URL baca hanya signed URL sementara untuk pengguna berizin. Lihat `docs/STORAGE_NEON.md`.

## Sinkronisasi lintas repo
1. PR backend ubah `docs/openapi.yaml` lebih dahulu.
2. Reviewer FE cek perubahan endpoint/status/nullability/field.
3. Setelah disepakati, update `src/types/api.ts` (nanti dihasilkan otomatis dari OpenAPI) dan `src/api/endpoints.ts` di FE dalam PR terpisah yang menunjuk versi kontrak baru.
4. Tes kontrak dan end-to-end. Jangan memecah kompatibilitas diam-diam.
