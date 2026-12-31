-- AlterTable
ALTER TABLE "applications" ADD COLUMN "form_hash" TEXT;

-- CreateIndex
CREATE INDEX "applications_tenant_id_form_hash_idx" ON "applications"("tenant_id", "form_hash");
