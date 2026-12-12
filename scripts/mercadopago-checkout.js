(function () {
  const CART_KEY = "becker:cart";
  const isFileProtocol = window.location.protocol === "file:";
  const isLocalhost = ["localhost", "127.0.0.1"].includes(window.location.hostname);
  const runtime = window.BECKER_RUNTIME || {};
  const runtimeApiBaseUrl = String(runtime.apiBaseUrl || "").trim().replace(/\/$/, "");
  const runtimeApiKey = String(runtime.apiKey || "").trim();
  const runtimeApiProvider =
    String(runtime.apiProvider || "").trim().toLowerCase() ||
    (runtimeApiBaseUrl.includes("supabase.co") ? "supabase" : "cloudflare");
  const endpointMap = {
    config: {
      node: "http://localhost:3000/api/config",
      supabase: "config",
      php: "../../backend/api/config.php",
    },
    shippingQuote: {
      node: "http://localhost:3000/api/shipping-quote",
      supabase: "shipping-quote",
      php: "../../backend/api/shipping-quote.php",
    },
    processPayment: {
      node: "http://localhost:3000/api/process_payment",
      supabase: "process-payment",
      php: "../../backend/api/process-payment.php",
    },
    paymentStatus: {
      node: "http://localhost:3000/api/payment-status",
      supabase: "payment-status",
      php: "../../backend/api/payment-status.php",
    },
  };

  const SALON_PHONE_DISPLAY = "(17) 99771-1729";

  const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
  const summaryItems = document.querySelector("[data-mp-summary-items]");
  const summaryTotal = document.querySelector("[data-mp-summary-total]");
  const subtotalEl = document.querySelector("[data-mp-subtotal]");
  const shippingEl = document.querySelector("[data-mp-shipping]");
  const statusEl = document.querySelector("[data-mp-status]");
  const resultEl = document.querySelector("[data-mp-result]");
  const resultBadgeEl = document.querySelector("[data-mp-result-badge]");
  const resultTitleEl = document.querySelector("[data-mp-result-title]");
  const resultMessageEl = document.querySelector("[data-mp-result-message]");
  const resultMetaEl = document.querySelector("[data-mp-result-meta]");
  const resultActionsEl = document.querySelector("[data-mp-result-actions]");
  const pixBoxEl = document.querySelector("[data-mp-pix]");
  const pixImageEl = document.querySelector("[data-mp-pix-image]");
  const pixCodeEl = document.querySelector("[data-mp-pix-code]");
  const copyPixButton = document.querySelector("[data-copy-pix]");
  const customerForm = document.querySelector("[data-customer-form]");
  const cardBrickContainer = document.getElementById("cardPaymentBrick_container");
  const stepIndicator = document.querySelector("[data-step-indicator]");
  const stageEls = Array.from(document.querySelectorAll("[data-stage]"));
  const nextStageButtons = Array.from(document.querySelectorAll("[data-next-stage]"));
  const prevStageButtons = Array.from(document.querySelectorAll("[data-prev-stage]"));
  const shippingModes = document.querySelector("[data-shipping-modes]");
  const shippingForm = document.querySelector("[data-shipping-form]");
  const shippingZipInput = document.querySelector("[data-shipping-zip]");
  const shippingCalcButton = document.querySelector("[data-calc-shipping]");
  const shippingFeedback = document.querySelector("[data-shipping-feedback]");
  const shippingServices = document.querySelector("[data-shipping-services]");
  const shippingServiceSelect = document.querySelector("[data-shipping-service]");
  const shippingStreetInput = document.querySelector("[data-shipping-street]");
  const shippingNumberInput = document.querySelector("[data-shipping-number]");
  const shippingNeighborhoodInput = document.querySelector("[data-shipping-neighborhood]");
  const shippingCityInput = document.querySelector("[data-shipping-city]");
  const shippingStateInput = document.querySelector("[data-shipping-state]");
  const shippingComplementInput = document.querySelector("[data-shipping-complement]");
  const shippingAddressInputs = [
    shippingStreetInput,
    shippingNumberInput,
    shippingNeighborhoodInput,
    shippingCityInput,
    shippingStateInput,
    shippingComplementInput,
  ].filter(Boolean);
  const paymentChooser = document.querySelector("[data-payment-chooser]");
  const paymentMethodButtons = Array.from(document.querySelectorAll("[data-payment-method]"));
  const paymentPanels = Array.from(document.querySelectorAll("[data-payment-panel]"));
  const generatePixButton = document.querySelector("[data-generate-pix]");

  if (!summaryItems || !summaryTotal || !statusEl || !customerForm || !resultEl) return;

  const catalog = typeof products !== "undefined" && Array.isArray(products) ? products : [];
  const productMap = new Map(catalog.map((product) => [product.id, product]));
  const checkoutState = {
    currentStage: "customer",
    paymentMethod: "pix",
    items: [],
    subtotal: 0,
    shippingMode: "pickup",
    shippingAmount: 0,
    shippingLabel: "Retirada no salao",
    shippingZip: "",
    shippingServiceCode: "",
    orderTotal: 0,
  };

  let mercadoPagoClient = null;
  let cardFormController = null;
  let cardFormRenderedAmount = null;
  let installmentOptionsObserver = null;
  let isRenderingCardForm = false;
  let isTestMode = false;
  let checkoutConfigPromise = null;
  let paymentStatusTimer = null;
  let activePaymentStatus = null;
  let shippingOptions = [];
  let shippingQuoteRevision = 0;

  const endpoint = (key) => {
    // Prefer Supabase whenever runtime config is available, even from file:// during manual QA.
    if (runtimeApiBaseUrl) return `${runtimeApiBaseUrl}/${endpointMap[key].supabase}`;
    if (isFileProtocol || isLocalhost) return endpointMap[key].node;
    return endpointMap[key].php;
  };

  const apiFetch = (key, options = {}) => {
    const url = endpoint(key);
    const headers = { ...(options.headers || {}) };

    if (runtimeApiProvider === "supabase" && runtimeApiBaseUrl && url.startsWith(runtimeApiBaseUrl)) {
      if (!runtimeApiKey) {
        throw new Error("Falta configurar a Publishable Key do Supabase em scripts/runtime-config.js para usar o checkout publicado.");
      }
      headers.apikey = runtimeApiKey;
      headers.Authorization = `Bearer ${runtimeApiKey}`;
    }

    return fetch(url, { ...options, headers });
  };

  const paymentAttemptId = (method, formData = {}) => {
    const buyer = getBuyerData();
    const fingerprint = JSON.stringify({
      method,
      items: checkoutState.items.map((item) => [item.id, item.qty]),
      shippingMode: checkoutState.shippingMode,
      shippingZip: checkoutState.shippingZip,
      shippingServiceCode: checkoutState.shippingServiceCode === "PAC" ? undefined : checkoutState.shippingServiceCode || undefined,
      shippingAddress: getShippingAddressData(),
      cpf: buyer.cpf,
      email: buyer.email,
      token: String(formData?.token || ""),
    });

    let hash = 2166136261;
    for (let index = 0; index < fingerprint.length; index += 1) {
      hash ^= fingerprint.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    const storageKey = `becker:payment-attempt:${(hash >>> 0).toString(16)}`;

    try {
      const existing = sessionStorage.getItem(storageKey);
      if (existing) return existing;
      const generated = crypto.randomUUID();
      sessionStorage.setItem(storageKey, generated);
      return generated;
    } catch {
      return crypto.randomUUID();
    }
  };

  const loadCheckoutConfig = async () => {
    if (checkoutConfigPromise) return checkoutConfigPromise;

    checkoutConfigPromise = apiFetch("config")
      .then(async (response) => {
        const config = await response.json().catch(() => ({}));
        if (!response.ok || !config.publicKey) {
          throw new Error(config.error || "Public Key nao configurada no servidor.");
        }
        isTestMode = Boolean(config.isTestMode);
        return config;
      })
      .catch((error) => {
        checkoutConfigPromise = null;
        throw error;
      });

    return checkoutConfigPromise;
  };

  const getCart = () => {
    try {
      const parsed = JSON.parse(localStorage.getItem(CART_KEY) || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const resolveCart = () =>
    getCart()
      .map((entry) => {
        const product = productMap.get(entry.id);
        if (!product || !(Number(product.price) > 0)) return null;
        const qty = Math.max(1, Number(entry.qty || 1));
        return {
          id: product.id,
          name: product.checkoutName || product.name,
          image: product.image,
          qty,
          unitPrice: Number(product.price),
          total: Number(product.price) * qty,
        };
      })
      .filter(Boolean);

  const cartTotals = (items) =>
    items.reduce(
      (acc, item) => {
        acc.qty += item.qty;
        acc.total += item.total;
        return acc;
      },
      { qty: 0, total: 0 }
    );

  const assetUrl = (path) => `../${path}`;
  const normalizeDigits = (value) => String(value || "").replace(/\D/g, "");
  const isRepeatedDigits = (value) => /^(\d)\1+$/.test(value);
  const isValidCpf = (value) => {
    const digits = normalizeDigits(value);
    if (digits.length !== 11 || isRepeatedDigits(digits)) return false;

    const calcDigit = (base, factor) => {
      let total = 0;
      for (const digit of base) {
        total += Number(digit) * factor--;
      }
      const remainder = (total * 10) % 11;
      return remainder === 10 ? 0 : remainder;
    };

    const firstDigit = calcDigit(digits.slice(0, 9), 10);
    const secondDigit = calcDigit(digits.slice(0, 10), 11);
    return firstDigit === Number(digits[9]) && secondDigit === Number(digits[10]);
  };

  const splitFullName = (value) => {
    const parts = String(value || "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return { firstName: "", lastName: "" };
    return {
      firstName: parts[0],
      lastName: parts.slice(1).join(" "),
    };
  };

  const showStatus = (message, tone) => {
    statusEl.textContent = message;
    statusEl.dataset.tone = tone || "neutral";
  };

  const testModeMessage =
    "Ambiente de teste: o Pix gerado nao recebe pagamento real. Troque para credenciais de producao para escanear e pagar no celular.";

  const setShippingFeedback = (message, tone) => {
    if (!shippingFeedback) return;
    shippingFeedback.textContent = message;
    shippingFeedback.dataset.tone = tone || "neutral";
  };

  const showResult = ({ title, message, meta = [], pix, tone, showBackHome }) => {
    resultEl.hidden = false;
    resultEl.dataset.tone = tone || "neutral";
    resultTitleEl.textContent = title;
    resultMessageEl.textContent = message;
    resultMetaEl.replaceChildren(...meta);
    if (resultBadgeEl) resultBadgeEl.hidden = tone !== "success";
    if (resultActionsEl) resultActionsEl.hidden = !showBackHome;

    if (pix && pix.code && pix.qrCodeBase64) {
      pixBoxEl.hidden = false;
      pixImageEl.src = `data:image/png;base64,${pix.qrCodeBase64}`;
      pixCodeEl.value = pix.code;
    } else {
      pixBoxEl.hidden = true;
      pixImageEl.removeAttribute("src");
      pixCodeEl.value = "";
    }

    resultEl.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const hideResult = () => {
    resultEl.hidden = true;
    resultEl.dataset.tone = "neutral";
    resultTitleEl.textContent = "Pagamento iniciado";
    resultMessageEl.textContent = "Seu pedido foi enviado para processamento.";
    resultMetaEl.replaceChildren();
    if (resultBadgeEl) resultBadgeEl.hidden = true;
    if (resultActionsEl) resultActionsEl.hidden = true;
    pixBoxEl.hidden = true;
    pixImageEl.removeAttribute("src");
    pixCodeEl.value = "";
  };

  const syncCartUi = () => {
    if (typeof state !== "undefined") state.cart = [];
    localStorage.setItem(CART_KEY, "[]");
    if (typeof renderCart === "function") renderCart();
  };

  const renderSummary = () => {
    const items = resolveCart();
    const totals = cartTotals(items);

    checkoutState.items = items;
    checkoutState.subtotal = Number(totals.total.toFixed(2));
    checkoutState.orderTotal = Number((checkoutState.subtotal + checkoutState.shippingAmount).toFixed(2));
    hideResult();

    if (!items.length) {
      summaryItems.innerHTML = '<p class="lead">Seu carrinho esta vazio. Volte para a loja e adicione produtos antes de abrir o checkout.</p>';
      subtotalEl.textContent = money.format(0);
      if (shippingEl) shippingEl.textContent = "Retirada no salao";
      summaryTotal.textContent = money.format(0);
      showStatus("Seu carrinho esta vazio. Adicione itens para liberar o pagamento.", "warning");
      if (cardBrickContainer) cardBrickContainer.hidden = true;
      return { items: [], total: 0 };
    }

    summaryItems.innerHTML = items
      .map(
        (item) =>
          `<article class="summary-item"><img src="${assetUrl(item.image)}" alt="${item.name}"><div><h4>${item.name}</h4><span>${item.qty} item(ns)</span></div><strong>${money.format(item.total)}</strong></article>`
      )
      .join("");

    subtotalEl.textContent = money.format(checkoutState.subtotal);
    if (shippingEl) {
      shippingEl.textContent =
        checkoutState.shippingAmount > 0
          ? `${checkoutState.shippingLabel} - ${money.format(checkoutState.shippingAmount)}`
          : checkoutState.shippingLabel;
    }
    summaryTotal.textContent = money.format(checkoutState.orderTotal);
    return { items, total: checkoutState.orderTotal };
  };

  const formatCpf = (value) => {
    const digits = normalizeDigits(value).slice(0, 11);
    return digits
      .replace(/^(\d{3})(\d)/, "$1.$2")
      .replace(/^(\d{3})\.(\d{3})(\d)/, "$1.$2.$3")
      .replace(/\.(\d{3})(\d)/, ".$1-$2");
  };

  const formatPhone = (value) => {
    const digits = normalizeDigits(value).slice(0, 11);
    if (digits.length <= 10) {
      return digits.replace(/^(\d{2})(\d)/, "($1) $2").replace(/(\d{4})(\d)/, "$1-$2");
    }
    return digits.replace(/^(\d{2})(\d)/, "($1) $2").replace(/(\d{5})(\d)/, "$1-$2");
  };

  const formatZip = (value) => normalizeDigits(value).slice(0, 8).replace(/^(\d{5})(\d)/, "$1-$2");

  const getShippingAddressData = () => ({
    street: String(shippingStreetInput?.value || "").trim(),
    number: String(shippingNumberInput?.value || "").trim(),
    neighborhood: String(shippingNeighborhoodInput?.value || "").trim(),
    city: String(shippingCityInput?.value || "").trim(),
    state: String(shippingStateInput?.value || "").trim().toUpperCase(),
    complement: String(shippingComplementInput?.value || "").trim(),
  });

  const buildShippingPayload = () => ({
    mode: checkoutState.shippingMode,
    zip: checkoutState.shippingZip,
    serviceCode: checkoutState.shippingServiceCode || undefined,
    ...getShippingAddressData(),
  });

  const clearShippingQuote = () => {
    shippingQuoteRevision++;
    shippingOptions = [];
    shippingServices.hidden = true;
    shippingServiceSelect.replaceChildren();
    checkoutState.shippingZip = "";
    checkoutState.shippingServiceCode = "";
    checkoutState.shippingAmount = 0;
    checkoutState.shippingLabel = checkoutState.shippingMode === "pickup" ? "Retirada no salao" : "Calcule o frete";
  };

  const applyShippingService = (service) => {
    checkoutState.shippingServiceCode = service.code || "";
    checkoutState.shippingAmount = Number(service.amount);
    checkoutState.shippingLabel = service.serviceLabel || "Entrega";
    renderSummary();
    setShippingFeedback(
      `${checkoutState.shippingLabel}: ${money.format(checkoutState.shippingAmount)}. Prazo estimado: ${service.estimate}.`,
      "success",
    );
    showStatus("Frete calculado e total atualizado no pedido.", "ready");
  };

  shippingServiceSelect?.addEventListener("change", () => {
    const service = shippingOptions.find((option) => option.code === shippingServiceSelect.value);
    if (service) applyShippingService(service);
  });

  customerForm.querySelector('input[name="cpf"]')?.addEventListener("input", (event) => {
    event.target.value = formatCpf(event.target.value);
  });

  customerForm.querySelector('input[name="phone"]')?.addEventListener("input", (event) => {
    event.target.value = formatPhone(event.target.value);
  });

  shippingZipInput?.addEventListener("input", (event) => {
    event.target.value = formatZip(event.target.value);
    clearShippingQuote();
    renderSummary();
    setShippingFeedback("CEP alterado. Calcule o frete novamente.", "neutral");
  });

  copyPixButton?.addEventListener("click", async () => {
    const value = pixCodeEl.value.trim();
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      copyPixButton.textContent = "Pix copiado";
      window.setTimeout(() => {
        copyPixButton.textContent = "Copiar chave Pix";
      }, 1800);
    } catch {
      showStatus("Nao consegui copiar automaticamente. Copie o codigo do campo acima.", "warning");
    }
  });

  const getBuyerData = () => {
    const data = new FormData(customerForm);
    const fullName = String(data.get("fullName") || "").trim();
    const email = String(data.get("email") || "").trim();
    const cpf = normalizeDigits(data.get("cpf"));
    const phone = normalizeDigits(data.get("phone"));
    const notes = String(data.get("notes") || "").trim();
    const { firstName, lastName } = splitFullName(fullName);

    return {
      fullName,
      firstName,
      lastName,
      email,
      cpf,
      phone,
      notes,
    };
  };

  const validateBuyerForm = () => {
    if (!customerForm.reportValidity()) return false;
    const buyer = getBuyerData();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyer.email)) {
      showStatus("Digite um e-mail valido para receber a confirmacao do pedido.", "error");
      customerForm.querySelector('input[name="email"]')?.focus();
      return false;
    }

    if (!isValidCpf(buyer.cpf)) {
      showStatus("Digite um CPF valido antes de continuar.", "error");
      customerForm.querySelector('input[name="cpf"]')?.focus();
      return false;
    }

    if (buyer.phone.length < 10) {
      showStatus("Digite um WhatsApp valido antes de continuar.", "error");
      customerForm.querySelector('input[name="phone"]')?.focus();
      return false;
    }

    return true;
  };

  const validateShipping = () => {
    if (checkoutState.shippingMode === "pickup") return true;
    if (checkoutState.shippingZip.length !== 8 || checkoutState.shippingZip !== normalizeDigits(shippingZipInput?.value)) {
      showStatus("Calcule o frete com um CEP valido antes de continuar.", "error");
      shippingZipInput?.focus();
      return false;
    }
    if (!(checkoutState.shippingAmount > 0)) {
      showStatus("Calcule o frete antes de seguir para o pagamento.", "error");
      return false;
    }

    const address = getShippingAddressData();
    if (address.street.length < 2) {
      showStatus("Informe a rua do endereco de entrega.", "error");
      shippingStreetInput?.focus();
      return false;
    }
    if (!address.number) {
      showStatus("Informe o numero do endereco de entrega.", "error");
      shippingNumberInput?.focus();
      return false;
    }
    if (address.neighborhood.length < 2) {
      showStatus("Informe o bairro do endereco de entrega.", "error");
      shippingNeighborhoodInput?.focus();
      return false;
    }
    if (address.city.length < 2) {
      showStatus("Informe a cidade do endereco de entrega.", "error");
      shippingCityInput?.focus();
      return false;
    }
    if (!/^[A-Z]{2}$/.test(address.state)) {
      showStatus("Selecione o estado do endereco de entrega.", "error");
      shippingStateInput?.focus();
      return false;
    }
    return true;
  };

  const buildPaymentMeta = (payload) => [
    ["Pagamento", payload.paymentId && `#${payload.paymentId}`],
    ["Status", payload.status],
    ["Detalhe", payload.statusDetail],
    ["Frete", payload.shippingAmount && money.format(payload.shippingAmount)],
    ["Total", payload.amount && money.format(payload.amount)],
  ].filter(([, value]) => value).map(([label, value]) => {
    const row = document.createElement("div");
    const caption = document.createElement("span");
    const detail = document.createElement("strong");
    caption.textContent = label;
    detail.textContent = value;
    row.append(caption, detail);
    return row;
  });

  const stopPaymentStatusPolling = () => {
    if (paymentStatusTimer) window.clearTimeout(paymentStatusTimer);
    paymentStatusTimer = null;
    activePaymentStatus = null;
  };

  const showApprovedPayment = (payload) => {
    stopPaymentStatusPolling();
    syncCartUi();
    showStatus("Pagamento confirmado. Pedido concluido com sucesso!", "success");
    showResult({
      title: "Pagamento confirmado!",
      message: `Recebemos seu pagamento e seu pedido foi concluido. Para qualquer duvida, entre em contato com o salao pelo WhatsApp ${SALON_PHONE_DISPLAY}.`,
      meta: buildPaymentMeta(payload),
      tone: "success",
      showBackHome: true,
    });
  };

  const failedPaymentStatuses = new Set(["rejected", "cancelled", "refunded", "charged_back"]);

  const showFailedPayment = (payload) => {
    stopPaymentStatusPolling();
    showStatus("O pagamento nao foi aprovado.", "error");
    showResult({
      title: "Pagamento nao aprovado",
      message: `O pagamento nao foi confirmado. Para qualquer duvida, entre em contato com o salao pelo WhatsApp ${SALON_PHONE_DISPLAY}.`,
      meta: buildPaymentMeta(payload),
      tone: "error",
      showBackHome: false,
    });
  };

  const schedulePaymentStatusCheck = (delay = 5000) => {
    if (!activePaymentStatus) return;
    paymentStatusTimer = window.setTimeout(checkPaymentStatus, delay);
  };

  async function checkPaymentStatus() {
    const current = activePaymentStatus;
    if (!current) return;

    if (document.hidden) {
      schedulePaymentStatusCheck();
      return;
    }

    try {
      const query = new URLSearchParams({
        paymentId: String(current.paymentId),
        externalReference: String(current.externalReference),
      });
      const response = await fetch(`${endpoint("paymentStatus")}?${query.toString()}`, {
        headers: { Accept: "application/json" },
      });
      if (response.status === 429) {
        schedulePaymentStatusCheck((Number(response.headers.get("Retry-After")) || 60) * 1000);
        return;
      }
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Nao foi possivel consultar o pagamento.");

      if (payload.status === "approved") {
        showApprovedPayment(payload);
        return;
      }

      if (failedPaymentStatuses.has(payload.status)) {
        showFailedPayment(payload);
        return;
      }

      current.attempts += 1;
      if (current.attempts >= 180) {
        stopPaymentStatusPolling();
        showStatus("A confirmacao ainda esta pendente. Se voce ja pagou, aguarde a compensacao do Mercado Pago.", "warning");
        return;
      }

      const methodLabel = current.paymentMethodId === "pix" ? "Pix" : "pagamento com cartao";
      showStatus(`Aguardando a confirmacao do ${methodLabel}. Esta pagina atualiza automaticamente.`, "loading");
    } catch (error) {
      console.warn("payment-status-check-failed", error);
    }

    schedulePaymentStatusCheck();
  }

  const startPaymentStatusPolling = (payload) => {
    stopPaymentStatusPolling();
    if (!payload.paymentId || !payload.externalReference || isTestMode) return;
    activePaymentStatus = {
      paymentId: payload.paymentId,
      externalReference: payload.externalReference,
      paymentMethodId: payload.paymentMethodId || checkoutState.paymentMethod,
      attempts: 0,
    };
    schedulePaymentStatusCheck(2500);
  };

  const updateStageUi = () => {
    stageEls.forEach((stageEl) => {
      const isActive = stageEl.dataset.stage === checkoutState.currentStage;
      stageEl.hidden = !isActive;
      stageEl.classList.toggle("is-active", isActive);
    });

    stepIndicator?.querySelectorAll("[data-step-target]").forEach((button) => {
      const isActive = button.dataset.stepTarget === checkoutState.currentStage;
      button.classList.toggle("is-active", isActive);
    });
  };

  const updateShippingModeUi = () => {
    const isDelivery = checkoutState.shippingMode === "delivery";
    shippingModes?.querySelectorAll(".checkout-shipping-option").forEach((label) => {
      const input = label.querySelector('input[name="shippingMode"]');
      label.classList.toggle("active", input?.value === checkoutState.shippingMode);
    });

    if (shippingForm) shippingForm.hidden = !isDelivery;
    if (shippingZipInput) {
      shippingZipInput.disabled = !isDelivery;
      shippingZipInput.required = isDelivery;
    }
    shippingAddressInputs.forEach((input) => {
      input.disabled = !isDelivery;
      input.required = isDelivery && input !== shippingComplementInput;
    });
  };

  const updatePaymentUi = () => {
    paymentMethodButtons.forEach((button) => {
      button.classList.toggle("is-active", button.dataset.paymentMethod === checkoutState.paymentMethod);
    });

    paymentPanels.forEach((panel) => {
      panel.hidden = panel.dataset.paymentPanel !== checkoutState.paymentMethod;
    });
  };

  const goToStage = async (stage) => {
    if (stage === "shipping" && !validateBuyerForm()) return;
    if (stage === "payment" && (!validateBuyerForm() || !validateShipping())) return;

    const stageChanged = checkoutState.currentStage !== stage;
    checkoutState.currentStage = stage;
    updateStageUi();

    if (stageChanged) {
      const activeStage = stageEls.find((element) => element.dataset.stage === stage);
      activeStage?.querySelector("h2")?.focus({ preventScroll: true });
      activeStage?.scrollIntoView({ block: "start", behavior: "instant" });
    }

    if (stage === "customer") {
      showStatus("Preencha seus dados para seguir para a entrega.", "neutral");
      return;
    }

    if (stage === "shipping") {
      showStatus("Escolha retirada ou entrega antes de pagar.", "neutral");
      return;
    }

    if (stage === "payment") {
      if (checkoutState.paymentMethod === "pix") {
        showStatus("Clique em gerar Pix para mostrar o QR Code imediatamente.", "ready");
      } else {
        await renderCardPaymentForm();
      }
    }
  };

  const ensureMercadoPago = async () => {
    if (mercadoPagoClient) return mercadoPagoClient;

    const config = await loadCheckoutConfig();
    mercadoPagoClient = new MercadoPago(config.publicKey, { locale: "pt-BR" });
    return mercadoPagoClient;
  };

  const unmountCardForm = async () => {
    installmentOptionsObserver?.disconnect();
    installmentOptionsObserver = null;
    if (cardFormController?.unmount) {
      await cardFormController.unmount();
    }
    cardFormController = null;
    cardFormRenderedAmount = null;
    if (cardBrickContainer) cardBrickContainer.innerHTML = "";
  };

  const cardFormMarkup = () => `
    <form id="checkout-card-form" class="checkout-card-form" novalidate>
      <div class="checkout-card-form__title">
        <strong>Cartao de credito ou debito</strong>
        <span>Ambiente seguro</span>
      </div>
      <label class="checkout-card-field">
        Numero do cartao
        <div id="checkout-card-number" class="checkout-card-secure-field"></div>
      </label>
      <div class="checkout-card-form__row">
        <label class="checkout-card-field">
          Data de vencimento
          <div id="checkout-card-expiration" class="checkout-card-secure-field"></div>
        </label>
        <label class="checkout-card-field">
          Codigo de seguranca
          <div id="checkout-card-security" class="checkout-card-secure-field"></div>
        </label>
      </div>
      <label class="checkout-card-field">
        Nome do titular como aparece no cartao
        <input id="checkout-cardholder-name" type="text" autocomplete="cc-name" required>
      </label>
      <div class="checkout-card-issuer">
        <label class="checkout-card-field">
          Banco emissor
          <select id="checkout-card-issuer"></select>
        </label>
      </div>
      <select id="checkout-card-installments" hidden aria-hidden="true" tabindex="-1">
        <option value="1" selected>Pagamento unico</option>
      </select>
      <div class="checkout-card-form__row">
        <label class="checkout-card-field">
          Documento do titular
          <select id="checkout-card-identification-type"></select>
        </label>
        <label class="checkout-card-field">
          Numero do documento
          <input id="checkout-card-identification-number" type="text" inputmode="numeric" autocomplete="off" required>
        </label>
      </div>
      <label class="checkout-card-field">
        E-mail
        <input id="checkout-cardholder-email" type="email" autocomplete="email" required>
      </label>
      <progress class="checkout-card-progress" value="0" aria-label="Carregando dados do cartao"></progress>
      <button id="checkout-card-submit" class="btn checkout-card-form__submit" type="submit">Pagar</button>
    </form>`;

  const forceSinglePaymentOption = () => {
    const select = document.getElementById("checkout-card-installments");
    if (!select) return;

    let singleOption = Array.from(select.options).find((option) => option.value === "1");
    if (!singleOption) {
      singleOption = document.createElement("option");
      singleOption.value = "1";
      singleOption.textContent = "Pagamento unico";
      select.append(singleOption);
    }

    Array.from(select.options).forEach((option) => {
      if (option !== singleOption) option.remove();
    });
    singleOption.selected = true;
    select.value = "1";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  };

  const submitCardPayment = (formData) => {
    showStatus("Enviando pagamento com cartao...", "loading");

    return apiFetch("processPayment", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Idempotency-Key": paymentAttemptId("card", formData),
      },
      body: JSON.stringify({
        formData,
        buyer: getBuyerData(),
        cartItems: checkoutState.items.map((item) => ({ id: item.id, qty: item.qty })),
        shipping: buildShippingPayload(),
      }),
    })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(payload.error || "Nao foi possivel processar o pagamento.");
        }
        return payload;
      })
      .then((payload) => {
        const meta = buildPaymentMeta(payload);
        if (payload.status === "approved") {
          showApprovedPayment(payload);
          return;
        }

        if (failedPaymentStatuses.has(payload.status)) {
          showFailedPayment(payload);
          return;
        }

        showStatus("Pagamento enviado. Aguardando a confirmacao do cartao.", "loading");
        showResult({
          title: "Pagamento em processamento",
          message: "O Mercado Pago recebeu a solicitacao. Esta pagina acompanha o status automaticamente e mostrara a confirmacao assim que o cartao for aprovado.",
          meta,
          tone: "neutral",
          showBackHome: false,
        });
        startPaymentStatusPolling(payload);
      })
      .catch((error) => {
        showStatus(error.message || "Erro ao processar o pagamento com cartao.", "error");
        showResult({
          title: "Nao foi possivel concluir",
          message: error.message || "Verifique os dados do cartao e tente novamente.",
          tone: "error",
          showBackHome: false,
        });
        throw error;
      });
  };

  async function renderCardPaymentForm() {
    if (!cardBrickContainer) return;
    if (!checkoutState.items.length || !checkoutState.orderTotal) return;
    if (isRenderingCardForm) return;
    if (cardFormController && cardFormRenderedAmount === checkoutState.orderTotal) {
      showStatus("Formulario do cartao pronto para pagamento unico.", "ready");
      return;
    }

    cardBrickContainer.hidden = false;
    hideResult();
    updatePaymentUi();
    showStatus("Carregando formulario do cartao...", "loading");
    isRenderingCardForm = true;

    try {
      const mp = await ensureMercadoPago();
      await unmountCardForm();
      cardBrickContainer.innerHTML = cardFormMarkup();

      const buyer = getBuyerData();
      document.getElementById("checkout-cardholder-name").value = buyer.fullName || "";
      document.getElementById("checkout-card-identification-number").value = normalizeDigits(buyer.cpf || "");
      document.getElementById("checkout-cardholder-email").value = buyer.email || "";

      const installmentsSelect = document.getElementById("checkout-card-installments");
      installmentOptionsObserver = new MutationObserver(forceSinglePaymentOption);
      installmentOptionsObserver.observe(installmentsSelect, { childList: true, subtree: true });
      forceSinglePaymentOption();

      cardFormController = mp.cardForm({
        amount: String(checkoutState.orderTotal),
        iframe: true,
        form: {
          id: "checkout-card-form",
          cardNumber: { id: "checkout-card-number", placeholder: "1234 1234 1234 1234" },
          expirationDate: { id: "checkout-card-expiration", placeholder: "MM/AA" },
          securityCode: { id: "checkout-card-security", placeholder: "Ex.: 123" },
          cardholderName: { id: "checkout-cardholder-name", placeholder: "Nome completo" },
          issuer: { id: "checkout-card-issuer", placeholder: "Banco emissor" },
          installments: { id: "checkout-card-installments", placeholder: "Pagamento unico" },
          identificationType: { id: "checkout-card-identification-type", placeholder: "Documento" },
          identificationNumber: { id: "checkout-card-identification-number", placeholder: "000.000.000-00" },
          cardholderEmail: { id: "checkout-cardholder-email", placeholder: "voce@email.com" },
        },
        callbacks: {
          onFormMounted: (error) => {
            if (error) {
              showStatus("Nao foi possivel carregar o formulario do cartao.", "error");
              console.error(error);
              return;
            }
            forceSinglePaymentOption();
            showStatus("Formulario do cartao pronto para pagamento unico.", "ready");
          },
          onSubmit: async (event) => {
            event.preventDefault();
            if (!validateBuyerForm()) return Promise.reject(new Error("Dados do comprador invalidos."));
            if (!validateShipping()) return Promise.reject(new Error("Frete nao calculado."));
            const data = cardFormController.getCardFormData();
            const formData = {
              token: data.token,
              issuer_id: data.issuerId,
              payment_method_id: data.paymentMethodId,
              transaction_amount: Number(data.amount),
              installments: 1,
              payer: {
                email: data.cardholderEmail,
                identification: {
                  type: data.identificationType,
                  number: data.identificationNumber,
                },
              },
            };
            return submitCardPayment(formData);
          },
          onFetching: () => {
            const progress = cardBrickContainer.querySelector(".checkout-card-progress");
            progress?.removeAttribute("value");
            return () => progress?.setAttribute("value", "0");
          },
        },
      });
      cardFormRenderedAmount = checkoutState.orderTotal;
    } catch (error) {
      await unmountCardForm();
      throw error;
    } finally {
      isRenderingCardForm = false;
    }
  }

  const setPaymentMethod = async (method) => {
    checkoutState.paymentMethod = method;
    hideResult();
    updatePaymentUi();

    if (method === "pix") {
      await unmountCardForm();
      showStatus("Clique em gerar Pix para mostrar o QR Code imediatamente.", "ready");
      return;
    }

    await renderCardPaymentForm();
  };

  async function calculateShipping() {
    const zip = normalizeDigits(shippingZipInput?.value || "");
    if (zip.length !== 8) {
      setShippingFeedback("Digite um CEP valido com 8 numeros para calcular.", "error");
      showStatus("Digite um CEP valido para calcular o frete.", "error");
      shippingZipInput?.focus();
      return;
    }

    if (!checkoutState.items.length) {
      setShippingFeedback("Adicione produtos ao carrinho antes de calcular o frete.", "error");
      return;
    }

    clearShippingQuote();
    renderSummary();
    const revision = shippingQuoteRevision;
    setShippingFeedback("Calculando frete...", "loading");

    let payload;
    try {
      const response = await apiFetch("shippingQuote", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          zip,
          cartItems: checkoutState.items.map((item) => ({ id: item.id, qty: item.qty })),
        }),
      });
      payload = await response.json().catch(() => ({}));
      if (!response.ok || !(Number(payload.amount) > 0)) {
        throw new Error(payload.error || "Nao foi possivel calcular o frete agora.");
      }
    } catch (error) {
      if (revision === shippingQuoteRevision) throw error;
      return;
    }

    if (revision !== shippingQuoteRevision) return;

    checkoutState.shippingZip = zip;
    if (payload.serviceSelectionEnabled && Array.isArray(payload.options)) {
      shippingOptions = payload.options;
    }
    shippingServiceSelect.replaceChildren(
      ...shippingOptions.map((option) =>
        new Option(`${option.serviceLabel} · ${money.format(option.amount)} · ${option.estimate}`, option.code),
      ),
    );
    shippingServices.hidden = shippingOptions.length < 2;
    const selected = shippingOptions.find((option) => option.code === payload.serviceCode);
    shippingServiceSelect.value = selected?.code || "";
    applyShippingService(selected || {
      code: payload.serviceCode,
      amount: payload.amount,
      serviceLabel: payload.serviceLabel,
      estimate: payload.estimate,
    });
  }

  async function createPixPayment() {
    if (!validateBuyerForm()) return;
    if (!validateShipping()) return;

    hideResult();
    showStatus("Gerando Pix com QR Code...", "loading");

    const response = await apiFetch("processPayment", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Idempotency-Key": paymentAttemptId("pix", { payment_method_id: "pix" }),
      },
      body: JSON.stringify({
        selectedPaymentMethod: "pix",
        formData: {
          payment_method_id: "pix",
        },
        buyer: getBuyerData(),
        cartItems: checkoutState.items.map((item) => ({ id: item.id, qty: item.qty })),
        shipping: buildShippingPayload(),
      }),
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error || "Nao foi possivel gerar o Pix agora.");
    }
    if (payload.status === "approved") {
      showApprovedPayment(payload);
      return;
    }
    if (failedPaymentStatuses.has(payload.status)) {
      showFailedPayment(payload);
      return;
    }
    showStatus(
      isTestMode
        ? "Pix de teste gerado. Esse QR Code nao recebe pagamento real enquanto as credenciais forem TEST."
        : "Pix gerado com sucesso. Escaneie o QR Code ou copie a chave abaixo.",
      isTestMode ? "warning" : "success"
    );
    showResult({
      title: "Pix gerado",
      message: isTestMode
        ? "Seu pedido foi criado em ambiente de teste. Para um QR Code pagavel de verdade, troque Public Key e Access Token para credenciais de producao."
        : "Seu pedido foi criado e o QR Code ja esta pronto para pagamento.",
      meta: buildPaymentMeta(payload),
      pix: payload.pix,
      tone: isTestMode ? "warning" : "neutral",
      showBackHome: false,
    });
    startPaymentStatusPolling(payload);
  }

  async function initCheckout() {
    if (!catalog.length) {
      showStatus("Nao encontrei o catalogo da loja. Verifique se o script principal foi carregado corretamente.", "error");
      return;
    }

    const order = renderSummary();
    if (!order.items.length || !order.total) return;

    setShippingFeedback("Voce pode retirar no salao sem frete ou calcular a entrega pelo CEP.", "neutral");
    updateShippingModeUi();
    updateStageUi();
    updatePaymentUi();

    try {
      await loadCheckoutConfig();
    } catch (error) {
      showStatus(error.message || "Nao consegui carregar a configuracao do checkout.", "error");
      return;
    }

    showStatus(isTestMode ? testModeMessage : "Preencha seus dados para seguir para a entrega.", isTestMode ? "warning" : "neutral");
  }

  nextStageButtons.forEach((button) => {
    button.addEventListener("click", async () => {
      await goToStage(button.dataset.nextStage);
    });
  });

  prevStageButtons.forEach((button) => {
    button.addEventListener("click", async () => {
      await goToStage(button.dataset.prevStage);
    });
  });

  stepIndicator?.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-step-target]");
    if (!button) return;

    const targetStage = button.dataset.stepTarget;
    if (targetStage === "customer") {
      await goToStage("customer");
      return;
    }

    if (targetStage === "shipping" && validateBuyerForm()) {
      await goToStage("shipping");
      return;
    }

    if (targetStage === "payment" && validateBuyerForm() && validateShipping()) {
      await goToStage("payment");
    }
  });

  shippingModes?.addEventListener("change", async (event) => {
    const input = event.target.closest('input[name="shippingMode"]');
    if (!input) return;

    checkoutState.shippingMode = input.value;
    clearShippingQuote();
    if (input.value === "pickup") {
      if (shippingZipInput) shippingZipInput.value = "";
      setShippingFeedback("Voce escolheu retirar no salao. Nao ha cobranca de frete.", "ready");
    } else {
      setShippingFeedback("Digite o CEP e clique em calcular frete.", "neutral");
    }

    renderSummary();
    updateShippingModeUi();

    if (checkoutState.currentStage === "payment" && checkoutState.paymentMethod === "card") {
      await renderCardPaymentForm();
    }
  });

  document.addEventListener("becker:cart-change", () => {
    clearShippingQuote();
    renderSummary();
    if (!checkoutState.items.length) return;
    if (checkoutState.shippingMode === "delivery") {
      setShippingFeedback("Carrinho alterado. Calcule o frete novamente.", "neutral");
      if (checkoutState.currentStage === "payment") void goToStage("shipping");
    } else if (checkoutState.currentStage === "payment" && checkoutState.paymentMethod === "card") {
      void renderCardPaymentForm();
    }
  });

  shippingCalcButton?.addEventListener("click", async () => {
    try {
      await calculateShipping();
    } catch (error) {
      setShippingFeedback(error.message || "Nao foi possivel calcular o frete agora.", "error");
      showStatus(error.message || "Nao foi possivel calcular o frete agora.", "error");
    }
  });

  paymentChooser?.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-payment-method]");
    if (!button) return;
    try {
      await setPaymentMethod(button.dataset.paymentMethod);
    } catch (error) {
      showStatus(error.message || "Nao foi possivel carregar a forma de pagamento agora.", "error");
    }
  });

  generatePixButton?.addEventListener("click", async () => {
    try {
      await createPixPayment();
    } catch (error) {
      showStatus(error.message || "Nao foi possivel gerar o Pix agora.", "error");
      showResult({
        title: "Nao foi possivel gerar o Pix",
        message: error.message || "Verifique os dados informados e tente novamente.",
        tone: "error",
        showBackHome: false,
      });
    }
  });

  initCheckout();
})();
