import { randomUUID } from "node:crypto";
import type {
  LocationSource,
  ReportStatus,
  UserRole,
} from "../../generated/prisma/enums";
import { ERROR_CODES } from "../../constants/domain";
import {
  canPublishExactLocation,
  type ReportAssignmentRecord,
  type ReportEvidenceRecord,
  type ReportRecord,
  type ReportStatusLogRecord,
} from "./dto";
import { ReportConflict, ReportForbidden, ReportNotFound, ReportValidation } from "./errors";

/** Statuses an anonymous caller may see, once the report is published. */
const PUBLIC_STATUSES: readonly ReportStatus[] = ["TERVERIFIKASI", "DITUGASKAN", "DITINDAKLANJUTI", "SELESAI"];
import type {
  AssignInput,
  DashboardStatsQuery,
  DecisionInput,
  MapReportsQuery,
  PatchOwnerReportInput,
  PublicationInput,
  ReportListQuery,
} from "./validate";

export type ViewerContext = {
  userId: string;
  role: UserRole;
} | null;

export type CreateReportInput = {
  reporterId: string;
  categoryId: string;
  parkingLocationId?: string;
  attendantId?: string;
  title: string;
  description: string;
  occurredAt: Date;
  latitude: number;
  longitude: number;
  locationSource: LocationSource;
  locationConfirmed: true;
  locationNote?: string;
  evidence: Array<{
    storageKey: string;
    mimeType: string;
    sizeBytes: number;
  }>;
};

export type DashboardStatsResult = {
  total: number;
  byStatus: Record<string, number>;
  byCategory: Record<string, number>;
  duplicateRejected: number;
  repeatLocationCount: number;
};

export type RepeatLocationResult = {
  locationId: string;
  name: string;
  reportCount: number;
  lastIncidentAt: string;
  isSuspectedRepeat: boolean;
};

export interface ReportsStore {
  listReports(query: ReportListQuery, viewer: ViewerContext): Promise<{ items: ReportRecord[]; total: number }>;
  listPublicMapReports(query: MapReportsQuery): Promise<{ items: ReportRecord[]; total: number }>;
  listAdminMapReports(query: MapReportsQuery): Promise<{ items: ReportRecord[]; total: number }>;
  getReportById(id: string): Promise<ReportRecord | null>;
  getReportLogs(id: string): Promise<ReportStatusLogRecord[] | null>;
  createReport(input: CreateReportInput): Promise<ReportRecord>;
  patchOwnerReport(id: string, actorId: string, input: PatchOwnerReportInput): Promise<ReportRecord>;
  softDeleteOwnerReport(id: string, actorId: string): Promise<void>;
  reviewReport(id: string, actorId: string, note?: string): Promise<ReportRecord>;
  decideReport(id: string, actorId: string, input: DecisionInput): Promise<ReportRecord>;
  updatePublication(id: string, actorId: string, input: PublicationInput): Promise<ReportRecord>;
  assignTeams(id: string, actorId: string, input: AssignInput): Promise<ReportRecord>;
  startEnforcement(id: string, actorId: string, note?: string): Promise<ReportRecord>;
  resolveReport(
    id: string,
    actorId: string,
    input: { summary: string; evidenceStorageKey: string; mimeType: string; sizeBytes: number },
  ): Promise<ReportRecord>;
  getDuplicateCandidates(reportId: string): Promise<ReportRecord[]>;
  getDashboardStats(query: DashboardStatsQuery): Promise<DashboardStatsResult>;
  getRepeatLocations(windowDays: number, locationId?: string): Promise<RepeatLocationResult[]>;
}

const CANONICAL_ELIGIBLE_STATUSES = new Set<ReportStatus>([
  "TERVERIFIKASI",
  "DITUGASKAN",
  "DITINDAKLANJUTI",
  "SELESAI",
]);

export type MemoryTeam = {
  id: string;
  name: string;
  isActive: boolean;
  maxActiveAssignments: number;
};

