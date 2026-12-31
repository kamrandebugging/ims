-- CreateTable
CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "tenant_id" UUID NOT NULL,
    "queue" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "request_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(3),
    "failed_at" TIMESTAMPTZ(3),

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- The six queues of the system architecture.
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_queue_check"
  CHECK ("queue" IN ('messages', 'payments', 'documents', 'reports', 'scheduling', 'scheduled'));

-- The relay only ever looks for events that are still waiting.
CREATE INDEX "outbox_events_waiting_idx" ON "outbox_events" ("created_at", "id")
  WHERE "published_at" IS NULL AND "failed_at" IS NULL;

-- One institute can never read or add another institute's events. With no institute
-- set, the query fails instead of returning rows.
ALTER TABLE "outbox_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "outbox_events" FORCE ROW LEVEL SECURITY;

CREATE POLICY "tenant_only" ON "outbox_events" TO ims_app
  USING ("tenant_id" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id')::uuid);

-- The worker's relay reads the events of every institute (infra/postgres/relay-role.sql).
CREATE POLICY "relay" ON "outbox_events" TO ims_relay USING (true) WITH CHECK (true);

-- The application only adds events. The relay only records what happened to them.
REVOKE UPDATE, DELETE ON "outbox_events" FROM ims_app;
GRANT SELECT, UPDATE ("published_at", "failed_at") ON "outbox_events" TO ims_relay;
