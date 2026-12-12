import type { CheckoutOrderRow, OrderNotificationRow, PendingOrderRecord } from "./types";

function toCents(value: number) {
  return Math.round(Number(value || 0) * 100);
}

function serialize(value: unknown) {
  return JSON.stringify(value ?? null);
}

function paymentSnapshot(payment: Record<string, any>) {
  const transaction = payment.point_of_interaction?.transaction_data;
  return {
    id: payment.id,
    status: payment.status,
    status_detail: payment.status_detail,
    payment_method_id: payment.payment_method_id,
    transaction_amount: payment.transaction_amount,
    external_reference: payment.external_reference,
    point_of_interaction: {
      transaction_data: {
        qr_code: transaction?.qr_code,
        qr_code_base64: transaction?.qr_code_base64,
        ticket_url: transaction?.ticket_url,
      },
    },
    transaction_details: { external_resource_url: payment.transaction_details?.external_resource_url },
  };
}

export async function createOrGetPendingOrder(db: D1Database, record: PendingOrderRecord) {
  await db
    .prepare(
      `INSERT OR IGNORE INTO checkout_orders (
        id, request_id, external_reference, status, payment_method_id,
        buyer_name, buyer_email, buyer_phone, notes,
        shipping_mode, shipping_zip, shipping_label,
        shipping_street, shipping_number, shipping_neighborhood,
        shipping_city, shipping_state, shipping_complement,
        subtotal_amount_cents, shipping_amount_cents, total_amount_cents,
        cart_items, mercado_pago_payload
      ) VALUES (?, ?, ?, 'creating', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      record.id,
      record.requestId,
      record.externalReference,
      record.paymentMethodId,
      record.buyerName,
      record.buyerEmail,
      record.buyerPhone,
      record.notes,
      record.shippingMode,
      record.shippingZip,
      record.shippingLabel,
      record.shippingStreet,
      record.shippingNumber,
      record.shippingNeighborhood,
      record.shippingCity,
      record.shippingState,
      record.shippingComplement,
      toCents(record.subtotalAmount),
      toCents(record.shippingAmount),
      toCents(record.totalAmount),
      serialize(record.cartItems),
      record.paymentDigest,
    )
    .run();

  return getOrderByRequestId(db, record.requestId);
}

export async function getOrderByRequestId(db: D1Database, requestId: string) {
  return db
    .prepare(
      `SELECT id, created_at, request_id, external_reference, payment_id, status,
        status_detail, payment_method_id, subtotal_amount_cents, shipping_amount_cents,
        total_amount_cents, mercado_pago_payload, mercado_pago_response
       FROM checkout_orders
       WHERE request_id = ?
       LIMIT 1`,
    )
    .bind(requestId)
    .first<CheckoutOrderRow>();
}

export async function hasOrderPayment(db: D1Database, externalReference: string, paymentId: string) {
  return db
    .prepare("SELECT 1 FROM checkout_orders WHERE external_reference = ? AND payment_id = ?")
    .bind(externalReference, paymentId)
    .first();
}

export async function storePaymentResult(
  db: D1Database,
  externalReference: string,
  payment: Record<string, any>,
) {
  return db
    .prepare(
      `UPDATE checkout_orders
       SET payment_id = ?, status = ?, status_detail = ?, payment_method_id = ?,
           mercado_pago_response = ?, last_error = NULL,
           updated_at = CURRENT_TIMESTAMP
       WHERE external_reference = ? AND mercado_pago_response IS NULL`,
    )
    .bind(
      String(payment.id || "") || null,
      String(payment.status || "pending"),
      String(payment.status_detail || "") || null,
      String(payment.payment_method_id || "") || null,
      serialize(paymentSnapshot(payment)),
      externalReference,
    )
    .run();
}

export async function storePaymentError(db: D1Database, externalReference: string, error: unknown) {
  const status = Number((error as { status?: number })?.status || 500);
  return db
    .prepare(
      `UPDATE checkout_orders
       SET status = 'payment_error', last_error = ?, updated_at = CURRENT_TIMESTAMP
       WHERE external_reference = ? AND mercado_pago_response IS NULL`,
    )
    .bind(
      serialize({ status }),
      externalReference,
    )
    .run();
}

export async function claimWebhookDelivery(db: D1Database, deliveryId: string, leaseId: string) {
  const result = await db
    .prepare(
      `INSERT INTO payment_webhook_deliveries (delivery_id, lease_id, lease_until)
       VALUES (?, ?, unixepoch() + 120)
       ON CONFLICT(delivery_id) DO UPDATE SET
         lease_id = excluded.lease_id, lease_until = excluded.lease_until
       WHERE completed = 0 AND lease_until <= unixepoch()`,
    )
    .bind(deliveryId, leaseId)
    .run();
  if (result.meta.changes > 0) return "claimed";

  const completed = await db
    .prepare("SELECT completed FROM payment_webhook_deliveries WHERE delivery_id = ?")
    .bind(deliveryId)
    .first<number>("completed");
  return completed === 1 ? "completed" : "in-progress";
}

export async function finishWebhookDelivery(db: D1Database, deliveryId: string, leaseId: string, completed: boolean) {
  return db
    .prepare("UPDATE payment_webhook_deliveries SET completed = ?, lease_until = 0 WHERE delivery_id = ? AND lease_id = ?")
    .bind(Number(completed), deliveryId, leaseId)
    .run();
}

export async function updateOrderFromWebhook(
  db: D1Database,
  payment: Record<string, any>,
) {
  const externalReference = String(payment.external_reference || "").trim();
  const paymentId = String(payment.id || "").trim();
  if (!externalReference || !paymentId || payment.currency_id !== "BRL") return false;

  const result = await db
    .prepare(
      `UPDATE checkout_orders
       SET payment_id = ?, status = ?, status_detail = ?, payment_method_id = ?,
           mercado_pago_response = ?, last_error = NULL,
           updated_at = CURRENT_TIMESTAMP
       WHERE external_reference = ? AND (payment_id IS NULL OR payment_id = ?) AND total_amount_cents = ?`,
    )
    .bind(
      paymentId,
      String(payment.status || "pending"),
      String(payment.status_detail || "") || null,
      String(payment.payment_method_id || "") || null,
      serialize(paymentSnapshot(payment)),
      externalReference,
      paymentId,
      toCents(payment.transaction_amount),
    )
    .run();
  return result.meta.changes > 0;
}

export async function purgeCheckoutDiagnostics(db: D1Database) {
  await db.batch([
    db.prepare("DELETE FROM payment_webhook_deliveries WHERE created_at < datetime('now', '-7 days')"),
    db.prepare(
      `UPDATE checkout_orders
       SET buyer_name = NULL, buyer_email = NULL, buyer_phone = NULL, notes = NULL,
           shipping_zip = NULL, shipping_street = NULL, shipping_number = NULL,
           shipping_neighborhood = NULL, shipping_city = NULL, shipping_state = NULL,
           shipping_complement = NULL, mercado_pago_payload = 'expired', last_error = NULL
       WHERE created_at < datetime('now', '-30 days') AND payment_id IS NULL
         AND status IN ('creating', 'payment_error') AND mercado_pago_payload LIKE 'sha256:%'`,
    ),
  ]);
}

export async function getApprovedOrderForNotification(
  db: D1Database,
  externalReference: string,
) {
  return db
    .prepare(
      `SELECT external_reference, payment_id, status,
        buyer_name, buyer_email, buyer_phone, notes,
        shipping_mode, shipping_zip, shipping_label,
        shipping_street, shipping_number, shipping_neighborhood,
        shipping_city, shipping_state, shipping_complement,
        subtotal_amount_cents, shipping_amount_cents, total_amount_cents,
        cart_items
       FROM checkout_orders
       WHERE external_reference = ? AND status = 'approved'
       LIMIT 1`,
    )
    .bind(externalReference)
    .first<OrderNotificationRow>();
}

export async function claimOrderEmailNotification(
  db: D1Database,
  externalReference: string,
  channel: string,
) {
  const inserted = await db
    .prepare(
      `INSERT OR IGNORE INTO order_notifications (
        external_reference, channel, status, attempts
      ) VALUES (?, ?, 'sending', 1)`,
    )
    .bind(externalReference, channel)
    .run();

  if (Number(inserted.meta?.changes || 0) > 0) return true;

  const retried = await db
    .prepare(
      `UPDATE order_notifications
       SET status = 'sending', attempts = attempts + 1, last_error = NULL,
           updated_at = CURRENT_TIMESTAMP
       WHERE external_reference = ? AND channel = ? AND status = 'failed'`,
    )
    .bind(externalReference, channel)
    .run();

  return Number(retried.meta?.changes || 0) > 0;
}

export async function markOrderEmailSent(
  db: D1Database,
  externalReference: string,
  channel: string,
  providerMessageId: string,
) {
  return db
    .prepare(
      `UPDATE order_notifications
       SET status = 'sent', provider_message_id = ?, last_error = NULL,
           sent_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE external_reference = ? AND channel = ?`,
    )
    .bind(providerMessageId || null, externalReference, channel)
    .run();
}

export async function markOrderEmailFailed(
  db: D1Database,
  externalReference: string,
  channel: string,
) {
  return db
    .prepare(
      `UPDATE order_notifications
       SET status = 'failed', last_error = ?, updated_at = CURRENT_TIMESTAMP
       WHERE external_reference = ? AND channel = ?`,
    )
    .bind("Falha no envio do e-mail.", externalReference, channel)
    .run();
}

export function parseStoredPayment(row: CheckoutOrderRow | null) {
  if (!row?.mercado_pago_response) return null;
  try {
    return JSON.parse(row.mercado_pago_response) as Record<string, any>;
  } catch {
    return null;
  }
}
