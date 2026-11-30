-- AlterEnum
ALTER TYPE "FolioItemType" ADD VALUE IF NOT EXISTS 'EXTRA_SHARING';

-- CreateEnum
CREATE TYPE "ExtraSharingStatus" AS ENUM ('ACTIVE', 'REVERSED');

-- CreateTable
CREATE TABLE "HotelSetting" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HotelSetting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "ExtraSharingCharge" (
    "id" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "folioId" TEXT NOT NULL,
    "folioItemId" TEXT NOT NULL,
    "reversalItemId" TEXT,
    "additionalGuests" INTEGER NOT NULL,
    "unitRate" DECIMAL(10,2) NOT NULL,
    "totalAmount" DECIMAL(10,2) NOT NULL,
    "status" "ExtraSharingStatus" NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "addedById" TEXT NOT NULL,
    "addedByName" TEXT NOT NULL,
    "reversedById" TEXT,
    "reversedByName" TEXT,
    "reversalReason" TEXT,
    "reversedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExtraSharingCharge_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ExtraSharingCharge_folioItemId_key" ON "ExtraSharingCharge"("folioItemId");

-- CreateIndex
CREATE UNIQUE INDEX "ExtraSharingCharge_reversalItemId_key" ON "ExtraSharingCharge"("reversalItemId");

-- CreateIndex
CREATE UNIQUE INDEX "ExtraSharingCharge_idempotencyKey_key" ON "ExtraSharingCharge"("idempotencyKey");

-- CreateIndex
CREATE INDEX "ExtraSharingCharge_reservationId_status_idx" ON "ExtraSharingCharge"("reservationId", "status");

-- CreateIndex
CREATE INDEX "ExtraSharingCharge_folioId_status_idx" ON "ExtraSharingCharge"("folioId", "status");

-- CreateIndex
CREATE INDEX "ExtraSharingCharge_roomId_createdAt_idx" ON "ExtraSharingCharge"("roomId", "createdAt");

-- AddForeignKey
ALTER TABLE "HotelSetting" ADD CONSTRAINT "HotelSetting_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExtraSharingCharge" ADD CONSTRAINT "ExtraSharingCharge_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExtraSharingCharge" ADD CONSTRAINT "ExtraSharingCharge_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExtraSharingCharge" ADD CONSTRAINT "ExtraSharingCharge_folioId_fkey" FOREIGN KEY ("folioId") REFERENCES "Folio"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExtraSharingCharge" ADD CONSTRAINT "ExtraSharingCharge_folioItemId_fkey" FOREIGN KEY ("folioItemId") REFERENCES "FolioItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExtraSharingCharge" ADD CONSTRAINT "ExtraSharingCharge_reversalItemId_fkey" FOREIGN KEY ("reversalItemId") REFERENCES "FolioItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExtraSharingCharge" ADD CONSTRAINT "ExtraSharingCharge_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExtraSharingCharge" ADD CONSTRAINT "ExtraSharingCharge_reversedById_fkey" FOREIGN KEY ("reversedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Seed default extra sharing rate (KES 500 per additional person)
INSERT INTO "HotelSetting" ("key", "value", "updatedAt")
VALUES ('extra_sharing_rate', '500', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;
