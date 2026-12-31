-- CreateEnum
CREATE TYPE "branch_status" AS ENUM ('active', 'inactive');

-- AlterTable
ALTER TABLE "branches" ADD COLUMN     "address" TEXT,
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "status" "branch_status" NOT NULL DEFAULT 'active';

-- One digit more than a person's number: an office can have a 111 number with an area code.
ALTER TABLE "branches" ADD CONSTRAINT "branches_phone_check"
  CHECK ("phone" ~ '^\+92[0-9]{9,11}$');

-- "Main branch" and "main Branch" are the same name.
CREATE UNIQUE INDEX "branches_name_key" ON "branches" ("tenant_id", lower("name"));

-- A branch is made inactive, so the records that name it stay readable.
REVOKE DELETE ON "branches" FROM ims_app;
