import {
  parseDateTime,
  parseEnum,
  parsePagination,
  parseSearch,
  parseUuid,
  single,
  type Parsed,
} from "../master/validate";
import type {
  LocationSource,
  RejectionReason,
  ReportStatus,
} from "../../generated/prisma/enums";

const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const bad = <T>(message: string): Parsed<T> => ({ ok: false, message });

export const REPORT_STATUSES = [
  "DIAJUKAN",
  "DITINJAU",
  "TERVERIFIKASI",
  "DITUGASKAN",
  "DITINDAKLANJUTI",
  "SELESAI",
  "DITOLAK",
] as const satisfies readonly ReportStatus[];

export const REJECTION_REASONS = [
  "DUPLIKAT",
  "BUKTI_TIDAK_MEMADAI",
  "BUKAN_PELANGGARAN",
  "DI_LUAR_CAKUPAN",
  "LAINNYA",
] as const satisfies readonly RejectionReason[];

export const LOCATION_SOURCES = [
  "CAMERA_GPS",
  "PHOTO_EXIF",
  "DEVICE_GPS",
  "MANUAL",
] as const satisfies readonly LocationSource[];

export const REPORT_SORT_FIELDS = ["createdAt", "updatedAt", "occurredAt"] as const;
export type ReportSortField = (typeof REPORT_SORT_FIELDS)[number];

export const SORT_ORDERS = ["asc", "desc"] as const;
export type SortOrder = (typeof SORT_ORDERS)[number];

export type ReportListQuery = {
  search: string;
  status?: ReportStatus;
  categoryId?: string;
  locationId?: string;
  mine: boolean;
  occurredFrom?: Date;
  occurredTo?: Date;
  sortBy: ReportSortField;
  order: SortOrder;
  page: number;
  limit: number;
  skip: number;
};

function parseBooleanQuery(value: string | undefined, name: string): Parsed<boolean | undefined> {
  if (value === undefined || value === "") return ok(undefined);
  if (value === "true") return ok(true);
  if (value === "false") return ok(false);
  return bad(`Parameter "${name}" harus bernilai true atau false.`);
}

