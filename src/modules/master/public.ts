import { formatDateOnly } from "./dates";
import type {
  AttendantDetailRecord,
  AttendantSummaryRecord,
  CardStatus,
  LocationRecord,
  LocationStatus,
  LocationSummaryRecord,
} from "./store";

/**
 * Public DTOs. Each builder lists every field explicitly so a future column cannot
 * leak into an anonymous response by accident: no phone numbers, emails, addresses,
 * identity documents, full placement history, or internal flags.
 */
export type PublicLocationView = {
  id: string;
  code: string;
  name: string;
  status: LocationStatus;
  /** Canonical point of the registered location; already public via the report map. */
  latitude: number;
  longitude: number;
};

export type PublicLocationSummaryView = {
  id: string;
  name: string;
  status: LocationStatus;
};

export type PublicAttendantView = {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  sourceType: string;
  /** Newest KTA status, as shown by the public verification chip. */
  cardStatus: CardStatus | null;
  /** Full number: the agreed public verification contract requires it unmasked. */
  ktaNumber: string | null;
  validFrom: string | null;
  validUntil: string | null;
  currentLocations: PublicLocationSummaryView[];
};

/** A location is publicly visible only when it is publishable and explicitly published. */
export function isLocationPublic(location: { status: LocationStatus; isPublic: boolean }): boolean {
  return location.status === "RESMI_AKTIF" && location.isPublic;
}

export function toPublicLocationView(location: LocationRecord): PublicLocationView {
  return {
    id: location.id,
    code: location.code,
    name: location.name,
    status: location.status,
    latitude: location.latitude,
    longitude: location.longitude,
  };
}

function toPublicLocationSummary(location: LocationSummaryRecord): PublicLocationSummaryView {
  return { id: location.id, name: location.name, status: location.status };
}

/** Only active, published locations are named publicly; everything else is dropped. */
function publicLocations(locations: readonly LocationSummaryRecord[]): PublicLocationSummaryView[] {
  return locations.filter(isLocationPublic).map(toPublicLocationSummary);
}

export function toPublicAttendantView(row: AttendantSummaryRecord | AttendantDetailRecord): PublicAttendantView {
  const detail = "cards" in row;
  const card = detail ? row.cards[0] ?? null : null;
  const ktaNumber = detail ? card?.cardNumber ?? null : row.ktaNumber;
  const validFrom = detail ? card?.validFrom ?? null : row.validFrom;
  const validUntil = detail ? card?.validUntil ?? null : row.validUntil;
  const cardStatus = detail ? card?.status ?? null : row.cardStatus;
  const locations = detail ? row.assignments.map((a) => a.location) : row.currentLocations;

  return {
    id: row.id,
    code: row.code,
    name: row.name,
    isActive: row.isActive,
    sourceType: row.sourceType,
    cardStatus,
    ktaNumber,
    validFrom: validFrom ? formatDateOnly(validFrom) : null,
    validUntil: validUntil ? formatDateOnly(validUntil) : null,
    currentLocations: publicLocations(locations),
  };
}
