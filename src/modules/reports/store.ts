import { randomUUID } from "node:crypto";
import type {
  LocationSource,
  ReportStatus,
  UserRole,
} from "../../generated/prisma/enums";
import type {
  ReportAssignmentRecord,
  ReportEvidenceRecord,
  ReportRecord,
  ReportStatusLogRecord,
} from "./dto";
import { ReportConflict, ReportForbidden, ReportNotFound, ReportValidation } from "./errors";
import type {
  AssignInput,
  DashboardStatsQuery,
  DecisionInput,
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
  readonly locations = new Map<string, { id: string; name: string }>();
  readonly attendants = new Map<string, { id: string }>();
  readonly teams = new Map<string, MemoryTeam>();
  readonly auditLogs: Array<{ actorId: string; entityType: string; entityId: string; action: string; detailJson: unknown }> = [];

  async listReports(query: ReportListQuery, viewer: ViewerContext) {
    let items = Array.from(this.reports.values()).filter((r) => r.deletedAt === null);

    if (query.mine) {
      if (!viewer) throw new ReportForbidden("Autentikasi diperlukan.");
      if (viewer.role !== "MASYARAKAT") {
        throw new ReportForbidden("Parameter mine=true hanya untuk akun MASYARAKAT.");
      }
      items = items.filter((r) => r.reporterId === viewer.userId);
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
    if (query.status) items = items.filter((r) => r.status === query.status);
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
      items: items.slice(query.skip, query.skip + query.limit),
      total,
    };
  }

  async getReportById(id: string) {
    const found = this.reports.get(id);
    if (!found || found.deletedAt !== null) return null;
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
        "INVALID_STATUS_TRANSITION",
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
        "INVALID_STATUS_TRANSITION",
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
        "INVALID_STATUS_TRANSITION",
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
        "INVALID_STATUS_TRANSITION",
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
        "INVALID_STATUS_TRANSITION",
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
        "Penugasan tim hanya dapat dilakukan pada laporan berstatus TERVERIFIKASI.",
        "INVALID_STATUS_TRANSITION",
      );
    }

    const sortedTeamIds = [...input.teamIds].sort();
    for (const teamId of sortedTeamIds) {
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
        "INVALID_STATUS_TRANSITION",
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
        "INVALID_STATUS_TRANSITION",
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
    let duplicateRejected = 0;
    let repeatLocationCount = 0;

    for (const r of items) {
      byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
      byCategory[r.categoryId] = (byCategory[r.categoryId] ?? 0) + 1;
      if (r.status === "DITOLAK" && r.rejectionReason === "DUPLIKAT") duplicateRejected++;
      if (r.recurrenceOfReportId !== null) repeatLocationCount++;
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