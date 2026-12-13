-- Fail-closed publication flag for report categories.
-- QA and test categories exist in the shared dev database and used to appear in the
-- public category filter. Every existing row starts hidden; the demo seed publishes
-- the five real categories, and nothing publishes the QA fixtures.
ALTER TABLE "ReportCategory" ADD COLUMN "isPublic" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "ReportCategory_isPublic_idx" ON "ReportCategory"("isPublic");
