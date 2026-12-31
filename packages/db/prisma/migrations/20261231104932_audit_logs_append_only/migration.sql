-- The audit history is only added to and read. Removing old entries after the retention
-- period is a separate, controlled job that the application cannot run.
REVOKE UPDATE, DELETE ON "audit_logs" FROM ims_app;

-- A second lock, which also holds if a right is granted again by mistake.
CREATE FUNCTION "audit_logs_refuse_change"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs entries cannot be changed or removed';
END
$$;

CREATE TRIGGER "audit_logs_no_change"
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_refuse_change"();

CREATE TRIGGER "audit_logs_no_truncate"
  BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION "audit_logs_refuse_change"();
