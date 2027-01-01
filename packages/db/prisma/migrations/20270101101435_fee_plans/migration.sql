-- CreateTable
CREATE TABLE "fee_plans" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "tenant_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "batch_id" UUID,
    "frequency" TEXT NOT NULL,
    "amount_paisa" BIGINT NOT NULL,
    "starts_on" DATE NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fee_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_plan_items" (
    "tenant_id" UUID NOT NULL,
    "fee_plan_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "amount_paisa" BIGINT NOT NULL,

    CONSTRAINT "fee_plan_items_pkey" PRIMARY KEY ("tenant_id","fee_plan_id","kind")
);

-- CreateIndex
CREATE INDEX "fee_plans_tenant_id_course_id_starts_on_idx" ON "fee_plans"("tenant_id", "course_id", "starts_on");

-- CreateIndex
CREATE UNIQUE INDEX "fee_plans_tenant_id_id_key" ON "fee_plans"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "fee_plans" ADD CONSTRAINT "fee_plans_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_plans" ADD CONSTRAINT "fee_plans_tenant_id_course_id_fkey" FOREIGN KEY ("tenant_id", "course_id") REFERENCES "courses"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_plans" ADD CONSTRAINT "fee_plans_tenant_id_batch_id_fkey" FOREIGN KEY ("tenant_id", "batch_id") REFERENCES "batches"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_plans" ADD CONSTRAINT "fee_plans_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_plan_items" ADD CONSTRAINT "fee_plan_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_plan_items" ADD CONSTRAINT "fee_plan_items_tenant_id_fee_plan_id_fkey" FOREIGN KEY ("tenant_id", "fee_plan_id") REFERENCES "fee_plans"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "fee_plans"
  ADD CONSTRAINT "fee_plans_frequency_check" CHECK ("frequency" IN ('monthly', 'course', 'semester')),
  ADD CONSTRAINT "fee_plans_amount_check" CHECK ("amount_paisa" > 0);
ALTER TABLE "fee_plan_items"
  ADD CONSTRAINT "fee_plan_items_kind_check" CHECK ("kind" IN ('admission', 'exam', 'books')),
  ADD CONSTRAINT "fee_plan_items_amount_check" CHECK ("amount_paisa" > 0);

ALTER TABLE "fee_plans" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "fee_plans" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "fee_plans" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

ALTER TABLE "fee_plan_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "fee_plan_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "fee_plan_items" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

-- A new price is a new plan. The old ones explain the old invoices.
REVOKE UPDATE, DELETE ON "fee_plans", "fee_plan_items" FROM ims_app;
