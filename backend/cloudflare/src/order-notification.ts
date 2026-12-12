import {
  claimOrderEmailNotification,
  getApprovedOrderForNotification,
  markOrderEmailFailed,
  markOrderEmailSent,
} from "./persistence";
import type { Env, OrderNotificationRow } from "./types";

type OrderItem = {
  id?: string;
  name?: string;
  qty?: number;
  unitPrice?: number;
  total?: number;
};

const DEFAULT_RECIPIENT = "financeirosalaobecker@gmail.com";
const FINANCE_CHANNEL = "email_finance";
const CUSTOMER_CHANNEL = "email_customer";

function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function moneyFromCents(value: number) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(Number(value || 0) / 100);
}

function parseItems(value: string): OrderItem[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.slice(0, 50) : [];
  } catch {
    return [];
  }
}

function formatPhone(value: string | null) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 11) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  }
  return digits || "Nao informado";
}

function formatZip(value: string | null) {
  const digits = String(value || "").replace(/\D/g, "").slice(0, 8);
  return digits.length === 8 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : digits || "Nao informado";
}

function formatDelivery(order: OrderNotificationRow) {
  if (order.shipping_mode !== "delivery") {
    return { text: "Retirada no Salao Becker", html: "Retirada no Salao Becker" };
  }

  const streetNumber = [order.shipping_street, order.shipping_number].filter(Boolean).join(", ");
  const cityState = [order.shipping_city, order.shipping_state].filter(Boolean).join("/");
  const lines = [
    order.shipping_label || "Entrega",
    streetNumber,
    order.shipping_complement ? `Complemento: ${order.shipping_complement}` : "",
    [order.shipping_neighborhood, cityState].filter(Boolean).join(" - "),
    `CEP ${formatZip(order.shipping_zip)}`,
  ].filter(Boolean);

  return {
    text: lines.join("\n"),
    html: lines.map((line) => escapeHtml(line)).join("<br>"),
  };
}

