-- Added by hand. Paid is the end: the payment, the transaction number and the times stay too.
CREATE TRIGGER "payment_attempts_keep_paid" BEFORE UPDATE ON "payment_attempts"
  FOR EACH ROW WHEN (OLD."status" = 'paid') EXECUTE FUNCTION keep_money_record();
