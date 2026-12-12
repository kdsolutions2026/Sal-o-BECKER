import { describe, expect, it } from "vitest";
import {
  buildOrder,
  buildPaymentPayload,
  calculateShippingQuote,
  isValidCpf,
  isValidEmail,
  isValidShippingAddress,
} from "../src/domain";
import type { Env } from "../src/types";

const env = {
  MERCADO_PAGO_PUBLIC_KEY: "TEST-public",
  MERCADO_PAGO_ACCESS_TOKEN: "TEST-access",
  MERCADO_PAGO_WEBHOOK_SECRET: "secret",
} as Env;

describe("checkout domain", () => {
  it("recalcula o preco pelo catalogo do servidor", () => {
    const order = buildOrder([{ id: "lanza-trauma-treatment", qty: 2 }], { mode: "pickup" });
    expect(order.subtotal).toBe(680);
    expect(order.total).toBe(680);
    expect(order.items[0]?.unitPrice).toBe(340);
  });

  it("recalcula o Oleo de Girassol Anazoe em R$ 50,00", () => {
    const order = buildOrder([{ id: "anazoe-oleo-girassol", qty: 1 }], { mode: "pickup" });
    expect(order.subtotal).toBe(50);
    expect(order.total).toBe(50);
    expect(order.items[0]?.unitPrice).toBe(50);
  });

  it("bloqueia o Cha Allevo removido da loja", () => {
    const order = buildOrder([{ id: "cha-allevo-becker", qty: 1 }], { mode: "pickup" });

    expect(order.items).toHaveLength(0);
    expect(order.subtotal).toBe(0);
    expect(order.total).toBe(0);
    expect(() => calculateShippingQuote("15061-090", [{ id: "cha-allevo-becker", qty: 1 }])).toThrow(
      "Carrinho vazio para calculo de frete.",
    );
  });

  it("recalcula o produto de teste em R$ 1,00 no servidor", () => {
    const order = buildOrder([{ id: "produto-teste-cartao", qty: 1 }], { mode: "pickup" });
    expect(order.subtotal).toBe(1);
    expect(order.total).toBe(1);
    expect(order.items[0]?.unitPrice).toBe(1);
  });

  it("recalcula os tamanhos do SH-RD em R$ 110,00 e R$ 280,00", () => {
    const small = buildOrder([{ id: "sh-rd-protein-cream", qty: 1 }], { mode: "pickup" });
    const large = buildOrder([{ id: "sh-rd-protein-cream-50ml", qty: 1 }], { mode: "pickup" });
    expect(small.total).toBe(110);
    expect(small.items[0]?.unitPrice).toBe(110);
    expect(large.total).toBe(280);
    expect(large.items[0]?.unitPrice).toBe(280);
  });

  it("recalcula os oleos de Argan e Rosa Mosqueta em R$ 75,00", () => {
    for (const id of ["anazoe-oleo-argan", "anazoe-oleo-rosa-mosqueta"]) {
      const order = buildOrder([{ id, qty: 1 }], { mode: "pickup" });
      expect(order.subtotal).toBe(75);
      expect(order.total).toBe(75);
      expect(order.items[0]?.unitPrice).toBe(75);
    }
  });

  it("calcula frete sem confiar em valores enviados pelo navegador", () => {
    const quote = calculateShippingQuote("15061-090", [{ id: "lanza-trauma-treatment", qty: 1 }]);
    expect(quote.amount).toBeGreaterThan(0);
    expect(quote.originZip).toBe("15061090");
    expect(quote.region).toBe("SP");
  });

  it("cobra a modalidade de frete solicitada e usa PAC para pedidos antigos sem modalidade", () => {
    const cart = [{ id: "lanza-trauma-treatment", qty: 1 }];
    const address = {
      mode: "delivery", zip: "15061-090", street: "Rua Exemplo", number: "10",
      neighborhood: "Bairro Exemplo", city: "Sao Jose do Rio Preto", state: "SP",
    };
    const standard = buildOrder(cart, address);
    const express = buildOrder(cart, { ...address, serviceCode: "SEDEX" });
    expect(standard.shippingLabel).toBe("Correios PAC - SP");
    expect(standard.total).toBe(357.06);
    expect(express.shippingLabel).toBe("Correios SEDEX - SP");
    expect(express.total).toBe(367.02);
    expect(() => buildOrder(cart, { ...address, serviceCode: "indisponivel" })).toThrow("Modalidade de frete indisponivel.");
  });

  it("exige e normaliza o endereco completo para entrega", () => {
    const shipping = {
      mode: "delivery",
      zip: "15061-090",
      street: "  Rua dos Lirios  ",
      number: "886",
      neighborhood: "Jardim Seixas",
      city: "Sao Jose do Rio Preto",
      state: "sp",
      complement: "Sala 2",
    };
    const order = buildOrder([{ id: "lanza-trauma-treatment", qty: 1 }], shipping);

    expect(isValidShippingAddress(shipping)).toBe(true);
    expect(order.shippingStreet).toBe("Rua dos Lirios");
    expect(order.shippingState).toBe("SP");
    expect(order.shippingComplement).toBe("Sala 2");
  });

  it("recusa entrega sem rua, numero, bairro, cidade ou estado", () => {
    const incomplete = { mode: "delivery", zip: "15061-090" };

    expect(isValidShippingAddress(incomplete)).toBe(false);
    expect(() => buildOrder([{ id: "lanza-trauma-treatment", qty: 1 }], incomplete)).toThrow(
      "endereco completo",
    );
  });

  it("limita quantidade por item", () => {
    const order = buildOrder([{ id: "lanza-trauma-treatment", qty: 999 }], { mode: "pickup" });
    expect(order.items[0]?.qty).toBe(20);
  });

  it("valida CPF antes do pagamento", () => {
    expect(isValidCpf("529.982.247-25")).toBe(true);
    expect(isValidCpf("111.111.111-11")).toBe(false);
  });

  it("valida o e-mail usado na confirmacao do pedido", () => {
    expect(isValidEmail("cliente@example.com")).toBe(true);
    expect(isValidEmail("cliente@invalido")).toBe(false);
    expect(isValidEmail("")).toBe(false);
  });

  it("monta a URL do webhook no proprio Worker", () => {
    const order = buildOrder([{ id: "lanza-trauma-treatment", qty: 1 }], { mode: "pickup" });
    const payload = buildPaymentPayload(
      order,
      { payment_method_id: "pix" },
      { fullName: "Cliente Teste", email: "cliente@example.com", cpf: "52998224725" },
      "https://salao-becker-api.example.workers.dev/process-payment",
      env,
      "becker-test",
    );

    expect(payload.notification_url).toBe(
      "https://salao-becker-api.example.workers.dev/webhook-mercadopago",
    );
    expect(payload.external_reference).toBe("becker-test");
  });
});
