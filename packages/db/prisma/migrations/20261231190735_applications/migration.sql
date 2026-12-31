-- CreateEnum
CREATE TYPE "application_status" AS ENUM ('new', 'approved', 'rejected');

-- CreateTable
CREATE TABLE "applications" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "tenant_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "status" "application_status" NOT NULL DEFAULT 'new',
    "source" TEXT NOT NULL,
    "course" TEXT NOT NULL,
    "student_name" TEXT NOT NULL,
    "date_of_birth" DATE NOT NULL,
    "gender" TEXT,
    "identity_sealed" TEXT,
    "identity_hash" TEXT,
    "identity_last4" TEXT,
    "guardian_name" TEXT NOT NULL,
    "guardian_relation" TEXT NOT NULL,
    "guardian_phone" TEXT NOT NULL,
    "guardian_email" TEXT,
    "address" TEXT,
    "consent_version" TEXT NOT NULL,
    "consent_language" TEXT NOT NULL,
    "consented_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "applications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "applications_tenant_id_status_id_idx" ON "applications"("tenant_id", "status", "id");

-- CreateIndex
CREATE UNIQUE INDEX "applications_tenant_id_id_key" ON "applications"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "applications_tenant_id_reference_key" ON "applications"("tenant_id", "reference");

-- AddForeignKey
ALTER TABLE "applications" ADD CONSTRAINT "applications_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "applications" ADD CONSTRAINT "applications_tenant_id_branch_id_fkey" FOREIGN KEY ("tenant_id", "branch_id") REFERENCES "branches"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "applications"
  ADD CONSTRAINT "applications_source_check" CHECK ("source" IN ('online', 'office')),
  ADD CONSTRAINT "applications_gender_check" CHECK ("gender" IN ('female', 'male', 'other')),
  ADD CONSTRAINT "applications_relation_check" CHECK ("guardian_relation" IN ('father', 'mother', 'guardian')),
  ADD CONSTRAINT "applications_phone_check" CHECK ("guardian_phone" ~ '^\+92[0-9]{9,10}$'),
  ADD CONSTRAINT "applications_identity_check"
    CHECK (num_nonnulls("identity_sealed", "identity_hash", "identity_last4") IN (0, 3)),
  ADD CONSTRAINT "applications_consent_check"
    CHECK ("consent_version" <> '' AND "consent_language" IN ('en', 'ur', 'ur-Latn'));

ALTER TABLE "applications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "applications" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "applications" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);
REVOKE DELETE ON "applications" FROM ims_app;

-- A public form names the institute by its web name, before there is any login. ims_auth
-- then sees that one institute, while it is active.
CREATE POLICY "by_web_name" ON "tenants" FOR SELECT TO ims_auth
  USING ("slug" = current_setting('app.slug', true) AND "status" = 'active');
