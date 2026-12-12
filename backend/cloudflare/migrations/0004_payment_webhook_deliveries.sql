CREATE TABLE IF NOT EXISTS payment_webhook_deliveries (
  delivery_id TEXT PRIMARY KEY NOT NULL,
  lease_id TEXT NOT NULL,
  lease_until INTEGER NOT NULL,
  completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_payment_webhook_deliveries_created_at
  ON payment_webhook_deliveries (created_at);
