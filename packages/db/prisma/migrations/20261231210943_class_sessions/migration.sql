-- CreateTable
CREATE TABLE "class_sessions" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "tenant_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "starts_at" TEXT NOT NULL,
    "ends_at" TEXT NOT NULL,
    "teacher_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'scheduled',
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "class_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "class_sessions_tenant_id_date_idx" ON "class_sessions"("tenant_id", "date");

-- CreateIndex
CREATE INDEX "class_sessions_tenant_id_teacher_id_date_idx" ON "class_sessions"("tenant_id", "teacher_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "class_sessions_tenant_id_id_key" ON "class_sessions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "class_sessions_tenant_id_batch_id_date_starts_at_key" ON "class_sessions"("tenant_id", "batch_id", "date", "starts_at");

-- AddForeignKey
ALTER TABLE "class_sessions" ADD CONSTRAINT "class_sessions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_sessions" ADD CONSTRAINT "class_sessions_tenant_id_batch_id_fkey" FOREIGN KEY ("tenant_id", "batch_id") REFERENCES "batches"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_sessions" ADD CONSTRAINT "class_sessions_tenant_id_teacher_id_fkey" FOREIGN KEY ("tenant_id", "teacher_id") REFERENCES "memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "class_sessions"
  ADD CONSTRAINT "class_sessions_status_check" CHECK ("status" IN ('scheduled', 'cancelled')),
  ADD CONSTRAINT "class_sessions_reason_check" CHECK (("status" = 'cancelled') = ("cancel_reason" IS NOT NULL)),
  ADD CONSTRAINT "class_sessions_clock_check" CHECK ("ends_at" > "starts_at");

ALTER TABLE "class_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "class_sessions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "class_sessions" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

-- The worker plans the classes of every institute each hour. It first needs their ids, which
-- ims_auth may read for this work only.
CREATE POLICY "for_scheduled_work" ON "tenants" FOR SELECT TO ims_auth
  USING (current_setting('app.scheduled_work', true) = 'on' AND "status" = 'active');
