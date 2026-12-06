/**
 * JSON body parsing and field validation for master-data mutations (P5C-1).
 *
 * Two rules drive this module:
 *  - Unknown fields are rejected, never ignored, so a client cannot smuggle
 *    `actorId`, `role`, or `sourceType` into a write and have it silently dropped.
 *  - Every rejection carries a message the client can act on; nothing is clamped
 *    or coerced silently.
 */
import type { Parsed } from "./validate";
import { parseDateOnly, parseDateTime } from "./validate";

const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const bad = <T>(message: string): Parsed<T> => ({ ok: false, message });

const has = (body: Record<string, unknown>, name: string) =>
  Object.prototype.hasOwnProperty.call(body, name);

/**
 * Accepts only a plain JSON object and rejects any key outside `allowed`.
 * Arrays, null, and primitives are rejected because every mutation expects an object.
 */
export function parseBody(
  raw: unknown,
  allowed: readonly string[],
): Parsed<Record<string, unknown>> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return bad("Body harus berupa objek JSON.");
  }
  const body = raw as Record<string, unknown>;
  const unknownKeys = Object.keys(body).filter(key => !allowed.includes(key));
  if (unknownKeys.length > 0) {
    return bad(`Field tidak dikenal: ${unknownKeys.join(", ")}.`);
  }
  return ok(body);
}

/** PATCH requires at least one recognised field, mirroring the contract's minProperties: 1. */
export function requireAnyField(body: Record<string, unknown>, allowed: readonly string[]): Parsed<true> {
  if (!allowed.some(name => has(body, name))) {
    return bad(`Minimal satu field harus diisi: ${allowed.join(", ")}.`);
  }
  return ok(true);
}

/**
 * `max` is optional and, when omitted, means the contract sets no upper bound. Fields
 * governed by an agreed limit always pass one; see `limits.ts`.
 */
export type StringRule = { min: number; max?: number };

function checkString(value: unknown, name: string, rule: StringRule): Parsed<string> {
  if (typeof value !== "string") return bad(`Field "${name}" harus berupa teks.`);
  const trimmed = value.trim();
  if (trimmed.length < rule.min) {
    return bad(`Field "${name}" minimal ${rule.min} karakter.`);
  }
  if (rule.max !== undefined && trimmed.length > rule.max) {
    return bad(`Field "${name}" maksimal ${rule.max} karakter.`);
  }
  return ok(trimmed);
}

export function requireString(
  body: Record<string, unknown>,
  name: string,
  rule: StringRule,
): Parsed<string> {
  if (!has(body, name)) return bad(`Field "${name}" wajib diisi.`);
  return checkString(body[name], name, rule);
}

export function optionalString(
  body: Record<string, unknown>,
  name: string,
  rule: StringRule,
): Parsed<string | undefined> {
  if (!has(body, name)) return ok(undefined);
  return checkString(body[name], name, rule);
}

/** For nullable columns such as `addressNote`: an explicit null clears the value. */
export function optionalNullableString(
  body: Record<string, unknown>,
  name: string,
  rule: StringRule,
): Parsed<string | null | undefined> {
  if (!has(body, name)) return ok(undefined);
  const value = body[name];
  if (value === null) return ok(null);
  return checkString(value, name, rule);
}

export function requireBoolean(body: Record<string, unknown>, name: string): Parsed<boolean> {
  if (!has(body, name)) return bad(`Field "${name}" wajib diisi.`);
  const value = body[name];
  if (typeof value !== "boolean") return bad(`Field "${name}" harus berupa boolean.`);
  return ok(value);
}

export function optionalBoolean(
  body: Record<string, unknown>,
  name: string,
): Parsed<boolean | undefined> {
  if (!has(body, name)) return ok(undefined);
  const value = body[name];
  if (typeof value !== "boolean") return bad(`Field "${name}" harus berupa boolean.`);
  return ok(value);
}

export type NumberRule = { min: number; max: number; decimals: number };

