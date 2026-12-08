import type { Response } from "express";
import { ERROR_CODES } from "../../constants/domain";
import { classifyFailure, isMissingRecord, uniqueViolationTarget } from "../master/errors";

export class ReportNotFound extends Error {
  constructor(message = "Laporan tidak ditemukan.") {
    super(message);
    this.name = "ReportNotFound";
  }
}

export class ReportForbidden extends Error {
  constructor(message = "Akses ditolak.") {
    super(message);
    this.name = "ReportForbidden";
  }
}

export class ReportConflict extends Error {
  readonly code: string;

  constructor(message: string, code: string = ERROR_CODES.CONFLICT) {
    super(message);
    this.name = "ReportConflict";
    this.code = code;
  }
}

export class ReportValidation extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReportValidation";
  }
}

export class ReportPayloadTooLarge extends Error {
  constructor(message = "Ukuran berkas melebihi batas maksimal 10 MiB per foto atau 30 MiB total.") {
    super(message);
    this.name = "ReportPayloadTooLarge";
  }
}

export const fail = (res: Response, status: number, code: string, message: string) =>
  res.status(status).json({ error: { code, message } });

export const invalidQuery = (res: Response, message: string) =>
  fail(res, 400, ERROR_CODES.VALIDATION, message);

export const invalidBody = (res: Response, message: string) =>
  fail(res, 422, ERROR_CODES.VALIDATION, message);

export const unauthenticated = (res: Response) =>
  fail(res, 401, ERROR_CODES.UNAUTHENTICATED, "Sesi tidak valid.");

export const forbidden = (res: Response, message = "Akses ditolak.") =>
  fail(res, 403, ERROR_CODES.FORBIDDEN, message);

export const notFound = (res: Response, message = "Laporan tidak ditemukan.") =>
  fail(res, 404, ERROR_CODES.NOT_FOUND, message);

export const storeFailure = (res: Response, message = "Layanan basis data tidak tersedia.") =>
  fail(res, 503, "DATABASE_UNAVAILABLE", message);

export const internalFailure = (res: Response) =>
  fail(res, 500, ERROR_CODES.INTERNAL, "Terjadi kesalahan internal pada server.");

export function readFailure(res: Response, cause: unknown, unavailableMessage: string): void {
  if (classifyFailure(cause) === "DATABASE_UNAVAILABLE") {
    storeFailure(res, unavailableMessage);
    return;
  }
  internalFailure(res);
}

export function writeFailure(res: Response, cause: unknown, unavailableMessage: string): void {
  if (cause instanceof ReportNotFound) {
    notFound(res, cause.message);
    return;
  }
  if (cause instanceof ReportForbidden) {
    forbidden(res, cause.message);
    return;
  }
  if (cause instanceof ReportValidation) {
    invalidBody(res, cause.message);
    return;
  }
  if (cause instanceof ReportConflict) {
    fail(res, 409, cause.code, cause.message);
    return;
  }
  if (cause instanceof ReportPayloadTooLarge) {
    fail(res, 413, "PAYLOAD_TOO_LARGE", cause.message);
    return;
  }
  if (classifyFailure(cause) === "DATABASE_UNAVAILABLE") {
    storeFailure(res, unavailableMessage);
    return;
  }
  const unique = uniqueViolationTarget(cause);
  if (unique) {
    fail(res, 409, ERROR_CODES.CONFLICT, `Konflik data unik pada: ${unique}.`);
    return;
  }
  if (isMissingRecord(cause)) {
    notFound(res, "Data tidak ditemukan.");
    return;
  }
  internalFailure(res);
}