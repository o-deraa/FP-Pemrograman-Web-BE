/**
 * Store boundary for master data reads (P5B).
 *
 * Kept as an interface so route behaviour can be tested with a fake store,
 * mirroring the AuthStore pattern from P4. No method here writes data.
 */
export type LocationStatus = "RESMI_AKTIF" | "NONAKTIF" | "MENUNGGU_VERIFIKASI";
export type CardStatus = "AKTIF" | "DIBEKUKAN" | "DICABUT";

export type CategoryRecord = {
  id: string;
  name: string;
  isActive: boolean;
};

export type LocationRecord = {
  id: string;
  code: string;
  name: string;
  status: LocationStatus;
  sourceType: string;
  latitude: number;
  longitude: number;
  addressNote: string | null;
};

export type LocationSummaryRecord = {
  id: string;
  name: string;
  status: LocationStatus;
};

export type AttendantCardRecord = {
  cardNumber: string;
  status: CardStatus;
  validFrom: Date;
  validUntil: Date;
};

export type AttendantAssignmentRecord = {
  id: string;
  startAt: Date;
  endAt: Date | null;
  location: LocationSummaryRecord;
};

export type AttendantSummaryRecord = {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  sourceType: string;
  cardStatus: CardStatus | null;
  currentLocations: LocationSummaryRecord[];
};

export type AttendantDetailRecord = {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  sourceType: string;
  /** Newest first by validUntil, matching the list endpoint's cardStatus choice. */
  cards: AttendantCardRecord[];
  /** Newest first by startAt. Every placement is returned so verification can evaluate any instant. */
  assignments: AttendantAssignmentRecord[];
};

export type TeamRecord = {
  id: string;
  name: string;
  isActive: boolean;
  maxActiveAssignments: number;
};

export type LocationQuery = {
  search: string;
  status: LocationStatus | undefined;
  page: number;
  limit: number;
};

export type AttendantQuery = {
  code: string;
  name: string;
  locationId: string | undefined;
  page: number;
  limit: number;
  at: Date;
};

export type Page<T> = { rows: T[]; total: number };

export interface MasterStore {
  listCategories(): Promise<CategoryRecord[]>;
  listLocations(query: LocationQuery): Promise<Page<LocationRecord>>;
  findLocation(id: string): Promise<LocationRecord | null>;
  listAttendants(query: AttendantQuery): Promise<Page<AttendantSummaryRecord>>;
  findAttendant(id: string): Promise<AttendantDetailRecord | null>;
  listTeams(): Promise<TeamRecord[]>;
}