function isDeliverableEmail(value: string | null | undefined) {
  const email = String(value || "").trim();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function buildOrderEmail(order: OrderNotificationRow) {
  const items = parseItems(order.cart_items);
  const itemLines = items.length
    ? items.map((item) => {
        const qty = Math.max(1, Number(item.qty || 1));
        const total = Number(item.total ?? Number(item.unitPrice || 0) * qty);
        return `${qty}x ${String(item.name || item.id || "Produto")} - ${moneyFromCents(total * 100)}`;
      })
    : ["Itens nao disponiveis no registro."];
  const delivery = formatDelivery(order);

  const text = [
    "Nova compra aprovada no site do Salao Becker",
    "",
    `Pedido: ${order.external_reference}`,
    `Pagamento Mercado Pago: ${order.payment_id || "nao informado"}`,
    `Cliente: ${order.buyer_name || "Nao informado"}`,
    `E-mail do cliente: ${order.buyer_email || "Nao informado"}`,
    `WhatsApp: ${formatPhone(order.buyer_phone)}`,
    `Entrega: ${delivery.text}`,
    "",
    "Produtos:",
    ...itemLines,
    "",
    `Subtotal: ${moneyFromCents(order.subtotal_amount_cents)}`,
    `Frete: ${moneyFromCents(order.shipping_amount_cents)}`,
    `Total pago: ${moneyFromCents(order.total_amount_cents)}`,
    ...(order.notes ? ["", `Observacoes: ${order.notes}`] : []),
  ].join("\n");

  const rows = items.length
    ? items.map((item) => {
        const qty = Math.max(1, Number(item.qty || 1));
        const total = Number(item.total ?? Number(item.unitPrice || 0) * qty);
        return `<tr><td style="padding:8px;border-bottom:1px solid #eee">${escapeHtml(qty)}x ${escapeHtml(item.name || item.id || "Produto")}</td><td style="padding:8px;border-bottom:1px solid #eee;text-align:right">${escapeHtml(moneyFromCents(total * 100))}</td></tr>`;
      }).join("")
    : '<tr><td style="padding:8px">Itens nao disponiveis no registro.</td><td></td></tr>';

  const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f5f2ed;font-family:Arial,sans-serif;color:#24211e"><div style="max-width:640px;margin:0 auto;padding:28px 18px"><div style="background:#fff;border-radius:14px;padding:28px"><p style="margin:0 0 8px;color:#876f55;text-transform:uppercase;font-size:12px;letter-spacing:1.5px">Salao Becker</p><h1 style="margin:0 0 24px;font-size:26px">Nova compra aprovada</h1><p><strong>Pedido:</strong> ${escapeHtml(order.external_reference)}<br><strong>Pagamento:</strong> ${escapeHtml(order.payment_id || "Nao informado")}</p><h2 style="font-size:18px;margin-top:26px">Cliente</h2><p>${escapeHtml(order.buyer_name || "Nao informado")}<br>${escapeHtml(order.buyer_email || "E-mail nao informado")}<br>WhatsApp: ${escapeHtml(formatPhone(order.buyer_phone))}</p><h2 style="font-size:18px;margin-top:26px">Entrega</h2><p>${delivery.html}</p><h2 style="font-size:18px;margin-top:26px">Produtos</h2><table style="width:100%;border-collapse:collapse">${rows}</table><p style="margin-top:20px;line-height:1.7">Subtotal: ${escapeHtml(moneyFromCents(order.subtotal_amount_cents))}<br>Frete: ${escapeHtml(moneyFromCents(order.shipping_amount_cents))}<br><strong style="font-size:18px">Total pago: ${escapeHtml(moneyFromCents(order.total_amount_cents))}</strong></p>${order.notes ? `<h2 style="font-size:18px;margin-top:26px">Observacoes</h2><p>${escapeHtml(order.notes)}</p>` : ""}</div></div></body></html>`;

  return {
    subject: `Nova compra aprovada - ${moneyFromCents(order.total_amount_cents)}`,
    text,
    html,
  };
}

export function buildCustomerOrderEmail(order: OrderNotificationRow) {
  const items = parseItems(order.cart_items);
  const customerName = String(order.buyer_name || "Cliente").trim();
  const firstName = customerName.split(/\s+/)[0] || "Cliente";
  const delivery = formatDelivery(order);
  const itemLines = items.length
    ? items.map((item) => {
        const qty = Math.max(1, Number(item.qty || 1));
        const total = Number(item.total ?? Number(item.unitPrice || 0) * qty);
        return `${qty}x ${String(item.name || item.id || "Produto")} - ${moneyFromCents(total * 100)}`;
      })
    : ["Itens nao disponiveis no registro."];
  const rows = items.length
    ? items.map((item) => {
        const qty = Math.max(1, Number(item.qty || 1));
        const total = Number(item.total ?? Number(item.unitPrice || 0) * qty);
        return `<tr><td style="padding:10px 0;border-bottom:1px solid #ebe5dc">${escapeHtml(qty)}x ${escapeHtml(item.name || item.id || "Produto")}</td><td style="padding:10px 0;border-bottom:1px solid #ebe5dc;text-align:right;white-space:nowrap">${escapeHtml(moneyFromCents(total * 100))}</td></tr>`;
      }).join("")
    : '<tr><td style="padding:10px 0">Itens nao disponiveis no registro.</td><td></td></tr>';

  const text = [
    `Ola, ${firstName}!`,
    "",
    "Seu pagamento foi aprovado e o pedido esta confirmado.",
    `Pedido: ${order.external_reference}`,
    `Entrega: ${delivery.text}`,
    "",
    "Produtos:",
    ...itemLines,
    "",
    `Subtotal: ${moneyFromCents(order.subtotal_amount_cents)}`,
    `Frete: ${moneyFromCents(order.shipping_amount_cents)}`,
    `Total pago: ${moneyFromCents(order.total_amount_cents)}`,
    "",
    "Obrigado por comprar no Salao Becker.",
  ].join("\n");

  const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f5f2ed;font-family:Arial,sans-serif;color:#24211e"><div style="max-width:640px;margin:0 auto;padding:28px 18px"><div style="background:#fff;border-radius:14px;padding:28px"><p style="margin:0 0 8px;color:#876f55;text-transform:uppercase;font-size:12px;letter-spacing:1.5px">Salao Becker</p><h1 style="margin:0 0 18px;font-size:28px">Pagamento aprovado</h1><p style="font-size:16px;line-height:1.65">Ola, <strong>${escapeHtml(firstName)}</strong>! Seu pagamento foi aprovado e o pedido esta confirmado.</p><p style="padding:14px 16px;background:#f5f2ed;border-radius:10px"><strong>Pedido:</strong><br>${escapeHtml(order.external_reference)}</p><h2 style="font-size:18px;margin-top:26px">Produtos</h2><table style="width:100%;border-collapse:collapse">${rows}</table><p style="margin-top:20px;line-height:1.7">Subtotal: ${escapeHtml(moneyFromCents(order.subtotal_amount_cents))}<br>Frete: ${escapeHtml(moneyFromCents(order.shipping_amount_cents))}<br><strong style="font-size:18px">Total pago: ${escapeHtml(moneyFromCents(order.total_amount_cents))}</strong></p><h2 style="font-size:18px;margin-top:26px">Como voce vai receber</h2><p>${delivery.html}</p><p style="margin-top:28px;color:#6f675f;line-height:1.65">Obrigado por comprar no Salao Becker.</p></div></div></body></html>`;

  return {
    subject: `Pagamento aprovado - pedido ${order.external_reference}`,
    text,
    html,
  };
}

async function sendOrderEmail(
  order: OrderNotificationRow,
  env: Env,
  audience: "finance" | "customer",
  request: typeof fetch,
) {
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.ORDER_NOTIFICATION_FROM?.trim();
  const to = audience === "customer"
    ? String(order.buyer_email || "").trim()
    : env.ORDER_NOTIFICATION_TO?.trim() || DEFAULT_RECIPIENT;
  if (!apiKey || !from) {
    throw new Error("Configure RESEND_API_KEY e ORDER_NOTIFICATION_FROM no Worker.");
  }
  if (!isDeliverableEmail(to)) {
    throw new Error(audience === "customer" ? "E-mail do cliente invalido ou ausente." : "E-mail do financeiro invalido.");
  }

  const content = audience === "customer" ? buildCustomerOrderEmail(order) : buildOrderEmail(order);
  const response = await request("https://api.resend.com/emails", {
    method: "POST",
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `order-approved-${audience}/${order.external_reference}`,
    },
    body: JSON.stringify({ from, to: [to], ...content }),
  });
  const payload = await response.json().catch(() => ({})) as { id?: string; message?: string; error?: string };
  if (!response.ok || !payload.id) {
    throw new Error(payload.message || payload.error || `Resend recusou o envio (${response.status}).`);
  }
  return payload.id;
}

