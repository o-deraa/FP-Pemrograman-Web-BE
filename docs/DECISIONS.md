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
| DEC-009 | JWT disimpan hanya di cookie HttpOnly `jp_session` (`Path=/api/v1`, `SameSite=Lax`, `Secure` pada HTTPS production, umur sesi mengikuti DEC-017); bukan localStorage/Bearer. Semua mutasi termasuk register/login/logout wajib `X-CSRF-Token` dari `GET /auth/csrf`; token pra-login diikat pada cookie jp_csrf HttpOnly berisi ID pre-session acak, token sesi diikat pada JWT jti setelah login; hash token disimpan di store server bersama dengan umur yang sama dengan sesi, validasi constant-time dan origin same-origin. GET /auth/csrf merotasi token; login/logout menginvalidasi state lama. Logout menghapus cookie. Gunakan same-origin `/api/v1`. OpenAPI sudah diselaraskan pada P2; implementasi menyusul setelah review. | ACCEPTED |
| DEC-010 | **Neon Object Storage** bucket private untuk foto; metadata/object key di Neon PostgreSQL; Express upload + authorized signed read + compensating cleanup | ACCEPTED |
| DEC-011 | Hosting: FE Vercel, BE layanan Node, DB Neon; biaya & cold starts | OPEN |
| DEC-012 | Baseline major Node 24 LTS, React 19, Express 5, Prisma 7, TS 6, Vite 8; pin patch/lockfile setelah kompatibilitas diverifikasi | ACCEPTED |
| DEC-013 | Batas foto **3 × 10 MiB (10.485.760 byte/file, maksimum 31.457.280 byte total file input tanpa overhead multipart)**, JPEG/PNG/WebP; polling dashboard 30 detik | ACCEPTED |
| DEC-014 | Koordinat presisi laporan hanya terlihat oleh pemilik dan admin; publik mendapat koordinat presisi hanya setelah kebijakan publikasi dipenuhi dan status `TERVERIFIKASI`, `DITUGASKAN`, `DITINDAKLANJUTI`, atau `SELESAI`. Status awal tidak boleh membocorkan koordinat presisi; `DITOLAK` bukan pin publik terverifikasi. Bukti asli tetap privat, tanpa akses publik ke foto asli. P3 perlu `publishLocation Boolean @default(false)` dan `publicLocationApprovedAt DateTime?`: admin dapat menyetujui saat TERIMA dan mencabut/menyetujui ulang via PATCH /reports/{id}/publication tanpa transisi; AuditLog mencatat actor/waktu/nilai lama-baru/alasan. `publicDescription` nullable hanya berisi teks moderasi admin, tidak pernah deskripsi mentah; bukti asli tetap privat. | ACCEPTED |
| DEC-016 | Lokasi laporan dikonfirmasi pelapor; sumber `CAMERA_GPS`, `PHOTO_EXIF`, `DEVICE_GPS`, atau `MANUAL`. Koreksi manual menang atas koordinat terdeteksi; jangan pakai EXIF sebagai lokasi final tanpa konfirmasi. Kontrak OpenAPI P2 sudah memuat field tersebut; P3 perlu menambahkannya ke Prisma dan implementasi. | ACCEPTED |
| DEC-015 | Privasi & izin penggunaan data resmi bila diperlukan | OPEN |
| DEC-017 | Umur sesi admin dinaikkan dari 15 menit menjadi 60 menit atas permintaan ketua, agar satu sesi kerja admin (D1-D8) tidak habis di tengah alur. Berlaku untuk cookie `jp_session`, baris `AuthSession.expiresAt`, `maxTokenAge` verifikasi JWT di auth dan reports, serta `Max-Age` cookie; `JWT_EXPIRES_IN` harus `60m`. Jendela rate limit login (30 percobaan/IP/15 menit), lockout akun (10 kegagalan/15 menit), dan rate limit register/CSRF tidak berubah. Batas ini perlu dikonfirmasi tim pada review berikutnya karena mengubah keputusan keamanan yang sebelumnya diterima. | ACCEPTED |

**Makna:** ACCEPTED = jangan ubah diam-diam; PROPOSED = default teknis sementara; OPEN = manusia harus memutuskan sebelum implementasi terkait.
