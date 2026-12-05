/** API/domain constants. Keep in sync with OpenAPI and Prisma enums. */
export const USER_ROLES = ["MASYARAKAT", "ADMIN"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const REPORT_STATUSES = [
  "DIAJUKAN", "DITINJAU", "TERVERIFIKASI", "DITUGASKAN",
  "DITINDAKLANJUTI", "SELESAI", "DITOLAK",
] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const REPORT_TRANSITIONS: Readonly<Record<ReportStatus, readonly ReportStatus[]>> = {
  DIAJUKAN: ["DITINJAU"],
  DITINJAU: ["TERVERIFIKASI", "DITOLAK"],
  TERVERIFIKASI: ["DITUGASKAN"],
  DITUGASKAN: ["DITINDAKLANJUTI"],
  DITINDAKLANJUTI: ["SELESAI"],
  SELESAI: [],
  DITOLAK: [],
};

export const REJECTION_REASONS = [
  "DUPLIKAT", "BUKTI_TIDAK_MEMADAI", "BUKAN_PELANGGARAN",
  "DI_LUAR_CAKUPAN", "LAINNYA",
] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];

export const LOCATION_STATUSES = [
  "RESMI_AKTIF", "NONAKTIF", "MENUNGGU_VERIFIKASI",
] as const;
export const CARD_STATUSES = ["AKTIF", "DIBEKUKAN", "DICABUT"] as const;
export const ASSIGNMENT_STATUSES = ["AKTIF", "SELESAI", "DIBATALKAN"] as const;

export const VERIFICATION_RESULTS = [
  "COCOK", "TERDAFTAR_LOKASI_LAIN", "KTA_TIDAK_AKTIF",
  "LOKASI_TIDAK_AKTIF", "LOKASI_BELUM_DIPILIH",
  "DATA_TIDAK_MEMADAI", "TIDAK_DITEMUKAN",
] as const;
export type VerificationResult = (typeof VERIFICATION_RESULTS)[number];

/** Defaults, not regulations or evidence of official government policy. */
export const DEFAULTS = {
  pageSize: 10,
  maxPageSize: 100,
  defaultTeamCapacityForSeed: 5,
  maxEvidenceFiles: 3,
  maxEvidenceFileBytes: 10 * 1024 * 1024,
  duplicateCandidateRadiusMeters: 50,
  duplicateCandidateWindowHours: 24,
  dashboardPollingIntervalMs: 30_000,
} as const;

export const ERROR_CODES = {
  VALIDATION: "VALIDATION_ERROR",
  UNAUTHENTICATED: "UNAUTHENTICATED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  INVALID_TRANSITION: "INVALID_STATUS_TRANSITION",
  TEAM_AT_CAPACITY: "TEAM_AT_CAPACITY",
  ALREADY_ASSIGNED: "ALREADY_ASSIGNED",
  INVALID_DUPLICATE_REFERENCE: "INVALID_DUPLICATE_REFERENCE",
  CONFLICT: "CONFLICT",
  UPLOAD_INVALID: "UPLOAD_INVALID",
  INTERNAL: "INTERNAL_ERROR",
} as const;
