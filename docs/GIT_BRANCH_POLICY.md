# Kebijakan Branch Pribadi Jaga Parkir (WAJIB)

Dokumen ini berlaku untuk **dua repository terpisah**: `jaga-parkir-frontend` dan `jaga-parkir-backend`.

## Aturan inti

- `main` adalah branch stabil dan dikelola oleh **ketua**. Anggota tidak melakukan commit, push, atau merge langsung ke `main`.
- **Setiap orang membuat branch dengan namanya sendiri** sebelum mulai menulis kode: `<slug-nama>`; contoh `andi`, `bella`, `citra`, `ode` (contoh nama, bukan identitas aktual).
- Nama branch mengikuti slug: huruf kecil, angka, dan `-`, tanpa spasi. Jika nama sama, sepakati slug unik.
- Branch pribadi bersifat **tetap** untuk pekerjaan anggota itu sepanjang proyek; tiap fitur dapat dibuat sebagai commit/PR kecil di branch tersebut. Jangan membuat branch `feat/*` sebagai pengganti branch bernama anggota.
- Jika seseorang bekerja di kedua repo, ia membuat branch pribadinya **di masing-masing repo**. Tidak ada Git history yang dibagikan otomatis.
- Sebelum mulai bekerja, setiap anggota mengonfirmasi nama branch pribadinya dan memeriksa branch aktif serta working tree.
- Setelah PR ditinjau dan ketua melakukan merge, anggota menyinkronkan branch pribadinya dengan `main` terbaru agar tidak tertinggal.
- GitHub Issues tidak wajib. **CI backend wajib lulus sebelum merge ke `main`**; tes lokal, review, dan merge manual tetap wajib. Rincian gate ada pada bagian "Quality gate CI dan Ruleset `Protect main`" di bawah.

## Urutan pertama kali (setelah ketua push initial `main`)

Jalankan **di tiap repo yang dikerjakan**, dari working tree bersih:

```bash
git status --short
git branch --show-current
git remote -v

git switch main
git pull --ff-only origin main
git switch -c <nama-singkat>
git push -u origin <nama-singkat>
```

Ganti `<nama-singkat>` dengan slug anggota; jangan menyalin tanda `< >` secara literal. Jika branch pribadi sudah ada, gunakan `git switch <nama-singkat>` dan **jangan** membuatnya lagi. Jika repo belum mempunyai `main` di origin, ketua mengerjakan initial commit/push terlebih dahulu.

## Aktivitas harian anggota

```bash
git status --short
git branch --show-current   # harus <nama-singkat>

# Ubah file untuk task sesuai PIC, kemudian tes lokal
# npm run typecheck, npm run lint, npm test jika script tersedia

git add <file-proyek-yang-memang-diubah>
git commit -m "feat: jelaskan perubahan singkat"
git push origin <nama-singkat>
```

Buat PR **base `main`**, **compare `<nama-singkat>`**. Sertakan tujuan, file, hasil pengujian, screenshot bila UI, dan catatan contract/migrasi. Ketua review dan merge manual; author tidak merge sendiri.

## Sinkronisasi sesudah ada perubahan di main

```bash
git status --short  # pastikan bersih
git switch <nama-singkat>
git fetch origin
git merge origin/main
# selesaikan konflik secara sadar, jalankan tes lagi, lalu push
```

Jangan jalankan `git reset --hard`, `git push --force`, `git clean -fd`, `git checkout -f`, atau tindakan destruktif lain tanpa instruksi eksplisit pemilik repository. Jika konflik kompleks atau working tree tidak bersih, **berhenti dan laporkan kondisi**.

## Ketentuan khusus ketua

1. Ketua boleh membuat initial `main` sekali untuk commit fondasi repo sebelum ada anggota bekerja.
2. Untuk pengembangan fitur selanjutnya, **ketua juga menggunakan branch pribadi**, misalnya `ode`.
3. Ketua melakukan review PR, menjalankan tes lokal yang relevan, dan baru kemudian merge secara manual ke `main`.
4. Setiap repo mempunyai branch dan PR sendiri. Perubahan API harus dikoordinasikan melalui `docs/openapi.yaml` di backend serta DTO/endpoint yang sesuai di frontend.

## Quality gate CI dan Ruleset `Protect main` (backend)

Berlaku untuk repository backend `FP-Pemrograman-Web-BE` setelah workflow `.github/workflows/backend-ci.yml` masuk melalui PR #11 dan Ruleset `Protect main` (ID `28859641`) diaktifkan.

Aturan yang berlaku pada `main` backend:

1. **Setiap perubahan menuju `main` wajib melalui Pull Request.** Tidak ada commit langsung ke `main`, termasuk dari ketua.
2. **CI backend wajib lulus sebelum merge.** Required status check bernama **`Backend quality gates`**.
3. **Branch PR harus up-to-date dengan `main`.** Sinkronkan dengan `git merge origin/main` sebelum meminta merge; bila `main` bergerak setelah CI hijau, jalankan ulang CI.
4. **Tidak ada bypass**, baik untuk agent maupun admin. Jangan menonaktifkan atau melewati required check agar merge bisa dipercepat.
5. **Review dan merge tetap manual oleh Ode (ketua).** CI hijau adalah syarat, bukan pengganti review; agent tidak melakukan merge.
6. **Perubahan Ruleset atau repository settings memerlukan izin eksplisit.** Jangan mengubah Ruleset, required check, atau merge method sebagai bagian dari tugas biasa.

Isi gate `Backend quality gates`: `npm ci` → `prisma generate` → `npm run typecheck` → `npm test` (suite default) → `prisma validate` → Redocly lint `docs/openapi.yaml`. Workflow berjalan pada `pull_request` ke `main` dan `push` ke `main`, dengan Node.js 24.

Catatan setelan Ruleset saat ini: required approvals 0, dan `require_extra_approval_for_unattributed_changes` aktif. Artinya PR yang memuat commit tanpa author terhubung ke akun GitHub tetap menuntut persetujuan tambahan, sehingga commit dari agent tidak bisa lolos tanpa review manusia. Jangan mengubah setelan ini tanpa izin eksplisit.

### Pengujian PostgreSQL nyata

- Suite integrasi PostgreSQL nyata (`tests/master-postgres.test.ts`) bersifat **opt-in** dan **tidak** berjalan pada CI default.
- Suite hanya aktif bila `P5C2_TEST_DATABASE_URL`, `P5C2_TEST_BRANCH_ID`, dan `P5C2_ALLOW_DB_WRITES=1` diisi bersamaan, dan hanya boleh diarahkan ke database testing terisolasi memakai endpoint direct (bukan pooler).
- Jangan pernah mengarahkan suite ini ke Neon development bersama.
- **Bedakan hasilnya saat melaporkan:** sebutkan terpisah hasil suite default (`npm test`) dan hasil suite PostgreSQL. Menulis "semua tes lulus" tanpa menyebut bahwa suite PostgreSQL di-skip adalah laporan yang menyesatkan.
- Status `SKIPPED` bukan `PASS`.
