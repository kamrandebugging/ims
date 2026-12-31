-- AlterTable
ALTER TABLE "class_sessions" ADD COLUMN     "substitute_id" UUID;

-- CreateIndex
CREATE INDEX "class_sessions_tenant_id_substitute_id_date_idx" ON "class_sessions"("tenant_id", "substitute_id", "date");

-- AddForeignKey
ALTER TABLE "class_sessions" ADD CONSTRAINT "class_sessions_tenant_id_substitute_id_fkey" FOREIGN KEY ("tenant_id", "substitute_id") REFERENCES "memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
