-- AlterTable
ALTER TABLE "advance_entries" ADD COLUMN     "refund_id" UUID;

-- AlterTable
ALTER TABLE "payment_allocations" ADD COLUMN     "refund_id" UUID;

-- CreateTable
CREATE TABLE "accounts" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_entries" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "tenant_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "debit_paisa" BIGINT NOT NULL,
    "credit_paisa" BIGINT NOT NULL,
    "payment_id" UUID,
    "refund_id" UUID,
    "invoice_id" UUID,
    "reverses_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refunds" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "tenant_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "amount_paisa" BIGINT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "requested_by" UUID NOT NULL,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "money_checks" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "tenant_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "payments_paisa" BIGINT NOT NULL,
    "refunds_paisa" BIGINT NOT NULL,
    "allocated_paisa" BIGINT NOT NULL,
    "advance_paisa" BIGINT NOT NULL,
    "ledger_paisa" BIGINT NOT NULL,
    "difference_count" INTEGER NOT NULL,
    "differences" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "money_checks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "accounts_tenant_id_id_key" ON "accounts"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_tenant_id_code_key" ON "accounts"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "ledger_entries_tenant_id_branch_id_account_id_idx" ON "ledger_entries"("tenant_id", "branch_id", "account_id");

-- CreateIndex
CREATE INDEX "ledger_entries_tenant_id_payment_id_idx" ON "ledger_entries"("tenant_id", "payment_id");

-- CreateIndex
CREATE INDEX "ledger_entries_tenant_id_refund_id_idx" ON "ledger_entries"("tenant_id", "refund_id");

