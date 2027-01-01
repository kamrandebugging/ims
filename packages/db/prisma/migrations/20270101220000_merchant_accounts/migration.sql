-- CreateTable
CREATE TABLE "merchant_accounts" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "tenant_id" UUID NOT NULL,
    "gateway" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "merchant_id" TEXT NOT NULL,
    "keys_sealed" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "merchant_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "merchant_accounts_tenant_id_id_key" ON "merchant_accounts"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "merchant_accounts_tenant_id_gateway_key" ON "merchant_accounts"("tenant_id", "gateway");

-- CreateIndex
CREATE UNIQUE INDEX "merchant_accounts_gateway_merchant_id_key" ON "merchant_accounts"("gateway", "merchant_id");

-- AddForeignKey
ALTER TABLE "merchant_accounts" ADD CONSTRAINT "merchant_accounts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Added by hand.
ALTER TABLE "merchant_accounts"
  ADD CONSTRAINT "merchant_accounts_gateway_check" CHECK ("gateway" ~ '^[a-z][a-z0-9_]{1,29}$' AND "gateway" <> 'cash'),
  ADD CONSTRAINT "merchant_accounts_mode_check" CHECK ("mode" IN ('test', 'live')),
  ADD CONSTRAINT "merchant_accounts_status_check" CHECK ("status" IN ('active', 'disabled'));

ALTER TABLE "merchant_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "merchant_accounts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_only" ON "merchant_accounts" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

-- Payments name their account, so it is disabled and never removed.
REVOKE DELETE ON "merchant_accounts" FROM ims_app;
