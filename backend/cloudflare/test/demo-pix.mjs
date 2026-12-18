import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const base = "http://127.0.0.1:8787";
const origin = "http://127.0.0.1:5500";

async function call(route, body, headers = {}) {
  const response = await fetch(base + route, {
    method: body ? "POST" : "GET",
    headers: { Origin: origin, "Content-Type": "application/json", ...headers },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  assert.ok(response.ok, `${route} retornou HTTP ${response.status}`);
  return response.json();
}

assert.equal((await call("/config")).publicKey, "TEST-local", "Use a configuração local de exemplo.");
const cartItems = [{ id: "lanza-trauma-treatment", qty: 1 }];
const quote = await call("/shipping-quote", { cartItems, zip: "15061090" });
assert.ok(quote.amount > 0);

const order = {
  cartItems,
  shipping: { mode: "pickup" },
  buyer: { fullName: "Cliente Teste", email: "cliente@example.com" },
  formData: { payment_method_id: "pix" },
};
const headers = { "X-Idempotency-Key": randomUUID() };
const first = await call("/process-payment", order, headers);
assert.equal(first.pix?.code, "PIX-CODE-TEST");
assert.equal(first.status, "pending");
assert.ok(first.orderStored && first.externalReference && first.paymentId);
const retry = await call("/process-payment", order, headers);
assert.equal(retry.externalReference, first.externalReference);
assert.equal(retry.paymentId, first.paymentId);
assert.equal(retry.amount, first.amount);
console.log("Frete calculado. As duas tentativas retornaram o mesmo pedido e pagamento Pix simulado.");
