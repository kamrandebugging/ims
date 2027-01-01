-- CreateTable
CREATE TABLE "installments" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "tenant_id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "due_date" DATE NOT NULL,
    "amount_paisa" BIGINT NOT NULL,
    "paid_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "installments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "installments_tenant_id_id_key" ON "installments"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "installments_tenant_id_enrollment_id_due_date_key" ON "installments"("tenant_id", "enrollment_id", "due_date");

-- AddForeignKey
ALTER TABLE "installments" ADD CONSTRAINT "installments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "installments" ADD CONSTRAINT "installments_tenant_id_enrollment_id_fkey" FOREIGN KEY ("tenant_id", "enrollment_id") REFERENCES "enrollments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "installments" ADD CONSTRAINT "installments_amount_check" CHECK ("amount_paisa" > 0);

ALTER TABLE "installments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "installments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "installments" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

-- A part is replaced while it is unpaid. Only the payment is written later.
REVOKE UPDATE ON "installments" FROM ims_app;
GRANT UPDATE ("paid_at") ON "installments" TO ims_app;

CREATE FUNCTION "keep_paid_installment"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'A paid installment cannot be changed or removed.';
END
$$;

CREATE TRIGGER "installments_keep_paid"
  BEFORE DELETE OR UPDATE OF "amount_paisa", "due_date", "enrollment_id" ON "installments"
  FOR EACH ROW WHEN (OLD."paid_at" IS NOT NULL) EXECUTE FUNCTION "keep_paid_installment"();
