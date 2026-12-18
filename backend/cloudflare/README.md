# Checkout do Salão Becker

O Worker usa TypeScript e Cloudflare D1. Em produção, o Mercado Pago processa pagamentos e o Resend envia notificações. A configuração deste repositório encaminha as chamadas de pagamento para o [simulador local](test/mock-mercadopago.mjs) e deixa o envio de e-mails desativado.

## Simulação Pix

Execute os comandos abaixo em `backend/cloudflare`. Use apenas dados fictícios.

### 1. Preparar o banco local

```sh
npm ci
node -e "const fs = require('node:fs'); fs.copyFileSync('.dev.vars.example', '.dev.vars', fs.constants.COPYFILE_EXCL)"
npm run db:migrate:local
```

A cópia preserva um eventual arquivo `.dev.vars` existente. Se ele já existir, confira se contém apenas valores de teste e se o endereço do simulador continua local antes de prosseguir. O Wrangler aplica as [migrações SQL](migrations/) no diretório `.wrangler/`.

### 2. Iniciar os dois serviços

No primeiro terminal, execute `npm run mock`. Deixe o simulador em execução na porta 8788.

No segundo terminal, execute `npm run dev`. Acesse [a verificação de saúde](http://127.0.0.1:8787/health) para conferir a conexão do Worker com o D1.

### 3. Repetir a mesma tentativa de pagamento

Em um terceiro terminal, execute `npm run demo:pix`. O [exemplo](test/demo-pix.mjs) verifica a configuração de teste, consulta o frete e cria um Pix de retirada com uma chave aleatória. Depois, repete a solicitação com a mesma chave e compara a referência do pedido e o identificador do pagamento.

O simulador retorna o estado `pending` e um código Pix fictício. Ele guarda apenas o último pagamento em memória. Esta demonstração não testa o SDK de cartão, a aprovação pelo banco ou o envio real de notificações. Encerre os serviços com Ctrl+C.

## Configuração

| Arquivo | Função |
| --- | --- |
| [wrangler.toml](wrangler.toml) | Define os endereços locais, o vínculo com D1, os limites de requisições e a tarefa agendada. |
| [.dev.vars.example](.dev.vars.example) | Fornece valores fictícios para o simulador. As variáveis de e-mail ficam vazias. |
| [runtime-config.js](../../scripts/runtime-config.js) | Aponta o navegador para o Worker na porta 8787. |

Os tokens privados do Mercado Pago, o segredo do webhook e a chave do Resend pertencem ao ambiente do Worker. O navegador recebe a chave pública pela rota `GET /config`. O envio ao financeiro exige `ORDER_NOTIFICATION_TO` definido no ambiente.

Mantenha arquivos de ambiente, registros de autenticação, pedidos e cópias do banco fora do Git. A [lista de verificação](DEPLOY-CHECKLIST.md) resume a revisão da cópia pública.
