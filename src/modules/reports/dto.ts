import type {
  AssignmentStatus,
  EvidenceKind,
  LocationSource,
  RejectionReason,
  ReportStatus,
} from "../../generated/prisma/enums";

export type ReportEvidenceRecord = {
  id: string;
  kind: EvidenceKind;
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: Date;
  signedUrl?: string;
};

export type ReportStatusLogRecord = {
  id: string;
  reportId: string;
  actorId: string;
  fromStatus: ReportStatus | null;
  toStatus: ReportStatus;
  note: string | null;
  createdAt: Date;
};

export type ReportAssignmentRecord = {
  id: string;
  reportId: string;
  teamId: string;
  status: AssignmentStatus;
  assignedAt: Date;
  completedAt: Date | null;
  note: string | null;
};

/** Canonical location attached to a report; the public view takes its position from here. */
export type ReportParkingLocation = {
  id: string;
  name: string;
  status: "RESMI_AKTIF" | "NONAKTIF" | "MENUNGGU_VERIFIKASI";
  latitude: number;
  longitude: number;
  isPublic: boolean;
};

export type ReportRecord = {
  id: string;
  publicCode: string;
  reporterId: string;
  categoryId: string;
  parkingLocationId: string | null;
  attendantId: string | null;
  title: string;
  description: string;
  latitude: number;
  longitude: number;
  locationSource: LocationSource;
  locationNote: string | null;
  locationConfirmed: boolean;
  publishLocation: boolean;
  publicLocationApprovedAt: Date | null;
  publicDescription: string | null;
  occurredAt: Date;
  status: ReportStatus;
  rejectionReason: RejectionReason | null;
  rejectionNote: string | null;
  duplicateOfReportId: string | null;
  recurrenceOfReportId: string | null;
  resolvedAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  evidence?: ReportEvidenceRecord[];
  statusLogs?: ReportStatusLogRecord[];
  teamAssignments?: ReportAssignmentRecord[];
  /** Canonical parking location, when the report was filed against one. */
  parkingLocation?: ReportParkingLocation | null;
};

const PUBLISHABLE_STATUSES = new Set<ReportStatus>([
  "TERVERIFIKASI",
  "DITUGASKAN",
  "DITINDAKLANJUTI",
  "SELESAI",
]);

export function canPublishExactLocation(report: ReportRecord): boolean {
  return (
    PUBLISHABLE_STATUSES.has(report.status) &&
    report.publishLocation === true &&
    report.publicLocationApprovedAt !== null
  );
}

/**
 * The gate every anonymous read passes through: a report is public only when its status
 * is eligible AND publication was approved. `DIAJUKAN`, `DITINJAU`, and `DITOLAK` can
 * never be shown, and neither can a verified report that nobody has published yet.
 */
export function isPubliclyVisible(report: ReportRecord): boolean {
  return report.deletedAt === null && canPublishExactLocation(report);
}

/** Public location metadata: the id is always exposed, the name only for a public location. */
function publicLocationFields(report: ReportRecord) {
  const location = report.parkingLocation ?? null;
  const named = location !== null && location.status === "RESMI_AKTIF" && location.isPublic;
  return {
    parkingLocationId: report.parkingLocationId,
    parkingLocationName: named ? location.name : null,
  };
}

/**
 * Public coordinates for a published report.
 *
 * Prefers the canonical parking location when the report is tied to one, because that is the
 * shared point other reports at the same spot use. Falls back to the reporter's own confirmed
 * fix when no registered location is attached - a report with a pin but no matching location
 * must still be mappable, otherwise publication silently produces no marker.
 *
 * Both branches are gated by `canPublishExactLocation`, which requires a publishable status
 * plus explicit admin approval, so nothing is exposed before a human publishes it.
 */
function publicCoordinates(report: ReportRecord) {
  if (!canPublishExactLocation(report)) return null;
  const location = report.parkingLocation ?? null;
  if (location && location.status === "RESMI_AKTIF" && location.isPublic) {
    return { latitude: location.latitude, longitude: location.longitude };
  }
  return { latitude: report.latitude, longitude: report.longitude };
}

function baseSummary(report: ReportRecord) {
  const summary: Record<string, unknown> = {
    publicationLabel: "DUGAAN_PELANGGARAN" as const,
    id: report.id,
    publicCode: report.publicCode,
    title: report.title,
    categoryId: report.categoryId,
    status: report.status,
    occurredAt: report.occurredAt.toISOString(),
    createdAt: report.createdAt.toISOString(),
    ...publicLocationFields(report),
  };

  const location = publicCoordinates(report);
  if (location) {
    summary.location = location;
  }

  return summary;
}

/**
 * Moderation outcome fields. Owner and admin only: `rejectionReason` and
 * `duplicateOfReportId` describe an administrative decision about the report, not a fact
 * about the incident, so they must never reach an anonymous caller. Kept out of
 * `baseSummary` so a new public builder cannot inherit them by accident.
 */
