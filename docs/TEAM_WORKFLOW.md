# Workflow 4 orang, 2 repository

## Ownership
- **Ketua**: arsitektur, schema/migration/seed, auth+master/verifikasi jukir, QA lintas fitur, final integration/release.
- **Anggota 2**: proses laporan, duplicate resolution, assignment transaction, status logs, monitoring API.
- **Anggota 3**: FE publik & masyarakat, pencarian/verifikasi, buat laporan, timeline.
- **Anggota 4**: FE admin, CRUD master, review dan tindakan laporan, dashboard, shared UI components.

QA adalah tanggung jawab seluruh anggota; bug dikembalikan ke PIC modul. Ketua memfasilitasi acceptance QA lintas modul.

## Git workflow — branch pribadi per anggota (WAJIB)
1. Ketua melakukan **initial commit/push ke `main`** masing-masing repo sekali sebelum pengerjaan fitur bersama.
2. Setiap anggota wajib membuat branch **`<nama-singkat>`** dari `main` terbaru pada setiap repo yang ia kerjakan. Branch ini dipakai untuk seluruh task miliknya (bukan branch `feat/*`).
3. **Sebelum mengubah file, setiap anggota WAJIB memeriksa branch aktif dan working tree.** Jika branch bukan miliknya atau ada perubahan kode yang belum di-commit, koordinasikan sebelum melanjutkan.
4. Commit dan push hanya ke branch pribadi. Buat PR kecil dari branch tersebut ke `main`; **ketua review dan merge manual**. Ketika kerja ketua sendiri, gunakan branch pribadi juga setelah baseline `main`.
5. Setelah `main` berubah, sinkronkan branch pribadi dengan `origin/main` secara aman; jangan force-push/overwrite perubahan anggota lain.
6. API breaking change: ubah `docs/openapi.yaml` backend dan komunikasikan ke FE sebelum implementasi; schema/migration Prisma dikoordinasikan PIC database.
7. GitHub Issues dan milestone **tidak wajib**. **CI backend wajib lulus** pada setiap PR ke `main` (required check `Backend quality gates`); uji lokal tetap dilakukan. Rincian: `docs/GIT_BRANCH_POLICY.md`.
8. Dilarang push `.env`, connection string, password, data pribadi, atau secret.

Perintah dan stop rules lengkap: **`docs/GIT_BRANCH_POLICY.md`**.

## Fase
- **P0 (Kickoff)**: finalisasi open decisions, kontrak API, ERD, state, pembagian, repo.
- **P1 (Vertical slice)**: FE→health BE; login, katalog jukir satu endpoint, seed + DB.
- **P2**: warga mengirim laporan dengan foto, baca detail & timeline.
- **P3**: admin review, reject duplikat, assign atomic, start, finish.
- **P4**: dashboard, QA concurrency/rollback, deployment, README, screenshot.


## Standar review perubahan
- Kerjakan satu fitur dengan PIC dan kriteria penerimaan yang jelas.
- Perubahan API atau skema database wajib dikomunikasikan dengan pemilik modul terkait.
- Setiap PR menjelaskan perubahan, pengujian yang sudah dijalankan, dan keterbatasan.
- Ketua meninjau kesesuaian aturan bisnis dan keamanan sebelum merge manual.
