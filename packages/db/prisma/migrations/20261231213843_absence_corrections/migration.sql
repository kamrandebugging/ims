-- AlterTable
ALTER TABLE "attendance_records" ADD COLUMN     "corrected_at" TIMESTAMPTZ(3);

ALTER TABLE "attendance_records"
  ADD CONSTRAINT "attendance_records_corrected_check" CHECK ("corrected_at" IS NULL OR "alerted_at" IS NOT NULL);
