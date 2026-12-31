-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "student_id" UUID,
ALTER COLUMN "application_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "student_guardians" ADD COLUMN     "is_main" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "documents_tenant_id_student_id_idx" ON "documents"("tenant_id", "student_id");

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_tenant_id_student_id_fkey" FOREIGN KEY ("tenant_id", "student_id") REFERENCES "students"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Until now every student had one guardian.
UPDATE "student_guardians" SET "is_main" = true;
UPDATE "documents" d SET "student_id" = s."id" FROM "students" s
  WHERE s."tenant_id" = d."tenant_id" AND s."application_id" = d."application_id";

CREATE UNIQUE INDEX "student_guardians_one_main" ON "student_guardians"("tenant_id", "student_id") WHERE "is_main";
ALTER TABLE "documents" ADD CONSTRAINT "documents_owner_check" CHECK (num_nonnulls("application_id", "student_id") >= 1);
