/** Query/path parameter parsing. Invalid input must produce an error, never a silent default. */

export type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const bad = <T>(message: string): Parsed<T> => ({ ok: false, message });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})?)?$/;

/** Rejects repeated query parameters (e.g. ?page=1&page=2) instead of picking one arbitrarily. */
export function single(raw: Record<string, unknown>, name: string): Parsed<string | undefined> {
  const value = raw[name];
  if (value === undefined) return ok(undefined);
  if (typeof value !== "string") return bad(`Parameter "${name}" harus berupa satu nilai.`);
  return ok(value);
}

export type Pagination = { page: number; limit: number; skip: number };

/**
 * Maximum value accepted for the computed OFFSET. Prisma types `skip` as a 32-bit
 * signed integer and PostgreSQL applies OFFSET as int4 in this path, so anything
 * beyond 2147483647 is not a legal query. Values above it are rejected as invalid
 * input rather than forwarded to the database.
 */
export const MAX_PAGE_OFFSET = 2_147_483_647;

/** Digits only: rejects fractions, signs, exponents, hex, and surrounding whitespace. */
const DIGITS = /^\d+$/;

function readPositiveInt(
  value: string | undefined,
  name: string,
  min: number,
  max: number,
  fallback: number,
): Parsed<number> {
  if (value === undefined || value === "") return ok(fallback);
  if (!DIGITS.test(value)) {
    return bad(`Parameter "${name}" harus berupa bilangan bulat positif.`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    return bad(`Parameter "${name}" melebihi rentang bilangan bulat yang didukung.`);
  }
  if (parsed < min || parsed > max) {
    return bad(`Parameter "${name}" harus bernilai antara ${min} dan ${max}.`);
  }
  return ok(parsed);
}

export function parsePagination(raw: Record<string, unknown>): Parsed<Pagination> {
  const pageRaw = single(raw, "page");
  if (!pageRaw.ok) return bad(pageRaw.message);
  const limitRaw = single(raw, "limit");
  if (!limitRaw.ok) return bad(limitRaw.message);

  // page is bounded only by the offset it can produce; limit by the contract maximum.
  const page = readPositiveInt(pageRaw.value, "page", 1, Number.MAX_SAFE_INTEGER, 1);
  if (!page.ok) return bad(page.message);
  const limit = readPositiveInt(limitRaw.value, "limit", 1, 100, 10);
  if (!limit.ok) return bad(limit.message);

  const offset = (page.value - 1) * limit.value;
  if (!Number.isSafeInteger(offset) || offset > MAX_PAGE_OFFSET) {
    return bad(
      `Kombinasi "page" dan "limit" menghasilkan offset di luar rentang yang didukung (maksimum ${MAX_PAGE_OFFSET}).`,
    );
  }

  return ok({ page: page.value, limit: limit.value, skip: offset });
}

export function parseEnum<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
  name: string,
): Parsed<T | undefined> {
  if (value === undefined || value === "") return ok(undefined);
  if (!(allowed as readonly string[]).includes(value)) {
    return bad(`Parameter "${name}" harus salah satu dari: ${allowed.join(", ")}.`);
  }
  return ok(value as T);
}

export function parseUuid(value: string | undefined, name: string): Parsed<string> {
  if (value === undefined || value === "") return bad(`Parameter "${name}" wajib diisi.`);
  if (!UUID.test(value)) return bad(`Parameter "${name}" harus berupa UUID yang valid.`);
  return ok(value);
}

/**
 * Normalises a route parameter. Express widens `req.params` to `string | string[]`
 * when middleware handlers are spread into the route, so anything that is not a plain
 * string is treated as absent and rejected by the caller.
 */
export function pathParam(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * Free-text search is truncated rather than rejected, matching the pre-P5B behaviour
 * so existing callers keep working. Only structurally invalid input is an error.
 */
export function parseSearch(value: string | undefined, max = 80): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export function parseDateTime(value: string | undefined, name: string): Parsed<Date | undefined> {
  if (value === undefined || value === "") return ok(undefined);
  if (!ISO_DATE_TIME.test(value)) return bad(`Parameter "${name}" harus berupa tanggal-waktu ISO 8601.`);
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return bad(`Parameter "${name}" bukan tanggal yang valid.`);
  return ok(parsed);
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Parses a `format: date` value as a UTC calendar day.
 *
 * A round-trip check is required: `new Date("2026-02-30")` silently rolls over to
 * 2 March, which would store a date the client never asked for. Anything that does not
 * survive the round trip is rejected instead.
 */
export function parseDateOnly(value: string | undefined, name: string): Parsed<Date | undefined> {
  if (value === undefined || value === "") return ok(undefined);
  const match = DATE_ONLY.exec(value);
  if (!match) return bad(`Parameter "${name}" harus berupa tanggal dengan format YYYY-MM-DD.`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return bad(`Parameter "${name}" bukan tanggal kalender yang valid.`);
  }
  return ok(parsed);
}
