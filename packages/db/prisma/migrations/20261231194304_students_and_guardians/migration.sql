-- AlterTable
ALTER TABLE "tenant_settings" ADD COLUMN "last_student_no" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "student_no_prefix" TEXT NOT NULL DEFAULT 'A';

-- CreateTable
CREATE TABLE "students" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "tenant_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "student_no" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "date_of_birth" DATE NOT NULL,
    "gender" TEXT,
    "identity_sealed" TEXT,
    "identity_hash" TEXT,
    "identity_last4" TEXT,
    "address" TEXT,
    "application_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "students_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "guardians" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "tenant_id" UUID NOT NULL,
    "user_id" UUID,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "whatsapp_consented_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "guardians_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_guardians" (
    "tenant_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "guardian_id" UUID NOT NULL,
    "relation" TEXT NOT NULL,

    CONSTRAINT "student_guardians_pkey" PRIMARY KEY ("tenant_id","student_id","guardian_id")
);

-- CreateIndex
CREATE INDEX "students_tenant_id_date_of_birth_idx" ON "students"("tenant_id", "date_of_birth");

-- CreateIndex
CREATE INDEX "students_tenant_id_identity_hash_idx" ON "students"("tenant_id", "identity_hash");

-- CreateIndex
CREATE UNIQUE INDEX "students_tenant_id_id_key" ON "students"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "students_tenant_id_student_no_key" ON "students"("tenant_id", "student_no");

-- CreateIndex
CREATE UNIQUE INDEX "students_tenant_id_application_id_key" ON "students"("tenant_id", "application_id");

-- CreateIndex
CREATE INDEX "guardians_tenant_id_phone_idx" ON "guardians"("tenant_id", "phone");

-- CreateIndex
CREATE UNIQUE INDEX "guardians_tenant_id_id_key" ON "guardians"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "student_guardians_tenant_id_guardian_id_idx" ON "student_guardians"("tenant_id", "guardian_id");

-- AddForeignKey
ALTER TABLE "students" ADD CONSTRAINT "students_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "students" ADD CONSTRAINT "students_tenant_id_branch_id_fkey" FOREIGN KEY ("tenant_id", "branch_id") REFERENCES "branches"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "students" ADD CONSTRAINT "students_tenant_id_application_id_fkey" FOREIGN KEY ("tenant_id", "application_id") REFERENCES "applications"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guardians" ADD CONSTRAINT "guardians_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guardians" ADD CONSTRAINT "guardians_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_guardians" ADD CONSTRAINT "student_guardians_tenant_id_student_id_fkey" FOREIGN KEY ("tenant_id", "student_id") REFERENCES "students"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_guardians" ADD CONSTRAINT "student_guardians_tenant_id_guardian_id_fkey" FOREIGN KEY ("tenant_id", "guardian_id") REFERENCES "guardians"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Letters only, so the number after them is always clear.
ALTER TABLE "tenant_settings"
  ADD CONSTRAINT "tenant_settings_student_no_check"
    CHECK ("student_no_prefix" ~ '^[A-Z]{1,6}$' AND "last_student_no" >= 0);
ALTER TABLE "students"
  ADD CONSTRAINT "students_gender_check" CHECK ("gender" IN ('female', 'male', 'other')),
  ADD CONSTRAINT "students_identity_check"
    CHECK (num_nonnulls("identity_sealed", "identity_hash", "identity_last4") IN (0, 3));
ALTER TABLE "guardians"
  ADD CONSTRAINT "guardians_phone_check" CHECK ("phone" ~ '^\+92[0-9]{9,10}$');
ALTER TABLE "student_guardians"
  ADD CONSTRAINT "student_guardians_relation_check" CHECK ("relation" IN ('father', 'mother', 'guardian'));

-- A number that was given is never taken back, whatever the code does.
CREATE FUNCTION student_no_goes_up() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.last_student_no < OLD.last_student_no THEN
    RAISE EXCEPTION 'last_student_no cannot go down' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "tenant_settings_student_no" BEFORE UPDATE OF "last_student_no" ON "tenant_settings"
  FOR EACH ROW EXECUTE FUNCTION student_no_goes_up();

ALTER TABLE "students" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "students" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "students" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

ALTER TABLE "guardians" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "guardians" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "guardians" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

ALTER TABLE "student_guardians" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "student_guardians" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "student_guardians" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

REVOKE DELETE ON "students", "guardians" FROM ims_app;
