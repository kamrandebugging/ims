-- CreateTable
CREATE TABLE "invitations" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "role" "membership_role" NOT NULL,
    "role_id" UUID,
    "all_branches" BOOLEAN NOT NULL DEFAULT false,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "accepted_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "invited_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invitations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invitation_branches" (
    "tenant_id" UUID NOT NULL,
    "invitation_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,

    CONSTRAINT "invitation_branches_pkey" PRIMARY KEY ("tenant_id","invitation_id","branch_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "invitations_token_hash_key" ON "invitations"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "invitations_tenant_id_id_key" ON "invitations"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_tenant_id_role_id_role_fkey" FOREIGN KEY ("tenant_id", "role_id", "role") REFERENCES "roles"("tenant_id", "id", "base") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_invited_by_fkey" FOREIGN KEY ("invited_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitation_branches" ADD CONSTRAINT "invitation_branches_tenant_id_invitation_id_fkey" FOREIGN KEY ("tenant_id", "invitation_id") REFERENCES "invitations"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitation_branches" ADD CONSTRAINT "invitation_branches_tenant_id_branch_id_fkey" FOREIGN KEY ("tenant_id", "branch_id") REFERENCES "branches"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "invitations"
  ADD CONSTRAINT "invitations_one_contact_check" CHECK (num_nonnulls("phone", "email") = 1),
  ADD CONSTRAINT "invitations_staff_role_check" CHECK ("role" NOT IN ('parent', 'student')),
  ADD CONSTRAINT "invitations_one_end_check" CHECK (num_nonnulls("accepted_at", "cancelled_at") <= 1);

-- One open invitation for a person in each institute.
CREATE UNIQUE INDEX "invitations_open_key" ON "invitations" ("tenant_id", coalesce("phone", "email"))
  WHERE "accepted_at" IS NULL AND "cancelled_at" IS NULL;

ALTER TABLE "invitations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invitations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "invitations" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

ALTER TABLE "invitation_branches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invitation_branches" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "invitation_branches" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

REVOKE DELETE ON "invitations", "invitation_branches" FROM ims_app;

-- The person with a link has no login yet. Whoever knows the token can learn which
-- institute it belongs to, and nothing else.
GRANT SELECT ("tenant_id", "token_hash") ON "invitations" TO ims_auth;
CREATE POLICY "own_link" ON "invitations" FOR SELECT TO ims_auth
  USING ("token_hash" = current_setting('app.link_hash'));
