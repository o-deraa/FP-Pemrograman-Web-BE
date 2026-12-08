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

export const PUBLIC_MARKER_STATUSES = [
  "TERVERIFIKASI",
  "DITUGASKAN",
  "DITINDAKLANJUTI",
  "SELESAI",
] as const satisfies readonly ReportStatus[];

export const PUBLIC_MARKER_DEFAULT_STATUSES: readonly ReportStatus[] = [
  "TERVERIFIKASI",
  "DITUGASKAN",
  "DITINDAKLANJUTI",
];

export const ADMIN_MARKER_DEFAULT_STATUSES: readonly ReportStatus[] = [
  "DIAJUKAN",
  "DITINJAU",
  "TERVERIFIKASI",
  "DITUGASKAN",
  "DITINDAKLANJUTI",
];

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

export const MAP_SORT_FIELDS = ["occurredAt", "createdAt"] as const;
export type MapSortField = (typeof MAP_SORT_FIELDS)[number];

export const SORT_ORDERS = ["asc", "desc"] as const;
export type SortOrder = (typeof SORT_ORDERS)[number];

export type ReportListQuery = {
  search: string;
  statuses?: ReportStatus[];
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

export type MapBoundingBox = {
  minLat: number;
  minLng: number;
  maxLat: number;
  maxLng: number;
};

export type MapReportsQuery = {
  statuses: ReportStatus[];
  categoryId?: string;
  locationId?: string;
  bbox?: MapBoundingBox;
  sortBy: MapSortField;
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

function parseStatusCsv<T extends string>(
  rawValue: string | undefined,
  allowed: readonly T[],
  options: { allowDuplicateTokens: boolean },
): Parsed<T[] | undefined> {
  if (rawValue === undefined) return ok(undefined);
  if (rawValue.trim() === "") {
    return bad('Parameter "status" tidak boleh kosong.');
  }

  const tokens = rawValue.split(",");
  const parsed: T[] = [];
  const seen = new Set<T>();

  for (const token of tokens) {
    const trimmed = token.trim();
    if (trimmed === "") {
      return bad('Parameter "status" tidak boleh memuat token kosong.');
    }
    if (!allowed.includes(trimmed as T)) {
      return bad(`Nilai status "${trimmed}" tidak valid untuk endpoint ini.`);
    }
    const status = trimmed as T;
    if (seen.has(status)) {
      if (!options.allowDuplicateTokens) {
        return bad(`Nilai status "${trimmed}" tidak boleh duplikat.`);
      }
      continue;
    }
    seen.add(status);
    parsed.push(status);
  }

  return ok(parsed);
}

export function parseReportListQuery(raw: Record<string, unknown>): Parsed<ReportListQuery> {
  const pagination = parsePagination(raw);
  if (!pagination.ok) return bad(pagination.message);

  const searchRaw = single(raw, "search");
  if (!searchRaw.ok) return bad(searchRaw.message);

  const statusRaw = single(raw, "status");
  if (!statusRaw.ok) return bad(statusRaw.message);
  const statuses = parseStatusCsv(statusRaw.value, REPORT_STATUSES, {
    allowDuplicateTokens: false,
  });
  if (!statuses.ok) return bad(statuses.message);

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
    statuses: statuses.value,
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

function parseMapPagination(raw: Record<string, unknown>): Parsed<{ page: number; limit: number; skip: number }> {
  const pageRaw = single(raw, "page");
  if (!pageRaw.ok) return bad(pageRaw.message);
  let page = 1;
  if (pageRaw.value !== undefined) {
    if (!/^[1-9]\d*$/.test(pageRaw.value)) {
      return bad('Parameter "page" harus berupa bilangan bulat positif.');
    }
    page = Number(pageRaw.value);
    if (!Number.isSafeInteger(page)) {
      return bad('Parameter "page" melebihi batas integer aman.');
    }
  }

  const limitRaw = single(raw, "limit");
  if (!limitRaw.ok) return bad(limitRaw.message);
  let limit = 200;
  if (limitRaw.value !== undefined) {
    if (!/^[1-9]\d*$/.test(limitRaw.value)) {
      return bad('Parameter "limit" harus berupa bilangan bulat positif.');
    }
    limit = Number(limitRaw.value);
    if (!Number.isSafeInteger(limit) || limit > 500) {
      return bad('Parameter "limit" harus bernilai antara 1 dan 500.');
    }
  }

  const skip = (page - 1) * limit;
  if (!Number.isSafeInteger(skip) || skip > 2_147_483_647) {
    return bad("Kombinasi page dan limit melebihi batas offset aman.");
  }

  return ok({ page, limit, skip });
}

function parseBoundingBox(raw: Record<string, unknown>): Parsed<MapBoundingBox | undefined> {
  const keys = ["minLat", "minLng", "maxLat", "maxLng"] as const;
  const extracted: Partial<Record<(typeof keys)[number], string>> = {};
  let presentCount = 0;

  for (const key of keys) {
    const val = single(raw, key);
    if (!val.ok) return bad(val.message);
    if (val.value !== undefined) {
      if (val.value.trim() === "") {
        return bad(`Parameter "${key}" tidak boleh kosong.`);
      }
      extracted[key] = val.value.trim();
      presentCount++;
    }
  }

  if (presentCount === 0) return ok(undefined);
  if (presentCount < 4) {
    return bad("Parameter bounding box wajib menyertakan minLat, minLng, maxLat, dan maxLng secara lengkap.");
  }

  const parseCoord = (text: string, min: number, max: number, name: string): number | null => {
    if (!/^-?(?:\d+\.?\d*|\.\d+)$/.test(text)) return null;
    const num = Number(text);
    if (!Number.isFinite(num) || num < min || num > max) return null;
    return num;
  };

  const minLat = parseCoord(extracted.minLat!, -90, 90, "minLat");
  const maxLat = parseCoord(extracted.maxLat!, -90, 90, "maxLat");
  const minLng = parseCoord(extracted.minLng!, -180, 180, "minLng");
  const maxLng = parseCoord(extracted.maxLng!, -180, 180, "maxLng");

  if (minLat === null || maxLat === null) {
    return bad("minLat dan maxLat harus berupa angka valid antara -90 dan 90.");
  }
  if (minLng === null || maxLng === null) {
    return bad("minLng dan maxLng harus berupa angka valid antara -180 dan 180.");
  }
  if (minLat > maxLat) {
    return bad("Bounding box terbalik: minLat tidak boleh lebih besar dari maxLat.");
  }
  if (minLng > maxLng) {
    return bad("Bounding box terbalik: minLng tidak boleh lebih besar dari maxLng.");
  }

  return ok({ minLat, minLng, maxLat, maxLng });
}

function parseCommonMapFilters(raw: Record<string, unknown>): Parsed<{
  categoryId?: string;
  locationId?: string;
  bbox?: MapBoundingBox;
  sortBy: MapSortField;
  order: SortOrder;
  page: number;
  limit: number;
  skip: number;
}> {
  const pagination = parseMapPagination(raw);
  if (!pagination.ok) return bad(pagination.message);

  const catRaw = single(raw, "categoryId");
  if (!catRaw.ok) return bad(catRaw.message);
  let categoryId: string | undefined;
  if (catRaw.value !== undefined) {
    const parsedCat = parseUuid(catRaw.value, "categoryId");
    if (!parsedCat.ok) return bad(parsedCat.message);
    categoryId = parsedCat.value;
  }

  const locRaw = single(raw, "locationId");
  if (!locRaw.ok) return bad(locRaw.message);
  let locationId: string | undefined;
  if (locRaw.value !== undefined) {
    const parsedLoc = parseUuid(locRaw.value, "locationId");
    if (!parsedLoc.ok) return bad(parsedLoc.message);
    locationId = parsedLoc.value;
  }

  const bbox = parseBoundingBox(raw);
  if (!bbox.ok) return bad(bbox.message);

  const sortByRaw = single(raw, "sortBy");
  if (!sortByRaw.ok) return bad(sortByRaw.message);
  const sortBy = parseEnum(sortByRaw.value, MAP_SORT_FIELDS, "sortBy");
  if (!sortBy.ok) return bad(sortBy.message);

  const orderRaw = single(raw, "order");
  if (!orderRaw.ok) return bad(orderRaw.message);
  const order = parseEnum(orderRaw.value, SORT_ORDERS, "order");
  if (!order.ok) return bad(order.message);

  return ok({
    categoryId,
    locationId,
    bbox: bbox.value,
    sortBy: sortBy.value ?? "occurredAt",
    order: order.value ?? "desc",
    page: pagination.value.page,
    limit: pagination.value.limit,
    skip: pagination.value.skip,
  });
}

export function parsePublicMapQuery(raw: Record<string, unknown>): Parsed<MapReportsQuery> {
  const common = parseCommonMapFilters(raw);
  if (!common.ok) return bad(common.message);

  const statusRaw = single(raw, "status");
  if (!statusRaw.ok) return bad(statusRaw.message);
  const statuses = parseStatusCsv(statusRaw.value, PUBLIC_MARKER_STATUSES, {
    allowDuplicateTokens: true,
  });
  if (!statuses.ok) return bad(statuses.message);

  return ok({
    ...common.value,
    statuses: statuses.value ?? [...PUBLIC_MARKER_DEFAULT_STATUSES],
  });
}

export function parseAdminMapQuery(raw: Record<string, unknown>): Parsed<MapReportsQuery> {
  const common = parseCommonMapFilters(raw);
  if (!common.ok) return bad(common.message);

  const historyRaw = single(raw, "includeHistory");
  if (!historyRaw.ok) return bad(historyRaw.message);
  let includeHistory = false;
  if (historyRaw.value !== undefined) {
    if (historyRaw.value === "true") includeHistory = true;
    else if (historyRaw.value === "false") includeHistory = false;
    else return bad('Parameter "includeHistory" harus bernilai true atau false.');
  }

  const statusRaw = single(raw, "status");
  if (!statusRaw.ok) return bad(statusRaw.message);
  const statuses = parseStatusCsv(statusRaw.value, REPORT_STATUSES, {
    allowDuplicateTokens: true,
  });
  if (!statuses.ok) return bad(statuses.message);

  if (statuses.value) {
    if (!includeHistory && (statuses.value.includes("SELESAI") || statuses.value.includes("DITOLAK"))) {
      return bad('Status historis "SELESAI" atau "DITOLAK" memerlukan includeHistory=true.');
    }
    return ok({
      ...common.value,
      statuses: statuses.value,
    });
  }

  return ok({
    ...common.value,
    statuses: includeHistory ? [...REPORT_STATUSES] : [...ADMIN_MARKER_DEFAULT_STATUSES],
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