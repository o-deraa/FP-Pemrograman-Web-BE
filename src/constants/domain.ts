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

/**
 * Kebijakan sesi. Sesi admin berlaku 60 menit (dinaikkan dari 15 menit atas
 * permintaan ketua, DEC-017). Jendela rate limit dan lockout tetap 15 menit dan
 * tidak ikut berubah.
 */
export const SESSION_TTL_MS = 60 * 60 * 1000;
export const SESSION_COOKIE_MAX_AGE_SECONDS = SESSION_TTL_MS / 1000;
/** Nilai `maxTokenAge` untuk verifikasi JWT; harus sejalan dengan SESSION_TTL_MS. */
export const SESSION_TOKEN_MAX_AGE = "60m";
/** Jendela rate limit login dan lockout akun, tidak terkait umur sesi. */
export const RATE_LIMIT_WINDOW_MS = 900_000;

/**
 * Password-reset policy. The link is deliberately short-lived and single use; 30 minutes is long
 * enough to find the mail and short enough that a leaked inbox is not a standing credential.
 */
export const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;
/** Minimum new-password length, identical to the register rule so the UI has one number. */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

/**
 * Forgot-password throttle. Two independent windows:
 * - per IP: 5 requests per MINUTE, to stop one client hammering the endpoint.
 * - per address: 3 requests per HOUR, because that is the control that actually protects a mailbox
 *   from being flooded, and it must not reset as fast as the IP counter.
 * The address key is an HMAC, never the plain email.
 */
export const FORGOT_IP_LIMIT = 5;
export const FORGOT_IP_WINDOW_MS = 60_000;
export const FORGOT_EMAIL_LIMIT = 3;
export const FORGOT_EMAIL_WINDOW_MS = 3_600_000;
export const RESET_IP_LIMIT = 10;
export const RESET_IP_WINDOW_MS = 60_000;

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
  RATE_LIMITED: "RATE_LIMITED",
  UPLOAD_INVALID: "UPLOAD_INVALID",
  INTERNAL: "INTERNAL_ERROR",
  RESET_TOKEN_INVALID: "RESET_TOKEN_INVALID",
} as const;
