-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('MASYARAKAT', 'ADMIN');

-- CreateEnum
CREATE TYPE "ReportStatus" AS ENUM ('DIAJUKAN', 'DITINJAU', 'TERVERIFIKASI', 'DITUGASKAN', 'DITINDAKLANJUTI', 'SELESAI', 'DITOLAK');

-- CreateEnum
CREATE TYPE "RejectionReason" AS ENUM ('DUPLIKAT', 'BUKTI_TIDAK_MEMADAI', 'BUKAN_PELANGGARAN', 'DI_LUAR_CAKUPAN', 'LAINNYA');

-- CreateEnum
CREATE TYPE "LocationStatus" AS ENUM ('RESMI_AKTIF', 'NONAKTIF', 'MENUNGGU_VERIFIKASI');

-- CreateEnum
CREATE TYPE "CardStatus" AS ENUM ('AKTIF', 'DIBEKUKAN', 'DICABUT');

-- CreateEnum
CREATE TYPE "AssignmentStatus" AS ENUM ('AKTIF', 'SELESAI', 'DIBATALKAN');

-- CreateEnum
CREATE TYPE "EvidenceKind" AS ENUM ('LAPORAN', 'TINDAK_LANJUT');

-- CreateEnum
CREATE TYPE "LocationSource" AS ENUM ('CAMERA_GPS', 'PHOTO_EXIF', 'DEVICE_GPS', 'MANUAL');

