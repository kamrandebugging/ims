-- The application has no right to change a payment. This also stops everybody else, such as
-- a migration or a person with a database tool. A mistake gets a reversal beside it.
CREATE FUNCTION keep_money_record() RETURNS trigger
  LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'A record of money cannot be changed or deleted.' USING ERRCODE = 'restrict_violation';
END $$;

CREATE TRIGGER "payments_keep"
  BEFORE DELETE OR UPDATE OF "id", "tenant_id", "branch_id", "student_id", "provider",
    "receipt_no", "amount_paisa", "paid_on", "received_by", "created_at" ON "payments"
  FOR EACH ROW EXECUTE FUNCTION keep_money_record();
CREATE TRIGGER "payment_allocations_keep" BEFORE UPDATE OR DELETE ON "payment_allocations"
  FOR EACH ROW EXECUTE FUNCTION keep_money_record();
CREATE TRIGGER "advance_entries_keep" BEFORE UPDATE OR DELETE ON "advance_entries"
  FOR EACH ROW EXECUTE FUNCTION keep_money_record();

-- TRUNCATE skips the triggers of the rows.
CREATE TRIGGER "payments_keep_all" BEFORE TRUNCATE ON "payments"
  FOR EACH STATEMENT EXECUTE FUNCTION keep_money_record();
CREATE TRIGGER "payment_allocations_keep_all" BEFORE TRUNCATE ON "payment_allocations"
  FOR EACH STATEMENT EXECUTE FUNCTION keep_money_record();
CREATE TRIGGER "advance_entries_keep_all" BEFORE TRUNCATE ON "advance_entries"
  FOR EACH STATEMENT EXECUTE FUNCTION keep_money_record();
