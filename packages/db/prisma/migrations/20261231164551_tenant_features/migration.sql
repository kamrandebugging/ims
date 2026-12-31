-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "plan" TEXT NOT NULL DEFAULT 'trial';

-- CreateTable
CREATE TABLE "tenant_features" (
    "tenant_id" UUID NOT NULL,
    "feature" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_features_pkey" PRIMARY KEY ("tenant_id","feature")
);

-- AddForeignKey
ALTER TABLE "tenant_features" ADD CONSTRAINT "tenant_features_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The only plan until story 27.
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_plan_check" CHECK ("plan" IN ('trial'));
ALTER TABLE "tenant_features" ADD CONSTRAINT "tenant_features_feature_check"
  CHECK ("feature" IN ('admissions', 'attendance', 'messages', 'fees', 'installments',
    'family_vouchers', 'online_payments', 'expenses', 'teacher_shares', 'partner_shares',
    'parent_portal', 'reports'));

-- Every feature gets a row. The ones that do not suit the type start switched off.
CREATE FUNCTION "add_default_features"("institute" uuid, "kind" tenant_type) RETURNS void
LANGUAGE sql SET search_path = public AS $$
  INSERT INTO tenant_features (tenant_id, feature, enabled)
  SELECT institute, f.feature, NOT (add_default_features.kind::text = ANY (f.off_for))
  FROM (VALUES
    ('admissions', '{}'::text[]),
    ('attendance', '{}'),
    ('messages', '{}'),
    ('fees', '{}'),
    ('installments', '{school}'),
    ('family_vouchers', '{academy,college}'),
    ('online_payments', '{}'),
    ('expenses', '{}'),
    ('teacher_shares', '{school,college}'),
    ('partner_shares', '{}'),
    ('parent_portal', '{}'),
    ('reports', '{}')
  ) AS f(feature, off_for);
$$;

-- Every new institute gets them, whatever creates it.
CREATE FUNCTION "add_features_to_new_institute"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  PERFORM add_default_features(NEW.id, NEW.type);
  RETURN NEW;
END
$$;

CREATE TRIGGER "tenants_default_features" AFTER INSERT ON "tenants"
  FOR EACH ROW EXECUTE FUNCTION "add_features_to_new_institute"();

-- Institutes that exist already. See the roles migration about FORCE.
ALTER TABLE "tenants" NO FORCE ROW LEVEL SECURITY;
SELECT add_default_features("id", "type") FROM "tenants";
ALTER TABLE "tenants" FORCE ROW LEVEL SECURITY;

ALTER TABLE "tenant_features" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_features" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "tenant_features" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

-- A feature is switched off, not removed.
REVOKE DELETE ON "tenant_features" FROM ims_app;