function moderationFields(report: ReportRecord) {
  return {
    rejectionReason: report.rejectionReason,
    duplicateOfReportId: report.duplicateOfReportId,
  };
}

export function toPublicReportSummary(report: ReportRecord) {
  return {
    ...baseSummary(report),
    view: "PUBLIC" as const,
  };
}

export function toOwnerReportSummary(report: ReportRecord) {
  return {
    ...baseSummary(report),
    ...moderationFields(report),
    view: "OWNER" as const,
  };
}

/** Team of the assignment that is still running, or null when nobody is assigned yet. */
function activeTeamId(report: ReportRecord): string | null {
  const activeAssignment = (report.teamAssignments ?? []).find((assignment) => assignment.status === "AKTIF");
  return activeAssignment ? activeAssignment.teamId : null;
}

/**
 * ADMIN list view. Adds the three fields the admin console needs to show the parking location,
 * the assigned team, and the publication state of a row. Never used for public or owner callers.
 */
export function toAdminReportSummary(report: ReportRecord) {
  return {
    ...baseSummary(report),
    ...moderationFields(report),
    view: "ADMIN" as const,
    parkingLocationId: report.parkingLocationId,
    teamId: activeTeamId(report),
    publishLocation: report.publishLocation,
  };
}

export function toPublicReportDetail(report: ReportRecord) {
  const detail: Record<string, unknown> = {
    ...baseSummary(report),
    view: "PUBLIC" as const,
  };
  if (report.publicDescription !== null && report.publicDescription.trim().length > 0) {
    detail.publicDescription = report.publicDescription;
  }
  return detail;
}

export function toPublicStatusLog(log: ReportStatusLogRecord) {
  return {
    view: "PUBLIC" as const,
    id: log.id,
    fromStatus: log.fromStatus,
    toStatus: log.toStatus,
    createdAt: log.createdAt.toISOString(),
  };
}

export function toPrivateStatusLog(log: ReportStatusLogRecord) {
  return {
    view: "PRIVATE" as const,
    id: log.id,
    actorId: log.actorId,
    fromStatus: log.fromStatus,
    toStatus: log.toStatus,
    note: log.note,
    createdAt: log.createdAt.toISOString(),
  };
}

function privateDetailFields(report: ReportRecord) {
  return {
    description: report.description,
    reporterId: report.reporterId,
    parkingLocationId: report.parkingLocationId,
    attendantId: report.attendantId,
    latitude: report.latitude,
    longitude: report.longitude,
    locationSource: report.locationSource,
    locationConfirmed: true as const,
    locationNote: report.locationNote,
    rejectionNote: report.rejectionNote,
    recurrenceOfReportId: report.recurrenceOfReportId,
    evidence: (report.evidence ?? []).map((item) => ({
      id: item.id,
      kind: item.kind,
      ...(item.signedUrl ? { url: item.signedUrl } : {}),
      createdAt: item.createdAt.toISOString(),
    })),
    statusLogs: (report.statusLogs ?? []).map(toPrivateStatusLog),
  };
}

export function toOwnerReportDetail(report: ReportRecord) {
  return {
    ...baseSummary(report),
    ...moderationFields(report),
    ...privateDetailFields(report),
    view: "OWNER" as const,
  };
}

export function toAdminReportDetail(report: ReportRecord) {
  return {
    ...baseSummary(report),
    ...moderationFields(report),
    ...privateDetailFields(report),
    view: "ADMIN" as const,
    publishLocation: report.publishLocation,
    publicLocationApprovedAt: report.publicLocationApprovedAt
      ? report.publicLocationApprovedAt.toISOString()
      : null,
    publicDescription: report.publicDescription,
  };
}

export function toPublicReportMarker(report: ReportRecord) {
  return {
    id: report.id,
    publicCode: report.publicCode,
    title: report.title,
    status: report.status,
    categoryId: report.categoryId,
    occurredAt: report.occurredAt.toISOString(),
    publicationLabel: "DUGAAN_PELANGGARAN" as const,
    ...publicLocationFields(report),
    location: publicCoordinates(report),
  };
}

export function toAdminReportMarker(report: ReportRecord) {
  return {
    id: report.id,
    publicCode: report.publicCode,
    title: report.title,
    status: report.status,
    categoryId: report.categoryId,
    occurredAt: report.occurredAt.toISOString(),
    location: {
      latitude: report.latitude,
      longitude: report.longitude,
    },
    createdAt: report.createdAt.toISOString(),
    publishLocation: report.publishLocation,
    locationApproved: report.publicLocationApprovedAt !== null,
    teamId: activeTeamId(report),
    locationId: report.parkingLocationId,
  };
}