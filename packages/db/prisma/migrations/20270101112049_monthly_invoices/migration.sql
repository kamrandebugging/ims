-- DropIndex
DROP INDEX "invoices_tenant_id_enrollment_id_idx";

-- AlterTable
ALTER TABLE "enrollments" ADD COLUMN     "previous_id" UUID;

-- AlterTable
ALTER TABLE "invoice_items" ADD COLUMN     "discount_id" UUID,
ADD COLUMN     "installment_id" UUID,
ADD COLUMN     "percent" INTEGER;

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "invoice_no" TEXT NOT NULL DEFAULT 'INV-0000',
ADD COLUMN     "job_id" UUID;

-- AlterTable
ALTER TABLE "jobs" ADD COLUMN     "day" DATE,
ADD COLUMN     "result" JSONB,
ALTER COLUMN "created_by" DROP NOT NULL;

-- AlterTable
ALTER TABLE "tenant_settings" ADD COLUMN     "last_invoice_no" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "advance_entries" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "tenant_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "invoice_id" UUID,
    "amount_paisa" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "advance_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "advance_entries_tenant_id_student_id_idx" ON "advance_entries"("tenant_id", "student_id");

-- CreateIndex
CREATE INDEX "advance_entries_tenant_id_invoice_id_idx" ON "advance_entries"("tenant_id", "invoice_id");

-- CreateIndex
CREATE INDEX "invoices_tenant_id_job_id_idx" ON "invoices"("tenant_id", "job_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_tenant_id_enrollment_id_period_key" ON "invoices"("tenant_id", "enrollment_id", "period");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_tenant_id_invoice_no_key" ON "invoices"("tenant_id", "invoice_no");

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_tenant_id_previous_id_fkey" FOREIGN KEY ("tenant_id", "previous_id") REFERENCES "enrollments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_tenant_id_job_id_fkey" FOREIGN KEY ("tenant_id", "job_id") REFERENCES "jobs"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_tenant_id_discount_id_fkey" FOREIGN KEY ("tenant_id", "discount_id") REFERENCES "discounts"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_tenant_id_installment_id_fkey" FOREIGN KEY ("tenant_id", "installment_id") REFERENCES "installments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "advance_entries" ADD CONSTRAINT "advance_entries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "advance_entries" ADD CONSTRAINT "advance_entries_tenant_id_student_id_fkey" FOREIGN KEY ("tenant_id", "student_id") REFERENCES "students"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "advance_entries" ADD CONSTRAINT "advance_entries_tenant_id_invoice_id_fkey" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- The value above is only for rows of a test database. Every new invoice brings its number.
ALTER TABLE "invoices" ALTER COLUMN "invoice_no" DROP DEFAULT;

ALTER TABLE "invoice_items"
  ADD CONSTRAINT "invoice_items_percent_check" CHECK ("percent" BETWEEN 1 AND 99),
  -- A discount says which one it is, and only a fee is a part of a split fee.
  ADD CONSTRAINT "invoice_items_source_check"
    CHECK (("discount_id" IS NULL OR "kind" = 'discount')
      AND ("installment_id" IS NULL OR "kind" = 'fee')
      AND ("percent" IS NULL OR "kind" = 'fee'));

-- Money that comes in has no invoice yet, and an invoice only takes.
ALTER TABLE "advance_entries"
  ADD CONSTRAINT "advance_entries_amount_check"
    CHECK ("amount_paisa" <> 0 AND ("invoice_id" IS NULL OR "amount_paisa" < 0));
CREATE UNIQUE INDEX "advance_entries_one_per_invoice"
  ON "advance_entries" ("tenant_id", "invoice_id") WHERE "invoice_id" IS NOT NULL;

ALTER TABLE "advance_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "advance_entries" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "advance_entries" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);
REVOKE UPDATE, DELETE ON "advance_entries" FROM ims_app;

-- The system starts one job of a kind for each institute and day.
CREATE UNIQUE INDEX "jobs_one_each_day" ON "jobs" ("tenant_id", "kind", "day")
  WHERE "created_by" IS NULL;
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_starter_check"
  CHECK ("created_by" IS NOT NULL OR "day" IS NOT NULL);
