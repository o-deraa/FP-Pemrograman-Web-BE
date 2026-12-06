import type { MasterReadStore, MasterWriteStore } from "../../src/modules/master/store";

type HistoryReads = Pick<MasterReadStore, "listCards" | "listPlacements">;

/**
 * History read methods for endpoints a fake does not exercise. They throw so an
 * unexpected call fails visibly instead of silently returning an empty list.
 */
export const notImplementedHistory: HistoryReads = {
  async listCards() { throw new Error("listCards is not supported by this fake"); },
  async listPlacements() { throw new Error("listPlacements is not supported by this fake"); },
};

/**
 * Write methods that refuse to run.
 *
 * Read-only test fakes spread this in so they satisfy `MasterStore` without pretending
 * to support mutations. Any accidental write in a read test fails loudly instead of
 * silently succeeding.
 */
export const notImplementedWrites: MasterWriteStore = {
  async createCategory() { throw new Error("createCategory is not supported by this fake"); },
  async updateCategory() { throw new Error("updateCategory is not supported by this fake"); },
  async createLocation() { throw new Error("createLocation is not supported by this fake"); },
  async updateLocation() { throw new Error("updateLocation is not supported by this fake"); },
  async createAttendant() { throw new Error("createAttendant is not supported by this fake"); },
  async updateAttendant() { throw new Error("updateAttendant is not supported by this fake"); },
  async createTeam() { throw new Error("createTeam is not supported by this fake"); },
  async updateTeam() { throw new Error("updateTeam is not supported by this fake"); },
  async createCard() { throw new Error("createCard is not supported by this fake"); },
  async updateCard() { throw new Error("updateCard is not supported by this fake"); },
  async createPlacement() { throw new Error("createPlacement is not supported by this fake"); },
  async endPlacement() { throw new Error("endPlacement is not supported by this fake"); },
};
