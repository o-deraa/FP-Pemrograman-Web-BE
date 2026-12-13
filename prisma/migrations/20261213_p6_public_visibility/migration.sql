-- Fail-closed publication flags for entities that had no visibility mechanism.
-- Every existing row starts hidden; the demo seed explicitly publishes the
-- fixtures that are meant to appear on the public site, and QA fixtures stay
-- hidden because nothing publishes them.
ALTER TABLE "ParkingLocation" ADD COLUMN "isPublic" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ParkingAttendant" ADD COLUMN "isPublic" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "ParkingLocation_isPublic_idx" ON "ParkingLocation"("isPublic");
CREATE INDEX "ParkingAttendant_isPublic_idx" ON "ParkingAttendant"("isPublic");
