-- AlterTable
ALTER TABLE "memberships" ADD COLUMN     "role_id" UUID;

-- CreateTable
CREATE TABLE "permissions" (
    "key" TEXT NOT NULL,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "base" "membership_role" NOT NULL,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_permissions" (
    "tenant_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "permission" TEXT NOT NULL,
    "scope" TEXT NOT NULL,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("tenant_id","role_id","permission")
);

-- CreateIndex
CREATE UNIQUE INDEX "roles_tenant_id_name_key" ON "roles"("tenant_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "roles_tenant_id_id_key" ON "roles"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "roles_tenant_id_id_base_key" ON "roles"("tenant_id", "id", "base");

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_tenant_id_role_id_role_fkey" FOREIGN KEY ("tenant_id", "role_id", "role") REFERENCES "roles"("tenant_id", "id", "base") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roles" ADD CONSTRAINT "roles_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_tenant_id_role_id_fkey" FOREIGN KEY ("tenant_id", "role_id") REFERENCES "roles"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_fkey" FOREIGN KEY ("permission") REFERENCES "permissions"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Each scope is one of two words.
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_scope_check"
  CHECK ("scope" IN ('all', 'own'));

-- The list of rights is part of the code. The application only reads it.
INSERT INTO "permissions" ("key") VALUES
  ('institute.manage'), ('staff.manage'), ('student.manage'), ('student.view'),
  ('attendance.mark'), ('marks.enter'), ('schedule.manage'), ('schedule.view'),
  ('availability.manage'), ('availability.request'), ('fee.view'), ('cash.create'),
  ('discount.create'), ('discount.request'), ('refund.approve'), ('refund.request'),
  ('profit.view'), ('share.view_own'), ('message.send'), ('message.send_fee'),
  ('audit.view');
REVOKE INSERT, UPDATE, DELETE ON "permissions" FROM ims_app;

-- The six roles of an institute, from the permission table of the login design.
CREATE FUNCTION "add_default_roles"("institute" uuid) RETURNS void
LANGUAGE sql SET search_path = public AS $$
  INSERT INTO roles (tenant_id, name, base, is_system)
  SELECT institute, initcap(base::text), base, true
  FROM unnest(enum_range(NULL::membership_role)) AS base;

  INSERT INTO role_permissions (tenant_id, role_id, permission, scope)
  SELECT institute, r.id, d.permission, d.scope
  FROM roles r
  JOIN (
    SELECT b.base::membership_role AS base, p.permission, 'all' AS scope
    FROM unnest(ARRAY['owner', 'admin']) AS b(base),
      unnest(ARRAY['institute.manage', 'staff.manage', 'student.manage', 'student.view',
        'attendance.mark', 'marks.enter', 'schedule.manage', 'schedule.view',
        'availability.manage', 'fee.view', 'cash.create', 'discount.create',
        'message.send', 'audit.view']) AS p(permission)
    UNION ALL
    SELECT v.base::membership_role, v.permission, v.scope
    FROM (VALUES
      ('owner', 'refund.approve', 'all'),
      ('owner', 'profit.view', 'all'),
      ('owner', 'share.view_own', 'own'),
      ('admin', 'refund.request', 'all'),
      ('admin', 'share.view_own', 'own'),
      ('teacher', 'student.view', 'own'),
      ('teacher', 'attendance.mark', 'own'),
      ('teacher', 'marks.enter', 'own'),
      ('teacher', 'schedule.view', 'own'),
      ('teacher', 'availability.request', 'own'),
      ('teacher', 'share.view_own', 'own'),
      ('accountant', 'student.view', 'all'),
      ('accountant', 'fee.view', 'all'),
      ('accountant', 'cash.create', 'all'),
      ('accountant', 'discount.request', 'all'),
      ('accountant', 'refund.request', 'all'),
      ('accountant', 'profit.view', 'all'),
      ('accountant', 'message.send_fee', 'all'),
      ('accountant', 'share.view_own', 'own'),
      ('parent', 'student.view', 'own'),
      ('parent', 'schedule.view', 'own'),
      ('parent', 'fee.view', 'own'),
      ('student', 'student.view', 'own'),
      ('student', 'schedule.view', 'own'),
      ('student', 'fee.view', 'own')
    ) AS v(base, permission, scope)
  ) AS d ON d.base = r.base
  WHERE r.tenant_id = institute AND r.is_system;
$$;

-- Every new institute gets them, whatever creates it.
CREATE FUNCTION "add_roles_to_new_institute"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  PERFORM add_default_roles(NEW.id);
  RETURN NEW;
END
$$;

CREATE TRIGGER "tenants_default_roles" AFTER INSERT ON "tenants"
  FOR EACH ROW EXECUTE FUNCTION "add_roles_to_new_institute"();

-- Institutes that exist already. The owner of the table is held to Row-Level Security
-- too, so it is lifted for this one statement, inside the migration's transaction.
ALTER TABLE "tenants" NO FORCE ROW LEVEL SECURITY;
SELECT add_default_roles("id") FROM "tenants";
ALTER TABLE "tenants" FORCE ROW LEVEL SECURITY;

-- An institute sees and changes its own roles only.
ALTER TABLE "roles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "roles" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "roles" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

ALTER TABLE "role_permissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "role_permissions" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);
