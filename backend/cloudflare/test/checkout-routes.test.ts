import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import * as domain from "../src/domain";
import * as persistence from "../src/persistence";
import type { Env } from "../src/types";

const allow = { limit: async () => ({ success: true }) };
const env: Env = {
  DB: {} as D1Database,
  PAYMENT_LIMIT: allow,
  PAYMENT_STATUS_LIMIT: allow,
  SHIPPING_LIMIT: allow,
  WEBHOOK_LIMIT: allow,
  MERCADO_PAGO_PUBLIC_KEY: "TEST-local",
  MERCADO_PAGO_ACCESS_TOKEN: "TEST-local",
  MERCADO_PAGO_WEBHOOK_SECRET: "webhook-test",
};
const cartItems = [{ id: "lanza-trauma-treatment", qty: 1 }];
const buyer = { email: "cliente@example.com" };
const shipping = { mode: "pickup" };
const formData = { payment_method_id: "pix" };
const reference = "becker-1700000000000-abcdef12";

function post(route: string, body: unknown, bindings = env) {
  return worker.fetch(new Request(`https://checkout.example.com/${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Idempotency-Key": "pedido-teste-123" },
    body: JSON.stringify(body),
  }), bindings);
}

afterEach(() => vi.restoreAllMocks());

describe("checkout routes", () => {
  it("limita a criacao de pedidos antes de acessar o banco ou o provedor", async () => {
    const persist = vi.spyOn(persistence, "createOrGetPendingOrder");
    const gateway = vi.spyOn(domain, "createMercadoPagoPayment");
    const response = await post("process-payment", { cartItems, buyer, shipping, formData }, {
      ...env,
      PAYMENT_LIMIT: { limit: async () => ({ success: false }) },
    });
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("60");
    expect(persist).not.toHaveBeenCalled();
    expect(gateway).not.toHaveBeenCalled();
  });

  it("consulta o vinculo local antes de chamar o Mercado Pago", async () => {
    const lookup = vi.spyOn(persistence, "hasOrderPayment").mockResolvedValue(null);
    const gateway = vi.spyOn(domain, "fetchMercadoPagoPayment");
    const url = new URL("https://checkout.example.com/payment-status");
    url.search = new URLSearchParams({ paymentId: "123", externalReference: reference }).toString();
    const response = await worker.fetch(new Request(url), env);
    expect(response.status).toBe(404);
    expect(lookup).toHaveBeenCalledWith(env.DB, reference, "123");
    expect(gateway).not.toHaveBeenCalled();
  });

  it("responde 400 ao receber CEP incompleto", async () => {
    const response = await post("shipping-quote", { zip: "150", cartItems });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "CEP invalido para calculo de frete." });
  });

  it("retoma um pagamento incompleto com a referencia e o valor gravados", async () => {
    const savedPayload = { external_reference: reference, transaction_amount: 367.02, payment_method_id: "pix" };
    const payment = { id: 123, status: "pending", currency_id: "BRL", ...savedPayload };
    vi.spyOn(persistence, "createOrGetPendingOrder").mockResolvedValue({
      id: "pedido-123",
      created_at: new Date().toISOString().slice(0, 19).replace("T", " "),
      request_id: "pedido-teste-123",
      external_reference: reference,
      payment_id: null,
      status: "payment_error",
      status_detail: null,
      payment_method_id: "pix",
      subtotal_amount_cents: 34000,
      shipping_amount_cents: 2702,
      total_amount_cents: 36702,
      mercado_pago_payload: JSON.stringify(savedPayload),
      mercado_pago_response: null,
    });
    const sendPayment = vi.spyOn(domain, "createMercadoPagoPayment").mockResolvedValue(payment);
    const savePayment = vi.spyOn(persistence, "storePaymentResult").mockResolvedValue({
      success: true, meta: { changes: 1 },
    } as Awaited<ReturnType<typeof persistence.storePaymentResult>>);

    const response = await post("process-payment", { cartItems, buyer, shipping, formData });

    expect(response.status).toBe(200);
    expect(sendPayment).toHaveBeenCalledWith(savedPayload, env, "pedido-teste-123");
    expect(savePayment).toHaveBeenCalledWith(env.DB, reference, payment);
    expect(await response.json()).toMatchObject({
      externalReference: reference, subtotal: 340, shippingAmount: 27.02, amount: 367.02,
    });
  });

  it("persiste o resumo criptografico e reutiliza a tentativa sem guardar o token de cartao", async () => {
    const card = { payment_method_id: "visa", token: "token-card-test" };
    const cardBuyer = { ...buyer, cpf: "52998224725" };
    const persist = vi.spyOn(persistence, "createOrGetPendingOrder").mockImplementation(async (_db, record) => ({
      id: record.id,
      created_at: new Date().toISOString().slice(0, 19).replace("T", " "),
      request_id: record.requestId,
      external_reference: reference,
      payment_id: null,
      status: "creating",
      status_detail: null,
      payment_method_id: record.paymentMethodId,
      subtotal_amount_cents: 34000,
      shipping_amount_cents: 0,
      total_amount_cents: 34000,
      mercado_pago_payload: record.paymentDigest,
      mercado_pago_response: null,
    }));
    const gateway = vi.spyOn(domain, "createMercadoPagoPayment").mockResolvedValue({
      id: 123, status: "pending", currency_id: "BRL", external_reference: reference, transaction_amount: 340,
    });
    vi.spyOn(persistence, "storePaymentResult").mockResolvedValue({
      success: true, meta: { changes: 1 },
    } as Awaited<ReturnType<typeof persistence.storePaymentResult>>);

    const response = await post("process-payment", { cartItems, buyer: cardBuyer, shipping, formData: card });
    expect(response.status).toBe(200);
    const record = persist.mock.calls[0][1];
    expect(record.paymentDigest).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(record).not.toHaveProperty("buyerCpf");
    expect(JSON.stringify(record)).not.toContain(card.token);
    expect(gateway).toHaveBeenCalledWith(expect.objectContaining({ token: card.token, external_reference: reference }), env, "pedido-teste-123");
  });
});
