-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "provider_txn_id" TEXT,
ALTER COLUMN "received_by" DROP NOT NULL;

-- CreateTable
CREATE TABLE "payment_attempts" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "tenant_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "merchant_account_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "amount_paisa" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'created',
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),
    "provider_txn_id" TEXT,
    "payment_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gateway_events" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "tenant_id" UUID NOT NULL,
    "merchant_account_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "provider_txn_id" TEXT,
    "amount_paisa" BIGINT NOT NULL,
    "outcome" TEXT,
    "processed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gateway_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payment_attempts_reference_key" ON "payment_attempts"("reference");

-- CreateIndex
CREATE INDEX "payment_attempts_tenant_id_invoice_id_idx" ON "payment_attempts"("tenant_id", "invoice_id");

-- CreateIndex
CREATE INDEX "payment_attempts_tenant_id_status_idx" ON "payment_attempts"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "payment_attempts_tenant_id_id_key" ON "payment_attempts"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_attempts_provider_provider_txn_id_key" ON "payment_attempts"("provider", "provider_txn_id");

-- CreateIndex
CREATE INDEX "gateway_events_tenant_id_reference_idx" ON "gateway_events"("tenant_id", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "gateway_events_provider_event_id_key" ON "gateway_events"("provider", "event_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_provider_provider_txn_id_key" ON "payments"("provider", "provider_txn_id");

-- AddForeignKey
ALTER TABLE "payment_attempts" ADD CONSTRAINT "payment_attempts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_attempts" ADD CONSTRAINT "payment_attempts_tenant_id_invoice_id_fkey" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_attempts" ADD CONSTRAINT "payment_attempts_tenant_id_merchant_account_id_fkey" FOREIGN KEY ("tenant_id", "merchant_account_id") REFERENCES "merchant_accounts"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_attempts" ADD CONSTRAINT "payment_attempts_tenant_id_payment_id_fkey" FOREIGN KEY ("tenant_id", "payment_id") REFERENCES "payments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gateway_events" ADD CONSTRAINT "gateway_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gateway_events" ADD CONSTRAINT "gateway_events_tenant_id_merchant_account_id_fkey" FOREIGN KEY ("tenant_id", "merchant_account_id") REFERENCES "merchant_accounts"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Added by hand. Wider than before, so the previous version keeps working.
ALTER TABLE "payments"
  DROP CONSTRAINT "payments_provider_check",
  ADD CONSTRAINT "payments_source_check" CHECK (
    CASE "provider"
      WHEN 'cash' THEN "received_by" IS NOT NULL AND "provider_txn_id" IS NULL
      ELSE "received_by" IS NULL AND "provider_txn_id" IS NOT NULL
    END);
DROP TRIGGER "payments_keep" ON "payments";
CREATE TRIGGER "payments_keep"
  BEFORE DELETE OR UPDATE OF "id", "tenant_id", "branch_id", "student_id", "provider",
    "provider_txn_id", "receipt_no", "amount_paisa", "paid_on", "received_by", "created_at"
  ON "payments"
  FOR EACH ROW EXECUTE FUNCTION keep_money_record();

ALTER TABLE "payment_attempts"
  ADD CONSTRAINT "payment_attempts_amount_check" CHECK ("amount_paisa" > 0),
  ADD CONSTRAINT "payment_attempts_status_check"
    CHECK ("status" IN ('created', 'pending', 'paid', 'failed', 'expired')),
  ADD CONSTRAINT "payment_attempts_paid_check" CHECK (
    ("status" = 'paid') = ("payment_id" IS NOT NULL) AND
    ("status" = 'paid') = ("provider_txn_id" IS NOT NULL));
ALTER TABLE "gateway_events"
  ADD CONSTRAINT "gateway_events_status_check"
    CHECK ("status" IN ('pending', 'paid', 'failed', 'expired'));

ALTER TABLE "payment_attempts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payment_attempts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "payment_attempts" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

ALTER TABLE "gateway_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "gateway_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "gateway_events" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

REVOKE UPDATE, DELETE ON "payment_attempts", "gateway_events" FROM ims_app;
GRANT UPDATE ("status", "started_at", "finished_at", "provider_txn_id", "payment_id")
  ON "payment_attempts" TO ims_app;
GRANT UPDATE ("outcome", "processed_at") ON "gateway_events" TO ims_app;

-- An attempt goes forward only. Money that came after all still makes a failed or expired one
-- paid, because it was really taken. Paid is the end.
CREATE FUNCTION attempt_goes_forward() RETURNS trigger
  LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT (CASE OLD.status
    WHEN 'created' THEN NEW.status IN ('pending', 'paid', 'failed', 'expired')
    WHEN 'pending' THEN NEW.status IN ('paid', 'failed', 'expired')
    WHEN 'failed' THEN NEW.status = 'paid'
    WHEN 'expired' THEN NEW.status = 'paid'
    ELSE false
  END) THEN
    RAISE EXCEPTION 'A payment attempt cannot go from % to %.', OLD.status, NEW.status
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "payment_attempts_forward" BEFORE UPDATE OF "status" ON "payment_attempts"
  FOR EACH ROW WHEN (OLD."status" IS DISTINCT FROM NEW."status" OR OLD."status" = 'paid')
  EXECUTE FUNCTION attempt_goes_forward();
CREATE TRIGGER "payment_attempts_keep"
  BEFORE DELETE OR UPDATE OF "id", "tenant_id", "invoice_id", "merchant_account_id", "provider",
    "reference", "amount_paisa", "expires_at", "created_at" ON "payment_attempts"
  FOR EACH ROW EXECUTE FUNCTION keep_money_record();
CREATE TRIGGER "payment_attempts_keep_all" BEFORE TRUNCATE ON "payment_attempts"
  FOR EACH STATEMENT EXECUTE FUNCTION keep_money_record();
CREATE TRIGGER "gateway_events_keep"
  BEFORE DELETE OR UPDATE OF "id", "tenant_id", "merchant_account_id", "provider", "event_id",
    "body", "reference", "status", "provider_txn_id", "amount_paisa", "created_at"
  ON "gateway_events"
  FOR EACH ROW EXECUTE FUNCTION keep_money_record();
CREATE TRIGGER "gateway_events_keep_all" BEFORE TRUNCATE ON "gateway_events"
  FOR EACH STATEMENT EXECUTE FUNCTION keep_money_record();

-- A callback has no login. The merchant number that it names shows whose keys check it, and
-- nothing else.
GRANT SELECT ("tenant_id", "gateway", "merchant_id") ON "merchant_accounts" TO ims_auth;
CREATE POLICY "own_callback" ON "merchant_accounts" FOR SELECT TO ims_auth
  USING ("gateway" = current_setting('app.gateway')
    AND "merchant_id" = current_setting('app.merchant_id'));
