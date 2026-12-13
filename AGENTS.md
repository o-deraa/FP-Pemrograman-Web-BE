# Jaga Parkir — Agent Instructions

Instruksi ini berada langsung di repository untuk membantu coding agent selama pengembangan. File ini boleh di-commit dan di-push bersama project menurut keputusan tim. Jangan commit secret, token, data identitas asli, `.env`, atau kredensial Neon. Bila kampus mempunyai aturan pengungkapan AI, patuhi aturan tersebut.

## Mandatory Jaga Parkir onboarding

Before editing, read `/PROJECT.md` and your assigned `/docs/team/0X-....md`.
Follow `PROJECT.md` §0 and §8 strictly. If member identity, personal branch name,
or current task is not explicitly provided, ask the user first and remain read-only.
Never work directly on `main`; never commit, push, create PR, or merge without
appropriate explicit approval. Repo scan does not authorize changes.

On the backend, `main` is protected by a ruleset. Every change arrives through a Pull
Request, the required check `Backend quality gates` must pass, the PR branch must be
up to date with `main`, and there is no bypass for agents or admins. The chair still
reviews and merges manually. Ruleset and repository settings changes need explicit
permission. Details: `docs/GIT_BRANCH_POLICY.md`.

> **Penting:** Starter sudah memiliki kode awal. Baca struktur file dan dokumen `docs/IMPLEMENTATION_STATUS.md` (backend) / `README.md` (frontend) sebelum menjalankan instruksi bootstrap lama di bawah. Jangan timpa kode yang sudah ada.

---

# v0.4 — WAJIB: Branch Pribadi Setiap Anggota (BEFORE ANY CODE CHANGE)

> **PRIORITAS TERTINGGI UNTUK CODING AGENT.** Ketentuan ini berlaku baik untuk frontend maupun backend. Baca bersama `docs/TEAM_WORKFLOW.md`.

1. **Identifikasi pemilik sesi terlebih dahulu.** Gunakan nama/slug anggota yang diberikan manusia, bukan menebak dari `git config`, nama perangkat, atau nama akun GitHub. Jika belum tersedia, **tanyakan nama/slug anggota sebelum mengubah file apa pun**. Format branch personal wajib `<nama-singkat>` (huruf kecil, angka, tanda hubung; contoh: `andi`, `siti-nur`). Setiap anggota punya **satu branch pribadi per repository yang ia kerjakan**; branch bernama sama di FE dan BE tetap merupakan branch yang terpisah.
2. **Cek Git sebelum bekerja:** `git status --short`, `git branch --show-current`, dan `git remote -v`. Jika ada perubahan yang belum di-commit atau branch aktif bukan milik anggota tersebut, **jangan ubah, reset, checkout paksa, stash, atau buang pekerjaan**; laporkan dan minta arahan. Jangan menganggap `main` boleh diedit.
3. **Jika branch pribadi belum ada**, setelah `main` dan `origin` siap serta working tree bersih: `git switch main` → `git pull --ff-only origin main` → `git switch -c <nama-singkat>` → `git push -u origin <nama-singkat>`. Jika branch sudah ada, checkout branch tersebut dan sinkronkan secara aman; jangan buat branch duplikat tiap task. Jika repo belum punya Git/initial commit, **ketua lebih dulu menyiapkan dan push baseline `main`** sebelum anggota membuat branch masing-masing.
4. **Seluruh perubahan fitur, kontrak, seed, dokumentasi, perbaikan bug, dan pengujian dilakukan di branch pribadi anggota tersebut**; dilarang commit/push langsung ke `main`. Agent tidak boleh melakukan merge ke `main`, menghapus branch, force-push, rebase paksa, atau mengubah branch anggota lain. Semua merge ke `main` **dilakukan manual oleh ketua** setelah review.
5. Setelah menyelesaikan task: jalankan pemeriksaan lokal relevan, commit kecil pada branch pribadi, push ke origin, dan siapkan Pull Request dari `<nama>` ke `main` (ketua yang memutuskan merge). Sertakan perubahan, hasil tes, dampak API/schema, dan keterbatasan. **GitHub Issues tidak diwajibkan, tetapi CI backend wajib lulus** (required check `Backend quality gates`) sebelum merge; lihat `docs/GIT_BRANCH_POLICY.md`.
6. Sebelum task berikutnya dan sesudah perubahan `main` hasil merge, sinkronkan branch pribadi dengan `origin/main` secara hati-hati (`git fetch origin` lalu `git merge origin/main` dari branch pribadi yang bersih). Jika konflik, jangan pilih overwrite otomatis; selesaikan dengan penanggung jawab kode. **Jangan menjalankan perintah Git yang destruktif** demi mengatasi konflik.
7. Untuk inisialisasi awal oleh ketua, satu-satunya pengecualian adalah pembuatan *baseline* `main` pertama yang berisi starter dan dokumentasi. Setelah baseline tersebut dipush, ketua sendiri juga mengembangkan fitur lewat branch pribadinya.

