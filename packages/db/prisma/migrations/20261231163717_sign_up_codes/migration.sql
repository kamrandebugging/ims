-- A code that proves the phone number of a new owner.
ALTER TYPE "login_code_purpose" ADD VALUE 'sign_up';

-- That code is sent before the institute exists, under an id reserved for the message.
-- Row-Level Security on the table is unchanged: an event is still visible to one institute.
ALTER TABLE "outbox_events" DROP CONSTRAINT "outbox_events_tenant_id_fkey";
