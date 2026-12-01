-- AlterTable
ALTER TABLE "quote_revisions" ADD COLUMN     "updated_at" TIMESTAMP(3),
ADD COLUMN     "updated_by_id" INTEGER;

-- CreateTable
CREATE TABLE "quote_status_changes" (
    "id" SERIAL NOT NULL,
    "quote_id" INTEGER NOT NULL,
    "revision_id" INTEGER NOT NULL,
    "from_status" "QuoteStatus",
    "to_status" "QuoteStatus" NOT NULL,
    "note" VARCHAR(1000),
    "changed_by_id" INTEGER NOT NULL,
    "changed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quote_status_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "quote_status_changes_quote_id_changed_at_idx" ON "quote_status_changes"("quote_id", "changed_at");

-- CreateIndex
CREATE INDEX "quote_status_changes_revision_id_idx" ON "quote_status_changes"("revision_id");

-- AddForeignKey
ALTER TABLE "quote_revisions" ADD CONSTRAINT "quote_revisions_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_revisions" ADD CONSTRAINT "quote_revisions_accepted_by_id_fkey" FOREIGN KEY ("accepted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_status_changes" ADD CONSTRAINT "quote_status_changes_quote_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "quotes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_status_changes" ADD CONSTRAINT "quote_status_changes_revision_id_fkey" FOREIGN KEY ("revision_id") REFERENCES "quote_revisions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_status_changes" ADD CONSTRAINT "quote_status_changes_changed_by_id_fkey" FOREIGN KEY ("changed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
