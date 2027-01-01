-- AlterTable
ALTER TABLE "advance_entries" ADD COLUMN     "payment_id" UUID;

-- AlterTable
ALTER TABLE "tenant_settings" ADD COLUMN     "last_receipt_no" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "tenant_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "receipt_no" TEXT NOT NULL,
    "amount_paisa" BIGINT NOT NULL,
    "paid_on" DATE NOT NULL,
    "received_by" UUID NOT NULL,
    "receipt_file_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_allocations" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "tenant_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "amount_paisa" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "response" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("tenant_id","user_id","key")
);

-- CreateIndex
CREATE INDEX "payments_tenant_id_branch_id_paid_on_idx" ON "payments"("tenant_id", "branch_id", "paid_on");

-- CreateIndex
CREATE INDEX "payments_tenant_id_student_id_idx" ON "payments"("tenant_id", "student_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_tenant_id_id_key" ON "payments"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_tenant_id_receipt_no_key" ON "payments"("tenant_id", "receipt_no");

-- CreateIndex
CREATE INDEX "payment_allocations_tenant_id_payment_id_idx" ON "payment_allocations"("tenant_id", "payment_id");

-- CreateIndex
CREATE INDEX "payment_allocations_tenant_id_invoice_id_idx" ON "payment_allocations"("tenant_id", "invoice_id");

-- AddForeignKey
ALTER TABLE "advance_entries" ADD CONSTRAINT "advance_entries_tenant_id_payment_id_fkey" FOREIGN KEY ("tenant_id", "payment_id") REFERENCES "payments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_branch_id_fkey" FOREIGN KEY ("tenant_id", "branch_id") REFERENCES "branches"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_student_id_fkey" FOREIGN KEY ("tenant_id", "student_id") REFERENCES "students"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_received_by_fkey" FOREIGN KEY ("received_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_receipt_file_id_fkey" FOREIGN KEY ("tenant_id", "receipt_file_id") REFERENCES "files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_tenant_id_payment_id_fkey" FOREIGN KEY ("tenant_id", "payment_id") REFERENCES "payments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_tenant_id_invoice_id_fkey" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Added by hand: limits, and records that cannot be changed.
ALTER TABLE "payments"
  ADD CONSTRAINT "payments_provider_check" CHECK ("provider" IN ('cash')),
  ADD CONSTRAINT "payments_amount_check" CHECK ("amount_paisa" > 0);
ALTER TABLE "payment_allocations"
  ADD CONSTRAINT "payment_allocations_amount_check" CHECK ("amount_paisa" > 0);
CREATE UNIQUE INDEX "payment_allocations_one_per_invoice"
  ON "payment_allocations" ("tenant_id", "payment_id", "invoice_id") WHERE "amount_paisa" > 0;
ALTER TABLE "advance_entries"
  ADD CONSTRAINT "advance_entries_payment_check"
    CHECK ("payment_id" IS NULL OR ("invoice_id" IS NULL AND "amount_paisa" > 0));
CREATE UNIQUE INDEX "advance_entries_one_per_payment"
  ON "advance_entries" ("tenant_id", "payment_id")
  WHERE "payment_id" IS NOT NULL AND "amount_paisa" > 0;

-- Wider than before, so the previous version keeps working. A receipt is made by the worker.
ALTER TABLE "files"
  DROP CONSTRAINT "files_purpose_check",
  DROP CONSTRAINT "files_content_type_check",
  DROP CONSTRAINT "files_creator_check",
  ADD CONSTRAINT "files_purpose_check"
    CHECK ("purpose" IN ('logo', 'application_document', 'student_import', 'receipt')),
  ADD CONSTRAINT "files_content_type_check" CHECK (
    CASE "purpose"
      WHEN 'student_import' THEN "content_type" = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      WHEN 'logo' THEN "content_type" IN ('image/png', 'image/jpeg')
      WHEN 'receipt' THEN "content_type" = 'application/pdf'
      ELSE "content_type" IN ('image/png', 'image/jpeg', 'application/pdf')
    END
  ),
  ADD CONSTRAINT "files_creator_check"
    CHECK ("purpose" IN ('application_document', 'receipt') OR "created_by" IS NOT NULL);

ALTER TABLE "payments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "payments" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

ALTER TABLE "payment_allocations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payment_allocations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "payment_allocations" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

ALTER TABLE "idempotency_keys" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "idempotency_keys" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "idempotency_keys" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

-- A receipt is a record: nobody deletes or edits it. Only its PDF is added, once.
REVOKE UPDATE, DELETE ON "payments", "payment_allocations", "idempotency_keys" FROM ims_app;
GRANT UPDATE ("receipt_file_id") ON "payments" TO ims_app;
GRANT UPDATE ("response") ON "idempotency_keys" TO ims_app;

CREATE FUNCTION keep_receipt_file() RETURNS trigger
  LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.receipt_file_id IS NOT NULL THEN
    RAISE EXCEPTION 'The receipt of a payment cannot be replaced.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "payments_keep_receipt" BEFORE UPDATE OF "receipt_file_id" ON "payments"
  FOR EACH ROW EXECUTE FUNCTION keep_receipt_file();