**Stop rule:** jangan mengubah source code jika identitas anggota, branch kerja, atau kondisi working tree belum jelas.

---

# v0.3 ADDENDUM — immediate Neon onboarding

- Project now has actual `package.json`, `prisma.config.ts`, backend health/probe routes, Neon Object Storage SDK, and `scripts/neon-smoke.ts` plus fictional seed. **Do not re-bootstrap these files.** First inspect, validate dependencies, migrate development DB with explicit human approval, run smoke, and report results.
- Actual creds belong ONLY in backend `.env` (`DATABASE_URL`, `DIRECT_URL`, `STORAGE_S3_*`); keep `.env` ignored; never log or share secrets. Frontend only has `VITE_API_BASE_URL`.
- Scope of v0.3: smoke connectivity + public simulated read-only samples; full app endpoints in OpenAPI are still future work. Don't report unimplemented endpoints as finished.
- Use Prisma 7.10.1 with new `prisma-client` generator, `prisma.config.ts`, and `@prisma/adapter-pg`. Run generate after install; review before migration.
- Do NOT enable automatic seed or migration at server startup. Never modify Neon billing or provision extra chargeable services automatically.
- GitHub Issues are skipped by decision. Backend CI is now mandatory: the `Backend quality gates` check must pass before merge, and manual review and merge by the chair are retained.

---

# AGENTS.md — Jaga Parkir BACKEND

> **Agent operating contract (initialization release v0.2 — Neon storage locked).** Read this project instruction file FIRST and respect current repository boundary. This project is an **academic prototype**, not an official Dishub Surabaya service.

## Identity, mission, and guardrails
- Repo: `jaga-parkir-backend` **only**. Do not create `frontend/` here or merge repositories.
- Goal: Express API + PostgreSQL + Prisma for verified-attendant **simulation**, location lookup, public incident reports, government-admin workflow and monitoring.
- Only two account roles: `MASYARAKAT`, `ADMIN`. Teams are **records**, not extra login roles.
- Never claim any seeded jukir/KTA/location records are official/real-time. Use fictional demo names and labels `DATA SIMULASI`.
- Missing/expired records are **not evidence of criminality**. Do not expose personal details, private evidence, or reporter identities publicly.
- Do NOT implement face recognition, GPS tracking of jukir, real payment integration, scraping official government databases, or auto-reject based on geospatial heuristics.

## Read before writing code
1. `docs/openapi.yaml` — **canonical** API source of truth; base path `/api/v1`, stable DTOs/error formats.
2. `docs/PROJECT_SPEC.md` — business requirements, actors, status machine, and acceptance criteria (already present).
3. `docs/DECISIONS.md` and `docs/QA_PLAN.md` — accepted vs open decisions and required tests.
4. `prisma/schema.prisma` — **DRAFT** model, not approved migration until reviewed.
5. `src/constants/domain.ts` — backend statuses/error constants; keep synchronized with Prisma and OpenAPI.

## First task — bootstrap only (do not generate whole app)
When prompted to initialize the project:
1. Inspect folder and choose **compatible pinned versions** of Node LTS, TypeScript, Express, Prisma (single major), Prisma Client, and test runner. Document selected versions in README and commit `package-lock.json`. Do not silently mix Prisma major-version tutorials. For Prisma 7+, configure `prisma.config.ts` and explicit migrate/generate/seed scripts as required by selected version.
2. Add `package.json`, `tsconfig.json`, lint/formatter setup, dotenv validation, `src/app.ts`, `src/server.ts`, error middleware, 404 handler and `GET /api/v1/health` returning the OpenAPI shape.
3. Add Prisma client factory and local database development instructions. **Do not auto-run destructive migrations** or `migrate reset` without human approval.
4. Add test for health endpoint and build/typecheck scripts; provide `.env.example`, not `.env`.
5. Stop, report files changed, commands actually run, test results, and next small tasks. If DB/storage unavailable, leave TODO and say explicitly, not pretend success.

