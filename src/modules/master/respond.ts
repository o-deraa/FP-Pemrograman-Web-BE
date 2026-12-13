import type { Response } from "express";
import { ERROR_CODES } from "../../constants/domain";
import { classifyFailure, isMissingRecord, MasterConflict, MasterNotFound, MasterValidation, uniqueViolationTarget } from "./errors";

export const fail = (res: Response, status: number, code: string, message: string) =>
  res.status(status).json({ error: { code, message } });

export const invalidQuery = (res: Response, message: string) =>
  fail(res, 400, ERROR_CODES.VALIDATION, message);

export const notFound = (res: Response, message: string) =>
  fail(res, 404, ERROR_CODES.NOT_FOUND, message);

export const storeFailure = (res: Response, message: string) =>
  fail(res, 503, "DATABASE_UNAVAILABLE", message);

/**
 * Fixed wording, never derived from the exception: stack traces, SQL, connection
 * strings and driver metadata must not reach the client.
 */
export const internalFailure = (res: Response) =>
  fail(res, 500, ERROR_CODES.INTERNAL, "Terjadi kesalahan internal pada server.");

/**
 * Turns a caught read failure into the correct response. Identified connectivity and
 * availability problems become 503 with the caller's user-facing message; anything
 * unrecognised becomes a generic 500 so real bugs stay visible instead of being
 * disguised as a database outage.
 */
export function readFailure(res: Response, cause: unknown, unavailableMessage: string): void {
  if (classifyFailure(cause) === "DATABASE_UNAVAILABLE") {
    storeFailure(res, unavailableMessage);
    return;
  }
  internalFailure(res);
}

/**
 * Maps a caught write failure to its response.
 *
 * Domain errors raised by the store decide 404 and 409 without touching driver
 * internals. A Prisma unique violation is 409 naming the field; a missing row is 404.
 * Anything else falls back to the connectivity/internal split, so an unrecognised
 * failure is never reported as a business conflict.
 */
export function writeFailure(res: Response, cause: unknown, unavailableMessage: string): void {
  if (cause instanceof MasterNotFound) {
    notFound(res, cause.message);
    return;
  }
  if (cause instanceof MasterValidation) {
    invalidBody(res, cause.message);
    return;
  }
  if (cause instanceof MasterConflict) {
    fail(res, 409, cause.code, cause.message);
    return;
  }
  if (classifyFailure(cause) === "DATABASE_UNAVAILABLE") {
    storeFailure(res, unavailableMessage);
    return;
  }
  const unique = uniqueViolationTarget(cause);
  if (unique) {
    fail(res, 409, ERROR_CODES.CONFLICT, `Nilai sudah digunakan pada field: ${unique}.`);
    return;
  }
  if (isMissingRecord(cause)) {
    notFound(res, "Data tidak ditemukan.");
    return;
  }
  internalFailure(res);
}

/** 422 for a body that failed field validation, matching the contract's Validation error. */
export const invalidBody = (res: Response, message: string) =>
  fail(res, 422, ERROR_CODES.VALIDATION, message);

export const unauthenticated = (res: Response) =>
  fail(res, 401, ERROR_CODES.UNAUTHENTICATED, "Sesi tidak valid.");

/** 429 with Retry-After, matching the auth module's rate-limit response convention. */
export const limited = (res: Response, bucket: { expiresAt: Date }, now: Date) => {
  res.setHeader("Retry-After", String(Math.max(1, Math.ceil((bucket.expiresAt.getTime() - now.getTime()) / 1000))));
  return fail(res, 429, ERROR_CODES.RATE_LIMITED, "Terlalu banyak permintaan. Coba lagi nanti.");
};

export const ok = <T>(res: Response, data: T) => res.json({ data });

export const okPaged = <T>(res: Response, data: T[], page: number, limit: number, total: number) =>
  res.json({
    data,
    meta: { pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } },
  });
