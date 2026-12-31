-- AlterEnum
ALTER TYPE "file_status" ADD VALUE 'linked';
ALTER TYPE "file_status" ADD VALUE 'removed';

-- AlterTable
ALTER TABLE "files" ALTER COLUMN "created_by" DROP NOT NULL;

-- CreateTable
CREATE TABLE "documents" (
    "tenant_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("tenant_id","file_id")
);

-- CreateIndex
CREATE INDEX "documents_tenant_id_application_id_idx" ON "documents"("tenant_id", "application_id");

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_tenant_id_application_id_fkey" FOREIGN KEY ("tenant_id", "application_id") REFERENCES "applications"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "documents"
  ADD CONSTRAINT "documents_kind_check" CHECK ("kind" IN ('photo', 'birth_certificate', 'previous_result', 'other'));

-- Wider than before, so the previous version keeps working.
ALTER TABLE "files"
  DROP CONSTRAINT "files_purpose_check",
  DROP CONSTRAINT "files_content_type_check",
  ADD CONSTRAINT "files_purpose_check" CHECK ("purpose" IN ('logo', 'application_document')),
  ADD CONSTRAINT "files_content_type_check"
    CHECK ("content_type" IN ('image/png', 'image/jpeg') OR ("purpose" <> 'logo' AND "content_type" = 'application/pdf')),
  ADD CONSTRAINT "files_creator_check" CHECK ("purpose" <> 'logo' OR "created_by" IS NOT NULL);

ALTER TABLE "documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "documents" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "documents" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);
REVOKE DELETE ON "documents" FROM ims_app;
