# Global config, domain constants, dan environment

## Variabel lingkungan (tidak masuk Git)
| Repo | Key | Contoh | Keterangan |
|---|---|---|---|
| FE | `VITE_API_BASE_URL` | `/api/v1` | Default same-origin; Vite dev mem-proxy `/api` ke `http://localhost:3000`. Absolute URL harus berakhir `/api/v1`. |
| FE | `VITE_APP_NAME` | `Jaga Parkir` | Judul aplikasi, bukan secret. |
| FE | `VITE_DEMO_MODE` | `true` | Selalu tampilkan label bahwa sumber data simulasi. |
| BE | `PORT` | `3000` | Port server. |
| BE | `CORS_ORIGIN` | `http://localhost:5173` | Allowed frontend origin; bukan mekanisme autentikasi. |
| BE | `DATABASE_URL` | `postgresql://...` | Secret runtime fallback; hanya server. |
| BE | `DATABASE_URL_POOLED` | `postgresql://...` | Opsional; diprioritaskan untuk runtime jika diisi. |
| BE | `DIRECT_URL` | `postgresql://...` | Direct non-pooled untuk Prisma CLI/migrasi; fallback ke `DATABASE_URL`. |
| BE | `JWT_SECRET` | `<strong-random-secret>` | Wajib saat backend auth dijalankan; minimal 32 byte acak dalam hex/base64url, hanya .env lokal/secret manager. Secret berbeda untuk dev dan production. |
| BE | `APP_ORIGIN` | `http://localhost:5173` | Origin FE tepercaya untuk mutasi; wajib HTTPS eksplisit di production, tidak diambil dari Host/X-Forwarded-Host. |
| BE | `TRUSTED_PROXY_CIDRS` | kosong | Opsional; daftar CIDR ingress yang boleh menentukan IP klien lewat X-Forwarded-For. Kosong berarti header forwarded diabaikan. `/0` dan entri non-CIDR ditolak saat start. |
| BE | `JWT_EXPIRES_IN` | `60m` | Umur sesi JWT dalam cookie `jp_session` (DEC-017); nilai lain ditolak. |
| BE | `NODE_ENV` | `development` | Konfigurasi runtime. |
| BE | `ENABLE_DEV_ENDPOINTS` | `false` | Endpoint `/dev/*` hanya aktif jika `NODE_ENV` bukan production dan nilai ini `true`. |
| BE | `UPLOAD_PROVIDER` | `neon_object_storage` | Provider final persistent photos, bucket private. |
| BE | `STORAGE_S3_ENDPOINT` | `https://<endpoint-Neon>` | Endpoint object storage/branch yang diperoleh dari Neon Console (backend only). |
| BE | `STORAGE_S3_REGION` | `<region-Neon>` | Region sesuai endpoint dan konfigurasi Neon. |
| BE | `STORAGE_S3_BUCKET` | `parkirwarga-evidence` | Nama bucket private yang diprovisikan. |
| BE | `STORAGE_S3_ACCESS_KEY_ID` | `***` | Kredensial server-side, jangan commit. |
| BE | `STORAGE_S3_SECRET_ACCESS_KEY` | `***` | Kredensial server-side, jangan commit. |
| BE | `STORAGE_PRESIGNED_URL_TTL_SECONDS` | `300` | Signed GET URL singkat untuk pengguna berizin. |
| BE | `MAX_IMAGE_BYTES` | `10485760` | 10 MiB/file input sebelum pemrosesan; validasi server. |
| BE | `MAX_REPORT_IMAGES` | `3` | Batas jumlah foto per laporan. |

Keputusan sesi P2 kini diimplementasikan pada P4: cookie `jp_session` HttpOnly, `Path=/api/v1`, `SameSite=Lax`, `Secure` wajib pada HTTPS production; logout menghapus cookie pada path yang sama dan merevokasi row `AuthSession` di PostgreSQL. Semua mutasi (register/login/logout termasuk) memerlukan `X-CSRF-Token` dari `GET /api/v1/auth/csrf`: token pra-login untuk register/login, terikat sesi setelah login. FE memakai same-origin `/api/v1`, tanpa localStorage/Bearer. `JWT_SECRET` wajib valid saat backend start. Token CSRF acak direspons JSON; cookie jp_csrf HttpOnly hanya menyimpan ID pre-session acak. Server menyimpan hash token terikat ID pre-session atau JWT jti pada tabel `PreAuthCsrf`/`AuthSession` dengan expiry 60 menit (sama dengan umur sesi, DEC-017), rotasi lewat GET, dan invalidasi saat login/logout. Cleanup expired bounded oleh `src/modules/auth/cleanup.ts`; expiry tetap diperiksa pada request. FE mengambil token baru setelah login sebelum mutasi lain.

`STORAGE_S3_*` adalah nama kanonis. Backend juga menerima alias `AWS_ENDPOINT_URL_S3`, `AWS_REGION`, `S3_BUCKET`, `AWS_ACCESS_KEY_ID`, dan `AWS_SECRET_ACCESS_KEY` dari Neon.