export async function sendApprovedOrderEmail(
  order: OrderNotificationRow,
  env: Env,
  request: typeof fetch = fetch,
) {
  return sendOrderEmail(order, env, "finance", request);
}

export async function sendApprovedCustomerEmail(
  order: OrderNotificationRow,
  env: Env,
  request: typeof fetch = fetch,
) {
  return sendOrderEmail(order, env, "customer", request);
}

export async function notifyApprovedOrder(env: Env, payment: Record<string, any>) {
  if (String(payment.status || "") !== "approved") return { sent: false, reason: "not-approved" };
  const externalReference = String(payment.external_reference || "").trim();
  if (!externalReference) return { sent: false, reason: "missing-reference" };

  const order = await getApprovedOrderForNotification(env.DB, externalReference);
  if (!order) return { sent: false, reason: "order-not-found" };

  const targets = [
    { channel: FINANCE_CHANNEL, send: () => sendApprovedOrderEmail(order, env) },
    ...(isDeliverableEmail(order.buyer_email)
      ? [{ channel: CUSTOMER_CHANNEL, send: () => sendApprovedCustomerEmail(order, env) }]
      : []),
  ];
  const outcomes: Array<{ channel: string; sent: boolean; reason?: string; messageId?: string }> = [];
  const errors: string[] = [];

  for (const target of targets) {
    let claimed = false;
    try {
      claimed = await claimOrderEmailNotification(env.DB, externalReference, target.channel);
      if (!claimed) {
        outcomes.push({ channel: target.channel, sent: false, reason: "already-processed" });
        continue;
      }

      const messageId = await target.send();
      await markOrderEmailSent(env.DB, externalReference, target.channel, messageId);
      outcomes.push({ channel: target.channel, sent: true, messageId });
    } catch (error) {
      if (claimed) {
        await markOrderEmailFailed(env.DB, externalReference, target.channel).catch(() => undefined);
      }
      const message = error instanceof Error ? error.message : String(error || "Erro desconhecido");
      errors.push(`${target.channel}: ${message}`);
      outcomes.push({ channel: target.channel, sent: false, reason: message });
    }
  }

  if (errors.length) throw new Error(errors.join(" | "));
  if (!isDeliverableEmail(order.buyer_email)) {
    outcomes.push({ channel: CUSTOMER_CHANNEL, sent: false, reason: "invalid-customer-email" });
  }

  return { sent: outcomes.some((outcome) => outcome.sent), outcomes };
}
