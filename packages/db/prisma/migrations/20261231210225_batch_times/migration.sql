-- CreateTable
CREATE TABLE "batch_times" (
    "tenant_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "weekday" INTEGER NOT NULL,
    "starts_at" TEXT NOT NULL,
    "ends_at" TEXT NOT NULL,

    CONSTRAINT "batch_times_pkey" PRIMARY KEY ("tenant_id","batch_id","weekday","starts_at")
);

-- AddForeignKey
ALTER TABLE "batch_times" ADD CONSTRAINT "batch_times_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "batch_times" ADD CONSTRAINT "batch_times_tenant_id_batch_id_fkey" FOREIGN KEY ("tenant_id", "batch_id") REFERENCES "batches"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "batch_times"
  ADD CONSTRAINT "batch_times_weekday_check" CHECK ("weekday" BETWEEN 1 AND 7),
  ADD CONSTRAINT "batch_times_clock_check" CHECK (
    "starts_at" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "ends_at" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    AND "ends_at" > "starts_at"
  );

ALTER TABLE "batch_times" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "batch_times" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "batch_times" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);
