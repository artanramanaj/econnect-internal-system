-- The day a quote is dated, chosen in the editor. Existing quotes are dated
-- the day they were created, in Kosovo time: created_at holds UTC.
ALTER TABLE "quotes" ADD COLUMN "quote_date" DATE;

UPDATE "quotes"
SET "quote_date" = ("created_at" AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Belgrade')::date;

ALTER TABLE "quotes" ALTER COLUMN "quote_date" SET NOT NULL;

-- CreateIndex
CREATE INDEX "quotes_quote_date_idx" ON "quotes"("quote_date");