Rate limiting auth P4 disimpan pada `RateLimitBucket` PostgreSQL: bucket HMAC-SHA256 terpisah untuk email login (normalisasi `trim().toLowerCase()`), IP login, IP register, dan IP GET CSRF; kunci memakai `JWT_SECRET` dan pemisahan domain. Login IP 30 request/15 menit, register IP 5 request/60 menit, GET CSRF IP 60 request/60 detik, masing-masing request berikutnya menghasilkan `429 RATE_LIMITED` dengan header `Retry-After`. Akun login terkunci pada kegagalan kata sandi ke-10 dalam 15 menit; cek sebelum Argon2, berhasil tidak dihitung, dan kegagalan tetap dihitung walau akun belum ada. Semua request login/register/CSRF menghitung kuota IP sebelum validasi CSRF. Gangguan PostgreSQL mengembalikan 503. `req.ip` digunakan tanpa mempercayai X-Forwarded-For (`trust proxy` default Express = false); deployment di belakang proxy harus memastikan IP koneksi yang terlihat BE sesuai kebijakan dan tidak mengaktifkan proxy trust secara sembarang. Cleanup expired maksimal 100 bucket tiap menit dan tidak menentukan correctness expiry.

## Konstanta domain yang disepakati
- Role: `MASYARAKAT`, `ADMIN`.
- Status laporan: `DIAJUKAN`, `DITINJAU`, `TERVERIFIKASI`, `DITUGASKAN`, `DITINDAKLANJUTI`, `SELESAI`, `DITOLAK`.
- Alasan penolakan: `DUPLIKAT`, `BUKTI_TIDAK_MEMADAI`, `BUKAN_PELANGGARAN`, `DI_LUAR_CAKUPAN`, `LAINNYA`.
- KTA status DB: `AKTIF`, `DIBEKUKAN`, `DICABUT`. Kedaluwarsa **dihitung dari tanggal** dan tidak menjadi status permanen.
- Titik parkir: `RESMI_AKTIF`, `NONAKTIF`, `MENUNGGU_VERIFIKASI` (**simulasi**).
- Hasil verifikasi: `COCOK`, `TERDAFTAR_LOKASI_LAIN`, `KTA_TIDAK_AKTIF`, `LOKASI_TIDAK_AKTIF`, `LOKASI_BELUM_DIPILIH`, `DATA_TIDAK_MEMADAI`, `TIDAK_DITEMUKAN`.
- File TS: BE `src/constants/domain.ts`, FE `src/constants/domain.ts`, FE routes `src/constants/routes.ts`, API paths `src/api/endpoints.ts`.

## Default teknis (bukan peraturan pemerintah)
| Setting | Default | Penjelasan |
|---|---:|---|
| Page size | 10 | Daftar server-side. |
| Max page size | 100 | Hindari query berat. |
| Poll dashboard | 30.000 ms | Refresh berkala + refresh setelah mutasi. |
| Ukuran foto | 10 MiB/file input (10.485.760 byte) | JPEG/PNG/WebP, content sniffing di BE; sebelum kompresi/pemrosesan, 30 MiB (31.457.280 byte) total tiga foto tanpa overhead multipart. |
| Foto per laporan | 3 | Batas total file; upload FormData. |
| Candidate duplicate radius | 50 m | **Saran kandidat saja**, bukan auto-reject. |
| Candidate duplicate time | 24 jam | **Saran kandidat saja**, bisa disesuaikan kasus. |
| Kapasitas tim seed | 5 | Hanya data awal; nilai operasional dibaca dari `Team.maxActiveAssignments`. |

## Alur foto & privasi
- FE hanya memakai `VITE_API_BASE_URL` untuk mengirim `FormData`; tidak ada Neon S3/database credentials di browser.
- BE menyimpan objek di bucket privat Neon Object Storage, lalu `ReportEvidence.storageKey` di PostgreSQL melalui Prisma.
- `ReportEvidence.url` pada DTO adalah URL singkat opsional bagi viewer berizin, **bukan URL permanen dan bukan object key**.
- Upload S3 tidak berada dalam `$transaction()` PostgreSQL: butuh delete compensation jika aksi database gagal.
- Setup provider dan panduan akses: `docs/STORAGE_NEON.md`.

## Catatan format data
- IDs UUID strings; tanggal/waktu API ISO 8601 dengan zona offset/UTC; FE tampilkan WIB.
- Penempatan `startAt <= at < endAt` (atau `endAt = null`), tanggal batas KTA diverifikasi pada hari sesuai zona/konvensi yang didokumentasikan.
- Koordinat lat [-90,90], lon [-180,180]. API menerima angka; Prisma Decimal dikonversi aman ke number/string sesuai DTO. Lokasi final harus dikonfirmasi pelapor; sumber `CAMERA_GPS|PHOTO_EXIF|DEVICE_GPS|MANUAL`, dan koreksi manual menang. OpenAPI P2 sudah memuat `locationSource`, `locationNote`, dan `locationConfirmed`; P3 perlu menambah field itu, `publishLocation Boolean @default(false)`, `publicLocationApprovedAt DateTime?`, `publicDescription String? @db.Text`, dan ukuran bukti (`ReportEvidence.byteSize Int?` bila bukti lama perlu nullable) ke schema Prisma (belum tersedia saat ini). Audit perubahan publikasi memakai `AuditLog` yang sudah ada, bukan status baru.
- Koordinat presisi publik hanya setelah kebijakan publikasi dan pada `TERVERIFIKASI|DITUGASKAN|DITINDAKLANJUTI|SELESAI`; status awal tidak mengirim presisi dan `DITOLAK` bukan pin terverifikasi. Pemilik/admin tetap dapat melihat koordinat lengkap. Bukti asli selalu privat.
- Semua dropdown kategori, lokasi, tim, status terkonfigurasi berasal dari endpoint backend atau kontrak status, bukan magic strings tidak tersinkron.
