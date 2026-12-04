# Rencana QA & bukti pengumpulan

## Matrik pengujian minimal
| ID | Test | Prasyarat | Expected |
|---|---|---|---|
| QA-01 | Register/login masyarakat → kirim laporan | Seed kategori/lokasi & foto valid | Laporan DIAJUKAN, evidence dan log sesuai kebijakan. |
| QA-02 | Admin review → verifikasi → assign → start → resolve | Tim punya slot | 7 status sesuai alur; assignment, action, log konsisten. |
| QA-03 | Status tidak sah | Laporan masih DIAJUKAN, panggil /assign | HTTP 409, DB tidak berubah. |
| QA-04 | Kapasitas tim penuh | `maxActiveAssignments = 1`, sudah ada satu aktif | Gagal 409, tak ada report/assignment/log baru. |
| QA-05 | Double click / concurrent assign | Dua request bersamaan | Maksimal satu penugasan sah; tidak oversubscribe. |
| QA-06 | Kegagalan dalam TX assign | Failpoint pengujian saat create log | Seluruh status+assignment rollback. |
| QA-07 | Duplikat sah | Dua laporan kejadian sama, pertama TERVERIFIKASI | Kedua DITOLAK + DUPLIKAT + pointer pertama + log. |
| QA-08 | Duplikat tidak sah | Pointer ke report ditolak/ke diri sendiri/siklus | Ditolak 422/409 tanpa perubahan. |
| QA-09 | Kejadian berulang | Report lama SELESAI, laporan kejadian baru di lokasi sama | Report baru DIAJUKAN; tidak auto duplikat. |
| QA-10 | Pencarian jukir | ID/nama/lokasi, kombinasi | KTA dan penempatan diverifikasi terhadap waktu, bukan lokasi GPS. |
| QA-11 | KTA berakhir | Tanggal peninjauan setelah validUntil | KTA_TIDAK_AKTIF walau status DB AKTIF. |
| QA-12 | Akses ilegal | Token masyarakat memanggil POST /attendants | 403; data tetap. |
| QA-13 | Upload ilegal | .exe, ukuran > limit, file rusak | 422/413; tak ada file berbahaya tersedia. |
| QA-14 | Pagination dashboard | Buat 25 laporan, limit=10 | Daftar halaman pertama 10, dashboard total 25. |
| QA-15 | Status kosong / API down | Database tanpa data atau server mati | UI empty/error/retry yang layak. |
| QA-16 | API contract consistency | FE fetch endpoint yang didefinisikan OpenAPI | Tidak ada field/status drift. |

## Standar bukti
- Simpan screenshot UI plus DB/query/API response untuk skenario penting; jangan screenshot data sensitif.
- Simpan langkah reproduksi, input, output, dan nama penguji.
- E2E minimal satu skenario sukses; negative case dan transaksi rollback harus ada.
- Untuk dashboard: tunjukkan query `COUNT(*)` atau agregat menyeluruh dan beberapa halaman daftar.
- Jika tes concurrency gagal, jangan menyembunyikannya; jadikan blocking issue.

## Definition of Done
Kode di-merge setelah lint/typecheck/test (jika sudah bootstrap), uji manual sesuai acceptance criteria, review satu peer, API/docs konsisten, dan tidak ada secrets di commit.
