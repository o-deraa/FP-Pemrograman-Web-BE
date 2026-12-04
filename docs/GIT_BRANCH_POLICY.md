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
- GitHub Issues dan CI tidak wajib; **tes lokal, review, dan merge manual tetap wajib**.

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
