import { describe, expect, it, vi } from "vitest";
import {
  buildCustomerOrderEmail,
  buildOrderEmail,
  sendApprovedCustomerEmail,
  sendApprovedOrderEmail,
} from "../src/order-notification";
import type { Env, OrderNotificationRow } from "../src/types";

const order: OrderNotificationRow = {
  external_reference: "becker-1234567890-test1234",
  payment_id: "123456",
  status: "approved",
  buyer_name: "Cliente <Teste>",
  buyer_email: "cliente@example.com",
  buyer_phone: "17999998888",
  notes: "Entregar na recepcao",
  shipping_mode: "delivery",
  shipping_zip: "15061090",
  shipping_label: "PAC",
  shipping_street: "Rua dos Lirios",
  shipping_number: "886",
  shipping_neighborhood: "Jardim Seixas",
  shipping_city: "Sao Jose do Rio Preto",
  shipping_state: "SP",
  shipping_complement: "Sala 2",
  subtotal_amount_cents: 7500,
  shipping_amount_cents: 1500,
  total_amount_cents: 9000,
  cart_items: JSON.stringify([
    { id: "produto", name: "Oleo & Tratamento", qty: 1, unitPrice: 75, total: 75 },
  ]),
};

describe("notificacao de pedido aprovado", () => {
  it("monta o e-mail com dados da compra e escapa o HTML", () => {
    const email = buildOrderEmail(order);

    expect(email.subject.replaceAll("\u00a0", " ")).toContain("R$ 90,00");
    expect(email.text).toContain("Cliente <Teste>");
    expect(email.text).toContain("Oleo & Tratamento");
    expect(email.text).toContain("Rua dos Lirios, 886");
    expect(email.text).toContain("Complemento: Sala 2");
    expect(email.html).toContain("Cliente &lt;Teste&gt;");
    expect(email.html).toContain("Oleo &amp; Tratamento");
  });

  it("monta uma confirmacao apropriada para o cliente", () => {
    const email = buildCustomerOrderEmail(order);

    expect(email.subject).toContain(order.external_reference);
    expect(email.text).toContain("Seu pagamento foi aprovado");
    expect(email.text).toContain("Total pago: R$\u00a090,00");
    expect(email.text).toContain("Sao Jose do Rio Preto/SP");
    expect(email.html).toContain("Cliente");
    expect(email.html).not.toContain("WhatsApp:");
  });

  it("envia ao financeiro com uma chave idempotente por pedido", async () => {
    let capturedInit: RequestInit | undefined;
    const request: typeof fetch = vi.fn(async (_input, init) => {
      capturedInit = init;
      return Response.json({ id: "email_123" });
    });
    const env = {
      RESEND_API_KEY: "re_test",
      ORDER_NOTIFICATION_FROM: "Salao Becker <pedidos@example.com>",
      ORDER_NOTIFICATION_TO: "financeiro@example.com",
    } as Env;

    await expect(sendApprovedOrderEmail(order, env, request)).resolves.toBe("email_123");
    expect(capturedInit?.headers).toMatchObject({
      Authorization: "Bearer re_test",
      "Idempotency-Key": `order-approved-finance/${order.external_reference}`,
    });
    expect(JSON.parse(String(capturedInit?.body))).toMatchObject({
      to: ["financeiro@example.com"],
    });
  });

  it("nao envia e-mail financeiro sem um destinatario configurado", async () => {
    const request: typeof fetch = vi.fn();
    const env = {
      RESEND_API_KEY: "re_test",
      ORDER_NOTIFICATION_FROM: "Salao Becker <pedidos@example.com>",
    } as Env;

    await expect(sendApprovedOrderEmail(order, env, request)).rejects.toThrow("E-mail do financeiro");
    expect(request).not.toHaveBeenCalled();
  });

  it("envia uma mensagem separada ao e-mail do cliente", async () => {
    let capturedInit: RequestInit | undefined;
    const request: typeof fetch = vi.fn(async (_input, init) => {
      capturedInit = init;
      return Response.json({ id: "email_customer_123" });
    });
    const env = {
      RESEND_API_KEY: "re_test",
      ORDER_NOTIFICATION_FROM: "Salao Becker <pedidos@example.com>",
      ORDER_NOTIFICATION_TO: "financeiro@example.com",
    } as Env;

    await expect(sendApprovedCustomerEmail(order, env, request)).resolves.toBe("email_customer_123");
    expect(capturedInit?.headers).toMatchObject({
      "Idempotency-Key": `order-approved-customer/${order.external_reference}`,
    });
    expect(JSON.parse(String(capturedInit?.body))).toMatchObject({
      to: ["cliente@example.com"],
    });
  });

  it("nao tenta enviar ao cliente quando o pedido nao tem e-mail valido", async () => {
    const request: typeof fetch = vi.fn();
    const env = {
      RESEND_API_KEY: "re_test",
      ORDER_NOTIFICATION_FROM: "Salao Becker <pedidos@example.com>",
    } as Env;

    await expect(
      sendApprovedCustomerEmail({ ...order, buyer_email: "invalido" }, env, request),
    ).rejects.toThrow("E-mail do cliente invalido");
    expect(request).not.toHaveBeenCalled();
  });

  it("interrompe o envio quando a configuracao secreta esta ausente", async () => {
    await expect(sendApprovedOrderEmail(order, {} as Env)).rejects.toThrow("RESEND_API_KEY");
  });
});
