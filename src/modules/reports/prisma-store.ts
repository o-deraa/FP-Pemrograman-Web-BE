import { randomUUID } from "node:crypto";
import { Prisma } from "../../generated/prisma/client";
import type { ReportStatus } from "../../generated/prisma/enums";
import { db } from "../../lib/prisma";
import type { ReportRecord } from "./dto";
import { ReportConflict, ReportForbidden, ReportNotFound, ReportValidation } from "./errors";
import type {
  CreateReportInput,
  DashboardStatsResult,
  RepeatLocationResult,
  ReportsStore,
  ViewerContext,
} from "./store";
import type {
  AssignInput,
  DashboardStatsQuery,
  DecisionInput,
  PatchOwnerReportInput,
  PublicationInput,
  ReportListQuery,
} from "./validate";

const CANONICAL_ELIGIBLE_STATUSES = new Set<ReportStatus>([
  "TERVERIFIKASI",
  "DITUGASKAN",
  "DITINDAKLANJUTI",
  "SELESAI",
]);

const REPORT_INCLUDE = {
  evidence: { orderBy: { createdAt: "asc" as const } },
  statusLogs: { orderBy: { createdAt: "asc" as const } },
  teamAssignments: { orderBy: { assignedAt: "asc" as const } },
} satisfies Prisma.ReportInclude;

type PrismaReportWithRelations = Prisma.ReportGetPayload<{ include: typeof REPORT_INCLUDE }>;

function mapReport(row: PrismaReportWithRelations): ReportRecord {
  return {
    id: row.id,
    publicCode: row.publicCode,
    reporterId: row.reporterId,
    categoryId: row.categoryId,
    parkingLocationId: row.parkingLocationId,
    attendantId: row.attendantId,
    title: row.title,
    description: row.description,
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    locationSource: row.locationSource,
    locationNote: row.locationNote,
    locationConfirmed: row.locationConfirmed,
    publishLocation: row.publishLocation,
    publicLocationApprovedAt: row.publicLocationApprovedAt,
    publicDescription: row.publicDescription,
    occurredAt: row.occurredAt,
    status: row.status,
    rejectionReason: row.rejectionReason,
    rejectionNote: row.rejectionNote,
    duplicateOfReportId: row.duplicateOfReportId,
    recurrenceOfReportId: row.recurrenceOfReportId,
    resolvedAt: row.resolvedAt,
    deletedAt: row.deletedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    evidence: row.evidence.map((e) => ({
      id: e.id,
      kind: e.kind,
      storageKey: e.storageKey,
      mimeType: e.mimeType,
      sizeBytes: e.sizeBytes,
      createdAt: e.createdAt,
    })),
    statusLogs: row.statusLogs.map((l) => ({
      id: l.id,
      reportId: l.reportId,
      actorId: l.actorId,
      fromStatus: l.fromStatus,
      toStatus: l.toStatus,
      note: l.note,
      createdAt: l.createdAt,
    })),
    teamAssignments: row.teamAssignments.map((a) => ({
      id: a.id,
      reportId: a.reportId,
      teamId: a.teamId,
      status: a.status,
      assignedAt: a.assignedAt,
      completedAt: a.completedAt,
      note: a.note,
    })),
  };
}

