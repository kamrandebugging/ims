-- CreateTable
CREATE TABLE "discounts" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "tenant_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "amount_paisa" BIGINT,
    "percent" INTEGER,
    "reason" TEXT NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "requested_by" UUID NOT NULL,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "discounts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "discounts_tenant_id_enrollment_id_idx" ON "discounts"("tenant_id", "enrollment_id");

-- CreateIndex
CREATE INDEX "discounts_tenant_id_status_id_idx" ON "discounts"("tenant_id", "status", "id");

-- CreateIndex
CREATE UNIQUE INDEX "discounts_tenant_id_id_key" ON "discounts"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "discounts" ADD CONSTRAINT "discounts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discounts" ADD CONSTRAINT "discounts_tenant_id_branch_id_fkey" FOREIGN KEY ("tenant_id", "branch_id") REFERENCES "branches"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discounts" ADD CONSTRAINT "discounts_tenant_id_enrollment_id_fkey" FOREIGN KEY ("tenant_id", "enrollment_id") REFERENCES "enrollments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discounts" ADD CONSTRAINT "discounts_requested_by_fkey" FOREIGN KEY ("requested_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discounts" ADD CONSTRAINT "discounts_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "discounts"
  ADD CONSTRAINT "discounts_kind_check" CHECK (
    ("kind" = 'fixed' AND "amount_paisa" IS NOT NULL AND "amount_paisa" > 0 AND "percent" IS NULL)
    OR ("kind" = 'percent' AND "percent" IS NOT NULL AND "percent" BETWEEN 1 AND 100
      AND "amount_paisa" IS NULL)),
  ADD CONSTRAINT "discounts_dates_check" CHECK ("ends_on" >= "starts_on"),
  ADD CONSTRAINT "discounts_status_check" CHECK ("status" IN ('pending', 'approved', 'rejected')),
  ADD CONSTRAINT "discounts_decided_check"
    CHECK (("status" = 'pending') = ("decided_at" IS NULL) AND ("decided_at" IS NULL) = ("decided_by" IS NULL));

ALTER TABLE "discounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "discounts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "discounts" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

-- Only the decision is written later. What was asked for stays as it was.
REVOKE UPDATE, DELETE ON "discounts" FROM ims_app;
GRANT UPDATE ("status", "decided_by", "decided_at", "note") ON "discounts" TO ims_app;