## Business invariants (never violate)
- `DIAJUKAN -> DITINJAU -> TERVERIFIKASI -> DITUGASKAN -> DITINDAKLANJUTI -> SELESAI`, with `DITINJAU -> DITOLAK`; no other status jumps.
- No `DIGABUNGKAN` status. Duplicate = `DITOLAK` + `rejectionReason=DUPLIKAT` + `duplicateOfReportId` pointing **directly** to valid first canonical report for SAME occurrence. Avoid chains/self-reference/cycles.
- Different later incident at same location is a **new report**; repeat-location analysis must not treat it as duplicate automatically.
- Attendant verification = card validity at reference time + active assignment at selected location + location status. `locationId` absent means no full location match; location = recorded assignment, **not live tracking**.
- Team capacity is read from **database** (`Team.maxActiveAssignments`), not hard-coded global 5 in service.
- Assignment transition, inserted team rows, and status log must be in one **atomic DB transaction**. Guard concurrent requests and duplicate assignments with conditional checks/appropriate isolation/constraints. Test rollback and race conditions.
- Closing report must store enforcement action/proof + status/log within database transaction. External object-storage upload needs compensating cleanup on DB rollback.
- A reporter can PATCH/soft-DELETE their own report only when `DIAJUKAN`; no hard deletion of audit trail.

## API & security rules
- Contract-first: modifying endpoint/DTO/status/error requires updating `docs/openapi.yaml`, tests, and a review by FE representative before merge. Backend is canonical; communicate changed version.
- Uniform response `{data: ...}` or `{data: [...], meta: {pagination: ...}}`; errors `{error:{code,message,details?}}`.
- Validate params, body and uploaded files at HTTP boundary. Return `400/422`, `401`, `403`, `404`, `409` appropriately; never return raw stack traces.
- P2 target auth: JWT hanya dalam cookie HttpOnly `jp_session` (`Path=/api/v1`, `SameSite=Lax`, `Secure` pada HTTPS production, 60m dari `JWT_EXPIRES_IN`, DEC-017); jangan pakai Bearer/localStorage. `GET /auth/csrf` mengembalikan token JSON; `X-CSRF-Token` wajib pada SEMUA mutasi termasuk register/login/logout dan multipart. Token pra-auth dikaitkan dengan ID pre-session di jp_csrf HttpOnly; token sesi dengan JWT jti. Simpan hash token dan expiry pada store server lintas instance, rotasi lewat GET, invalidasi saat login/logout; FE hanya membaca JSON. Logout menghapus cookie. Gunakan same-origin `/api/v1`. OpenAPI P2 sudah selaras; implementasi runtime tetap pekerjaan fase berikutnya.
- All business permissions are checked in middleware + service; CORS is **not** authorization. Public endpoints return sanitized DTOs; owner/admin may see sensitive report details. Koordinat presisi publik hanya untuk TERVERIFIKASI/DITUGASKAN/DITINDAKLANJUTI/SELESAI dengan publishLocation=true; admin dapat mencabut tanpa transisi status, dan perubahan wajib diaudit. Detail publik hanya boleh mengirim publicDescription hasil moderasi, tidak pernah description asli; status awal tanpa presisi dan DITOLAK bukan pin terverifikasi. Pemilik/admin dapat melihat koordinat penuh; bukti asli selalu privat.
- Password hashes only; no plaintext passwords, JWT secret, DB URLs, `.env`, PII, or uploaded evidence in Git/history/logs.
- Enforce upload MIME/content/size/count limits; storage must not serve executable files, and original evidence is private. Pelapor mengonfirmasi koordinat akhir; sumber lokasi CAMERA_GPS/PHOTO_EXIF/DEVICE_GPS/MANUAL, koreksi manual menang. OpenAPI P2 sudah memuat DTO tersebut; P3 perlu perubahan schema Prisma untuk `locationSource`, `locationNote`/konfirmasi dan metadata bukti; jangan menganggap field tersebut sudah dimigrasikan.
- Search, filter, whitelisted sorting, server-side pagination; dashboard aggregates query full filtered dataset, never only current page.


