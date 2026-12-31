-- An invoice is made and due in the same month. The defaults are 1 and 10.
ALTER TABLE "tenant_settings" ADD CONSTRAINT "tenant_settings_day_order_check"
  CHECK ("due_day" >= "invoice_day");
