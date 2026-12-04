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
| BE | `JWT_SECRET` | `...` | Belum diwajibkan pada P1/bootstrap; dipakai saat modul auth diimplementasikan. |
| BE | `JWT_EXPIRES_IN` | `15m` | TTL access token (baseline yang perlu disetujui). |
| BE | `NODE_ENV` | `development` | Konfigurasi runtime. |
| BE | `ENABLE_DEV_ENDPOINTS` | `false` | Endpoint `/dev/*` hanya aktif jika `NODE_ENV` bukan production dan nilai ini `true`. |
| BE | `UPLOAD_PROVIDER` | `neon_object_storage` | Provider final persistent photos, bucket private. |
| BE | `STORAGE_S3_ENDPOINT` | `https://<endpoint-Neon>` | Endpoint object storage/branch yang diperoleh dari Neon Console (backend only). |
| BE | `STORAGE_S3_REGION` | `<region-Neon>` | Region sesuai endpoint dan konfigurasi Neon. |
| BE | `STORAGE_S3_BUCKET` | `parkirwarga-evidence` | Nama bucket private yang diprovisikan. |
| BE | `STORAGE_S3_ACCESS_KEY_ID` | `***` | Kredensial server-side, jangan commit. |
| BE | `STORAGE_S3_SECRET_ACCESS_KEY` | `***` | Kredensial server-side, jangan commit. |
| BE | `STORAGE_PRESIGNED_URL_TTL_SECONDS` | `300` | Signed GET URL singkat untuk pengguna berizin. |
| BE | `MAX_IMAGE_BYTES` | `2097152` | 2 MiB/file; validasi server. |
| BE | `MAX_REPORT_IMAGES` | `3` | Batas jumlah foto per laporan. |

`STORAGE_S3_*` adalah nama kanonis. Backend juga menerima alias `AWS_ENDPOINT_URL_S3`, `AWS_REGION`, `S3_BUCKET`, `AWS_ACCESS_KEY_ID`, dan `AWS_SECRET_ACCESS_KEY` dari Neon.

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
| Ukuran foto | 2 MiB/file (2.097.152 byte) | JPEG/PNG/WebP, content sniffing di BE. |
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
- Koordinat lat [-90,90], lon [-180,180]. API menerima angka; Prisma Decimal dikonversi aman ke number/string sesuai DTO.
- Semua dropdown kategori, lokasi, tim, status terkonfigurasi berasal dari endpoint backend atau kontrak status, bukan magic strings tidak tersinkron.
