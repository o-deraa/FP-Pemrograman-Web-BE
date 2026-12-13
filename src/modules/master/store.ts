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
  /** Explicit publication flag; anonymous callers only see published categories. */
  isPublic: boolean;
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
  /** Explicit publication flag; public endpoints only serve `isPublic === true`. */
  isPublic: boolean;
};

export type LocationSummaryRecord = {
  id: string;
  name: string;
  status: LocationStatus;
  isPublic: boolean;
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
  isPublic: boolean;
  cardStatus: CardStatus | null;
  /** Newest card, matching `cardStatus`. Public KTA verification needs the full number and validity dates. */
  ktaNumber: string | null;
  validFrom: Date | null;
  validUntil: Date | null;
  currentLocations: LocationSummaryRecord[];
};

export type AttendantDetailRecord = {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  sourceType: string;
  isPublic: boolean;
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
  /** Number of report-team assignments currently in status AKTIF. */
  activeAssignmentCount: number;
};

/** Administrative card view: the full number is visible to ADMIN only. */
export type CardRecord = {
  id: string;
  cardNumber: string;
  status: CardStatus;
  validFrom: Date;
  validUntil: Date;
};

export type PlacementRecord = {
  id: string;
  attendantId: string;
  locationId: string;
  startAt: Date;
  endAt: Date | null;
};

export type LocationQuery = {
  search: string;
  status: LocationStatus | undefined;
  page: number;
  limit: number;
  /** True for anonymous callers: only active, explicitly published locations. */
  publicOnly: boolean;
};

export type AttendantQuery = {
  code: string;
  name: string;
  /** Substring match on the KTA number of any card owned by the attendant. */
  kta: string;
  /** Substring match on the name of a location the attendant is placed at. */
  location: string;
  locationId: string | undefined;
  page: number;
  limit: number;
  at: Date;
  /** True for anonymous callers: only published attendants and published locations. */
  publicOnly: boolean;
};

export type Page<T> = { rows: T[]; total: number };

/** Shape returned by the attendant detail endpoint and by attendant mutations. */
export type AttendantPublicRecord = {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  sourceType: string;
  isPublic: boolean;
  cardStatus: CardStatus | null;
  currentLocations: LocationSummaryRecord[];
};

// ------------------------------------------------------------ mutation inputs

export type CategoryCreateInput = { name: string };
export type CategoryUpdateInput = { name?: string; isActive?: boolean; isPublic?: boolean };

export type LocationCreateInput = {
  code: string;
  name: string;
  latitude: number;
  longitude: number;
  status: LocationStatus;
};
/** `code`, `latitude`, and `longitude` are immutable per the P2 contract. */
export type LocationUpdateInput = {
  name?: string;
  status?: LocationStatus;
  addressNote?: string | null;
  isPublic?: boolean;
};

export type AttendantCreateInput = { code: string; name: string };
export type AttendantUpdateInput = { name?: string; isActive?: boolean; isPublic?: boolean };

export type TeamCreateInput = { name: string; maxActiveAssignments: number };
export type TeamUpdateInput = {
  name?: string;
  isActive?: boolean;
  maxActiveAssignments?: number;
};

export type CardCreateInput = {
  cardNumber: string;
  validFrom: Date;
  validUntil: Date;
  status: CardStatus;
};
/** `cardNumber` and `validFrom` are immutable: the contract only allows status and validUntil. */
export type CardUpdateInput = { status?: CardStatus; validUntil?: Date };

export type PlacementCreateInput = { locationId: string; startAt: Date };
export type PlacementEndInput = { endAt: Date };

export interface MasterReadStore {
  listCategories(query?: { publicOnly?: boolean }): Promise<CategoryRecord[]>;
  listLocations(query: LocationQuery): Promise<Page<LocationRecord>>;
  findLocation(id: string): Promise<LocationRecord | null>;
  listAttendants(query: AttendantQuery): Promise<Page<AttendantSummaryRecord>>;
  findAttendant(id: string): Promise<AttendantDetailRecord | null>;
  /** Public code lookup for the `/juru-parkir/:code` route. */
  findAttendantByCode(code: string): Promise<AttendantDetailRecord | null>;
  listTeams(): Promise<TeamRecord[]>;
  /** Full card history for one attendant, newest validUntil first. Null when the attendant does not exist. */
  listCards(attendantId: string): Promise<CardRecord[] | null>;
  /** Full placement history for one attendant, newest startAt first. Null when the attendant does not exist. */
  listPlacements(attendantId: string): Promise<PlacementRecord[] | null>;
}

export interface MasterWriteStore {
  /**
   * Mutations. Each implementation must commit the entity change and exactly one
   * AuditLog row in the same transaction, and must throw MasterNotFound or
   * MasterConflict rather than returning a sentinel value.
   */
  createCategory(input: CategoryCreateInput, actorId: string): Promise<CategoryRecord>;
  updateCategory(id: string, input: CategoryUpdateInput, actorId: string): Promise<CategoryRecord>;
  createLocation(input: LocationCreateInput, actorId: string): Promise<LocationRecord>;
  updateLocation(id: string, input: LocationUpdateInput, actorId: string): Promise<LocationRecord>;
  createAttendant(input: AttendantCreateInput, actorId: string): Promise<AttendantPublicRecord>;
  updateAttendant(id: string, input: AttendantUpdateInput, actorId: string): Promise<AttendantPublicRecord>;
  createTeam(input: TeamCreateInput, actorId: string): Promise<TeamRecord>;
  updateTeam(id: string, input: TeamUpdateInput, actorId: string): Promise<TeamRecord>;

  /** Creates a KTA for the attendant. Throws MasterNotFound or MasterConflict (duplicate number). */
  createCard(attendantId: string, input: CardCreateInput, actorId: string): Promise<CardRecord>;
  /** Updates status and/or validUntil. Throws MasterConflict for an illegal status transition. */
  updateCard(attendantId: string, cardId: string, input: CardUpdateInput, actorId: string): Promise<CardRecord>;

  /** Creates a placement. Throws MasterConflict when the profile/location is ineligible or the interval overlaps. */
  createPlacement(attendantId: string, input: PlacementCreateInput, actorId: string): Promise<PlacementRecord>;
  /**
   * Ends a placement. Idempotent: when `endAt` is already set the stored record is returned
   * unchanged and no audit row is written.
   */
  endPlacement(attendantId: string, placementId: string, input: PlacementEndInput, actorId: string): Promise<PlacementRecord>;
}

export interface MasterStore extends MasterReadStore, MasterWriteStore {}