export class MemoryReportsStore implements ReportsStore {
  readonly reports = new Map<string, ReportRecord>();
  readonly categories = new Map<string, { id: string; name: string; isActive: boolean }>();
  /**
   * Canonical locations. Coordinates, status, and the publication flag are optional so a
   * test can register a bare `{ id, name }` row; an unset coordinate falls back to the
   * report's own value, which keeps this double simple without hiding the real mapping.
   */
  readonly locations = new Map<
    string,
    {
      id: string;
      name: string;
      latitude?: number;
      longitude?: number;
      status?: "RESMI_AKTIF" | "NONAKTIF" | "MENUNGGU_VERIFIKASI";
      isPublic?: boolean;
    }
  >();
  readonly attendants = new Map<string, { id: string }>();
  readonly teams = new Map<string, MemoryTeam>();
  readonly auditLogs: Array<{ actorId: string; entityType: string; entityId: string; action: string; detailJson: unknown }> = [];

  /** Canonical location for a report, shaped like the Prisma include. */
  private locationOf(report: ReportRecord): ReportRecord["parkingLocation"] {
    const location = report.parkingLocationId ? this.locations.get(report.parkingLocationId) : undefined;
    if (!location) return null;
    return {
      id: location.id,
      name: location.name,
      status: location.status ?? "RESMI_AKTIF",
      latitude: location.latitude ?? report.latitude,
      longitude: location.longitude ?? report.longitude,
      isPublic: location.isPublic ?? true,
    };
  }

  /** Read copies used by list endpoints; the stored record is never replaced. */
  private withLocation(report: ReportRecord): ReportRecord {
    return { ...report, parkingLocation: this.locationOf(report) };
  }

  async listReports(query: ReportListQuery, viewer: ViewerContext) {
    let items = Array.from(this.reports.values()).filter((r) => r.deletedAt === null);

    if (query.mine) {
      if (!viewer) throw new ReportForbidden("Autentikasi diperlukan.");
      if (viewer.role !== "MASYARAKAT") {
        throw new ReportForbidden("Parameter mine=true hanya untuk akun MASYARAKAT.");
      }
      items = items.filter((r) => r.reporterId === viewer.userId);
    }

    if (!query.mine && viewer?.role !== "ADMIN") {
      const allowed = new Set(
        (query.statuses ?? []).filter((status) => PUBLIC_STATUSES.includes(status)),
      );
      const statuses = allowed.size > 0 ? allowed : new Set(PUBLIC_STATUSES);
      items = items.filter(
        (r) =>
          statuses.has(r.status) &&
          r.publishLocation === true &&
          r.publicLocationApprovedAt !== null,
      );
    }

    if (query.search) {
      const q = query.search.toLowerCase();
      items = items.filter(
        (r) =>
          r.title.toLowerCase().includes(q) ||
          r.publicCode.toLowerCase().includes(q) ||
          (r.publicDescription && r.publicDescription.toLowerCase().includes(q)),
      );
    }
    if (query.statuses && query.statuses.length > 0) {
      const allowed = new Set(query.statuses);
      items = items.filter((r) => allowed.has(r.status));
    }
    if (query.categoryId) items = items.filter((r) => r.categoryId === query.categoryId);
    if (query.locationId) items = items.filter((r) => r.parkingLocationId === query.locationId);
    if (query.occurredFrom) items = items.filter((r) => r.occurredAt >= query.occurredFrom!);
    if (query.occurredTo) items = items.filter((r) => r.occurredAt <= query.occurredTo!);

    items.sort((a, b) => {
      const diff = a[query.sortBy].getTime() - b[query.sortBy].getTime();
      if (diff !== 0) return query.order === "asc" ? diff : -diff;
      return a.id.localeCompare(b.id);
    });

    const total = items.length;
    return {
      items: items.slice(query.skip, query.skip + query.limit).map((r) => this.withLocation(r)),
      total,
    };
  }

