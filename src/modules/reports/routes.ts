import { Router, type Request, type RequestHandler } from "express";
import { jwtVerify } from "jose";
import { createHash } from "node:crypto";
import type { AuthConfig } from "../auth/routes";
import { requireRole, requireSession, requireSessionCsrf } from "../auth/routes";
import type { AuthStore } from "../auth/store";
import { actorIdOf } from "../master/actor";
import { parseUuid, pathParam, single } from "../master/validate";
import {
  toAdminReportDetail,
  toAdminReportMarker,
  toOwnerReportDetail,
  toAdminReportSummary,
  toOwnerReportSummary,
  toPrivateStatusLog,
  toPublicReportDetail,
  toPublicReportMarker,
  toPublicReportSummary,
  toPublicStatusLog,
  isPubliclyVisible,
  type ReportRecord,
} from "./dto";
import {
  forbidden,
  invalidBody,
  invalidQuery,
  notFound,
  readFailure,
  storeFailure,
  unauthenticated,
  writeFailure,
} from "./errors";
import {
  MAX_IMAGE_BYTES,
  MAX_TOTAL_REPORT_BYTES,
  compensateDeleteObjects,
  parseMultipartImages,
  signPrivateEvidenceUrl,
  stripExifAndNormalize,
  uploadPrivateEvidence,
} from "./evidence";
import type { ReportsStore, ViewerContext } from "./store";
import {
  parseAdminMapQuery,
  parseAssignBody,
  parseCreateReportFields,
  parseDashboardStatsQuery,
  parseDecisionBody,
  parseOptionalNoteBody,
  parsePatchOwnerReport,
  parsePublicMapQuery,
  parsePublicationBody,
  parseReportListQuery,
} from "./validate";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");

function extractSessionCookie(req: Request): string | undefined {
  if (!req.headers.cookie) return undefined;
  for (const piece of req.headers.cookie.split(";")) {
    const match = /^jp_session=([A-Za-z0-9._-]+)$/.exec(piece.trim());
    if (match) return match[1];
  }
  return undefined;
}

async function resolveOptionalViewer(
  req: Request,
  authStore: AuthStore,
  authConfig: AuthConfig,
): Promise<ViewerContext> {
  const token = extractSessionCookie(req);
  if (!token || token.length > 2048) return null;
  try {
    const { payload } = await jwtVerify(token, authConfig.secret, {
      algorithms: ["HS256"],
      issuer: "jaga-parkir",
      audience: "jaga-parkir-api",
      maxTokenAge: "60m",
    });
    if (typeof payload.sub !== "string" || typeof payload.jti !== "string") return null;
    const session = await authStore.getSession(digest(payload.jti));
    if (!session || session.userId !== payload.sub || session.revokedAt || session.expiresAt <= new Date()) {
      return null;
    }
    const user = await authStore.getUser(session.userId);
    if (!user) return null;
    return { userId: user.id, role: user.role };
  } catch {
    return null;
  }
}

export type EvidenceUrlSigner = (storageKey: string) => Promise<string>;

async function attachEvidenceSignedUrls(
  report: ReportRecord,
  signUrl: EvidenceUrlSigner,
): Promise<ReportRecord> {
  if (!report.evidence || report.evidence.length === 0) return report;
  const signedEvidence = await Promise.all(
    report.evidence.map(async (item) => ({
      ...item,
      signedUrl: item.signedUrl ?? (await signUrl(item.storageKey)),
    })),
  );
  return {
    ...report,
    evidence: signedEvidence,
  };
}

