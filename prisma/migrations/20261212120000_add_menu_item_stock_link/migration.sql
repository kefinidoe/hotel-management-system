-- AlterTable
ALTER TABLE "MenuItem" ADD COLUMN "inventoryItemId" TEXT,
ADD COLUMN "stockDeductionQty" DECIMAL(10,2) NOT NULL DEFAULT 1;

-- CreateIndex
CREATE INDEX "MenuItem_inventoryItemId_idx" ON "MenuItem"("inventoryItemId");

-- AddForeignKey
ALTER TABLE "MenuItem" ADD CONSTRAINT "MenuItem_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
