# Salão Becker

[Site oficial](https://salaobecker.com.br/) · [Loja](https://salaobecker.com.br/pages/loja.html) · [Guia do backend](backend/cloudflare/README.md)

O Salão Becker reúne agendamento, catálogo de serviços e loja de produtos em um site responsivo. O visitante pode montar o carrinho, escolher retirada ou entrega e pagar por Pix ou cartão.

Esta versão pública permite estudar o checkout e reproduzir um pedido Pix com dados fictícios. O navegador aponta para um Worker local, o banco D1 começa vazio e um simulador responde às chamadas de pagamento. As configurações da loja em produção ficam separadas.

## Como um pedido percorre o sistema

1. O [checkout em JavaScript](scripts/mercadopago-checkout.js) reúne os itens, a forma de entrega e os dados do comprador.
2. O [módulo de domínio](backend/cloudflare/src/domain.ts) recalcula preços e frete a partir do catálogo do servidor e valida os dados do pedido.
3. O [Worker em TypeScript](backend/cloudflare/src/index.ts) registra o pedido pendente no [D1](backend/cloudflare/src/persistence.ts) antes de solicitar o pagamento. Uma chave de idempotência permite reconhecer a repetição de uma tentativa.
4. O Worker [verifica a assinatura e a data do webhook](backend/cloudflare/src/webhook-signature.ts), consulta o pagamento e atualiza o pedido. Quando há aprovação, o [módulo de notificações](backend/cloudflare/src/order-notification.ts) prepara mensagens separadas para o cliente e para o financeiro.

## Executar os testes

Com Node.js e npm instalados, execute na raiz do repositório. A verificação foi feita com Node.js 24.

```sh
cd backend/cloudflare
npm ci
npm run typecheck
npm test
```

A [suíte de testes](backend/cloudflare/test/) cobre o cálculo de frete, a validação de dados, a repetição de pedidos, os limites de requisições, a assinatura de notificações e o envio de e-mails. Os testes usam dados fictícios e dispensam contas nos provedores.

Para testar a API com o banco local, siga o [passo a passo da simulação Pix](backend/cloudflare/README.md). O exemplo envia a mesma tentativa duas vezes e verifica se as respostas identificam o mesmo pedido.

## Explorar o site

Abra [index.html](index.html) no navegador para conhecer a página inicial. As [páginas de serviços e da loja](pages/), as [páginas de produtos](produto/) e os [estilos](styles/style.css) usam HTML, CSS e JavaScript sem compilação. Alguns recursos, como fontes e o SDK de cartão, são externos. Os links de agendamento e WhatsApp levam aos canais reais do salão.

## Publicação

A Vercel hospeda o site e a Cloudflare executa a API. A regra em [vercel.json](vercel.json) desativa o deploy automático da `main` pela integração com a Vercel. O [arquivo de configuração do Worker](backend/cloudflare/wrangler.toml) usa um banco local e endereços de teste.

[Licença do repositório](LICENSE)
