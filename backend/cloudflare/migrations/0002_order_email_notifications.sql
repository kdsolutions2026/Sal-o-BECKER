CREATE TABLE IF NOT EXISTS order_notifications (
  external_reference TEXT NOT NULL,
  channel TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'sending',
  attempts INTEGER NOT NULL DEFAULT 1,
  provider_message_id TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sent_at TEXT,
  PRIMARY KEY (external_reference, channel),
  FOREIGN KEY (external_reference) REFERENCES checkout_orders(external_reference)
);

CREATE INDEX IF NOT EXISTS idx_order_notifications_status
  ON order_notifications (status, updated_at DESC);
