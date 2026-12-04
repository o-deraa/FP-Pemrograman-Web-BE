# ADR-lite / Decision log

Gunakan format `DEC-XXX | keputusan | alasan | konsekuensi | status`. Keputusan berstatus `ACCEPTED` hanya boleh diubah melalui persetujuan kelompok dan perubahan terdokumentasi.

| ID | Keputusan | Status |
|---|---|---|
| DEC-001 | Dua repo independen, komunikasi HTTP `/api/v1` | ACCEPTED |
| DEC-002 | Dua role akun: `MASYARAKAT`, `ADMIN`; tim sebagai master data | ACCEPTED |
| DEC-003 | Status laporan dan transisi sesuai PROJECT_SPEC §7 | ACCEPTED |
| DEC-004 | Duplikat = reject beralasan `DUPLIKAT` dan `duplicateOfReportId` kanonis; tak ada status DIGABUNGKAN | ACCEPTED |
| DEC-005 | Cari jukir ID/nama/lokasi; lokasi = penempatan administratif, bukan GPS live | ACCEPTED |
| DEC-006 | Data jukir/KTA/lokasi MVP adalah **simulasi**, tidak mengklaim verifikasi resmi | ACCEPTED |
| DEC-007 | OpenAPI 3.1.1 kanonis berada di backend; frontend mengikuti versi yang disetujui | ACCEPTED |
| DEC-008 | Tech stack React Router/Tailwind/Fetch dan Express/Prisma/PostgreSQL; TypeScript keduanya | PROPOSED (setujui kelompok) |
| DEC-009 | Auth JWT: draft OpenAPI memakai Bearer; rekomendasi cookie HttpOnly belum diselaraskan ke kontrak, keputusan auth tetap perlu finalisasi tersendiri | OPEN |
| DEC-010 | **Neon Object Storage** bucket private untuk foto; metadata/object key di Neon PostgreSQL; Express upload + authorized signed read + compensating cleanup | ACCEPTED |
| DEC-011 | Hosting: FE Vercel, BE layanan Node, DB Neon; biaya & cold starts | OPEN |
| DEC-012 | Baseline major Node 24 LTS, React 19, Express 5, Prisma 7, TS 6, Vite 8; pin patch/lockfile setelah kompatibilitas diverifikasi | ACCEPTED |
| DEC-013 | Batas foto **3 × 2 MiB (2.097.152 byte/file)**, JPEG/PNG/WebP; polling dashboard 30 detik | ACCEPTED |
| DEC-014 | Data lokasi publik: presisi pin dan kebijakan redaksi bukti | OPEN |
| DEC-015 | Privasi & izin penggunaan data resmi bila diperlukan | OPEN |

**Makna:** ACCEPTED = jangan ubah diam-diam; PROPOSED = default teknis sementara; OPEN = manusia harus memutuskan sebelum implementasi terkait.
