-- AlterTable
ALTER TABLE "applications" ADD COLUMN "consent_method" TEXT NOT NULL DEFAULT 'online_form',
ADD COLUMN "entered_by" UUID;

-- AddForeignKey
ALTER TABLE "applications" ADD CONSTRAINT "applications_entered_by_fkey" FOREIGN KEY ("entered_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "applications"
  ADD CONSTRAINT "applications_consent_method_check" CHECK ("consent_method" IN ('online_form', 'paper', 'spoken')),
  ADD CONSTRAINT "applications_entered_by_check" CHECK (("source" = 'office') = ("entered_by" IS NOT NULL)),
  ADD CONSTRAINT "applications_office_consent_check" CHECK (("source" = 'online') = ("consent_method" = 'online_form'));
