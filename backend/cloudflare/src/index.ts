import {
  buildOrder,
  buildPaymentPayload,
  calculateShippingQuote,
  createMercadoPagoPayment,
  fetchMercadoPagoPayment,
  generateExternalReference,
  getPublicConfig,
  isValidEmail,
  isValidShippingAddress,
  normalizeDigits,
  normalizeString,
} from "./domain";
import { handleOptions, isOriginAllowed, jsonResponse, readJsonBody } from "./http";
import {
  claimWebhookDelivery,
  createOrGetPendingOrder,
  finishWebhookDelivery,
  getOrderByRequestId,
  hasOrderPayment,
  parseStoredPayment,
  purgeCheckoutDiagnostics,
  storePaymentError,
  storePaymentResult,
  updateOrderFromWebhook,
} from "./persistence";
import type { Env } from "./types";
import { bytesToHex, verifyMercadoPagoSignature } from "./webhook-signature";
import { notifyApprovedOrder } from "./order-notification";

const PAYMENT_RETRY_WINDOW_MS = 60 * 60 * 1000;

async function takeRequestQuota(req: Request, limiter: RateLimit) {
  const clientAddress = req.headers.get("CF-Connecting-IP") || "local";
  const { success } = await limiter.limit({ key: clientAddress });
  if (!success) {
    throw Object.assign(new Error("Muitas solicitacoes. Aguarde um minuto e tente novamente."), { status: 429 });
  }
}

function assertMethod(req: Request, expected: string) {
  if (req.method !== expected) {
    throw Object.assign(new Error("Metodo nao permitido."), { status: 405 });
  }
}

function readRequestId(req: Request) {
  const value = String(req.headers.get("X-Idempotency-Key") || "").trim();
  if (!value) return crypto.randomUUID();
  if (!/^[a-zA-Z0-9_-]{8,128}$/.test(value)) {
    throw Object.assign(new Error("Identificador de tentativa invalido."), { status: 400 });
  }
  return value;
}

function paymentResponse(payment: Record<string, any>, externalReference: string, orderStored = true) {
  return {
    externalReference,
    paymentId: payment.id || null,
    status: payment.status || null,
    statusDetail: payment.status_detail || null,
    paymentMethodId: payment.payment_method_id || null,
    amount: Number(payment.transaction_amount || 0),
    orderStored,
    pix: {
      code: payment.point_of_interaction?.transaction_data?.qr_code || null,
      qrCodeBase64: payment.point_of_interaction?.transaction_data?.qr_code_base64 || null,
    },
    boletoUrl: payment.transaction_details?.external_resource_url || null,
    ticketUrl: payment.point_of_interaction?.transaction_data?.ticket_url || null,
  };
}

async function digestPaymentAttempt(input: unknown) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(input)));
  return `sha256:${bytesToHex(digest)}`;
}

async function handleConfig(req: Request, env: Env) {
  assertMethod(req, "GET");
  return jsonResponse(req, env, {
    ...getPublicConfig(env),
    shippingQuoteModel: "correios_estimado_base_local",
  });
}

async function handleShippingQuote(req: Request, env: Env) {
  assertMethod(req, "POST");
  await takeRequestQuota(req, env.SHIPPING_LIMIT);
  const body = await readJsonBody(req);
  const quote = calculateShippingQuote(body?.zip || "", body?.cartItems || []);
  return jsonResponse(req, env, { ...quote, serviceSelectionEnabled: true });
}

