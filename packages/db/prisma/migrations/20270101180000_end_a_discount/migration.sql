-- A discount moves with a student, so the office can end it early. A last day before the
-- first day means that it never counts.
ALTER TABLE "discounts" DROP CONSTRAINT "discounts_dates_check";
ALTER TABLE "discounts"
  ADD CONSTRAINT "discounts_dates_check" CHECK ("ends_on" >= "starts_on" - 1);

GRANT UPDATE ("ends_on") ON "discounts" TO ims_app;

-- It can end earlier, and never later: that is a new discount, with its own approval.
CREATE FUNCTION "discount_only_ends_earlier"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'A discount can only end earlier.' USING ERRCODE = 'check_violation';
END
$$;
CREATE TRIGGER "discounts_only_end_earlier" BEFORE UPDATE OF "ends_on" ON "discounts"
  FOR EACH ROW WHEN (NEW."ends_on" > OLD."ends_on")
  EXECUTE FUNCTION "discount_only_ends_earlier"();
