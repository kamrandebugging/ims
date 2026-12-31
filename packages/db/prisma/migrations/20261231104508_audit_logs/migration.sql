-- CreateEnum
CREATE TYPE "audit_actor" AS ENUM ('user', 'support', 'worker');

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "tenant_id" UUID NOT NULL,
    "actor_type" "audit_actor" NOT NULL,
    "actor_user_id" UUID,
    "action" TEXT NOT NULL,
    "record_type" TEXT NOT NULL,
    "record_id" UUID NOT NULL,
    "old_value" JSONB,
    "new_value" JSONB,
    "reason" TEXT,
    "request_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id","created_at")
);

-- CreateIndex
CREATE INDEX "audit_logs_tenant_id_created_at_idx" ON "audit_logs"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_tenant_id_actor_user_id_created_at_idx" ON "audit_logs"("tenant_id", "actor_user_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_tenant_id_record_type_record_id_created_at_idx" ON "audit_logs"("tenant_id", "record_type", "record_id", "created_at");

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A worker entry has no person, and every other entry has one. Support must say why.
ALTER TABLE "audit_logs"
  ADD CONSTRAINT "audit_logs_actor_check"
    CHECK (("actor_type" = 'worker') = ("actor_user_id" IS NULL)),
  ADD CONSTRAINT "audit_logs_reason_check"
    CHECK ("actor_type" <> 'support' OR length(btrim(coalesce("reason", ''))) > 0),
  ADD CONSTRAINT "audit_logs_action_check" CHECK ("action" ~ '^[a-z_]+(\.[a-z_]+)+$');

ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_logs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "audit_logs" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);