export function parseReportListQuery(raw: Record<string, unknown>): Parsed<ReportListQuery> {
  const pagination = parsePagination(raw);
  if (!pagination.ok) return bad(pagination.message);

  const searchRaw = single(raw, "search");
  if (!searchRaw.ok) return bad(searchRaw.message);

  const statusRaw = single(raw, "status");
  if (!statusRaw.ok) return bad(statusRaw.message);
  const status = parseEnum(statusRaw.value, REPORT_STATUSES, "status");
  if (!status.ok) return bad(status.message);

  const categoryRaw = single(raw, "categoryId");
  if (!categoryRaw.ok) return bad(categoryRaw.message);
  let categoryId: string | undefined;
  if (categoryRaw.value !== undefined && categoryRaw.value !== "") {
    const parsedCat = parseUuid(categoryRaw.value, "categoryId");
    if (!parsedCat.ok) return bad(parsedCat.message);
    categoryId = parsedCat.value;
  }

  const locationRaw = single(raw, "locationId");
  if (!locationRaw.ok) return bad(locationRaw.message);
  let locationId: string | undefined;
  if (locationRaw.value !== undefined && locationRaw.value !== "") {
    const parsedLoc = parseUuid(locationRaw.value, "locationId");
    if (!parsedLoc.ok) return bad(parsedLoc.message);
    locationId = parsedLoc.value;
  }

  const mineRaw = single(raw, "mine");
  if (!mineRaw.ok) return bad(mineRaw.message);
  const mine = parseBooleanQuery(mineRaw.value, "mine");
  if (!mine.ok) return bad(mine.message);

  const fromRaw = single(raw, "occurredFrom");
  if (!fromRaw.ok) return bad(fromRaw.message);
  const occurredFrom = parseDateTime(fromRaw.value, "occurredFrom");
  if (!occurredFrom.ok) return bad(occurredFrom.message);

  const toRaw = single(raw, "occurredTo");
  if (!toRaw.ok) return bad(toRaw.message);
  const occurredTo = parseDateTime(toRaw.value, "occurredTo");
  if (!occurredTo.ok) return bad(occurredTo.message);

  if (occurredFrom.value && occurredTo.value && occurredTo.value < occurredFrom.value) {
    return bad('Parameter "occurredTo" tidak boleh mendahului "occurredFrom".');
  }

  const sortByRaw = single(raw, "sortBy");
  if (!sortByRaw.ok) return bad(sortByRaw.message);
  const sortBy = parseEnum(sortByRaw.value, REPORT_SORT_FIELDS, "sortBy");
  if (!sortBy.ok) return bad(sortBy.message);

  const orderRaw = single(raw, "order");
  if (!orderRaw.ok) return bad(orderRaw.message);
  const order = parseEnum(orderRaw.value, SORT_ORDERS, "order");
  if (!order.ok) return bad(order.message);

  return ok({
    search: parseSearch(searchRaw.value, 100),
    status: status.value,
    categoryId,
    locationId,
    mine: mine.value ?? false,
    occurredFrom: occurredFrom.value,
    occurredTo: occurredTo.value,
    sortBy: sortBy.value ?? "createdAt",
    order: order.value ?? "desc",
    page: pagination.value.page,
    limit: pagination.value.limit,
    skip: pagination.value.skip,
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rejectUnknownKeys(body: Record<string, unknown>, allowed: readonly string[]): string | null {
  for (const key of Object.keys(body)) {
    if (!allowed.includes(key)) {
      return `Field "${key}" tidak diizinkan pada endpoint ini.`;
    }
  }
  return null;
}

function validateCoordinate(lat: unknown, lng: unknown): Parsed<{ latitude: number; longitude: number }> {
  if (typeof lat !== "number" || !Number.isFinite(lat) || lat < -90 || lat > 90) {
    return bad("latitude harus berupa angka antara -90 dan 90.");
  }
  if (typeof lng !== "number" || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    return bad("longitude harus berupa angka antara -180 dan 180.");
  }
  const decimalsOk = (n: number) => {
    const str = String(n);
    const dot = str.indexOf(".");
    return dot === -1 || str.length - dot - 1 <= 7;
  };
  if (!decimalsOk(lat) || !decimalsOk(lng)) {
    return bad("Koordinat maksimal 7 angka di belakang koma.");
  }
  return ok({ latitude: lat, longitude: lng });
}

export type PatchOwnerReportInput = {
  title?: string;
  description?: string;
  occurredAt?: Date;
  categoryId?: string;
  latitude?: number;
  longitude?: number;
  locationSource?: "MANUAL";
  locationNote?: string;
  locationConfirmed?: true;
};

export function parsePatchOwnerReport(raw: unknown): Parsed<PatchOwnerReportInput> {
  if (!isPlainObject(raw)) return bad("Body harus berupa objek JSON.");
  const unknown = rejectUnknownKeys(raw, [
    "title",
    "description",
    "occurredAt",
    "categoryId",
    "latitude",
    "longitude",
    "locationSource",
    "locationNote",
    "locationConfirmed",
  ]);
  if (unknown) return bad(unknown);
  if (Object.keys(raw).length === 0) return bad("Body perubahan tidak boleh kosong.");

  const result: PatchOwnerReportInput = {};

  if ("title" in raw) {
    if (typeof raw.title !== "string") return bad("title harus berupa string.");
    const trimmed = raw.title.trim();
    if (trimmed.length < 5 || trimmed.length > 150) {
      return bad("title harus 5 hingga 150 karakter setelah trim.");
    }
    result.title = trimmed;
  }

  if ("description" in raw) {
    if (typeof raw.description !== "string") return bad("description harus berupa string.");
    const trimmed = raw.description.trim();
    if (trimmed.length < 20 || trimmed.length > 4000) {
      return bad("description harus 20 hingga 4000 karakter setelah trim.");
    }
    result.description = trimmed;
  }

  if ("occurredAt" in raw) {
    if (typeof raw.occurredAt !== "string") return bad("occurredAt harus berupa string ISO 8601.");
    const parsed = parseDateTime(raw.occurredAt, "occurredAt");
    if (!parsed.ok || !parsed.value) return bad(parsed.ok ? "occurredAt wajib diisi." : parsed.message);
    result.occurredAt = parsed.value;
  }

  if ("categoryId" in raw) {
    if (typeof raw.categoryId !== "string") return bad("categoryId harus berupa UUID.");
    const parsed = parseUuid(raw.categoryId, "categoryId");
    if (!parsed.ok) return bad(parsed.message);
    result.categoryId = parsed.value;
  }

  if ("locationNote" in raw) {
    if (typeof raw.locationNote !== "string") return bad("locationNote harus berupa string.");
    const trimmed = raw.locationNote.trim();
    if (trimmed.length > 1000) return bad("locationNote maksimal 1000 karakter.");
    result.locationNote = trimmed;
  }

  const hasLat = "latitude" in raw;
  const hasLng = "longitude" in raw;
  if (hasLat || hasLng) {
    if (!hasLat || !hasLng || !("locationSource" in raw) || !("locationConfirmed" in raw)) {
      return bad("Perubahan koordinat wajib menyertakan latitude, longitude, locationSource=MANUAL, dan locationConfirmed=true.");
    }
    const coords = validateCoordinate(raw.latitude, raw.longitude);
    if (!coords.ok) return bad(coords.message);
    if (raw.locationSource !== "MANUAL") {
      return bad('Perubahan koordinat manual wajib menetapkan locationSource="MANUAL".');
    }
    if (raw.locationConfirmed !== true) {
      return bad("locationConfirmed wajib bernilai true.");
    }
    result.latitude = coords.value.latitude;
    result.longitude = coords.value.longitude;
    result.locationSource = "MANUAL";
    result.locationConfirmed = true;
  } else {
    if ("locationSource" in raw && raw.locationSource !== "MANUAL") {
      return bad('locationSource hanya mendukung "MANUAL" pada pembaruan.');
    }
    if ("locationConfirmed" in raw && raw.locationConfirmed !== true) {
      return bad("locationConfirmed wajib bernilai true.");
    }
  }

  return ok(result);
}

export function parseOptionalNoteBody(raw: unknown): Parsed<{ note?: string }> {
  if (raw === undefined || raw === null) return ok({});
  if (!isPlainObject(raw)) return bad("Body harus berupa objek JSON.");
  const unknown = rejectUnknownKeys(raw, ["note"]);
  if (unknown) return bad(unknown);
  if (!("note" in raw) || raw.note === undefined) return ok({});
  if (typeof raw.note !== "string") return bad("note harus berupa string.");
  const trimmed = raw.note.trim();
  if (trimmed.length < 1 || trimmed.length > 1000) {
    return bad("note harus 1 hingga 1000 karakter.");
  }
  return ok({ note: trimmed });
}

export type DecisionInput =
  | {
      decision: "TERIMA";
      publishLocation: boolean;
      publicDescription?: string;
    }
  | {
      decision: "TOLAK";
      rejectionReason: RejectionReason;
      rejectionNote?: string;
      duplicateOfReportId?: string;
    };

export function parseDecisionBody(raw: unknown): Parsed<DecisionInput> {
  if (!isPlainObject(raw)) return bad("Body harus berupa objek JSON.");
  const unknown = rejectUnknownKeys(raw, [
    "decision",
    "publishLocation",
    "publicDescription",
    "rejectionReason",
    "rejectionNote",
    "duplicateOfReportId",
  ]);
  if (unknown) return bad(unknown);

  if (raw.decision !== "TERIMA" && raw.decision !== "TOLAK") {
    return bad('decision wajib bernilai "TERIMA" atau "TOLAK".');
  }

  if (raw.decision === "TERIMA") {
    if ("rejectionReason" in raw || "rejectionNote" in raw || "duplicateOfReportId" in raw) {
      return bad("Keputusan TERIMA tidak boleh menyertakan field penolakan.");
    }
    let publishLocation = false;
    if ("publishLocation" in raw && raw.publishLocation !== undefined) {
      if (typeof raw.publishLocation !== "boolean") {
        return bad("publishLocation harus berupa boolean.");
      }
      publishLocation = raw.publishLocation;
    }
    let publicDescription: string | undefined;
    if ("publicDescription" in raw && raw.publicDescription !== undefined) {
      if (typeof raw.publicDescription !== "string") {
        return bad("publicDescription harus berupa string.");
      }
      const trimmed = raw.publicDescription.trim();
      if (trimmed.length < 1 || trimmed.length > 4000) {
        return bad("publicDescription harus 1 hingga 4000 karakter.");
      }
      publicDescription = trimmed;
    }
    return ok({ decision: "TERIMA", publishLocation, publicDescription });
  }

  if ("publishLocation" in raw || "publicDescription" in raw) {
    return bad("Keputusan TOLAK tidak boleh menyertakan publishLocation atau publicDescription.");
  }
  if (typeof raw.rejectionReason !== "string") {
    return bad("rejectionReason wajib diisi untuk keputusan TOLAK.");
  }
  const reason = parseEnum(raw.rejectionReason, REJECTION_REASONS, "rejectionReason");
  if (!reason.ok || !reason.value) {
    return bad(reason.ok ? "rejectionReason wajib diisi." : reason.message);
  }

  let rejectionNote: string | undefined;
  if ("rejectionNote" in raw && raw.rejectionNote !== undefined) {
    if (typeof raw.rejectionNote !== "string") return bad("rejectionNote harus berupa string.");
    const trimmed = raw.rejectionNote.trim();
    if (trimmed.length < 1 || trimmed.length > 1000) {
      return bad("rejectionNote harus 1 hingga 1000 karakter.");
    }
    rejectionNote = trimmed;
  }

  if (reason.value === "DUPLIKAT") {
    if (typeof raw.duplicateOfReportId !== "string") {
      return bad("Penolakan DUPLIKAT wajib menyertakan duplicateOfReportId.");
    }
    const dupId = parseUuid(raw.duplicateOfReportId, "duplicateOfReportId");
    if (!dupId.ok) return bad(dupId.message);
    return ok({
      decision: "TOLAK",
      rejectionReason: "DUPLIKAT",
      rejectionNote,
      duplicateOfReportId: dupId.value,
    });
  }

  if ("duplicateOfReportId" in raw && raw.duplicateOfReportId !== undefined) {
    return bad("duplicateOfReportId hanya diizinkan jika rejectionReason=DUPLIKAT.");
  }

  return ok({
    decision: "TOLAK",
    rejectionReason: reason.value,
    rejectionNote,
  });
}

export type PublicationInput = {
  publishLocation?: boolean;
  publicDescription?: string | null;
  reason: string;
};

export function parsePublicationBody(raw: unknown): Parsed<PublicationInput> {
  if (!isPlainObject(raw)) return bad("Body harus berupa objek JSON.");
  const unknown = rejectUnknownKeys(raw, ["publishLocation", "publicDescription", "reason"]);
  if (unknown) return bad(unknown);

  if (typeof raw.reason !== "string") return bad("reason wajib diisi.");
  const reason = raw.reason.trim();
  if (reason.length < 1 || reason.length > 1000) {
    return bad("reason harus 1 hingga 1000 karakter.");
  }

  const hasPublish = "publishLocation" in raw && raw.publishLocation !== undefined;
  const hasDesc = "publicDescription" in raw && raw.publicDescription !== undefined;
  if (!hasPublish && !hasDesc) {
    return bad("Minimal salah satu dari publishLocation atau publicDescription wajib diisi.");
  }

  const result: PublicationInput = { reason };
  if (hasPublish) {
    if (typeof raw.publishLocation !== "boolean") {
      return bad("publishLocation harus berupa boolean.");
    }
    result.publishLocation = raw.publishLocation;
  }
  if (hasDesc) {
    if (raw.publicDescription === null) {
      result.publicDescription = null;
    } else if (typeof raw.publicDescription === "string") {
      const trimmed = raw.publicDescription.trim();
      if (trimmed.length < 1 || trimmed.length > 4000) {
        return bad("publicDescription harus 1 hingga 4000 karakter.");
      }
      result.publicDescription = trimmed;
    } else {
      return bad("publicDescription harus berupa string atau null.");
    }
  }

  return ok(result);
}

export type AssignInput = {
  teamIds: string[];
  note: string;
};

export function parseAssignBody(raw: unknown): Parsed<AssignInput> {
  if (!isPlainObject(raw)) return bad("Body harus berupa objek JSON.");
  const unknown = rejectUnknownKeys(raw, ["teamIds", "note"]);
  if (unknown) return bad(unknown);

  if (!Array.isArray(raw.teamIds) || raw.teamIds.length === 0) {
    return bad("teamIds wajib berupa array berisi minimal 1 ID tim.");
  }
  const seen = new Set<string>();
  const teamIds: string[] = [];
  for (const item of raw.teamIds) {
    if (typeof item !== "string") return bad("Setiap elemen teamIds harus berupa UUID.");
    const parsed = parseUuid(item, "teamIds");
    if (!parsed.ok) return bad(parsed.message);
    if (seen.has(parsed.value)) return bad("teamIds tidak boleh memuat ID duplikat.");
    seen.add(parsed.value);
    teamIds.push(parsed.value);
  }

  if (typeof raw.note !== "string") return bad("note wajib diisi.");
  const note = raw.note.trim();
  if (note.length < 1 || note.length > 1000) {
    return bad("note harus 1 hingga 1000 karakter.");
  }

  return ok({ teamIds, note });
}

export type DashboardStatsQuery = {
  categoryId?: string;
  locationId?: string;
  from?: Date;
  to?: Date;
};

export function parseDashboardStatsQuery(raw: Record<string, unknown>): Parsed<DashboardStatsQuery> {
  const catRaw = single(raw, "categoryId");
  if (!catRaw.ok) return bad(catRaw.message);
  let categoryId: string | undefined;
  if (catRaw.value) {
    const parsed = parseUuid(catRaw.value, "categoryId");
    if (!parsed.ok) return bad(parsed.message);
    categoryId = parsed.value;
  }

  const locRaw = single(raw, "locationId");
  if (!locRaw.ok) return bad(locRaw.message);
  let locationId: string | undefined;
  if (locRaw.value) {
    const parsed = parseUuid(locRaw.value, "locationId");
    if (!parsed.ok) return bad(parsed.message);
    locationId = parsed.value;
  }

  const fromRaw = single(raw, "from");
  if (!fromRaw.ok) return bad(fromRaw.message);
  const from = parseDateTime(fromRaw.value, "from");
  if (!from.ok) return bad(from.message);

  const toRaw = single(raw, "to");
  if (!toRaw.ok) return bad(toRaw.message);
  const to = parseDateTime(toRaw.value, "to");
  if (!to.ok) return bad(to.message);

  if (from.value && to.value && to.value < from.value) {
    return bad('Parameter "to" tidak boleh mendahului "from".');
  }

  return ok({ categoryId, locationId, from: from.value, to: to.value });
}

export type CreateReportFormInput = {
  title: string;
  description: string;
  categoryId: string;
  parkingLocationId?: string;
  attendantId?: string;
  occurredAt: Date;
  latitude: number;
  longitude: number;
  locationSource: LocationSource;
  locationConfirmed: true;
  locationNote?: string;
};

export function parseCreateReportFields(fields: Record<string, string>): Parsed<CreateReportFormInput> {
  const allowed = [
    "title",
    "description",
    "categoryId",
    "parkingLocationId",
    "attendantId",
    "occurredAt",
    "latitude",
    "longitude",
    "locationSource",
    "locationConfirmed",
    "locationNote",
  ];
  for (const key of Object.keys(fields)) {
    if (!allowed.includes(key)) {
      return bad(`Field "${key}" tidak diizinkan.`);
    }
  }

  const title = (fields.title ?? "").trim();
  if (title.length < 5 || title.length > 150) {
    return bad("title harus 5 hingga 150 karakter setelah trim.");
  }

  const description = (fields.description ?? "").trim();
  if (description.length < 20 || description.length > 4000) {
    return bad("description harus 20 hingga 4000 karakter setelah trim.");
  }

  const categoryId = parseUuid(fields.categoryId, "categoryId");
  if (!categoryId.ok) return bad(categoryId.message);

  let parkingLocationId: string | undefined;
  if (fields.parkingLocationId !== undefined && fields.parkingLocationId !== "") {
    const parsed = parseUuid(fields.parkingLocationId, "parkingLocationId");
    if (!parsed.ok) return bad(parsed.message);
    parkingLocationId = parsed.value;
  }

  let attendantId: string | undefined;
  if (fields.attendantId !== undefined && fields.attendantId !== "") {
    const parsed = parseUuid(fields.attendantId, "attendantId");
    if (!parsed.ok) return bad(parsed.message);
    attendantId = parsed.value;
  }

  const occurredAt = parseDateTime(fields.occurredAt, "occurredAt");
  if (!occurredAt.ok || !occurredAt.value) {
    return bad(occurredAt.ok ? "occurredAt wajib diisi." : occurredAt.message);
  }

  if (fields.latitude === undefined || fields.longitude === undefined) {
    return bad("latitude dan longitude wajib diisi.");
  }
  const lat = Number(fields.latitude);
  const lng = Number(fields.longitude);
  const coords = validateCoordinate(lat, lng);
  if (!coords.ok) return bad(coords.message);

  const source = parseEnum(fields.locationSource, LOCATION_SOURCES, "locationSource");
  if (!source.ok || !source.value) {
    return bad(source.ok ? "locationSource wajib diisi." : source.message);
  }

  if (fields.locationConfirmed !== "true") {
    return bad("locationConfirmed wajib dikonfirmasi (true).");
  }

  let locationNote: string | undefined;
  if (fields.locationNote !== undefined && fields.locationNote.trim() !== "") {
    const trimmed = fields.locationNote.trim();
    if (trimmed.length > 1000) return bad("locationNote maksimal 1000 karakter.");
    locationNote = trimmed;
  }

  return ok({
    title,
    description,
    categoryId: categoryId.value,
    parkingLocationId,
    attendantId,
    occurredAt: occurredAt.value,
    latitude: coords.value.latitude,
    longitude: coords.value.longitude,
    locationSource: source.value,
    locationConfirmed: true,
    locationNote,
  });
}