-- CreateIndex
CREATE INDEX "ledger_entries_tenant_id_invoice_id_idx" ON "ledger_entries"("tenant_id", "invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_entries_tenant_id_id_key" ON "ledger_entries"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "refunds_tenant_id_payment_id_idx" ON "refunds"("tenant_id", "payment_id");

-- CreateIndex
CREATE INDEX "refunds_tenant_id_status_id_idx" ON "refunds"("tenant_id", "status", "id");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_tenant_id_id_key" ON "refunds"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "money_checks_tenant_id_day_idx" ON "money_checks"("tenant_id", "day");

-- CreateIndex
CREATE UNIQUE INDEX "money_checks_tenant_id_branch_id_day_key" ON "money_checks"("tenant_id", "branch_id", "day");

-- AddForeignKey
ALTER TABLE "advance_entries" ADD CONSTRAINT "advance_entries_tenant_id_refund_id_fkey" FOREIGN KEY ("tenant_id", "refund_id") REFERENCES "refunds"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_tenant_id_refund_id_fkey" FOREIGN KEY ("tenant_id", "refund_id") REFERENCES "refunds"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_tenant_id_branch_id_fkey" FOREIGN KEY ("tenant_id", "branch_id") REFERENCES "branches"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_tenant_id_account_id_fkey" FOREIGN KEY ("tenant_id", "account_id") REFERENCES "accounts"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_tenant_id_payment_id_fkey" FOREIGN KEY ("tenant_id", "payment_id") REFERENCES "payments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_tenant_id_refund_id_fkey" FOREIGN KEY ("tenant_id", "refund_id") REFERENCES "refunds"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_tenant_id_invoice_id_fkey" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_tenant_id_reverses_id_fkey" FOREIGN KEY ("tenant_id", "reverses_id") REFERENCES "ledger_entries"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_tenant_id_branch_id_fkey" FOREIGN KEY ("tenant_id", "branch_id") REFERENCES "branches"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_tenant_id_payment_id_fkey" FOREIGN KEY ("tenant_id", "payment_id") REFERENCES "payments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_requested_by_fkey" FOREIGN KEY ("requested_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "money_checks" ADD CONSTRAINT "money_checks_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "money_checks" ADD CONSTRAINT "money_checks_tenant_id_branch_id_fkey" FOREIGN KEY ("tenant_id", "branch_id") REFERENCES "branches"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Added by hand: limits, and records that cannot be changed.
ALTER TABLE "accounts"
  ADD CONSTRAINT "accounts_code_check" CHECK ("code" IN ('cash', 'fees', 'advance'));
ALTER TABLE "ledger_entries"
  ADD CONSTRAINT "ledger_entries_amount_check"
    CHECK ("debit_paisa" >= 0 AND "credit_paisa" >= 0 AND ("debit_paisa" = 0) <> ("credit_paisa" = 0)),
  ADD CONSTRAINT "ledger_entries_source_check"
    CHECK (num_nonnulls("payment_id", "refund_id", "invoice_id") = 1),
  ADD CONSTRAINT "ledger_entries_reverses_check"
    CHECK ("reverses_id" IS NULL OR "refund_id" IS NOT NULL);
-- A payment, or an invoice that uses the advance, is written in the ledger once.
CREATE UNIQUE INDEX "ledger_entries_one_per_payment"
  ON "ledger_entries" ("tenant_id", "payment_id", "account_id") WHERE "payment_id" IS NOT NULL;
CREATE UNIQUE INDEX "ledger_entries_one_per_invoice"
  ON "ledger_entries" ("tenant_id", "invoice_id", "account_id") WHERE "invoice_id" IS NOT NULL;
ALTER TABLE "refunds"
  ADD CONSTRAINT "refunds_amount_check" CHECK ("amount_paisa" > 0),
  ADD CONSTRAINT "refunds_status_check" CHECK ("status" IN ('pending', 'approved', 'rejected')),
  ADD CONSTRAINT "refunds_decision_check"
    CHECK (("status" = 'pending') = ("decided_by" IS NULL) AND ("status" = 'pending') = ("decided_at" IS NULL));

-- Wider than before, so the previous version keeps working. Only a refund takes money back.
ALTER TABLE "payment_allocations"
  DROP CONSTRAINT "payment_allocations_amount_check",
  ADD CONSTRAINT "payment_allocations_amount_check"
    CHECK (CASE WHEN "refund_id" IS NULL THEN "amount_paisa" > 0 ELSE "amount_paisa" < 0 END);
ALTER TABLE "advance_entries"
  DROP CONSTRAINT "advance_entries_amount_check",
  DROP CONSTRAINT "advance_entries_payment_check",
  ADD CONSTRAINT "advance_entries_amount_check" CHECK (
    "amount_paisa" <> 0 AND num_nonnulls("payment_id", "invoice_id") <= 1 AND
    CASE
      WHEN "refund_id" IS NULL THEN
        ("invoice_id" IS NULL OR "amount_paisa" < 0) AND ("payment_id" IS NULL OR "amount_paisa" > 0)
      WHEN "invoice_id" IS NOT NULL THEN "amount_paisa" > 0
      ELSE "payment_id" IS NOT NULL AND "amount_paisa" < 0
    END
  );
DROP INDEX "advance_entries_one_per_invoice";
CREATE UNIQUE INDEX "advance_entries_one_per_invoice"
  ON "advance_entries" ("tenant_id", "invoice_id")
  WHERE "invoice_id" IS NOT NULL AND "refund_id" IS NULL;

ALTER TABLE "accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "accounts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "accounts" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

ALTER TABLE "ledger_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ledger_entries" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "ledger_entries" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

ALTER TABLE "refunds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "refunds" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "refunds" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

ALTER TABLE "money_checks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "money_checks" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "money_checks" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

REVOKE UPDATE, DELETE ON "accounts", "ledger_entries", "refunds", "money_checks" FROM ims_app;
GRANT UPDATE ("status", "note", "decided_by", "decided_at") ON "refunds" TO ims_app;

CREATE TRIGGER "ledger_entries_keep" BEFORE UPDATE OR DELETE ON "ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION keep_money_record();
CREATE TRIGGER "ledger_entries_keep_all" BEFORE TRUNCATE ON "ledger_entries"
  FOR EACH STATEMENT EXECUTE FUNCTION keep_money_record();
CREATE TRIGGER "refunds_keep"
  BEFORE DELETE OR UPDATE OF "id", "tenant_id", "branch_id", "payment_id", "amount_paisa",
    "reason", "requested_by", "created_at" ON "refunds"
  FOR EACH ROW EXECUTE FUNCTION keep_money_record();
CREATE TRIGGER "refunds_keep_all" BEFORE TRUNCATE ON "refunds"
  FOR EACH STATEMENT EXECUTE FUNCTION keep_money_record();
-- The first decision stays.
CREATE TRIGGER "refunds_decided_once" BEFORE UPDATE ON "refunds"
  FOR EACH ROW WHEN (OLD."status" <> 'pending') EXECUTE FUNCTION keep_money_record();

-- The rules that need several rows are checked at the end of each transaction, when all of
-- them are there. So no payment or refund can exist without its parts and its entries.
CREATE FUNCTION ledger_is_equal() RETURNS trigger
  LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF (SELECT sum(debit_paisa) <> sum(credit_paisa) FROM public.ledger_entries
      WHERE tenant_id = NEW.tenant_id AND (
        payment_id = NEW.payment_id OR refund_id = NEW.refund_id OR invoice_id = NEW.invoice_id))
  THEN
    RAISE EXCEPTION 'The two sides of the ledger differ.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "ledger_entries_equal" AFTER INSERT ON "ledger_entries"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_is_equal();

CREATE FUNCTION payment_is_complete() RETURNS trigger
  LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  parts bigint;
  cash bigint;
BEGIN
  SELECT coalesce(sum(amount_paisa), 0) INTO parts FROM (
    SELECT amount_paisa FROM public.payment_allocations
    WHERE tenant_id = NEW.tenant_id AND payment_id = NEW.id AND refund_id IS NULL
    UNION ALL
    SELECT amount_paisa FROM public.advance_entries
    WHERE tenant_id = NEW.tenant_id AND payment_id = NEW.id AND refund_id IS NULL
  ) p;
  SELECT coalesce(sum(l.debit_paisa), 0) INTO cash
  FROM public.ledger_entries l
  JOIN public.accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
  WHERE l.tenant_id = NEW.tenant_id AND l.payment_id = NEW.id AND a.code = 'cash';
  IF parts <> NEW.amount_paisa OR cash <> NEW.amount_paisa THEN
    RAISE EXCEPTION 'A payment needs its parts and its ledger entries.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "payments_complete" AFTER INSERT ON "payments"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION payment_is_complete();

CREATE FUNCTION refund_is_complete() RETURNS trigger
  LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  parts bigint;
  cash bigint;
  returned bigint;
  paid bigint;
BEGIN
  SELECT coalesce(-sum(amount_paisa), 0) INTO parts FROM (
    SELECT amount_paisa FROM public.payment_allocations
    WHERE tenant_id = NEW.tenant_id AND refund_id = NEW.id
    UNION ALL
    SELECT amount_paisa FROM public.advance_entries
    WHERE tenant_id = NEW.tenant_id AND refund_id = NEW.id AND payment_id IS NOT NULL
  ) p;
  SELECT coalesce(sum(l.credit_paisa), 0) INTO cash
  FROM public.ledger_entries l
  JOIN public.accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
  WHERE l.tenant_id = NEW.tenant_id AND l.refund_id = NEW.id AND a.code = 'cash';
  SELECT sum(amount_paisa) INTO returned FROM public.refunds
  WHERE tenant_id = NEW.tenant_id AND payment_id = NEW.payment_id AND status = 'approved';
  SELECT amount_paisa INTO paid FROM public.payments
  WHERE tenant_id = NEW.tenant_id AND id = NEW.payment_id;
  IF parts <> NEW.amount_paisa OR cash <> NEW.amount_paisa OR returned > paid THEN
    RAISE EXCEPTION 'A refund needs its parts and its ledger entries, within the payment.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "refunds_complete" AFTER INSERT OR UPDATE ON "refunds"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW."status" = 'approved')
  EXECUTE FUNCTION refund_is_complete();
