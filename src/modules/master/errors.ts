/**
 * Classifies a read failure as a database availability problem or as an unexpected
 * internal error.
 *
 * Only failure modes that are positively identified as connectivity or availability
 * problems are treated as 503. Everything else is 500, so a programming error is
 * never silently reported to clients as "the database is down".
 *
 * Detection is structural (error code, Prisma error name, driver-adapter cause kind,
 * PostgreSQL SQLSTATE) rather than message matching, because messages are localised
 * and change between driver versions. The shapes below were confirmed against real
 * Prisma 7 + @prisma/adapter-pg failures.
 */

export type FailureKind = "DATABASE_UNAVAILABLE" | "INTERNAL";

/** Prisma request errors that mean "cannot reach / cannot use the database". */
const PRISMA_CONNECTIVITY_CODES = new Set([
  "P1000", // authentication failed
  "P1001", // cannot reach database server
  "P1002", // database server timed out
  "P1008", // operation timed out
  "P1010", // user access denied
  "P1017", // server closed the connection
  "P2024", // timed out fetching a connection from the pool
]);

/** Driver-adapter cause kinds that indicate connectivity or availability. */
const ADAPTER_CONNECTIVITY_KINDS = new Set([
  "DatabaseNotReachable",
  "DatabaseConnectionError",
  "DatabaseTimeout",
  "DatabaseClosedError",
]);

/** Node/OS level network errors raised by the pg socket. */
const SYSTEM_CONNECTIVITY_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ECONNABORTED",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENETDOWN",
  "EHOSTDOWN",
  "EPIPE",
]);

/**
 * PostgreSQL SQLSTATE classes that mean the server is unreachable or shutting down.
 * Class 08 is "connection exception"; 57P01-57P03 are shutdown states; 53300 is
 * "too many connections".
 */
const SQLSTATE_CONNECTIVITY = /^(08[0-9A-Z]{3}|57P0[123]|53300)$/;

const MAX_DEPTH = 6;

function connectivityInCause(cause: unknown, depth: number): boolean {
  if (!cause || typeof cause !== "object" || depth > MAX_DEPTH) return false;
  const record = cause as Record<string, unknown>;

  if (record.name === "PrismaClientInitializationError") return true;

  const code = typeof record.code === "string" ? record.code : undefined;
  if (code && PRISMA_CONNECTIVITY_CODES.has(code)) return true;
  if (code && SYSTEM_CONNECTIVITY_CODES.has(code)) return true;
  if (code && SQLSTATE_CONNECTIVITY.test(code)) return true;

  const meta = record.meta;
  if (meta && typeof meta === "object") {
    const adapter = (meta as Record<string, unknown>).driverAdapterError;
    if (adapter && typeof adapter === "object") {
      const adapterCause = (adapter as Record<string, unknown>).cause;
      if (adapterCause && typeof adapterCause === "object") {
        const kind = (adapterCause as Record<string, unknown>).kind;
        if (typeof kind === "string" && ADAPTER_CONNECTIVITY_KINDS.has(kind)) return true;
      }
    }
  }

  return connectivityInCause(record.cause, depth + 1);
}

export function classifyFailure(cause: unknown): FailureKind {
  return connectivityInCause(cause, 0) ? "DATABASE_UNAVAILABLE" : "INTERNAL";
}

export const isDatabaseUnavailable = (cause: unknown): boolean =>
  classifyFailure(cause) === "DATABASE_UNAVAILABLE";
