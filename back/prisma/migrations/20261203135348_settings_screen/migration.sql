-- AlterTable
ALTER TABLE "app_settings" ADD COLUMN     "updated_by_id" INTEGER,
ALTER COLUMN "value" SET DATA TYPE TEXT;

-- CreateIndex
CREATE INDEX "app_settings_updated_by_id_idx" ON "app_settings"("updated_by_id");

-- AddForeignKey
ALTER TABLE "app_settings" ADD CONSTRAINT "app_settings_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