/**
 * Rejects values the database column cannot store exactly. `Decimal(10,7)` would
 * otherwise round silently, so more than seven decimal places is a validation error.
 */
export function requireNumber(
  body: Record<string, unknown>,
  name: string,
  rule: NumberRule,
): Parsed<number> {
  if (!has(body, name)) return bad(`Field "${name}" wajib diisi.`);
  const value = body[name];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return bad(`Field "${name}" harus berupa angka.`);
  }
  if (value < rule.min || value > rule.max) {
    return bad(`Field "${name}" harus bernilai antara ${rule.min} dan ${rule.max}.`);
  }
  if (Number(value.toFixed(rule.decimals)) !== value) {
    return bad(`Field "${name}" maksimal ${rule.decimals} angka di belakang koma.`);
  }
  return ok(value);
}

/** Prisma `Int` columns are 32-bit signed, so anything above that cannot be stored. */
export const INT4_MAX = 2_147_483_647;

export function requireInteger(
  body: Record<string, unknown>,
  name: string,
  rule: { min: number; max: number },
): Parsed<number> {
  if (!has(body, name)) return bad(`Field "${name}" wajib diisi.`);
  const value = body[name];
  if (typeof value !== "number" || !Number.isInteger(value)) {
    return bad(`Field "${name}" harus berupa bilangan bulat.`);
  }
  if (value < rule.min || value > rule.max) {
    return bad(`Field "${name}" harus bernilai antara ${rule.min} dan ${rule.max}.`);
  }
  return ok(value);
}

export function optionalInteger(
  body: Record<string, unknown>,
  name: string,
  rule: { min: number; max: number },
): Parsed<number | undefined> {
  if (!has(body, name)) return ok(undefined);
  return requireInteger(body, name, rule);
}

export function requireEnum<T extends string>(
  body: Record<string, unknown>,
  name: string,
  allowed: readonly T[],
): Parsed<T> {
  if (!has(body, name)) return bad(`Field "${name}" wajib diisi.`);
  return checkEnum(body[name], name, allowed);
}

export function optionalEnum<T extends string>(
  body: Record<string, unknown>,
  name: string,
  allowed: readonly T[],
): Parsed<T | undefined> {
  if (!has(body, name)) return ok(undefined);
  return checkEnum(body[name], name, allowed);
}

function checkEnum<T extends string>(value: unknown, name: string, allowed: readonly T[]): Parsed<T> {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    return bad(`Field "${name}" harus salah satu dari: ${allowed.join(", ")}.`);
  }
  return ok(value as T);
}

/**
 * `format: date` fields. Rejects impossible calendar dates such as 2026-02-30 instead of
 * letting them roll over to the next month.
 */
export function requireDateOnly(body: Record<string, unknown>, name: string): Parsed<Date> {
  if (!has(body, name)) return bad(`Field "${name}" wajib diisi.`);
  const value = body[name];
  if (typeof value !== "string") return bad(`Field "${name}" harus berupa teks tanggal.`);
  const parsed = parseDateOnly(value, name);
  if (!parsed.ok) return bad(parsed.message);
  if (!parsed.value) return bad(`Field "${name}" wajib diisi.`);
  return ok(parsed.value);
}

export function optionalDateOnly(
  body: Record<string, unknown>,
  name: string,
): Parsed<Date | undefined> {
  if (!has(body, name)) return ok(undefined);
  const value = body[name];
  if (typeof value !== "string") return bad(`Field "${name}" harus berupa teks tanggal.`);
  return parseDateOnly(value, name);
}

/** `format: date-time` fields. */
export function requireDateTime(body: Record<string, unknown>, name: string): Parsed<Date> {
  if (!has(body, name)) return bad(`Field "${name}" wajib diisi.`);
  const value = body[name];
  if (typeof value !== "string") return bad(`Field "${name}" harus berupa teks tanggal-waktu.`);
  const parsed = parseDateTime(value, name);
  if (!parsed.ok) return bad(parsed.message);
  if (!parsed.value) return bad(`Field "${name}" wajib diisi.`);
  return ok(parsed.value);
}
