# Salão Becker

[Site oficial](https://salaobecker.com.br/) · [Loja](https://salaobecker.com.br/pages/loja.html) · [Guia da API](backend/cloudflare/README.md) · [Testes](backend/cloudflare/test/)

O site reúne serviços do salão, agendamento e loja de produtos. Na loja, o cliente monta o carrinho, escolhe retirada ou entrega e pode pagar por Pix ou cartão.

**A cópia pública permite simular um Pix localmente.** O navegador aponta para um Cloudflare Worker local, o banco D1 começa vazio e um simulador responde às solicitações de pagamento. A configuração de demonstração mantém o envio de e-mails desativado.

## O que acontece se o cliente repetir o pagamento?

Uma conexão pode cair depois que o cliente confirma o pedido, antes de o navegador receber a resposta. Para reconhecer uma nova tentativa do mesmo envio, o checkout usa uma **chave de idempotência**. O Worker registra o pedido pendente antes de solicitar o pagamento e consulta o registro existente quando recebe a mesma chave.

O [exemplo executável](backend/cloudflare/test/demo-pix.mjs) envia duas vezes a mesma solicitação com o cabeçalho `X-Idempotency-Key`. O teste compara três valores nas respostas.

| Campo | Resultado esperado |
| --- | --- |
| `externalReference` | As duas respostas identificam o mesmo pedido. |
| `paymentId` | A segunda tentativa recupera o identificador do primeiro pagamento. |
| `amount` | O valor permanece igual nas duas respostas. |

## Reproduzir a simulação

Siga o [guia de configuração local](backend/cloudflare/README.md) para instalar as dependências, preparar o arquivo de teste e aplicar as migrações do D1. Use apenas dados fictícios. Em `backend/cloudflare`, execute cada comando em um terminal separado, na ordem abaixo.

| Terminal | Comando | Função |
| --- | --- | --- |
| 1 | `npm run mock` | Inicia o simulador de pagamentos na porta 8788. |
| 2 | `npm run dev` | Inicia o Worker local. Confira a [conexão com o banco](http://127.0.0.1:8787/health). |
| 3 | `npm run demo:pix` | Consulta o frete, cria um Pix de teste para retirada e repete a tentativa. |

O simulador devolve o estado `pending` e um código fictício. Essa etapa não realiza cobranças, não aprova o Pix e não exercita a integração de cartão.

## Como o pedido percorre o sistema

1. **Carrinho** — o [checkout em JavaScript](scripts/mercadopago-checkout.js) reúne itens, entrega e dados do comprador.
2. **Validação** — o [módulo de domínio](backend/cloudflare/src/domain.ts) valida os dados e recalcula os preços e o frete com os valores do servidor.
3. **Pagamento** — o [Worker em TypeScript](backend/cloudflare/src/index.ts) registra o pedido no [D1](backend/cloudflare/src/persistence.ts) e solicita o pagamento.
4. **Confirmação** — o Worker [verifica a assinatura e a data da notificação](backend/cloudflare/src/webhook-signature.ts), consulta o pagamento e atualiza o pedido. Após a aprovação, o [módulo de notificações](backend/cloudflare/src/order-notification.ts) prepara mensagens separadas para o cliente e o financeiro.

## Verificar o código

Com Node.js 24 e npm instalados, execute na raiz do repositório os comandos abaixo. Os testes usam dados fictícios e dispensam contas nos provedores.

```sh
cd backend/cloudflare
npm ci
npm run typecheck
npm test
```

| Suíte | Cobertura |
| --- | --- |
| [Domínio](backend/cloudflare/test/domain.test.ts) | Dados do comprador, itens e cálculo de frete. |
| [Rotas de checkout](backend/cloudflare/test/checkout-routes.test.ts) | Limites de requisições, pedidos repetidos e retomada de pagamentos. |
| [Notificações de pagamento](backend/cloudflare/test/webhook-signature.test.ts) | Assinatura e validade das notificações recebidas. |
| [E-mails](backend/cloudflare/test/order-notification.test.ts) | Preparação e envio das notificações de pedido em ambiente de teste. |

## Interface e publicação

Abra `index.html` para explorar a interface. As [páginas da loja e de serviços](pages/), os [produtos](produto/) e os [estilos](styles/style.css) dispensam compilação. Fontes e SDK de cartão usam recursos externos. **Agendamento e WhatsApp apontam para canais reais do salão.**

A Vercel hospeda o site e a Cloudflare executa a API. O [vercel.json](vercel.json) desativa o deploy automático da `main`. O [arquivo do Worker](backend/cloudflare/wrangler.toml) define a configuração local.

Desenvolvimento por [KD Solutions](https://kdsolutionsweb.com.br/) · [Licença MIT](LICENSE)