export function reportsRouter(
  store: ReportsStore,
  authStore: AuthStore,
  authConfig: AuthConfig,
  signUrl: EvidenceUrlSigner = signPrivateEvidenceUrl,
): Router {
  const router = Router();

  const sessionOnly: RequestHandler[] = [requireSession(authStore, authConfig)];
  const citizenWrite: RequestHandler[] = [
    requireSessionCsrf(authStore, authConfig),
    ...sessionOnly,
    requireRole("MASYARAKAT", authStore),
  ];
  const adminRead: RequestHandler[] = [
    ...sessionOnly,
    requireRole("ADMIN", authStore),
  ];
  const adminWrite: RequestHandler[] = [
    requireSessionCsrf(authStore, authConfig),
    ...adminRead,
  ];

  // GET /map/reports - Marker peta monitoring publik (tanpa sesi)
  router.get("/map/reports", (req, res) => {
    void (async () => {
      const parsed = parsePublicMapQuery(req.query as Record<string, unknown>);
      if (!parsed.ok) {
        invalidQuery(res, parsed.message);
        return;
      }

      try {
        const { items, total } = await store.listPublicMapReports(parsed.value);
        res.json({
          data: items.map(toPublicReportMarker),
          meta: {
            pagination: {
              page: parsed.value.page,
              limit: parsed.value.limit,
              total,
              totalPages: Math.ceil(total / parsed.value.limit),
            },
          },
        });
      } catch (cause) {
        readFailure(res, cause, "Gagal memuat marker peta publik.");
      }
    })();
  });

  // GET /map/reports/admin - Marker peta monitoring ADMIN
  router.get("/map/reports/admin", ...adminRead, (req, res) => {
    void (async () => {
      const parsed = parseAdminMapQuery(req.query as Record<string, unknown>);
      if (!parsed.ok) {
        invalidQuery(res, parsed.message);
        return;
      }

      try {
        const { items, total } = await store.listAdminMapReports(parsed.value);
        res.json({
          data: items.map(toAdminReportMarker),
          meta: {
            pagination: {
              page: parsed.value.page,
              limit: parsed.value.limit,
              total,
              totalPages: Math.ceil(total / parsed.value.limit),
            },
          },
        });
      } catch (cause) {
        readFailure(res, cause, "Gagal memuat marker peta admin.");
      }
    })();
  });

  // GET /reports - Daftar laporan tersanitasi publik, atau ringkasan pelapor saat mine=true
  router.get("/reports", (req, res) => {
    void (async () => {
      const parsed = parseReportListQuery(req.query as Record<string, unknown>);
      if (!parsed.ok) {
        invalidQuery(res, parsed.message);
        return;
      }

      let viewer: ViewerContext = null;
      try {
        viewer = await resolveOptionalViewer(req, authStore, authConfig);
      } catch {
        storeFailure(res, "Layanan autentikasi tidak tersedia.");
        return;
      }

      if (parsed.value.mine) {
        if (!viewer) {
          unauthenticated(res);
          return;
        }
        if (viewer.role !== "MASYARAKAT") {
          forbidden(res, "Parameter mine=true hanya untuk akun MASYARAKAT.");
          return;
        }
      }

      try {
        const { items, total } = await store.listReports(parsed.value, viewer);
        const data = parsed.value.mine
          ? items.map(toOwnerReportSummary)
          : viewer?.role === "ADMIN"
            ? items.map(toAdminReportSummary)
            : items.map(toPublicReportSummary);

        res.json({
          data,
          meta: {
            pagination: {
              page: parsed.value.page,
              limit: parsed.value.limit,
              total,
              totalPages: Math.ceil(total / parsed.value.limit),
            },
          },
        });
      } catch (cause) {
        readFailure(res, cause, "Gagal memuat daftar laporan.");
      }
    })();
  });

  // POST /reports - Buat laporan baru (MASYARAKAT) + 1..3 foto bukti privat
  router.post("/reports", ...citizenWrite, (req, res) => {
    void (async () => {
      const actorId = actorIdOf(res);
      if (!actorId) {
        unauthenticated(res);
        return;
      }

      const uploadedKeys: string[] = [];
      try {
        const parsedMultipart = await parseMultipartImages(req, {
          allowedFileFields: ["evidenceFiles"],
          maxFiles: 3,
          maxTotalBytes: MAX_TOTAL_REPORT_BYTES,
        });

        if (parsedMultipart.files.length < 1 || parsedMultipart.files.length > 3) {
          invalidBody(res, "Wajib melampirkan 1 hingga 3 foto bukti (evidenceFiles).");
          return;
        }

        const fieldsResult = parseCreateReportFields(parsedMultipart.fields);
        if (!fieldsResult.ok) {
          invalidBody(res, fieldsResult.message);
          return;
        }

        const evidenceRecords: Array<{ storageKey: string; mimeType: string; sizeBytes: number }> = [];
        for (const file of parsedMultipart.files) {
          const cleaned = await stripExifAndNormalize(file.buffer, file.detectedMime);
          const stored = await uploadPrivateEvidence("reports", cleaned);
          uploadedKeys.push(stored.storageKey);
          evidenceRecords.push(stored);
        }

        const created = await store.createReport({
          ...fieldsResult.value,
          reporterId: actorId,
          evidence: evidenceRecords,
        });
        const withSignedUrls = await attachEvidenceSignedUrls(created, signUrl);

        res.status(201).json({ data: toOwnerReportDetail(withSignedUrls) });
      } catch (cause) {
        await compensateDeleteObjects(uploadedKeys);
        writeFailure(res, cause, "Gagal membuat laporan baru.");
      }
    })();
  });

  // GET /reports/duplicate-candidates (ADMIN)
  router.get("/reports/duplicate-candidates", ...adminRead, (req, res) => {
    void (async () => {
      const rawId = single(req.query as Record<string, unknown>, "reportId");
      if (!rawId.ok) {
        invalidQuery(res, rawId.message);
        return;
      }
      const reportId = parseUuid(rawId.value, "reportId");
      if (!reportId.ok) {
        invalidQuery(res, reportId.message);
        return;
      }

      try {
        const candidates = await store.getDuplicateCandidates(reportId.value);
        res.json({ data: candidates.map(toPublicReportSummary) });
      } catch (cause) {
        writeFailure(res, cause, "Gagal memuat kandidat laporan duplikat.");
      }
    })();
  });

  // GET /reports/:id - Detail laporan sesuai hak akses (PUBLIC, OWNER, atau ADMIN)
  router.get("/reports/:id", (req, res) => {
    void (async () => {
      const id = parseUuid(pathParam(req.params.id), "id");
      if (!id.ok) {
        invalidQuery(res, id.message);
        return;
      }

      let viewer: ViewerContext = null;
      try {
        viewer = await resolveOptionalViewer(req, authStore, authConfig);
      } catch {
        storeFailure(res, "Layanan autentikasi tidak tersedia.");
        return;
      }

      try {
        const report = await store.getReportById(id.value);
        if (!report) {
          notFound(res);
          return;
        }

        if (viewer?.role === "ADMIN") {
          const withSignedUrls = await attachEvidenceSignedUrls(report, signUrl);
          res.json({ data: toAdminReportDetail(withSignedUrls) });
          return;
        }
        if (viewer && report.reporterId === viewer.userId) {
          const withSignedUrls = await attachEvidenceSignedUrls(report, signUrl);
          res.json({ data: toOwnerReportDetail(withSignedUrls) });
          return;
        }
        // Anyone else, including anonymous callers, only sees published reports.
        // An unpublished id is indistinguishable from an unknown one.
        if (!isPubliclyVisible(report)) {
          notFound(res);
          return;
        }
        res.json({ data: toPublicReportDetail(report) });
      } catch (cause) {
        readFailure(res, cause, "Gagal memuat detail laporan.");
      }
    })();
  });

  // GET /reports/:id/logs - Riwayat status PUBLIC atau PRIVATE
  router.get("/reports/:id/logs", (req, res) => {
    void (async () => {
      const id = parseUuid(pathParam(req.params.id), "id");
      if (!id.ok) {
        invalidQuery(res, id.message);
        return;
      }

      let viewer: ViewerContext = null;
      try {
        viewer = await resolveOptionalViewer(req, authStore, authConfig);
      } catch {
        storeFailure(res, "Layanan autentikasi tidak tersedia.");
        return;
      }

      try {
        const report = await store.getReportById(id.value);
        if (!report) {
          notFound(res);
          return;
        }
        const logs = (await store.getReportLogs(id.value)) ?? [];
        const isPrivileged =
          viewer?.role === "ADMIN" || (viewer !== null && viewer.userId === report.reporterId);

        // The status history of an unpublished report is not a public fact either.
        if (!isPrivileged && !isPubliclyVisible(report)) {
          notFound(res);
          return;
        }

        res.json({
          data: isPrivileged ? logs.map(toPrivateStatusLog) : logs.map(toPublicStatusLog),
        });
      } catch (cause) {
        readFailure(res, cause, "Gagal memuat riwayat status laporan.");
      }
    })();
  });

  // PATCH /reports/:id - Perubahan oleh pemilik saat status DIAJUKAN
  router.patch("/reports/:id", ...citizenWrite, (req, res) => {
    void (async () => {
      const id = parseUuid(pathParam(req.params.id), "id");
      if (!id.ok) {
        invalidQuery(res, id.message);
        return;
      }
      const actorId = actorIdOf(res);
      if (!actorId) {
        unauthenticated(res);
        return;
      }
      const body = parsePatchOwnerReport(req.body);
      if (!body.ok) {
        invalidBody(res, body.message);
        return;
      }

      try {
        const updated = await store.patchOwnerReport(id.value, actorId, body.value);
        const withSignedUrls = await attachEvidenceSignedUrls(updated, signUrl);
        res.json({ data: toOwnerReportDetail(withSignedUrls) });
      } catch (cause) {
        writeFailure(res, cause, "Gagal memperbarui laporan.");
      }
    })();
  });

  // DELETE /reports/:id - Arsip (soft delete) oleh pemilik saat status DIAJUKAN
  router.delete("/reports/:id", ...citizenWrite, (req, res) => {
    void (async () => {
      const id = parseUuid(pathParam(req.params.id), "id");
      if (!id.ok) {
        invalidQuery(res, id.message);
        return;
      }
      const actorId = actorIdOf(res);
      if (!actorId) {
        unauthenticated(res);
        return;
      }

      try {
        await store.softDeleteOwnerReport(id.value, actorId);
        res.status(204).end();
      } catch (cause) {
        writeFailure(res, cause, "Gagal mengarsipkan laporan.");
      }
    })();
  });

  // POST /reports/:id/review - DIAJUKAN -> DITINJAU (ADMIN)
  router.post("/reports/:id/review", ...adminWrite, (req, res) => {
    void (async () => {
      const id = parseUuid(pathParam(req.params.id), "id");
      if (!id.ok) {
        invalidQuery(res, id.message);
        return;
      }
      const actorId = actorIdOf(res);
      if (!actorId) {
        unauthenticated(res);
        return;
      }
      const body = parseOptionalNoteBody(req.body);
      if (!body.ok) {
        invalidBody(res, body.message);
        return;
      }

      try {
        const updated = await store.reviewReport(id.value, actorId, body.value.note);
        const withSignedUrls = await attachEvidenceSignedUrls(updated, signUrl);
        res.json({ data: toAdminReportDetail(withSignedUrls) });
      } catch (cause) {
        writeFailure(res, cause, "Gagal memindahkan laporan ke status DITINJAU.");
      }
    })();
  });

  // POST /reports/:id/decision - DITINJAU -> TERVERIFIKASI / DITOLAK (ADMIN)
  router.post("/reports/:id/decision", ...adminWrite, (req, res) => {
    void (async () => {
      const id = parseUuid(pathParam(req.params.id), "id");
      if (!id.ok) {
        invalidQuery(res, id.message);
        return;
      }
      const actorId = actorIdOf(res);
      if (!actorId) {
        unauthenticated(res);
        return;
      }
      const body = parseDecisionBody(req.body);
      if (!body.ok) {
        invalidBody(res, body.message);
        return;
      }

      try {
        const updated = await store.decideReport(id.value, actorId, body.value);
        const withSignedUrls = await attachEvidenceSignedUrls(updated, signUrl);
        res.json({ data: toAdminReportDetail(withSignedUrls) });
      } catch (cause) {
        writeFailure(res, cause, "Gagal memproses keputusan laporan.");
      }
    })();
  });

  // PATCH /reports/:id/publication - Moderasi publikasi tanpa transisi status (ADMIN)
  router.patch("/reports/:id/publication", ...adminWrite, (req, res) => {
    void (async () => {
      const id = parseUuid(pathParam(req.params.id), "id");
      if (!id.ok) {
        invalidQuery(res, id.message);
        return;
      }
      const actorId = actorIdOf(res);
      if (!actorId) {
        unauthenticated(res);
        return;
      }
      const body = parsePublicationBody(req.body);
      if (!body.ok) {
        invalidBody(res, body.message);
        return;
      }

      try {
        const updated = await store.updatePublication(id.value, actorId, body.value);
        const withSignedUrls = await attachEvidenceSignedUrls(updated, signUrl);
        res.json({ data: toAdminReportDetail(withSignedUrls) });
      } catch (cause) {
        writeFailure(res, cause, "Gagal memperbarui pengaturan publikasi laporan.");
      }
    })();
  });

  // POST /reports/:id/assign - TERVERIFIKASI -> DITUGASKAN atomik (ADMIN)
  router.post("/reports/:id/assign", ...adminWrite, (req, res) => {
    void (async () => {
      const id = parseUuid(pathParam(req.params.id), "id");
      if (!id.ok) {
        invalidQuery(res, id.message);
        return;
      }
      const actorId = actorIdOf(res);
      if (!actorId) {
        unauthenticated(res);
        return;
      }
      const body = parseAssignBody(req.body);
      if (!body.ok) {
        invalidBody(res, body.message);
        return;
      }

      try {
        const updated = await store.assignTeams(id.value, actorId, body.value);
        const withSignedUrls = await attachEvidenceSignedUrls(updated, signUrl);
        res.json({ data: toAdminReportDetail(withSignedUrls) });
      } catch (cause) {
        writeFailure(res, cause, "Gagal menugaskan tim pada laporan.");
      }
    })();
  });

  // POST /reports/:id/start - DITUGASKAN -> DITINDAKLANJUTI (ADMIN)
  router.post("/reports/:id/start", ...adminWrite, (req, res) => {
    void (async () => {
      const id = parseUuid(pathParam(req.params.id), "id");
      if (!id.ok) {
        invalidQuery(res, id.message);
        return;
      }
      const actorId = actorIdOf(res);
      if (!actorId) {
        unauthenticated(res);
        return;
      }
      const body = parseOptionalNoteBody(req.body);
      if (!body.ok) {
        invalidBody(res, body.message);
        return;
      }

      try {
        const updated = await store.startEnforcement(id.value, actorId, body.value.note);
        const withSignedUrls = await attachEvidenceSignedUrls(updated, signUrl);
        res.json({ data: toAdminReportDetail(withSignedUrls) });
      } catch (cause) {
        writeFailure(res, cause, "Gagal memulai tindak lanjut laporan.");
      }
    })();
  });

  // POST /reports/:id/resolve - DITINDAKLANJUTI -> SELESAI + bukti foto admin
  router.post("/reports/:id/resolve", ...adminWrite, (req, res) => {
    void (async () => {
      const id = parseUuid(pathParam(req.params.id), "id");
      if (!id.ok) {
        invalidQuery(res, id.message);
        return;
      }
      const actorId = actorIdOf(res);
      if (!actorId) {
        unauthenticated(res);
        return;
      }

      const uploadedKeys: string[] = [];
      try {
        const parsedMultipart = await parseMultipartImages(req, {
          allowedFileFields: ["evidenceFile"],
          maxFiles: 1,
          maxTotalBytes: MAX_IMAGE_BYTES,
        });

        if (parsedMultipart.files.length !== 1) {
          invalidBody(res, "Wajib melampirkan tepat 1 foto bukti tindak lanjut (evidenceFile).");
          return;
        }

        const allowedKeys = ["summary"];
        for (const key of Object.keys(parsedMultipart.fields)) {
          if (!allowedKeys.includes(key)) {
            invalidBody(res, `Field "${key}" tidak diizinkan.`);
            return;
          }
        }
        const summary = (parsedMultipart.fields.summary ?? "").trim();
        if (summary.length < 10 || summary.length > 4000) {
          invalidBody(res, "summary harus 10 hingga 4000 karakter setelah trim.");
          return;
        }

        const cleaned = await stripExifAndNormalize(
          parsedMultipart.files[0].buffer,
          parsedMultipart.files[0].detectedMime,
        );
        const stored = await uploadPrivateEvidence("enforcement", cleaned);
        uploadedKeys.push(stored.storageKey);

        const resolved = await store.resolveReport(id.value, actorId, {
          summary,
          evidenceStorageKey: stored.storageKey,
          mimeType: stored.mimeType,
          sizeBytes: stored.sizeBytes,
        });
        const withSignedUrls = await attachEvidenceSignedUrls(resolved, signUrl);

        res.json({ data: toAdminReportDetail(withSignedUrls) });
      } catch (cause) {
        await compensateDeleteObjects(uploadedKeys);
        writeFailure(res, cause, "Gagal menyelesaikan laporan.");
      }
    })();
  });

  // GET /dashboard/stats (ADMIN)
  router.get("/dashboard/stats", ...adminRead, (req, res) => {
    void (async () => {
      const parsed = parseDashboardStatsQuery(req.query as Record<string, unknown>);
      if (!parsed.ok) {
        invalidQuery(res, parsed.message);
        return;
      }

      try {
        const stats = await store.getDashboardStats(parsed.value);
        res.json({ data: stats });
      } catch (cause) {
        readFailure(res, cause, "Gagal memuat statistik dashboard.");
      }
    })();
  });

  // GET /dashboard/repeat-locations (ADMIN)
  router.get("/dashboard/repeat-locations", ...adminRead, (req, res) => {
    void (async () => {
      const winRaw = single(req.query as Record<string, unknown>, "windowDays");
      if (!winRaw.ok) {
        invalidQuery(res, winRaw.message);
        return;
      }
      let windowDays = 90;
      if (winRaw.value !== undefined && winRaw.value !== "") {
        if (!/^\d+$/.test(winRaw.value)) {
          invalidQuery(res, 'Parameter "windowDays" harus berupa bilangan bulat positif.');
          return;
        }
        windowDays = Number(winRaw.value);
        if (windowDays < 1 || windowDays > 365) {
          invalidQuery(res, 'Parameter "windowDays" harus bernilai antara 1 dan 365.');
          return;
        }
      }

      const locRaw = single(req.query as Record<string, unknown>, "locationId");
      if (!locRaw.ok) {
        invalidQuery(res, locRaw.message);
        return;
      }
      let locationId: string | undefined;
      if (locRaw.value) {
        const parsedLoc = parseUuid(locRaw.value, "locationId");
        if (!parsedLoc.ok) {
          invalidQuery(res, parsedLoc.message);
          return;
        }
        locationId = parsedLoc.value;
      }

      try {
        const items = await store.getRepeatLocations(windowDays, locationId);
        res.json({ data: items });
      } catch (cause) {
        readFailure(res, cause, "Gagal memuat data indikasi lokasi berulang.");
      }
    })();
  });

  return router;
}