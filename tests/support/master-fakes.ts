import type { MasterWriteStore } from "../../src/modules/master/store";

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
};
