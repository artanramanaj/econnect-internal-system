-- CreateEnum
CREATE TYPE "ProjectStatus" AS ENUM ('PLANNING', 'SCHEDULED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'CLOSED', 'CANCELLED');

-- CreateTable
CREATE TABLE "projects" (
    "id" SERIAL NOT NULL,
    "project_number" VARCHAR(20) NOT NULL,
    "quote_id" INTEGER NOT NULL,
    "accepted_revision_id" INTEGER NOT NULL,
    "partner_id" INTEGER NOT NULL,
    "site_id" INTEGER,
    "pm_user_id" INTEGER NOT NULL,
    "status" "ProjectStatus" NOT NULL DEFAULT 'PLANNING',
    "equipment_budget" DECIMAL(14,2) NOT NULL,
    "service_budget" DECIMAL(14,2) NOT NULL,
    "contract_deadline" DATE NOT NULL,
    "planned_start_date" DATE,
    "planned_end_date" DATE,
    "forecast_end_date" DATE,
    "actual_start_date" DATE,
    "hold_reason" TEXT,
    "cancel_reason" TEXT,
    "completed_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bom_items" (
    "id" SERIAL NOT NULL,
    "project_id" INTEGER NOT NULL,
    "item_id" INTEGER,
    "sku" VARCHAR(60),
    "description" VARCHAR(255) NOT NULL,
    "unit_code" VARCHAR(10) NOT NULL,
    "qty_contracted" DECIMAL(14,4) NOT NULL,
    "unit_cost" DECIMAL(12,4) NOT NULL,
    "source_quote_line_id" INTEGER,
    "is_superseded" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "bom_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "projects_project_number_key" ON "projects"("project_number");

-- CreateIndex
CREATE UNIQUE INDEX "projects_quote_id_key" ON "projects"("quote_id");

-- CreateIndex
CREATE UNIQUE INDEX "projects_accepted_revision_id_key" ON "projects"("accepted_revision_id");

-- CreateIndex
CREATE INDEX "projects_status_idx" ON "projects"("status");

-- CreateIndex
CREATE INDEX "projects_pm_user_id_idx" ON "projects"("pm_user_id");

-- CreateIndex
CREATE INDEX "projects_partner_id_idx" ON "projects"("partner_id");

-- CreateIndex
CREATE INDEX "bom_items_project_id_is_superseded_idx" ON "bom_items"("project_id", "is_superseded");

-- CreateIndex
CREATE INDEX "bom_items_item_id_idx" ON "bom_items"("item_id");

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_quote_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "quotes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_accepted_revision_id_fkey" FOREIGN KEY ("accepted_revision_id") REFERENCES "quote_revisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "sites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_pm_user_id_fkey" FOREIGN KEY ("pm_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bom_items" ADD CONSTRAINT "bom_items_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bom_items" ADD CONSTRAINT "bom_items_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bom_items" ADD CONSTRAINT "bom_items_source_quote_line_id_fkey" FOREIGN KEY ("source_quote_line_id") REFERENCES "quote_lines"("id") ON DELETE SET NULL ON UPDATE CASCADE;
