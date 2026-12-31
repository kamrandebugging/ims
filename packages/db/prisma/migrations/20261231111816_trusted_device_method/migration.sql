-- The table is new in this release and still empty, so the column needs no default.
ALTER TABLE "trusted_devices" ADD COLUMN "method" TEXT NOT NULL;

ALTER TABLE "trusted_devices" ADD CONSTRAINT "trusted_devices_method_check"
  CHECK ("method" IN ('authenticator', 'message_code'));
