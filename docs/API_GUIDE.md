# API Contract Guide — Jaga Parkir v0.1.0

**Sumber kanonis:** `jaga-parkir-backend/docs/openapi.yaml`. Berkas ini ringkasan untuk manusia; jika berbeda, OpenAPI yang harus diperbaiki melalui PR disetujui kedua pihak.

## Base URL & transport
- Local: `http://localhost:3000/api/v1`
- Frontend default: `VITE_API_BASE_URL=/api/v1`; Vite dev mem-proxy `/api` ke `http://localhost:3000`.
- Backend env: `CORS_ORIGIN=http://localhost:5173`
- JSON untuk body biasa, `multipart/form-data` untuk membuat laporan dan menyelesaikan kasus (file upload).
- Bearer JWT untuk endpoint bertanda auth. **Role authorization diperiksa backend**.

## Format respons
Success single: `{"data": {"id":"..."}}`.

Success list: `{"data":[...],"meta":{"pagination":{"page":1,"limit":10,"total":25,"totalPages":3}}}`.

Error: `{"error":{"code":"INVALID_STATUS_TRANSITION","message":"Transisi status tidak diizinkan","details":[]}}`.

| HTTP | Pemakaian |
|---|---|
| 200/201 | Berhasil / dibuat |
| 204 | Hapus/arsip berhasil, no response body |
| 400/422 | Input/query atau file invalid |
| 401 | Belum login atau token invalid |
| 403 | Role/pemilik tidak berizin |
| 404 | Tidak ditemukan atau disembunyikan demi privasi |
| 409 | Status salah, kapasitas penuh, duplikat aksi, pointer kanonis invalid |
| 413 | File terlalu besar |
| 429 | Terlalu banyak request |

## Endpoint kelompok inti
| Resource | Endpoint | Akses |
|---|---|---|
| Health | `GET /health` | Publik |
| Auth | `POST /auth/register`, `POST /auth/login`, `GET /auth/me` | Publik, publik, login |
| Kategori | `GET /report-categories`, `POST /report-categories`, `PATCH /report-categories/{id}` | Publik, admin, admin |
| Lokasi parkir | `GET /parking-locations`, `GET /parking-locations/{id}`, `POST /parking-locations`, `PATCH /parking-locations/{id}` | Publik baca, admin tulis |
| Jukir | `GET /attendants?code=&name=&locationId=`, `GET /attendants/{id}`, `GET /attendants/{id}/verification?locationId=&at=` | Publik |
| Master jukir | `POST /attendants`, `PATCH /attendants/{id}`, KTA & penempatan | Admin |
| Tim | `GET /teams`, `POST /teams`, `PATCH /teams/{id}` | Admin |
| Laporan | `GET /reports`, `POST /reports`, `GET /reports/{id}`, `PATCH /reports/{id}`, `DELETE /reports/{id}` | Publik list terbatas, warga create, pemilik edit/delete sebelum ditinjau |
| Moderasi | `POST /reports/{id}/review`, `/decision`, `/assign`, `/start`, `/resolve` | Admin |
| Audit laporan | `GET /reports/{id}/logs`, `GET /reports/duplicate-candidates?reportId=` | Sesuai privasi, calon duplikat admin |
| Dashboard | `GET /dashboard/stats`, `GET /dashboard/repeat-locations` | Admin |

## Query daftar
`GET /reports?search=parkir&status=DIAJUKAN&categoryId=<uuid>&locationId=<uuid>&page=1&limit=10&sortBy=createdAt&order=desc`

Filter `mine=true` mensyaratkan login dan hanya mengambil laporan pemilik token. `sortBy` hanya `createdAt|updatedAt|occurredAt`, `order` hanya `asc|desc`; pagination di server.

## Contoh keputusan laporan

```http
POST /api/v1/reports/<UUID>/decision
Authorization: Bearer <ADMIN_TOKEN>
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

Backend harus memastikan UUID rujukan adalah **laporan kanonis pertama yang valid untuk kejadian yang sama**; keputusan hanya boleh dari `DITINJAU`. Jika validasi gagal, kembali 409/422 tanpa perubahan DB.

## Contoh penugasan

```http
POST /api/v1/reports/<UUID>/assign
Authorization: Bearer <ADMIN_TOKEN>
Content-Type: application/json
Idempotency-Key: example-unique-request-key
```

```json
{"teamIds":["22222222-2222-4222-8222-222222222222"],"note":"Periksa lokasi dan catat hasil"}
```

Lakukan transaksi atomik dengan pemeriksaan kapasitas tim dari DB dan guard concurrency. Header idempotency key disiapkan sebagai mekanisme retry opsional; **header saja tanpa implementasi penyimpanan/pemeriksaan idempotency bukan jaminan apa pun**.

## Bukti foto
`POST /reports` dan `POST /reports/{id}/resolve` memakai `FormData`, bukan body JSON. React tidak mengatur header `Content-Type` multipart secara manual. **Backend** mengunggah ke bucket **private Neon Object Storage** (S3-compatible), kemudian mencatat opaque object key pada `ReportEvidence.storageKey` di Neon PostgreSQL. Maksimal **3 foto laporan**, **2 MiB tiap foto**, tipe JPEG/PNG/WebP; resolve memakai satu `evidenceFile`. Prisma rollback **tidak membatalkan S3 upload**, jadi Express harus menjalankan compensating delete bila database gagal. FE tidak boleh melihat kredensial atau object key; URL baca hanya signed URL sementara untuk pengguna berizin. Lihat `docs/STORAGE_NEON.md`.

## Sinkronisasi lintas repo
1. PR backend ubah `docs/openapi.yaml` lebih dahulu.
2. Reviewer FE cek perubahan endpoint/status/nullability/field.
3. Setelah disepakati, update `src/types/api.ts` (nanti dihasilkan otomatis dari OpenAPI) dan `src/api/endpoints.ts` di FE dalam PR terpisah yang menunjuk versi kontrak baru.
4. Tes kontrak dan end-to-end. Jangan memecah kompatibilitas diam-diam.
