export interface Env {
  DB: D1Database;
  PAYMENT_LIMIT: RateLimit;
  PAYMENT_STATUS_LIMIT: RateLimit;
  SHIPPING_LIMIT: RateLimit;
  WEBHOOK_LIMIT: RateLimit;
  ALLOWED_ORIGINS?: string;
  MERCADO_PAGO_PUBLIC_KEY: string;
  MERCADO_PAGO_ACCESS_TOKEN: string;
  MERCADO_PAGO_WEBHOOK_SECRET: string;
  MERCADO_PAGO_WEBHOOK_URL?: string;
  MERCADO_PAGO_API_BASE_URL?: string;
  RESEND_API_KEY?: string;
  ORDER_NOTIFICATION_FROM?: string;
  ORDER_NOTIFICATION_TO?: string;
}

export interface CheckoutOrderRow {
  id: string;
  created_at: string;
  request_id: string;
  external_reference: string;
  payment_id: string | null;
  status: string;
  status_detail: string | null;
  payment_method_id: string | null;
  subtotal_amount_cents: number;
  shipping_amount_cents: number;
  total_amount_cents: number;
  mercado_pago_payload: string | null;
  mercado_pago_response: string | null;
}

export interface PendingOrderRecord {
  id: string;
  requestId: string;
  externalReference: string;
  paymentMethodId: string;
  buyerName: string;
  buyerEmail: string;
  buyerPhone: string;
  notes: string;
  shippingMode: string;
  shippingZip: string;
  shippingLabel: string;
  shippingStreet: string;
  shippingNumber: string;
  shippingNeighborhood: string;
  shippingCity: string;
  shippingState: string;
  shippingComplement: string;
  subtotalAmount: number;
  shippingAmount: number;
  totalAmount: number;
  cartItems: unknown;
  paymentDigest: string;
}

export interface OrderNotificationRow {
  external_reference: string;
  payment_id: string | null;
  status: string;
  buyer_name: string | null;
  buyer_email: string | null;
  buyer_phone: string | null;
  notes: string | null;
  shipping_mode: string;
  shipping_zip: string | null;
  shipping_label: string | null;
  shipping_street: string | null;
  shipping_number: string | null;
  shipping_neighborhood: string | null;
  shipping_city: string | null;
  shipping_state: string | null;
  shipping_complement: string | null;
  subtotal_amount_cents: number;
  shipping_amount_cents: number;
  total_amount_cents: number;
  cart_items: string;
}