  private filterMapItems(items: ReportRecord[], query: MapReportsQuery) {
    const statusSet = new Set(query.statuses);
    let filtered = items.filter((r) => r.deletedAt === null && statusSet.has(r.status));

    if (query.categoryId) filtered = filtered.filter((r) => r.categoryId === query.categoryId);
    if (query.locationId) filtered = filtered.filter((r) => r.parkingLocationId === query.locationId);
    if (query.bbox) {
      const { minLat, minLng, maxLat, maxLng } = query.bbox;
      filtered = filtered.filter(
        (r) =>
          r.latitude >= minLat &&
          r.latitude <= maxLat &&
          r.longitude >= minLng &&
          r.longitude <= maxLng,
      );
    }

    filtered.sort((a, b) => {
      const diff = a[query.sortBy].getTime() - b[query.sortBy].getTime();
      if (diff !== 0) return query.order === "asc" ? diff : -diff;
      return a.id.localeCompare(b.id);
    });

    const total = filtered.length;
    return {
      items: filtered.slice(query.skip, query.skip + query.limit),
      total,
    };
  }

  async listPublicMapReports(query: MapReportsQuery) {
    const eligible = Array.from(this.reports.values())
      .filter((r) => canPublishExactLocation(r))
      .map((r) => this.withLocation(r))
      .filter((r) => {
        const location = r.parkingLocation ?? null;
        return location !== null && location.status === "RESMI_AKTIF" && location.isPublic;
      });
    return this.filterMapItems(eligible, query);
  }

  async listAdminMapReports(query: MapReportsQuery) {
    return this.filterMapItems(
      Array.from(this.reports.values()).map((r) => this.withLocation(r)),
      query,
    );
  }

  async getReportById(id: string) {
    const found = this.reports.get(id);
    if (!found || found.deletedAt !== null) return null;
    // Mutating the stored row in place is deliberate: the write paths in this double update
    // the object returned here, so it must be the same instance the map holds.
    found.parkingLocation = this.locationOf(found);
    return found;
  }

