import type { Response } from "express";

/**
 * The authenticated actor, taken only from what `requireSession` + `requireRole` stored
 * on the response after verifying the session.
 *
 * Nothing here reads the request body or headers: a client cannot claim to be someone
 * else, because `actorId` and `role` in a JSON body are rejected as unknown fields.
 */
export function actorIdOf(res: Response): string | null {
  const user = res.locals.authUser as { id?: unknown } | undefined;
  return typeof user?.id === "string" && user.id.length > 0 ? user.id : null;
}
