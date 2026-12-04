# Checklist sebelum pengumpulan

- [ ] Dua link repo FE/BE dapat diakses dosen dan branch `main` berisi versi demo.
- [ ] Setup README masing-masing repo tervalidasi dari fresh clone (Node, env, migrate, generate, seed, run).
- [ ] ERD sesuai migrasi Prisma dan contoh data seed di-commit (tanpa kredensial asli).
- [ ] API contract dan frontend types sinkron; tidak ada endpoint yang hanya mock saat demo tanpa label.
- [ ] Semua dropdown mengambil dari endpoint backend.
- [ ] CRUD, search/filter/sort/pagination, role permission, status machine berjalan.
- [ ] Keputusan duplikat ditolak + tautan laporan kanonis, dan kejadian berulang baru tetap diproses.
- [ ] Data KTA, penempatan, dan tanggal verifikasi diuji; banner DATA SIMULASI tampil.
- [ ] Transaksi assign & log atomic, rollback dan double request diuji.
- [ ] Dashboard agregasi seluruh hasil filter, bukan data satu halaman; auto-refresh diuji.
- [ ] Error/loading/empty/form-validation dipresentasikan.
- [ ] Bukti screenshot video/skenario positif/negatif/rollback/dashboard tersimpan tanpa PII.
- [ ] Deployment FE/BE/DB berjalan melalui URL berbeda; CORS dan env benar.
- [ ] Kontribusi empat anggota dicantumkan berdasarkan PR/issue.
- [ ] Tidak ada secret, token, NIK, alamat rumah, atau wajah bukti yang tidak dimoderasi di repo publik.
