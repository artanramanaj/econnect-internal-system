-- AlterTable
ALTER TABLE "quote_revisions" ADD COLUMN     "pdf_file" VARCHAR(255),
ADD COLUMN     "pdf_generated_at" TIMESTAMP(3),
ADD COLUMN     "pdf_language" VARCHAR(5),
ADD COLUMN     "pdf_sha256" CHAR(64);
