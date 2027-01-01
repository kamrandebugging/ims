-- An approval is final, because it made a student. A rejection can be taken back: the
-- application is new again, and the audit log keeps the rejection with its reason.
CREATE OR REPLACE FUNCTION application_decided_once() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> OLD.status AND OLD.status <> 'new'
    AND NOT (OLD.status = 'rejected' AND NEW.status = 'new') THEN
    RAISE EXCEPTION 'a decided application cannot change its status' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