  async getReportLogs(id: string) {
    const found = await this.getReportById(id);
    if (!found) return null;
    return [...(found.statusLogs ?? [])].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  async createReport(input: CreateReportInput) {
    const cat = this.categories.get(input.categoryId);
    if (!cat) throw new ReportNotFound("Kategori laporan tidak ditemukan.");
    if (!cat.isActive) throw new ReportValidation("Kategori laporan tidak aktif.");
    if (input.parkingLocationId && !this.locations.has(input.parkingLocationId)) {
      throw new ReportNotFound("Lokasi parkir tidak ditemukan.");
    }
    if (input.attendantId && !this.attendants.has(input.attendantId)) {
      throw new ReportNotFound("Juru parkir tidak ditemukan.");
    }

    const now = new Date();
    const id = randomUUID();
    const evidence: ReportEvidenceRecord[] = input.evidence.map((ev) => ({
      id: randomUUID(),
      kind: "LAPORAN",
      storageKey: ev.storageKey,
      mimeType: ev.mimeType,
      sizeBytes: ev.sizeBytes,
      createdAt: now,
    }));

    const initialLog: ReportStatusLogRecord = {
      id: randomUUID(),
      reportId: id,
      actorId: input.reporterId,
      fromStatus: null,
      toStatus: "DIAJUKAN",
      note: "Laporan diajukan oleh pelapor.",
      createdAt: now,
    };

    const record: ReportRecord = {
      id,
      publicCode: `JP-${now.getUTCFullYear()}-${id.slice(0, 6).toUpperCase()}`,
      reporterId: input.reporterId,
      categoryId: input.categoryId,
      parkingLocationId: input.parkingLocationId ?? null,
      attendantId: input.attendantId ?? null,
      title: input.title,
      description: input.description,
      latitude: input.latitude,
      longitude: input.longitude,
      locationSource: input.locationSource,
      locationNote: input.locationNote ?? null,
      locationConfirmed: true,
      publishLocation: false,
      publicLocationApprovedAt: null,
      publicDescription: null,
      occurredAt: input.occurredAt,
      status: "DIAJUKAN",
      rejectionReason: null,
      rejectionNote: null,
      duplicateOfReportId: null,
      recurrenceOfReportId: null,
      resolvedAt: null,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
      evidence,
      statusLogs: [initialLog],
      teamAssignments: [],
    };

    this.reports.set(id, record);
    return record;
  }

  async patchOwnerReport(id: string, actorId: string, input: PatchOwnerReportInput) {
    const report = await this.getReportById(id);
    if (!report || report.reporterId !== actorId) {
      throw new ReportNotFound("Laporan tidak ditemukan.");
    }
    if (report.status !== "DIAJUKAN") {
      throw new ReportConflict(
        "Laporan hanya dapat diubah saat status masih DIAJUKAN.",
        ERROR_CODES.INVALID_TRANSITION,
      );
    }
    if (input.categoryId) {
      const cat = this.categories.get(input.categoryId);
      if (!cat) throw new ReportNotFound("Kategori laporan tidak ditemukan.");
      if (!cat.isActive) throw new ReportValidation("Kategori laporan tidak aktif.");
      report.categoryId = input.categoryId;
    }
    if (input.title !== undefined) report.title = input.title;
    if (input.description !== undefined) {
      report.description = input.description;
      report.publicDescription = null;
    }
    if (input.occurredAt !== undefined) report.occurredAt = input.occurredAt;
    if (input.locationNote !== undefined) report.locationNote = input.locationNote;
    if (input.latitude !== undefined && input.longitude !== undefined) {
      report.latitude = input.latitude;
      report.longitude = input.longitude;
      report.locationSource = "MANUAL";
      report.locationConfirmed = true;
    }
    report.updatedAt = new Date();
    this.auditLogs.push({
      actorId,
      entityType: "Report",
      entityId: id,
      action: "OWNER_UPDATE_REPORT",
      detailJson: input,
    });
    return report;
  }

  async softDeleteOwnerReport(id: string, actorId: string) {
    const report = await this.getReportById(id);
    if (!report || report.reporterId !== actorId) {
      throw new ReportNotFound("Laporan tidak ditemukan.");
    }
    if (report.status !== "DIAJUKAN") {
      throw new ReportConflict(
        "Laporan hanya dapat diarsipkan saat status masih DIAJUKAN.",
        ERROR_CODES.INVALID_TRANSITION,
      );
    }
    report.deletedAt = new Date();
    report.updatedAt = report.deletedAt;
    this.auditLogs.push({
      actorId,
      entityType: "Report",
      entityId: id,
      action: "OWNER_ARCHIVE_REPORT",
      detailJson: { deletedAt: report.deletedAt.toISOString() },
    });
  }

  async reviewReport(id: string, actorId: string, note?: string) {
    const report = await this.getReportById(id);
    if (!report) throw new ReportNotFound("Laporan tidak ditemukan.");
    if (report.status !== "DIAJUKAN") {
      throw new ReportConflict(
        "Hanya laporan berstatus DIAJUKAN yang dapat dipindahkan ke DITINJAU.",
        ERROR_CODES.INVALID_TRANSITION,
      );
    }
    const now = new Date();
    report.status = "DITINJAU";
    report.updatedAt = now;
    report.statusLogs = [
      ...(report.statusLogs ?? []),
      {
        id: randomUUID(),
        reportId: id,
        actorId,
        fromStatus: "DIAJUKAN",
        toStatus: "DITINJAU",
        note: note ?? null,
        createdAt: now,
      },
    ];
    return report;
  }

  async decideReport(id: string, actorId: string, input: DecisionInput) {
    const report = await this.getReportById(id);
    if (!report) throw new ReportNotFound("Laporan tidak ditemukan.");
    if (report.status !== "DITINJAU") {
      throw new ReportConflict(
        "Keputusan hanya dapat diambil pada laporan berstatus DITINJAU.",
        ERROR_CODES.INVALID_TRANSITION,
      );
    }

    const now = new Date();
    if (input.decision === "TERIMA") {
      report.status = "TERVERIFIKASI";
      report.publishLocation = input.publishLocation;
      report.publicLocationApprovedAt = input.publishLocation ? now : null;
      if (input.publicDescription !== undefined) {
        report.publicDescription = input.publicDescription;
      }
      report.updatedAt = now;
      report.statusLogs = [
        ...(report.statusLogs ?? []),
        {
          id: randomUUID(),
          reportId: id,
          actorId,
          fromStatus: "DITINJAU",
          toStatus: "TERVERIFIKASI",
          note: "Laporan terverifikasi oleh admin.",
          createdAt: now,
        },
      ];
      if (input.publishLocation || input.publicDescription !== undefined) {
        this.auditLogs.push({
          actorId,
          entityType: "Report",
          entityId: id,
          action: "DECISION_PUBLICATION",
          detailJson: {
            publishLocation: input.publishLocation,
            hasPublicDescription: input.publicDescription !== undefined,
          },
        });
      }
      return report;
    }

    if (input.rejectionReason === "DUPLIKAT") {
      if (input.duplicateOfReportId === id) {
        throw new ReportConflict(
          "Laporan tidak boleh merujuk dirinya sendiri sebagai duplikat.",
          "INVALID_CANONICAL_REPORT",
        );
      }
      const canonical = input.duplicateOfReportId
        ? await this.getReportById(input.duplicateOfReportId)
        : null;
      if (
        !canonical ||
        !CANONICAL_ELIGIBLE_STATUSES.has(canonical.status) ||
        canonical.duplicateOfReportId !== null
      ) {
        throw new ReportConflict(
          "Laporan rujukan kanonis tidak valid atau belum terverifikasi.",
          "INVALID_CANONICAL_REPORT",
        );
      }
      report.duplicateOfReportId = canonical.id;
    }

    report.status = "DITOLAK";
    report.rejectionReason = input.rejectionReason;
    report.rejectionNote = input.rejectionNote ?? null;
    report.publishLocation = false;
    report.publicLocationApprovedAt = null;
    report.updatedAt = now;
    report.statusLogs = [
      ...(report.statusLogs ?? []),
      {
        id: randomUUID(),
        reportId: id,
        actorId,
        fromStatus: "DITINJAU",
        toStatus: "DITOLAK",
        note: input.rejectionNote ?? `Ditolak: ${input.rejectionReason}`,
        createdAt: now,
      },
    ];
    return report;
  }

  async updatePublication(id: string, actorId: string, input: PublicationInput) {
    const report = await this.getReportById(id);
    if (!report) throw new ReportNotFound("Laporan tidak ditemukan.");
    if (!CANONICAL_ELIGIBLE_STATUSES.has(report.status)) {
      throw new ReportConflict(
        "Publikasi hanya dapat diatur setelah laporan terverifikasi.",
        ERROR_CODES.INVALID_TRANSITION,
      );
    }

    const nextPublish =
      input.publishLocation !== undefined ? input.publishLocation : report.publishLocation;
    const nextDesc =
      input.publicDescription !== undefined ? input.publicDescription : report.publicDescription;

    if (nextPublish === report.publishLocation && nextDesc === report.publicDescription) {
      throw new ReportConflict(
        "Tidak ada perubahan pengaturan publikasi.",
        "PUBLICATION_UNCHANGED",
      );
    }

    const now = new Date();
    const before = {
      publishLocation: report.publishLocation,
      publicDescription: report.publicDescription,
    };

    report.publishLocation = nextPublish;
    report.publicLocationApprovedAt = nextPublish
      ? report.publicLocationApprovedAt ?? now
      : null;
    report.publicDescription = nextDesc;
    report.updatedAt = now;

    this.auditLogs.push({
      actorId,
      entityType: "Report",
      entityId: id,
      action: "UPDATE_PUBLICATION",
      detailJson: {
        reason: input.reason,
        before,
        after: { publishLocation: nextPublish, publicDescription: nextDesc },
      },
    });
    return report;
  }

  async assignTeams(id: string, actorId: string, input: AssignInput) {
    const report = await this.getReportById(id);
    if (!report) throw new ReportNotFound("Laporan tidak ditemukan.");
    if (report.status !== "TERVERIFIKASI") {
      throw new ReportConflict(
        report.status === "DITUGASKAN"
          ? "Laporan sudah memiliki penugasan tim aktif."
          : "Penugasan tim hanya dapat dilakukan pada laporan berstatus TERVERIFIKASI.",
        report.status === "DITUGASKAN" ? "ASSIGNMENT_CONFLICT" : ERROR_CODES.INVALID_TRANSITION,
      );
    }

    const sortedTeamIds = [...input.teamIds].sort();
    for (const teamId of sortedTeamIds) {
      if ((report.teamAssignments ?? []).some((a) => a.teamId === teamId)) {
        throw new ReportConflict(
          "Tim tersebut sudah pernah ditugaskan pada laporan ini.",
          "ASSIGNMENT_CONFLICT",
        );
      }

      const team = this.teams.get(teamId);
      if (!team) throw new ReportNotFound(`Tim ${teamId} tidak ditemukan.`);
      if (!team.isActive) {
        throw new ReportConflict("Tim nonaktif tidak dapat menerima penugasan baru.");
      }

      let activeCount = 0;
      for (const r of this.reports.values()) {
        if (r.deletedAt !== null) continue;
        for (const a of r.teamAssignments ?? []) {
          if (a.teamId === teamId && a.status === "AKTIF") activeCount++;
        }
      }
      if (activeCount >= team.maxActiveAssignments) {
        throw new ReportConflict(
          `Tim "${team.name}" sudah mencapai batas kapasitas penugasan aktif.`,
          "TEAM_CAPACITY_EXCEEDED",
        );
      }
    }

    const now = new Date();
    const newAssignments: ReportAssignmentRecord[] = sortedTeamIds.map((teamId) => ({
      id: randomUUID(),
      reportId: id,
      teamId,
      status: "AKTIF",
      assignedAt: now,
      completedAt: null,
      note: input.note,
    }));

    report.teamAssignments = [...(report.teamAssignments ?? []), ...newAssignments];
    report.status = "DITUGASKAN";
    report.updatedAt = now;
    report.statusLogs = [
      ...(report.statusLogs ?? []),
      {
        id: randomUUID(),
        reportId: id,
        actorId,
        fromStatus: "TERVERIFIKASI",
        toStatus: "DITUGASKAN",
        note: input.note,
        createdAt: now,
      },
    ];
    return report;
  }

  async startEnforcement(id: string, actorId: string, note?: string) {
    const report = await this.getReportById(id);
    if (!report) throw new ReportNotFound("Laporan tidak ditemukan.");
    if (report.status !== "DITUGASKAN") {
      throw new ReportConflict(
        "Tindak lanjut hanya dapat dimulai dari status DITUGASKAN.",
        ERROR_CODES.INVALID_TRANSITION,
      );
    }
    const now = new Date();
    report.status = "DITINDAKLANJUTI";
    report.updatedAt = now;
    report.statusLogs = [
      ...(report.statusLogs ?? []),
      {
        id: randomUUID(),
        reportId: id,
        actorId,
        fromStatus: "DITUGASKAN",
        toStatus: "DITINDAKLANJUTI",
        note: note ?? null,
        createdAt: now,
      },
    ];
    return report;
  }

  async resolveReport(
    id: string,
    actorId: string,
    input: { summary: string; evidenceStorageKey: string; mimeType: string; sizeBytes: number },
  ) {
    const report = await this.getReportById(id);
    if (!report) throw new ReportNotFound("Laporan tidak ditemukan.");
    if (report.status !== "DITINDAKLANJUTI") {
      throw new ReportConflict(
        "Penyelesaian hanya dapat dilakukan dari status DITINDAKLANJUTI.",
        ERROR_CODES.INVALID_TRANSITION,
      );
    }
    const now = new Date();
    for (const a of report.teamAssignments ?? []) {
      if (a.status === "AKTIF") {
        a.status = "SELESAI";
        a.completedAt = now;
      }
    }
    report.evidence = [
      ...(report.evidence ?? []),
      {
        id: randomUUID(),
        kind: "TINDAK_LANJUT",
        storageKey: input.evidenceStorageKey,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        createdAt: now,
      },
    ];
    report.status = "SELESAI";
    report.resolvedAt = now;
    report.updatedAt = now;
    report.statusLogs = [
      ...(report.statusLogs ?? []),
      {
        id: randomUUID(),
        reportId: id,
        actorId,
        fromStatus: "DITINDAKLANJUTI",
        toStatus: "SELESAI",
        note: input.summary,
        createdAt: now,
      },
    ];
    return report;
  }

  async getDuplicateCandidates(reportId: string) {
    const target = await this.getReportById(reportId);
    if (!target) throw new ReportNotFound("Laporan tidak ditemukan.");
    return Array.from(this.reports.values()).filter(
      (r) =>
        r.deletedAt === null &&
        r.id !== target.id &&
        CANONICAL_ELIGIBLE_STATUSES.has(r.status) &&
        r.duplicateOfReportId === null &&
        ((r.parkingLocationId !== null && r.parkingLocationId === target.parkingLocationId) ||
          r.categoryId === target.categoryId),
    );
  }

  async getDashboardStats(query: DashboardStatsQuery): Promise<DashboardStatsResult> {
    let items = Array.from(this.reports.values()).filter((r) => r.deletedAt === null);
    if (query.categoryId) items = items.filter((r) => r.categoryId === query.categoryId);
    if (query.locationId) items = items.filter((r) => r.parkingLocationId === query.locationId);
    if (query.from) items = items.filter((r) => r.createdAt >= query.from!);
    if (query.to) items = items.filter((r) => r.createdAt <= query.to!);

    const byStatus: Record<string, number> = {};
    const byCategory: Record<string, number> = {};
    const locationIncidentCounts = new Map<string, number>();
    let duplicateRejected = 0;

    for (const r of items) {
      byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
      byCategory[r.categoryId] = (byCategory[r.categoryId] ?? 0) + 1;
      const isDuplicate = r.status === "DITOLAK" && r.rejectionReason === "DUPLIKAT";
      if (isDuplicate) {
        duplicateRejected++;
      } else if (r.parkingLocationId !== null) {
        locationIncidentCounts.set(
          r.parkingLocationId,
          (locationIncidentCounts.get(r.parkingLocationId) ?? 0) + 1,
        );
      }
    }

    let repeatLocationCount = 0;
    for (const count of locationIncidentCounts.values()) {
      if (count >= 2) repeatLocationCount++;
    }

    return {
      total: items.length,
      byStatus,
      byCategory,
      duplicateRejected,
      repeatLocationCount,
    };
  }

  async getRepeatLocations(windowDays: number, locationId?: string): Promise<RepeatLocationResult[]> {
    const cutoff = new Date(Date.now() - windowDays * 86_400_000);
    const grouped = new Map<string, { count: number; lastIncidentAt: Date }>();

    for (const r of this.reports.values()) {
      if (r.deletedAt !== null) continue;
      if (r.status === "DITOLAK" && r.rejectionReason === "DUPLIKAT") continue;
      if (!r.parkingLocationId) continue;
      if (locationId && r.parkingLocationId !== locationId) continue;
      if (r.occurredAt < cutoff) continue;

      const entry = grouped.get(r.parkingLocationId) ?? { count: 0, lastIncidentAt: r.occurredAt };
      entry.count++;
      if (r.occurredAt > entry.lastIncidentAt) entry.lastIncidentAt = r.occurredAt;
      grouped.set(r.parkingLocationId, entry);
    }

    const results: RepeatLocationResult[] = [];
    for (const [locId, stats] of grouped.entries()) {
      if (stats.count >= 2) {
        results.push({
          locationId: locId,
          name: this.locations.get(locId)?.name ?? locId,
          reportCount: stats.count,
          lastIncidentAt: stats.lastIncidentAt.toISOString(),
          isSuspectedRepeat: true,
        });
      }
    }
    return results;
  }
}