async function handleProcessPayment(req: Request, env: Env) {
  assertMethod(req, "POST");
  await takeRequestQuota(req, env.PAYMENT_LIMIT);
  const body = await readJsonBody(req);
  const cartItems = Array.isArray(body?.cartItems) ? body.cartItems.slice(0, 50) : [];
  const buyer = body?.buyer || {};
  const shipping = body?.shipping || {};

  if (!isValidShippingAddress(shipping)) {
    throw Object.assign(new Error("Preencha o endereco completo para entrega."), { status: 400 });
  }

  const order = buildOrder(cartItems, shipping);

  if (!isValidEmail(buyer?.email)) {
    throw Object.assign(new Error("Informe um e-mail valido para receber a confirmacao do pedido."), { status: 400 });
  }

  if (!order.items.length || !order.total) {
    throw Object.assign(new Error("Carrinho vazio ou com itens sem preco valido."), { status: 400 });
  }
  if (order.total > 100000) {
    throw Object.assign(new Error("Valor do pedido acima do limite permitido."), { status: 400 });
  }

  const requestId = readRequestId(req);
  const externalReference = generateExternalReference();
  const paymentPayload = buildPaymentPayload(
    order,
    body?.formData || {},
    buyer,
    req.url,
    env,
    externalReference,
  );
  const paymentMethodId = normalizeString((paymentPayload as Record<string, unknown>).payment_method_id);
  const paymentDigest = await digestPaymentAttempt({
    requestId,
    payment: { ...paymentPayload, external_reference: undefined, transaction_amount: undefined },
    cart: order.items.map(({ id, qty }) => ({ id, qty })),
    shipping: [order.shippingMode, order.shippingZip, order.shippingStreet, order.shippingNumber,
      order.shippingNeighborhood, order.shippingCity, order.shippingState, order.shippingComplement, shipping.serviceCode],
    phone: normalizeDigits(buyer?.phone),
    notes: normalizeString(buyer?.notes),
  });

  const pendingOrder = await createOrGetPendingOrder(env.DB, {
    id: crypto.randomUUID(),
    requestId,
    externalReference,
    paymentMethodId,
    buyerName: normalizeString(buyer?.fullName),
    buyerEmail: normalizeString(buyer?.email),
    buyerPhone: normalizeDigits(buyer?.phone),
    notes: normalizeString(buyer?.notes),
    shippingMode: order.shippingMode,
    shippingZip: order.shippingZip,
    shippingLabel: order.shippingLabel,
    shippingStreet: order.shippingStreet,
    shippingNumber: order.shippingNumber,
    shippingNeighborhood: order.shippingNeighborhood,
    shippingCity: order.shippingCity,
    shippingState: order.shippingState,
    shippingComplement: order.shippingComplement,
    subtotalAmount: order.subtotal,
    shippingAmount: order.shippingAmount,
    totalAmount: order.total,
    cartItems: order.items,
    paymentDigest,
  });
  if (!pendingOrder) {
    throw Object.assign(new Error("Nao foi possivel registrar o pedido antes do pagamento."), { status: 503 });
  }

  const respond = (payment: Record<string, any>, orderStored = true) => jsonResponse(req, env, {
    ...paymentResponse(payment, pendingOrder.external_reference, orderStored),
    subtotal: pendingOrder.subtotal_amount_cents / 100,
    shippingAmount: pendingOrder.shipping_amount_cents / 100,
  });
  const savedAttempt = pendingOrder.mercado_pago_payload;
  const hasDigest = savedAttempt?.startsWith("sha256:");
  if (hasDigest && savedAttempt !== paymentDigest) {
    throw Object.assign(new Error("Os dados do pedido mudaram. Inicie uma nova tentativa de pagamento."), { status: 409 });
  }

  const previousPayment = parseStoredPayment(pendingOrder);
  if (previousPayment) {
    return respond(previousPayment);
  }

  const createdAt = Date.parse(`${pendingOrder.created_at.replace(" ", "T")}Z`);
  if (!savedAttempt || !Number.isFinite(createdAt) || Date.now() - createdAt > PAYMENT_RETRY_WINDOW_MS) {
    throw Object.assign(new Error("Tentativa expirada. Confirme com o salao antes de pagar novamente."), { status: 409 });
  }

  try {
    // Retain the original amount and reference when reusing the gateway's idempotency key.
    const upstreamPayload = hasDigest
      ? { ...paymentPayload, transaction_amount: pendingOrder.total_amount_cents / 100 }
      : JSON.parse(savedAttempt) as Record<string, unknown>;
    upstreamPayload.external_reference = pendingOrder.external_reference;
    const payment = await createMercadoPagoPayment(upstreamPayload, env, requestId);
    if (!payment.id || payment.currency_id !== "BRL" || payment.external_reference !== pendingOrder.external_reference
      || Math.round(Number(payment.transaction_amount) * 100) !== pendingOrder.total_amount_cents) {
      throw Object.assign(new Error("O provedor devolveu dados de pagamento inconsistentes."), { status: 502 });
    }
    const stored = await storePaymentResult(env.DB, pendingOrder.external_reference, payment);
    const currentPayment = stored.meta.changes === 0
      ? parseStoredPayment(await getOrderByRequestId(env.DB, requestId)) ?? payment
      : payment;
    await notifyApprovedOrder(env, currentPayment).catch(() => {
      console.error("approved-order-email-failed");
    });
    return respond(currentPayment, stored.success);
  } catch (error) {
    await storePaymentError(env.DB, pendingOrder.external_reference, error).catch(() => {
      console.error("payment-error-persistence-failed");
    });
    throw error;
  }
}