export class PrismaReportsStore implements ReportsStore {
  async listReports(query: ReportListQuery, viewer: ViewerContext) {
    const where: Prisma.ReportWhereInput = { deletedAt: null };

    if (query.mine) {
      if (!viewer) throw new ReportForbidden("Autentikasi diperlukan.");
      if (viewer.role !== "MASYARAKAT") {
        throw new ReportForbidden("Parameter mine=true hanya untuk akun MASYARAKAT.");
      }
      where.reporterId = viewer.userId;
    }

    if (query.search) {
      where.OR = [
        { title: { contains: query.search, mode: "insensitive" } },
        { publicCode: { contains: query.search, mode: "insensitive" } },
        { publicDescription: { contains: query.search, mode: "insensitive" } },
      ];
    }
    if (query.status) where.status = query.status;
    if (query.categoryId) where.categoryId = query.categoryId;
    if (query.locationId) where.parkingLocationId = query.locationId;
    if (query.occurredFrom || query.occurredTo) {
      where.occurredAt = {
        ...(query.occurredFrom ? { gte: query.occurredFrom } : {}),
        ...(query.occurredTo ? { lte: query.occurredTo } : {}),
      };
    }

    const prisma = db();
    const [rows, total] = await Promise.all([
      prisma.report.findMany({
        where,
        include: REPORT_INCLUDE,
        orderBy: [{ [query.sortBy]: query.order }, { id: "asc" }],
        skip: query.skip,
        take: query.limit,
      }),
      prisma.report.count({ where }),
    ]);

    return { items: rows.map(mapReport), total };
  }

  async getReportById(id: string) {
    const row = await db().report.findFirst({
      where: { id, deletedAt: null },
      include: REPORT_INCLUDE,
    });
    return row ? mapReport(row) : null;
  }

