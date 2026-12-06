/**
 * Administrative verification of a parking attendant against the SIMULASI dataset.
 *
 * Pure decision logic: no Express, no Prisma, no I/O, so the whole matrix can be
 * tested without a database.
 *
 * A result describes what the reference data records at the requested instant.
 * It never asserts that a person is acting unlawfully. Absence from the dataset
 * is reported as DATA_TIDAK_MEMADAI or TIDAK_DITEMUKAN, not as an offence.
 */
import type {
  AttendantAssignmentRecord,
  AttendantCardRecord,
  AttendantDetailRecord,
  LocationStatus,
} from "./store";

export type VerificationResult =
  | "COCOK"
  | "TERDAFTAR_LOKASI_LAIN"
  | "KTA_TIDAK_AKTIF"
  | "LOKASI_TIDAK_AKTIF"
  | "LOKASI_BELUM_DIPILIH"
  | "DATA_TIDAK_MEMADAI"
  | "TIDAK_DITEMUKAN";

export type PublicCard = {
  cardNumberMasked: string;
  status: AttendantCardRecord["status"];
  validFrom: Date;
  validUntil: Date;
};

export type PublicPlacement = {
  id: string;
  locationId: string;
  locationName: string;
  startAt: Date;
  endAt: Date | null;
};

export type VerificationOutcome = {
  result: VerificationResult;
  note: string;
  card: PublicCard | null;
  placement: PublicPlacement | null;
};

export const SIMULATION_NOTE =
  "Hasil ini hanya membandingkan data referensi SIMULASI dan bukan penilaian status hukum seseorang.";

/**
 * Masks a card number for public responses: the last four characters stay visible,
 * everything before them is replaced. Numbers of four characters or fewer are fully masked.
 */
export function maskCardNumber(value: string): string {
  const compact = value.trim();
  if (compact.length <= 4) return "****";
  return `****${compact.slice(-4)}`;
}

/**
 * `validFrom`/`validUntil` are date-only columns (`@db.Date`), so validity is a
 * calendar-date question: a card is valid from the start of validFrom through the
 * end of validUntil, inclusive on both ends. Comparing raw timestamps instead would
 * expire a card at midnight of its own last valid day.
 */
const utcDay = (value: Date) =>
  Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate());

export function cardActiveAt(card: AttendantCardRecord, at: Date): boolean {
  if (card.status !== "AKTIF") return false;
  const day = utcDay(at);
  return utcDay(card.validFrom) <= day && day <= utcDay(card.validUntil);
}

/** A placement covers `at` on a half-open interval: startAt <= at < endAt, with endAt null meaning open-ended. */
export function placementActiveAt(placement: AttendantAssignmentRecord, at: Date): boolean {
  if (placement.startAt > at) return false;
  return placement.endAt === null || placement.endAt > at;
}

const publicCard = (card: AttendantCardRecord): PublicCard => ({
  cardNumberMasked: maskCardNumber(card.cardNumber),
  status: card.status,
  validFrom: card.validFrom,
  validUntil: card.validUntil,
});

const publicPlacement = (placement: AttendantAssignmentRecord): PublicPlacement => ({
  id: placement.id,
  locationId: placement.location.id,
  locationName: placement.location.name,
  startAt: placement.startAt,
  endAt: placement.endAt,
});

export type VerificationInput = {
  attendant: AttendantDetailRecord | null;
  /** Resolved location when `locationId` was supplied; null when the caller supplied none. */
  location: { id: string; name: string; status: LocationStatus } | null;
  locationRequested: boolean;
  at: Date;
};

