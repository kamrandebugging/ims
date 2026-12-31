-- CreateTable
CREATE TABLE "academic_sessions" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "is_current" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "academic_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "academic_sessions_tenant_id_id_key" ON "academic_sessions"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "academic_sessions" ADD CONSTRAINT "academic_sessions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Lets one constraint compare the institute and the dates. Part of PostgreSQL.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- A day belongs to one session at most. The API gives the clear message; these are the
-- last line.
ALTER TABLE "academic_sessions"
  ADD CONSTRAINT "academic_sessions_dates_check" CHECK ("end_date" > "start_date"),
  ADD CONSTRAINT "academic_sessions_no_overlap"
    EXCLUDE USING gist ("tenant_id" WITH =, daterange("start_date", "end_date", '[]') WITH &&);

CREATE UNIQUE INDEX "academic_sessions_name_key" ON "academic_sessions" ("tenant_id", lower("name"));
CREATE UNIQUE INDEX "academic_sessions_one_current" ON "academic_sessions" ("tenant_id") WHERE "is_current";

ALTER TABLE "academic_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "academic_sessions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "academic_sessions" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

-- Reports need the old ones.
REVOKE DELETE ON "academic_sessions" FROM ims_app;
