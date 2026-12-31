-- AlterTable
ALTER TABLE "applications" ADD COLUMN "decided_at" TIMESTAMPTZ(3),
ADD COLUMN "decided_by" UUID,
ADD COLUMN "rejection_reason" TEXT;

-- AddForeignKey
ALTER TABLE "applications" ADD CONSTRAINT "applications_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "applications"
  ADD CONSTRAINT "applications_decision_check"
    CHECK (("status" = 'new') = ("decided_at" IS NULL) AND ("decided_at" IS NULL) = ("decided_by" IS NULL)),
  ADD CONSTRAINT "applications_rejection_check"
    CHECK (("status" = 'rejected') = ("rejection_reason" IS NOT NULL));

-- A decision is final.
CREATE FUNCTION application_decided_once() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'new' AND NEW.status <> OLD.status THEN
    RAISE EXCEPTION 'a decided application cannot change its status' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "applications_decided_once" BEFORE UPDATE OF "status" ON "applications"
  FOR EACH ROW EXECUTE FUNCTION application_decided_once();