  async getReportLogs(id: string) {
    const exists = await db().report.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!exists) return null;
    const logs = await db().reportStatusLog.findMany({
      where: { reportId: id },
      orderBy: { createdAt: "asc" },
    });
    return logs.map((l) => ({
      id: l.id,
      reportId: l.reportId,
      actorId: l.actorId,
      fromStatus: l.fromStatus,
      toStatus: l.toStatus,
      note: l.note,
      createdAt: l.createdAt,
    }));
  }

  async createReport(input: CreateReportInput) {
    return db().$transaction(async (tx) => {
      const cat = await tx.reportCategory.findUnique({ where: { id: input.categoryId } });
      if (!cat) throw new ReportNotFound("Kategori laporan tidak ditemukan.");
      if (!cat.isActive) throw new ReportValidation("Kategori laporan tidak aktif.");

      if (input.parkingLocationId) {
        const loc = await tx.parkingLocation.findUnique({ where: { id: input.parkingLocationId } });
        if (!loc) throw new ReportNotFound("Lokasi parkir tidak ditemukan.");
      }
      if (input.attendantId) {
        const att = await tx.parkingAttendant.findUnique({ where: { id: input.attendantId } });
        if (!att) throw new ReportNotFound("Juru parkir tidak ditemukan.");
      }

      const id = randomUUID();
      const now = new Date();
      const publicCode = `JP-${now.getUTCFullYear()}-${id.slice(0, 6).toUpperCase()}`;

      const created = await tx.report.create({
        data: {
          id,
          publicCode,
          reporterId: input.reporterId,
          categoryId: input.categoryId,
          parkingLocationId: input.parkingLocationId ?? null,
          attendantId: input.attendantId ?? null,
          title: input.title,
          description: input.description,
          latitude: new Prisma.Decimal(input.latitude),
          longitude: new Prisma.Decimal(input.longitude),
          locationSource: input.locationSource,
          locationNote: input.locationNote ?? null,
          locationConfirmed: true,
          occurredAt: input.occurredAt,
          status: "DIAJUKAN",
          evidence: {
            create: input.evidence.map((ev) => ({
              kind: "LAPORAN",
              storageKey: ev.storageKey,
              mimeType: ev.mimeType,
              sizeBytes: ev.sizeBytes,
            })),
          },
          statusLogs: {
            create: {
              actorId: input.reporterId,
              fromStatus: null,
              toStatus: "DIAJUKAN",
              note: "Laporan diajukan oleh pelapor.",
            },
          },
        },
        include: REPORT_INCLUDE,
      });

      return mapReport(created);
    });
  }

  async patchOwnerReport(id: string, actorId: string, input: PatchOwnerReportInput) {
    return db().$transaction(async (tx) => {
      const report = await tx.report.findFirst({ where: { id, deletedAt: null } });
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
        const cat = await tx.reportCategory.findUnique({ where: { id: input.categoryId } });
        if (!cat) throw new ReportNotFound("Kategori laporan tidak ditemukan.");
        if (!cat.isActive) throw new ReportValidation("Kategori laporan tidak aktif.");
      }

      const updated = await tx.report.update({
        where: { id },
        data: {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.description !== undefined
            ? { description: input.description, publicDescription: null }
            : {}),
          ...(input.occurredAt !== undefined ? { occurredAt: input.occurredAt } : {}),
          ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
          ...(input.locationNote !== undefined ? { locationNote: input.locationNote } : {}),
          ...(input.latitude !== undefined && input.longitude !== undefined
            ? {
                latitude: new Prisma.Decimal(input.latitude),
                longitude: new Prisma.Decimal(input.longitude),
                locationSource: "MANUAL",
                locationConfirmed: true,
              }
            : {}),
        },
        include: REPORT_INCLUDE,
      });

      await tx.auditLog.create({
        data: {
          actorId,
          entityType: "Report",
          entityId: id,
          action: "OWNER_UPDATE_REPORT",
          detailJson: input as Prisma.InputJsonValue,
        },
      });

      return mapReport(updated);
    });
  }

  async softDeleteOwnerReport(id: string, actorId: string) {
    await db().$transaction(async (tx) => {
      const report = await tx.report.findFirst({ where: { id, deletedAt: null } });
      if (!report || report.reporterId !== actorId) {
        throw new ReportNotFound("Laporan tidak ditemukan.");
      }
      if (report.status !== "DIAJUKAN") {
        throw new ReportConflict(
          "Laporan hanya dapat diarsipkan saat status masih DIAJUKAN.",
          "INVALID_STATUS_TRANSITION",
        );
      }
      const now = new Date();
      await tx.report.update({
        where: { id },
        data: { deletedAt: now },
      });
      await tx.auditLog.create({
        data: {
          actorId,
          entityType: "Report",
          entityId: id,
          action: "OWNER_ARCHIVE_REPORT",
          detailJson: { deletedAt: now.toISOString() },
        },
      });
    });
  }

  async reviewReport(id: string, actorId: string, note?: string) {
    return db().$transaction(async (tx) => {
      const changed = await tx.report.updateMany({
        where: { id, deletedAt: null, status: "DIAJUKAN" },
        data: { status: "DITINJAU" },
      });
      if (changed.count === 0) {
        const exists = await tx.report.findFirst({ where: { id, deletedAt: null }, select: { id: true } });
        if (!exists) throw new ReportNotFound("Laporan tidak ditemukan.");
        throw new ReportConflict(
          "Hanya laporan berstatus DIAJUKAN yang dapat dipindahkan ke DITINJAU.",
          "INVALID_STATUS_TRANSITION",
        );
      }

      await tx.reportStatusLog.create({
        data: {
          reportId: id,
          actorId,
          fromStatus: "DIAJUKAN",
          toStatus: "DITINJAU",
          note: note ?? null,
        },
      });

      const updated = await tx.report.findUniqueOrThrow({
        where: { id },
        include: REPORT_INCLUDE,
      });
      return mapReport(updated);
    });
  }

  async decideReport(id: string, actorId: string, input: DecisionInput) {
    return db().$transaction(async (tx) => {
      const report = await tx.report.findFirst({ where: { id, deletedAt: null } });
      if (!report) throw new ReportNotFound("Laporan tidak ditemukan.");
      if (report.status !== "DITINJAU") {
        throw new ReportConflict(
          "Keputusan hanya dapat diambil pada laporan berstatus DITINJAU.",
          "INVALID_STATUS_TRANSITION",
        );
      }

      const now = new Date();
      if (input.decision === "TERIMA") {
        const updated = await tx.report.update({
          where: { id },
          data: {
            status: "TERVERIFIKASI",
            publishLocation: input.publishLocation,
            publicLocationApprovedAt: input.publishLocation ? now : null,
            ...(input.publicDescription !== undefined
              ? { publicDescription: input.publicDescription }
              : {}),
          },
          include: REPORT_INCLUDE,
        });

        await tx.reportStatusLog.create({
          data: {
            reportId: id,
            actorId,
            fromStatus: "DITINJAU",
            toStatus: "TERVERIFIKASI",
            note: "Laporan terverifikasi oleh admin.",
          },
        });

        if (input.publishLocation || input.publicDescription !== undefined) {
          await tx.auditLog.create({
            data: {
              actorId,
              entityType: "Report",
              entityId: id,
              action: "DECISION_PUBLICATION",
              detailJson: {
                publishLocation: input.publishLocation,
                hasPublicDescription: input.publicDescription !== undefined,
              },
            },
          });
        }
        return mapReport(updated);
      }

      let duplicateOfReportId: string | null = null;
      if (input.rejectionReason === "DUPLIKAT") {
        if (input.duplicateOfReportId === id) {
          throw new ReportConflict(
            "Laporan tidak boleh merujuk dirinya sendiri sebagai duplikat.",
            "INVALID_CANONICAL_REPORT",
          );
        }
        const canonical = input.duplicateOfReportId
          ? await tx.report.findFirst({ where: { id: input.duplicateOfReportId, deletedAt: null } })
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
        duplicateOfReportId = canonical.id;
      }

      const updated = await tx.report.update({
        where: { id },
        data: {
          status: "DITOLAK",
          rejectionReason: input.rejectionReason,
          rejectionNote: input.rejectionNote ?? null,
          duplicateOfReportId,
          publishLocation: false,
          publicLocationApprovedAt: null,
        },
        include: REPORT_INCLUDE,
      });

      await tx.reportStatusLog.create({
        data: {
          reportId: id,
          actorId,
          fromStatus: "DITINJAU",
          toStatus: "DITOLAK",
          note: input.rejectionNote ?? `Ditolak: ${input.rejectionReason}`,
        },
      });

      return mapReport(updated);
    });
  }

  async updatePublication(id: string, actorId: string, input: PublicationInput) {
    return db().$transaction(async (tx) => {
      const report = await tx.report.findFirst({ where: { id, deletedAt: null } });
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
      const updated = await tx.report.update({
        where: { id },
        data: {
          publishLocation: nextPublish,
          publicLocationApprovedAt: nextPublish
            ? report.publicLocationApprovedAt ?? now
            : null,
          publicDescription: nextDesc,
        },
        include: REPORT_INCLUDE,
      });

      await tx.auditLog.create({
        data: {
          actorId,
          entityType: "Report",
          entityId: id,
          action: "UPDATE_PUBLICATION",
          detailJson: {
            reason: input.reason,
            before: {
              publishLocation: report.publishLocation,
              publicDescription: report.publicDescription,
            },
            after: { publishLocation: nextPublish, publicDescription: nextDesc },
          },
        },
      });

      return mapReport(updated);
    });
  }

  async assignTeams(id: string, actorId: string, input: AssignInput) {
    // Wajib mengikuti protokol penguncian: Team terlebih dahulu (SELECT ... FOR UPDATE), kemudian Report.
    return db().$transaction(async (tx) => {
      const sortedTeamIds = [...input.teamIds].sort();
      const lockedTeams = await tx.$queryRaw<
        Array<{ id: string; name: string; isActive: boolean; maxActiveAssignments: number }>
      >`
        SELECT id, name, "isActive", "maxActiveAssignments"
        FROM "Team"
        WHERE id IN (${Prisma.join(sortedTeamIds)})
        ORDER BY id ASC
        FOR UPDATE
      `;

      if (lockedTeams.length !== sortedTeamIds.length) {
        throw new ReportNotFound("Salah satu tim yang dipilih tidak ditemukan.");
      }

      const lockedReports = await tx.$queryRaw<
        Array<{ id: string; status: ReportStatus; deletedAt: Date | null }>
      >`
        SELECT id, status, "deletedAt"
        FROM "Report"
        WHERE id = ${id}
        FOR UPDATE
      `;

      const report = lockedReports[0];
      if (!report || report.deletedAt !== null) {
        throw new ReportNotFound("Laporan tidak ditemukan.");
      }
      if (report.status !== "TERVERIFIKASI") {
        throw new ReportConflict(
          "Penugasan tim hanya dapat dilakukan pada laporan berstatus TERVERIFIKASI.",
          "INVALID_STATUS_TRANSITION",
        );
      }

      for (const team of lockedTeams) {
        if (!team.isActive) {
          throw new ReportConflict(`Tim "${team.name}" tidak aktif.`);
        }
        const activeCount = await tx.reportTeamAssignment.count({
          where: { teamId: team.id, status: "AKTIF" },
        });
        if (activeCount >= team.maxActiveAssignments) {
          throw new ReportConflict(
            `Tim "${team.name}" sudah mencapai batas kapasitas penugasan aktif.`,
            "TEAM_CAPACITY_EXCEEDED",
          );
        }
      }

      await tx.reportTeamAssignment.createMany({
        data: sortedTeamIds.map((teamId) => ({
          reportId: id,
          teamId,
          status: "AKTIF",
          note: input.note,
        })),
      });

      await tx.report.update({
        where: { id },
        data: { status: "DITUGASKAN" },
      });

      await tx.reportStatusLog.create({
        data: {
          reportId: id,
          actorId,
          fromStatus: "TERVERIFIKASI",
          toStatus: "DITUGASKAN",
          note: input.note,
        },
      });

      const updated = await tx.report.findUniqueOrThrow({
        where: { id },
        include: REPORT_INCLUDE,
      });
      return mapReport(updated);
    });
  }

  async startEnforcement(id: string, actorId: string, note?: string) {
    return db().$transaction(async (tx) => {
      const changed = await tx.report.updateMany({
        where: { id, deletedAt: null, status: "DITUGASKAN" },
        data: { status: "DITINDAKLANJUTI" },
      });
      if (changed.count === 0) {
        const exists = await tx.report.findFirst({ where: { id, deletedAt: null }, select: { id: true } });
        if (!exists) throw new ReportNotFound("Laporan tidak ditemukan.");
        throw new ReportConflict(
          "Tindak lanjut hanya dapat dimulai dari status DITUGASKAN.",
          "INVALID_STATUS_TRANSITION",
        );
      }

      await tx.reportStatusLog.create({
        data: {
          reportId: id,
          actorId,
          fromStatus: "DITUGASKAN",
          toStatus: "DITINDAKLANJUTI",
          note: note ?? null,
        },
      });

      const updated = await tx.report.findUniqueOrThrow({
        where: { id },
        include: REPORT_INCLUDE,
      });
      return mapReport(updated);
    });
  }

  async resolveReport(
    id: string,
    actorId: string,
    input: { summary: string; evidenceStorageKey: string; mimeType: string; sizeBytes: number },
  ) {
    return db().$transaction(async (tx) => {
      const now = new Date();
      const changed = await tx.report.updateMany({
        where: { id, deletedAt: null, status: "DITINDAKLANJUTI" },
        data: { status: "SELESAI", resolvedAt: now },
      });
      if (changed.count === 0) {
        const exists = await tx.report.findFirst({ where: { id, deletedAt: null }, select: { id: true } });
        if (!exists) throw new ReportNotFound("Laporan tidak ditemukan.");
        throw new ReportConflict(
          "Penyelesaian hanya dapat dilakukan dari status DITINDAKLANJUTI.",
          "INVALID_STATUS_TRANSITION",
        );
      }

      await tx.reportTeamAssignment.updateMany({
        where: { reportId: id, status: "AKTIF" },
        data: { status: "SELESAI", completedAt: now },
      });

      await tx.enforcementAction.create({
        data: {
          reportId: id,
          summary: input.summary,
          evidenceStorageKey: input.evidenceStorageKey,
          performedAt: now,
        },
      });

      await tx.reportEvidence.create({
        data: {
          reportId: id,
          kind: "TINDAK_LANJUT",
          storageKey: input.evidenceStorageKey,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
        },
      });

      await tx.reportStatusLog.create({
        data: {
          reportId: id,
          actorId,
          fromStatus: "DITINDAKLANJUTI",
          toStatus: "SELESAI",
          note: input.summary,
        },
      });

      const updated = await tx.report.findUniqueOrThrow({
        where: { id },
        include: REPORT_INCLUDE,
      });
      return mapReport(updated);
    });
  }

  async getDuplicateCandidates(reportId: string) {
    const target = await this.getReportById(reportId);
    if (!target) throw new ReportNotFound("Laporan tidak ditemukan.");

    const rows = await db().report.findMany({
      where: {
        deletedAt: null,
        id: { not: target.id },
        status: { in: ["TERVERIFIKASI", "DITUGASKAN", "DITINDAKLANJUTI", "SELESAI"] },
        duplicateOfReportId: null,
        OR: [
          ...(target.parkingLocationId ? [{ parkingLocationId: target.parkingLocationId }] : []),
          { categoryId: target.categoryId },
        ],
      },
      include: REPORT_INCLUDE,
      orderBy: { createdAt: "desc" },
      take: 20,
    });

    return rows.map(mapReport);
  }

  async getDashboardStats(query: DashboardStatsQuery): Promise<DashboardStatsResult> {
    const where: Prisma.ReportWhereInput = {
      deletedAt: null,
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.locationId ? { parkingLocationId: query.locationId } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: query.from } : {}),
              ...(query.to ? { lte: query.to } : {}),
            },
          }
        : {}),
    };

    const prisma = db();
    const [total, statusGroups, categoryGroups, duplicateRejected, repeatLocationCount] =
      await Promise.all([
        prisma.report.count({ where }),
        prisma.report.groupBy({ by: ["status"], where, _count: { _all: true } }),
        prisma.report.groupBy({ by: ["categoryId"], where, _count: { _all: true } }),
        prisma.report.count({
          where: { ...where, status: "DITOLAK", rejectionReason: "DUPLIKAT" },
        }),
        prisma.report.count({
          where: { ...where, recurrenceOfReportId: { not: null } },
        }),
      ]);

    const byStatus: Record<string, number> = {};
    for (const g of statusGroups) byStatus[g.status] = g._count._all;

    const byCategory: Record<string, number> = {};
    for (const g of categoryGroups) byCategory[g.categoryId] = g._count._all;

    return {
      total,
      byStatus,
      byCategory,
      duplicateRejected,
      repeatLocationCount,
    };
  }

  async getRepeatLocations(windowDays: number, locationId?: string): Promise<RepeatLocationResult[]> {
    const cutoff = new Date(Date.now() - windowDays * 86_400_000);
    const groups = await db().report.groupBy({
      by: ["parkingLocationId"],
      where: {
        deletedAt: null,
        parkingLocationId: locationId ? locationId : { not: null },
        occurredAt: { gte: cutoff },
        NOT: { AND: [{ status: "DITOLAK" }, { rejectionReason: "DUPLIKAT" }] },
      },
      _count: { _all: true },
      _max: { occurredAt: true },
    });

    const repeatIds = groups
      .filter((g) => g.parkingLocationId !== null && g._count._all >= 2)
      .map((g) => g.parkingLocationId!);

    if (repeatIds.length === 0) return [];

    const locations = await db().parkingLocation.findMany({
      where: { id: { in: repeatIds } },
      select: { id: true, name: true },
    });
    const nameMap = new Map(locations.map((l) => [l.id, l.name]));

    return groups
      .filter((g) => g.parkingLocationId !== null && g._count._all >= 2 && g._max.occurredAt)
      .map((g) => ({
        locationId: g.parkingLocationId!,
        name: nameMap.get(g.parkingLocationId!) ?? g.parkingLocationId!,
        reportCount: g._count._all,
        lastIncidentAt: g._max.occurredAt!.toISOString(),
        isSuspectedRepeat: true,
      }));
  }
}

export const prismaReportsStore = new PrismaReportsStore();