# Prompt untuk kerja agentic (beri satu task per PR)

> **Instruksi wajib sebelum setiap prompt:** baca `AGENTS.md` dan `docs/GIT_BRANCH_POLICY.md`, konfirmasi slug nama anggota, pastikan branch aktif `<nama-singkat>` dan working tree bersih. Jangan edit atau commit ke `main`. Pengecualian hanya initial baseline `main` oleh ketua, setelah itu gunakan branch pribadinya. Ketua yang merge PR secara manual.


## Prompt bootstrap backend (untuk ketua)
> Baca `AGENTS.md`, `docs/PROJECT_SPEC.md`, `docs/DECISIONS.md`, `docs/openapi.yaml`, `prisma/schema.prisma`, dan `docs/QA_PLAN.md` terlebih dahulu. Kerjakan hanya bootstrap BE untuk initial commit: inisialisasi Node+Express+TypeScript dengan versi kompatibel yang dipin, health endpoint `/api/v1/health`, env validation, middleware error, test health, scripts lint/typecheck/test, dan README setup. Jangan implementasi fitur laporan/jukir dahulu, jangan menjalankan migrate reset, jangan mengubah kontrak. Laporkan file yang dibuat, perintah dan hasil test, serta blocker. Buat PR kecil.

## Prompt bootstrap frontend (untuk anggota FE)
> Baca `AGENTS.md`, docs proyek, `src/types/api.ts`, `src/api/endpoints.ts`, `src/constants/domain.ts`. Kerjakan hanya bootstrap Vite React+TypeScript, Tailwind, React Router, layout publik/masyarakat/admin dasar, konfigurasi env, dan halaman koneksi health API menggunakan fetch client dengan loading/error. Jangan mengarang backend response atau mengimplementasi banyak fitur sekaligus. Pin versi, siapkan lint/typecheck/smoke test, laporkan hasil uji dan screenshot.

## Prompt backend pencarian jukir
> Implementasikan endpoint pencarian berdasarkan kode ID, nama, lokasi penempatan administratif pada waktu yang berlaku, beserta endpoint detail/verifikasi sesuai OpenAPI. Cek KTA tanggal dan status; lokasi tak dipilih tidak boleh dinyatakan COCOK. Hasil kosong bukan ilegal. Gunakan data seed fiktif dan test positive/negative, query pagination serta privacy. Jangan ubah enum/endpoint tanpa mengajukan kontrak PR.

## Prompt backend penolakan duplikat
> Implementasikan keputusan laporan `TOLAK` dengan `rejectionReason=DUPLIKAT`: hanya dari DITINJAU, canonical FK menunjuk laporan asli pertama untuk kejadian sama, tanpa rantai/self-ref, update status + pointer + log dalam satu transaksi. Kandidat duplikat hanyalah saran; keputusan tetap admin. Tambahkan test rollback dan report baru setelah kejadian selesai yang bukan duplikat.

## Prompt QA terintegrasi
> Gunakan QA_PLAN.md. Jalankan negative case, concurrent assignment, failpoint rollback, dan dashboard lintas pagination pada database development; jangan memakai data pribadi sungguhan. Buat laporan ringkas steps, input, expected, actual, screenshot aman, dan issue untuk kegagalan. Jangan memodifikasi logika hanya agar tes lolos tanpa persetujuan.