## Photo storage policy — ACCEPTED (Neon Object Storage)
- **Provider is Neon Object Storage only for persistent photos (private S3-compatible bucket)**, **not** PostgreSQL `BYTEA`, Cloudinary, Render ephemeral disk, or a public-readable bucket. PostgreSQL/Prisma stores metadata and the **opaque object key**, never image bytes or permanent public URLs.
- Storage SDK (S3-compatible, e.g. `@aws-sdk/client-s3`) runs **server-side** under `src/services/storage/` or an equivalent isolated module. Access key, secret, endpoint, region, and bucket are **BE env only**, never committed and never returned to React. Consult current Neon Console credentials/endpoints rather than guessing them.
- The existing `POST /api/v1/reports` `evidenceFiles` and `POST /api/v1/reports/{id}/resolve` `evidenceFile` multipart inputs remain canonical. Validate authentication/authorization before upload; allow only JPEG/PNG/WebP, **10 MiB (10,485,760 bytes) per input photo before processing**, **1 to 3 photos per report** (at most **30 MiB / 31,457,280 input bytes total**, excluding multipart overhead). The single admin `evidenceFile` has the same 10 MiB limit. Validate actual content/signature and MIME, not just client headers/extension; use random opaque keys. In P6 use Sharp to remove sensitive EXIF before storage with bounded image resources; size the multipart request limit above the file total for overhead, and avoid unbounded memory or logging file bytes.
- On successful upload, persist `ReportEvidence.storageKey`, mime type and metadata in Prisma transaction alongside the report/status log. **PostgreSQL transactions do not include S3 uploads**. On failed DB action, delete objects uploaded by that action; on partial upload failure, delete earlier objects; log safe details when cleanup fails and provide a manual orphan reconciliation plan. Avoid deleting evidence from previously completed actions.
- Keep bucket **private**. Authorize each image read by report ownership/role, then issue a short-lived presigned GET URL or proxy bytes through API. Do NOT expose raw keys, credentials, unmoderated evidence, or durable storage URLs to public viewers. Signed URLs can expire; FE must refresh via backend.
- The storage-enabled workflow needs positive/negative tests: correct metadata, invalid type/size/count, unauthorized access, storage upload failure, database rollback cleanup, and time-limited access. Use test fakes/mocks without real Neon secrets for local validation.
- See `docs/STORAGE_NEON.md` for setup and backend env; do not provision or modify live buckets without human approval.

## Architecture preferences
- Keep features in `src/modules/{auth,attendants,locations,categories,reports,teams,dashboard}/`; e.g. `routes`, `controller`, `service`, `validation` split when useful.
- Controllers parse HTTP and map errors; services enforce invariants/transactions; repositories/Prisma perform persistence. Avoid status mutation inside controller.
- Use `src/constants/domain.ts` rather than duplicate magic strings. All timestamps ISO 8601 UTC over API; UI displays local timezone.
- Migration and seed are versioned; seed data must be explicitly fictional and deterministic.
- Keep code readable and intentionally small; avoid unwarranted architecture (microservices, message brokers, real-time websocket) for MVP.

## Work process / definition of done
- Work only on a scoped task in your personal `<nama>` branch; make incremental commits/PRs. GitHub Issues are optional. On the backend, CI must pass (required check `Backend quality gates`) and the team lead still reviews and merges manually. Never rewrite unrelated code or silently change agreed decisions.
- Add tests for happy path, invalid status, full capacity, double/concurrent request, invalid duplicate references, privacy/authorization, rollback, and dashboard pagination correctness.
- Run available typecheck, lint, unit/integration tests; disclose any test not run and why. Never claim something is working without a successful run.
- Update README, OpenAPI, schema migration, and docs if behavior changes. No secrets in commit; stop and flag sensitive material.
- If requirement is ambiguous, implement **safe minimum** only, document assumption in `docs/DECISIONS.md` with `PROPOSED`, and ask human review for breaking/security/privacy decisions.

## Team handoff
Backend owns `docs/openapi.yaml`. Frontend cannot directly import backend source code across Git repos. Both teams agree on contract version and change log. Do not create a third shared package unless team approves.
