import type { CardRecord } from "./store";

/**
 * Formats a calendar-date value as the OpenAPI `format: date` string `YYYY-MM-DD`.
 *
 * Card validity is stored in `@db.Date` columns and Prisma returns them as a Date at
 * UTC midnight. The wire value must be derived from the UTC calendar day: using local
 * getters would shift the date for any server whose timezone is not UTC.
 */
export function formatDateOnly(value: Date): string {
  const year = String(value.getUTCFullYear()).padStart(4, "0");
  const month = String(value.getUTCMonth() + 1).padStart(2, "0");
  const day = String(value.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** ADMIN card DTO: full number, date-only validity. */
export function adminCardResponse(card: CardRecord) {
  return {
    id: card.id,
    cardNumber: card.cardNumber,
    status: card.status,
    validFrom: formatDateOnly(card.validFrom),
    validUntil: formatDateOnly(card.validUntil),
  };
}
