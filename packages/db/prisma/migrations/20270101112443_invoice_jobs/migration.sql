-- The invoices of a month are background work too. The new rule allows more than the old one.
ALTER TABLE "jobs" DROP CONSTRAINT "jobs_kind_check";
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_kind_check"
  CHECK ("kind" IN ('student.import', 'invoice.generate'));
