import type { Response } from "express";
import { ERROR_CODES } from "../../constants/domain";
import { classifyFailure } from "./errors";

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

export const ok = <T>(res: Response, data: T) => res.json({ data });

export const okPaged = <T>(res: Response, data: T[], page: number, limit: number, total: number) =>
  res.json({
    data,
    meta: { pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } },
  });