async function handlePaymentStatus(req: Request, env: Env) {
  assertMethod(req, "GET");
  await takeRequestQuota(req, env.PAYMENT_STATUS_LIMIT);
  const url = new URL(req.url);
  const paymentId = normalizeString(url.searchParams.get("paymentId"));
  const externalReference = normalizeString(url.searchParams.get("externalReference"));

  if (!/^\d{1,40}$/.test(paymentId) || !/^becker-\d{10,16}-[a-f0-9-]{8,36}$/i.test(externalReference)) {
    throw Object.assign(new Error("Identificacao do pagamento invalida."), { status: 400 });
  }

  if (!await hasOrderPayment(env.DB, externalReference, paymentId)) {
    throw Object.assign(new Error("Pagamento nao encontrado."), { status: 404 });
  }

  const payment = await fetchMercadoPagoPayment(paymentId, env);
  if (normalizeString(payment.external_reference) !== externalReference || String(payment.id) !== paymentId
    || !await updateOrderFromWebhook(env.DB, payment)) {
    throw Object.assign(new Error("Nao foi possivel confirmar o pagamento agora."), { status: 502 });
  }
  await notifyApprovedOrder(env, payment).catch(() => {
    console.error("approved-order-email-failed");
  });
  return jsonResponse(req, env, paymentResponse(payment, externalReference, true));
}

async function handleWebhook(req: Request, env: Env) {
  assertMethod(req, "POST");
  await takeRequestQuota(req, env.WEBHOOK_LIMIT);
  const secret = env.MERCADO_PAGO_WEBHOOK_SECRET?.trim();
  if (!secret) {
    throw Object.assign(new Error("Segredo do webhook nao configurado."), { status: 503 });
  }

  const signedDelivery = await verifyMercadoPagoSignature(req, secret);
  if (!signedDelivery) {
    throw Object.assign(new Error("Assinatura do webhook invalida."), { status: 401 });
  }

  const { paymentId, requestId } = signedDelivery;
  const deliveryId = `${paymentId}:${requestId}`;
  const leaseId = crypto.randomUUID();
  const lease = await claimWebhookDelivery(env.DB, deliveryId, leaseId);
  if (lease === "completed") return jsonResponse(req, env, { ok: true });
  if (lease === "in-progress") {
    return jsonResponse(req, env, { error: "Notificacao em processamento." }, 503, { "Retry-After": "120" });
  }

  try {
    const payment = await fetchMercadoPagoPayment(paymentId, env);
    if (String(payment.id) === paymentId && await updateOrderFromWebhook(env.DB, payment)) {
      await notifyApprovedOrder(env, payment);
    }
    await finishWebhookDelivery(env.DB, deliveryId, leaseId, true);
  } catch (error) {
    await finishWebhookDelivery(env.DB, deliveryId, leaseId, false).catch(() => undefined);
    throw error;
  }
  return jsonResponse(req, env, { ok: true });
}

async function handleHealth(req: Request, env: Env) {
  assertMethod(req, "GET");
  await env.DB.prepare("SELECT 1 AS ok").first();
  return jsonResponse(req, env, { ok: true, service: "salao-becker-api" });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const optionsResponse = handleOptions(req, env);
    if (optionsResponse) return optionsResponse;

    const route = new URL(req.url).pathname.replace(/\/$/, "").slice(1);
    const isWebhook = route === "webhook-mercadopago";
    if (!isWebhook && !isOriginAllowed(req, env)) {
      return jsonResponse(req, env, { error: "Origem nao autorizada." }, 403);
    }

    try {
      switch (route) {
        case "config":
          return await handleConfig(req, env);
        case "shipping-quote":
          return await handleShippingQuote(req, env);
        case "process-payment":
          return await handleProcessPayment(req, env);
        case "payment-status":
          return await handlePaymentStatus(req, env);
        case "webhook-mercadopago":
          return await handleWebhook(req, env);
        case "health":
          return await handleHealth(req, env);
        default:
          return jsonResponse(req, env, { error: "Rota nao encontrada." }, 404);
      }
    } catch (error) {
      const typedError = error as Error & { status?: number };
      const status = Number(typedError.status || 500);
      if (status >= 500) console.error("worker-request-failed", { route, status });

      return jsonResponse(
        req,
        env,
        {
          error: status >= 500 ? "Servico temporariamente indisponivel. Tente novamente." : typedError.message,
        },
        status,
        status === 429 ? { "Retry-After": "60" } : {},
      );
    }
  },
  async scheduled(_controller, env) {
    await purgeCheckoutDiagnostics(env.DB);
  },
} satisfies ExportedHandler<Env>;
