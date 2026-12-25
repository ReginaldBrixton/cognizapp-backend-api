-- Track whether a user notification was accepted by the WhatsApp gateway.
ALTER TABLE auth.notifications
  ADD COLUMN IF NOT EXISTS delivered_whatsapp BOOLEAN NOT NULL DEFAULT FALSE;