/**
 * DECISION TABLE - evaluated top to bottom, first match wins, exactly one result per request.
 *
 * | # | Condition                                                       | Result                  |
 * |---|-----------------------------------------------------------------|-------------------------|
 * | 1 | No attendant row for the given id                               | TIDAK_DITEMUKAN         |
 * | 2 | Attendant profile isActive = false (D4)                          | DATA_TIDAK_MEMADAI      |
 * | 3 | Attendant has no KTA row at all (D2)                             | DATA_TIDAK_MEMADAI      |
 * | 4 | No KTA is AKTIF and covering `at` (status/dates)                 | KTA_TIDAK_AKTIF         |
 * | 5 | No locationId supplied                                           | LOKASI_BELUM_DIPILIH    |
 * | 6 | Location status is not RESMI_AKTIF                               | LOKASI_TIDAK_AKTIF      |
 * | 7 | A placement covers `at` at the requested location                | COCOK                   |
 * | 8 | A placement covers `at` at a different location                  | TERDAFTAR_LOKASI_LAIN   |
 * | 9 | No placement covers `at` anywhere                                | DATA_TIDAK_MEMADAI      |
 *
 * Identity and card validity are decided before location questions so that a
 * request never reports a location mismatch for a card that is already invalid.
 * An unknown `locationId` never reaches this function: the route answers 404 (D3).
 */
export function verifyAttendant({ attendant, location, locationRequested, at }: VerificationInput): VerificationOutcome {
  if (!attendant) {
    return {
      result: "TIDAK_DITEMUKAN",
      note: "Data jukir tidak ditemukan pada data referensi SIMULASI.",
      card: null,
      placement: null,
    };
  }

  const newestCard = attendant.cards[0] ?? null;

  if (!attendant.isActive) {
    return {
      result: "DATA_TIDAK_MEMADAI",
      note: "Profil jukir tidak aktif pada data SIMULASI, sehingga verifikasi tidak dapat dilakukan. Ini bukan penilaian status KTA.",
      card: newestCard ? publicCard(newestCard) : null,
      placement: null,
    };
  }

  if (attendant.cards.length === 0) {
    return {
      result: "DATA_TIDAK_MEMADAI",
      note: "Jukir terdaftar pada data SIMULASI tetapi belum memiliki catatan KTA.",
      card: null,
      placement: null,
    };
  }

  const validCard = attendant.cards.find(card => cardActiveAt(card, at)) ?? null;
  if (!validCard) {
    return {
      result: "KTA_TIDAK_AKTIF",
      note: "Tidak ada KTA aktif yang berlaku pada waktu pemeriksaan menurut data SIMULASI.",
      card: newestCard ? publicCard(newestCard) : null,
      placement: null,
    };
  }

  if (!locationRequested || !location) {
    return {
      result: "LOKASI_BELUM_DIPILIH",
      note: "Lokasi belum dipilih, sehingga kecocokan lokasi tidak dapat dinilai.",
      card: publicCard(validCard),
      placement: null,
    };
  }

  if (location.status !== "RESMI_AKTIF") {
    return {
      result: "LOKASI_TIDAK_AKTIF",
      note: "Lokasi yang diperiksa tidak berstatus RESMI_AKTIF pada data SIMULASI.",
      card: publicCard(validCard),
      placement: null,
    };
  }

  const placementsAt = attendant.assignments.filter(placement => placementActiveAt(placement, at));
  const match = placementsAt.find(placement => placement.location.id === location.id) ?? null;
  if (match) {
    return {
      result: "COCOK",
      note: "KTA aktif dan jukir tercatat ditempatkan pada lokasi ini pada waktu pemeriksaan.",
      card: publicCard(validCard),
      placement: publicPlacement(match),
    };
  }

  const elsewhere = placementsAt[0] ?? null;
  if (elsewhere) {
    return {
      result: "TERDAFTAR_LOKASI_LAIN",
      note: "KTA aktif, tetapi data SIMULASI mencatat penempatan pada lokasi lain pada waktu pemeriksaan.",
      card: publicCard(validCard),
      placement: publicPlacement(elsewhere),
    };
  }

  return {
    result: "DATA_TIDAK_MEMADAI",
    note: "KTA aktif, tetapi tidak ada catatan penempatan yang berlaku pada waktu pemeriksaan.",
    card: publicCard(validCard),
    placement: null,
  };
}
