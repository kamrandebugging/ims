-- The system never adds a fine. Only the owner does, with the amount that the owner types.
-- The line keeps the kind late_fee. Each change is a new line with the difference, so the
-- lines of an invoice are still only added.
DROP INDEX "invoice_items_one_late_fee";
ALTER TABLE "invoice_items" DROP CONSTRAINT "invoice_items_amount_check";
ALTER TABLE "invoice_items"
  ADD CONSTRAINT "invoice_items_amount_check" CHECK (
    CASE "kind"
      WHEN 'discount' THEN "amount_paisa" < 0
      WHEN 'late_fee' THEN "amount_paisa" <> 0
      ELSE "amount_paisa" > 0
    END);

INSERT INTO "permissions" ("key") VALUES ('fine.manage');

-- The roles of a new institute, with the new right for the owner.
CREATE OR REPLACE FUNCTION "add_default_roles"("institute" uuid) RETURNS void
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
      ('owner', 'fine.manage', 'all'),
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

-- The owners of institutes that exist already. The owner of the tables is held to
-- Row-Level Security too, so it is lifted inside the transaction of the migration.
ALTER TABLE "roles" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("tenant_id", "role_id", "permission", "scope")
  SELECT "tenant_id", "id", 'fine.manage', 'all' FROM "roles"
  WHERE "base" = 'owner' AND "is_system";
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
ALTER TABLE "roles" FORCE ROW LEVEL SECURITY;