-- CreateEnum
CREATE TYPE "SourceType" AS ENUM ('SIMULASI');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'MASYARAKAT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportCategory" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ParkingLocation" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "addressNote" TEXT,
    "latitude" DECIMAL(10,7) NOT NULL,
    "longitude" DECIMAL(10,7) NOT NULL,
    "status" "LocationStatus" NOT NULL DEFAULT 'MENUNGGU_VERIFIKASI',
    "sourceType" "SourceType" NOT NULL DEFAULT 'SIMULASI',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ParkingLocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ParkingAttendant" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sourceType" "SourceType" NOT NULL DEFAULT 'SIMULASI',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ParkingAttendant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendantCard" (
    "id" TEXT NOT NULL,
    "attendantId" TEXT NOT NULL,
    "cardNumber" TEXT NOT NULL,
    "status" "CardStatus" NOT NULL DEFAULT 'AKTIF',
    "validFrom" DATE NOT NULL,
    "validUntil" DATE NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendantCard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendantAssignment" (
    "id" TEXT NOT NULL,
    "attendantId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendantAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Report" (
    "id" TEXT NOT NULL,
    "publicCode" TEXT NOT NULL,
    "reporterId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "parkingLocationId" TEXT,
    "attendantId" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "latitude" DECIMAL(10,7) NOT NULL,
    "longitude" DECIMAL(10,7) NOT NULL,
    "locationSource" "LocationSource" NOT NULL DEFAULT 'MANUAL',
    "locationNote" TEXT,
    "locationConfirmed" BOOLEAN NOT NULL DEFAULT false,
    "publishLocation" BOOLEAN NOT NULL DEFAULT false,
    "publicLocationApprovedAt" TIMESTAMP(3),
    "publicDescription" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "status" "ReportStatus" NOT NULL DEFAULT 'DIAJUKAN',
    "rejectionReason" "RejectionReason",
    "rejectionNote" TEXT,
    "duplicateOfReportId" TEXT,
    "recurrenceOfReportId" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Report_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportEvidence" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "kind" "EvidenceKind" NOT NULL DEFAULT 'LAPORAN',
    "storageKey" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Team" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "maxActiveAssignments" INTEGER NOT NULL DEFAULT 5,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Team_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportTeamAssignment" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "status" "AssignmentStatus" NOT NULL DEFAULT 'AKTIF',
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "note" TEXT,

    CONSTRAINT "ReportTeamAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportStatusLog" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "fromStatus" "ReportStatus",
    "toStatus" "ReportStatus" NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportStatusLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EnforcementAction" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "evidenceStorageKey" TEXT NOT NULL,
    "performedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EnforcementAction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "detailJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "ReportCategory_name_key" ON "ReportCategory"("name");

-- CreateIndex
CREATE UNIQUE INDEX "ParkingLocation_code_key" ON "ParkingLocation"("code");

-- CreateIndex
CREATE INDEX "ParkingLocation_status_idx" ON "ParkingLocation"("status");

-- CreateIndex
CREATE UNIQUE INDEX "ParkingAttendant_code_key" ON "ParkingAttendant"("code");

-- CreateIndex
CREATE INDEX "ParkingAttendant_name_idx" ON "ParkingAttendant"("name");

-- CreateIndex
CREATE UNIQUE INDEX "AttendantCard_cardNumber_key" ON "AttendantCard"("cardNumber");

-- CreateIndex
CREATE INDEX "AttendantCard_attendantId_status_idx" ON "AttendantCard"("attendantId", "status");

-- CreateIndex
CREATE INDEX "AttendantAssignment_attendantId_startAt_endAt_idx" ON "AttendantAssignment"("attendantId", "startAt", "endAt");

-- CreateIndex
CREATE INDEX "AttendantAssignment_locationId_startAt_endAt_idx" ON "AttendantAssignment"("locationId", "startAt", "endAt");

-- CreateIndex
CREATE UNIQUE INDEX "Report_publicCode_key" ON "Report"("publicCode");

-- CreateIndex
CREATE INDEX "Report_status_createdAt_idx" ON "Report"("status", "createdAt");

-- CreateIndex
CREATE INDEX "Report_categoryId_createdAt_idx" ON "Report"("categoryId", "createdAt");

-- CreateIndex
CREATE INDEX "Report_parkingLocationId_occurredAt_idx" ON "Report"("parkingLocationId", "occurredAt");

-- CreateIndex
CREATE INDEX "Report_reporterId_createdAt_idx" ON "Report"("reporterId", "createdAt");

-- CreateIndex
CREATE INDEX "Report_duplicateOfReportId_idx" ON "Report"("duplicateOfReportId");

-- CreateIndex
CREATE UNIQUE INDEX "ReportEvidence_storageKey_key" ON "ReportEvidence"("storageKey");

-- CreateIndex
CREATE INDEX "ReportEvidence_reportId_idx" ON "ReportEvidence"("reportId");

-- CreateIndex
CREATE UNIQUE INDEX "Team_name_key" ON "Team"("name");

-- CreateIndex
CREATE INDEX "ReportTeamAssignment_teamId_status_idx" ON "ReportTeamAssignment"("teamId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ReportTeamAssignment_reportId_teamId_key" ON "ReportTeamAssignment"("reportId", "teamId");

-- CreateIndex
CREATE INDEX "ReportStatusLog_reportId_createdAt_idx" ON "ReportStatusLog"("reportId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_entityType_entityId_idx" ON "AuditLog"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "AuditLog_actorId_createdAt_idx" ON "AuditLog"("actorId", "createdAt");

-- AddForeignKey
ALTER TABLE "AttendantCard" ADD CONSTRAINT "AttendantCard_attendantId_fkey" FOREIGN KEY ("attendantId") REFERENCES "ParkingAttendant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendantAssignment" ADD CONSTRAINT "AttendantAssignment_attendantId_fkey" FOREIGN KEY ("attendantId") REFERENCES "ParkingAttendant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendantAssignment" ADD CONSTRAINT "AttendantAssignment_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "ParkingLocation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "ReportCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_parkingLocationId_fkey" FOREIGN KEY ("parkingLocationId") REFERENCES "ParkingLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_attendantId_fkey" FOREIGN KEY ("attendantId") REFERENCES "ParkingAttendant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_duplicateOfReportId_fkey" FOREIGN KEY ("duplicateOfReportId") REFERENCES "Report"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_recurrenceOfReportId_fkey" FOREIGN KEY ("recurrenceOfReportId") REFERENCES "Report"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ReportEvidence" ADD CONSTRAINT "ReportEvidence_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "Report"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportTeamAssignment" ADD CONSTRAINT "ReportTeamAssignment_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "Report"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportTeamAssignment" ADD CONSTRAINT "ReportTeamAssignment_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportStatusLog" ADD CONSTRAINT "ReportStatusLog_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "Report"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportStatusLog" ADD CONSTRAINT "ReportStatusLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnforcementAction" ADD CONSTRAINT "EnforcementAction_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "Report"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
