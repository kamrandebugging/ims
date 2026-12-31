-- CreateTable
CREATE TABLE "tenant_settings" (
    "tenant_id" UUID NOT NULL,
    "grouping" TEXT NOT NULL,
    "fee_basis" TEXT NOT NULL,
    "attendance_mode" TEXT NOT NULL,
    "exam_style" TEXT NOT NULL,
    "invoice_day" INTEGER NOT NULL DEFAULT 1,
    "due_day" INTEGER NOT NULL DEFAULT 10,
    "grace_days" INTEGER NOT NULL DEFAULT 5,
    "late_fee_paisa" BIGINT,
    "full_fee_until_day" INTEGER NOT NULL DEFAULT 15,
    "late_join_percent" INTEGER NOT NULL DEFAULT 50,
    "payment_order" TEXT NOT NULL DEFAULT 'oldest_first',
    "apply_advance" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_settings_pkey" PRIMARY KEY ("tenant_id")
);

-- AddForeignKey
ALTER TABLE "tenant_settings" ADD CONSTRAINT "tenant_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Days stop at 28, so that every month has them.
ALTER TABLE "tenant_settings"
  ADD CONSTRAINT "tenant_settings_grouping_check"
    CHECK ("grouping" IN ('course_batch', 'class_section', 'program_semester')),
  ADD CONSTRAINT "tenant_settings_fee_basis_check"
    CHECK ("fee_basis" IN ('course', 'monthly', 'semester')),
  ADD CONSTRAINT "tenant_settings_attendance_mode_check"
    CHECK ("attendance_mode" IN ('batch', 'daily', 'lecture')),
  ADD CONSTRAINT "tenant_settings_exam_style_check"
    CHECK ("exam_style" IN ('tests', 'terms', 'midterm_final')),
  ADD CONSTRAINT "tenant_settings_payment_order_check"
    CHECK ("payment_order" IN ('oldest_first', 'chosen_by_staff')),
  ADD CONSTRAINT "tenant_settings_days_check"
    CHECK ("invoice_day" BETWEEN 1 AND 28 AND "due_day" BETWEEN 1 AND 28
      AND "full_fee_until_day" BETWEEN 1 AND 28 AND "grace_days" BETWEEN 0 AND 60),
  ADD CONSTRAINT "tenant_settings_amounts_check"
    CHECK ("late_fee_paisa" > 0 AND "late_join_percent" BETWEEN 0 AND 100);

-- The other columns have the approved fee defaults.
CREATE FUNCTION "add_default_settings"("institute" uuid, "kind" tenant_type) RETURNS void
LANGUAGE sql SET search_path = public AS $$
  INSERT INTO tenant_settings (tenant_id, grouping, fee_basis, attendance_mode, exam_style)
  SELECT institute, d.grouping, d.fee_basis, d.attendance_mode, d.exam_style
  FROM (VALUES
    ('academy', 'course_batch', 'course', 'batch', 'tests'),
    ('school', 'class_section', 'monthly', 'daily', 'terms'),
    ('college', 'program_semester', 'semester', 'lecture', 'midterm_final')
  ) AS d(kind, grouping, fee_basis, attendance_mode, exam_style)
  WHERE d.kind = add_default_settings.kind::text;
$$;

-- Every new institute gets them, whatever creates it.
CREATE FUNCTION "add_settings_to_new_institute"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  PERFORM add_default_settings(NEW.id, NEW.type);
  RETURN NEW;
END
$$;

CREATE TRIGGER "tenants_default_settings" AFTER INSERT ON "tenants"
  FOR EACH ROW EXECUTE FUNCTION "add_settings_to_new_institute"();

-- Institutes that exist already. See the roles migration about FORCE.
ALTER TABLE "tenants" NO FORCE ROW LEVEL SECURITY;
SELECT add_default_settings("id", "type") FROM "tenants";
ALTER TABLE "tenants" FORCE ROW LEVEL SECURITY;

ALTER TABLE "tenant_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "tenant_settings" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

-- An institute always has settings.
REVOKE DELETE ON "tenant_settings" FROM ims_app;
