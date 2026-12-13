# Rencana QA & bukti pengumpulan

## Matrik pengujian minimal
| ID | Test | Prasyarat | Expected |
|---|---|---|---|
| QA-01 | Register/login masyarakat → kirim laporan | Seed kategori/lokasi & foto valid | Laporan DIAJUKAN, evidence dan log sesuai kebijakan. |
| QA-02 | Admin review → verifikasi → assign → start → resolve | Tim punya slot | Enam status di jalur sukses; DITOLAK hanya cabang alternatif ketujuh. Assignment, action, log konsisten. |
| QA-03 | Status tidak sah | Laporan masih DIAJUKAN, panggil /assign | HTTP 409, DB tidak berubah. |
| QA-04 | Kapasitas tim penuh | `maxActiveAssignments = 1`, sudah ada satu aktif | Gagal 409, tak ada report/assignment/log baru. |
| QA-05 | Double click / concurrent assign | Dua request bersamaan | Maksimal satu penugasan sah; tidak oversubscribe. |
| QA-06 | Kegagalan dalam TX assign | Failpoint pengujian saat create log | Seluruh status+assignment rollback. |
| QA-07 | Duplikat sah | Dua laporan kejadian sama, pertama TERVERIFIKASI | Kedua DITOLAK + DUPLIKAT + pointer pertama + log. |
| QA-08 | Duplikat tidak sah | Pointer ke report ditolak/ke diri sendiri/siklus | Ditolak 422/409 tanpa perubahan. |
| QA-09 | Kejadian berulang | Report lama SELESAI, laporan kejadian baru di lokasi sama | Report baru DIAJUKAN; tidak auto duplikat. |
| QA-10 | Pencarian jukir | ID/nama/lokasi, kombinasi | KTA dan penempatan diverifikasi terhadap waktu, bukan lokasi GPS. |
| QA-11 | KTA berakhir | Tanggal peninjauan setelah validUntil | KTA_TIDAK_AKTIF walau status DB AKTIF. |
| QA-12 | Akses ilegal | Cookie sesi masyarakat memanggil POST /attendants dengan CSRF sah | 403; data tetap. |
| QA-13 | Upload ilegal | .exe, ukuran > limit, file rusak | 422/413; tak ada file berbahaya tersedia. |
| QA-14 | Pagination dashboard | Buat 25 laporan, limit=10 | Daftar halaman pertama 10, dashboard total 25. |
| QA-15 | Status kosong / API down | Database tanpa data atau server mati | UI empty/error/retry yang layak. |
| QA-16 | API contract consistency | OpenAPI P2 v0.2.0 dan DTO FE | Cookie/CSRF, lokasi dan DTO sesuai kontrak; tidak ada field/status drift. |
| QA-17 | CSRF sebelum login | GET /auth/csrf lalu register/login dengan/tanpa/salah token | Token pra-auth benar diterima; mutasi tanpa/salah token ditolak tanpa side effect. |
| QA-18 | Cookie/sesi/logout | Login via same-origin, inspeksi Set-Cookie; GET /auth/me, logout | `jp_session` HttpOnly Path=/api/v1 SameSite=Lax, Secure pada HTTPS production, umur sesi 60m (DEC-017); JS tidak membaca JWT; logout menghapus cookie dan akses lama ditolak. |
| QA-19 | CSRF terikat sesi | Login dua akun, gunakan token pra-login atau token akun A untuk mutasi akun B; coba PATCH/DELETE/multipart/logout tanpa token | Semua mutasi ditolak tanpa side effect; token sah sesi aktif diterima. Uji login/logout/register juga. |
| QA-20 | Lokasi terkonfirmasi | Pilih GPS kamera/EXIF/perangkat; koreksi pin manual sebelum submit | Nilai final terkonfirmasi tersimpan; override manual menang dan sumber menjadi MANUAL; EXIF tidak otomatis menimpa pilihan pelapor. |
| QA-21 | Privasi koordinat publik | Bandingkan list/detail/peta sebagai tamu, pemilik, admin untuk setiap status; uji sebelum/sesudah persetujuan publikasi admin | Status DIAJUKAN/DITINJAU tanpa presisi publik; DITOLAK bukan pin terverifikasi; hanya TERVERIFIKASI/DITUGASKAN/DITINDAKLANJUTI/SELESAI dengan publicLocationApprovedAt yang boleh presisi; pemilik/admin penuh. |
| QA-22 | Bukti privat dan batas multipart | Uji satu foto valid < 10 MiB, foto tepat 10 MiB, tiga foto valid (total 30 MiB), 0/4 foto, file > 10 MiB, JPEG/PNG/WebP valid dan format palsu/tidak didukung; uji `evidenceFile` admin tepat/lebih dari 10 MiB serta kegagalan parsial/DB | `evidenceFiles` wajib 1-3, maksimum 10.485.760 byte per input file dan 31.457.280 byte total file (overhead multipart dikecualikan); admin `evidenceFile` satu file dengan batas sama. File tepat batas diterima bila isi valid; lebih besar 413; 4 foto/format salah ditolak; FE dan BE memakai batas sama; bukti privat dan tak ada objek yatim bila gagal. |
| QA-23 | Pencabutan publikasi | Setelah TERIMA dengan publishLocation=true, PATCH publication false lalu true, uji status tak berubah, respons publik dan audit | Pin hilang segera setelah pencabutan, kembali hanya setelah persetujuan ulang; koordinat asli tetap presisi; tiap perubahan satu AuditLog dan duplikasi tanpa perubahan 409. |
| QA-24 | Moderasi teks publik | Buat laporan dengan identitas dalam description; inspeksi respons publik sebelum/sesudah TERIMA dengan publicDescription yang disunting | Publik tidak pernah menerima description asli; publicDescription hanya teks moderasi, dapat ditarik dengan null; pemilik/admin tetap melihat deskripsi asli. |
| QA-25 | CSRF expiry dan rotasi | GET csrf dua kali, login/logout, token salah/hilang/kedaluwarsa/akun lain, Origin dan Referer tidak valid | Token lama dan lintas konteks gagal 403 CSRF_INVALID tanpa side effect; token pra-auth tersedia sebelum login, token sesi berlaku hanya untuk jti yang cocok. |

## Standar bukti
- Simpan screenshot UI plus DB/query/API response untuk skenario penting; jangan screenshot data sensitif.
- Simpan langkah reproduksi, input, output, dan nama penguji.
- E2E minimal satu skenario sukses; negative case dan transaksi rollback harus ada.
- Untuk dashboard: tunjukkan query `COUNT(*)` atau agregat menyeluruh dan beberapa halaman daftar.
- Jika tes concurrency gagal, jangan menyembunyikannya; jadikan blocking issue.

## Definition of Done
Kode di-merge setelah lint/typecheck/test (jika sudah bootstrap), uji manual sesuai acceptance criteria, review satu peer, API/docs konsisten, dan tidak ada secrets di commit.
