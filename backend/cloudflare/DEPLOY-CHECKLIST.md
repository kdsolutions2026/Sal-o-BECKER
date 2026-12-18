# Revisão antes de publicar no GitHub

- [ ] Conferir se o diff contém apenas arquivos da versão pública.
- [ ] Confirmar que `.dev.vars`, `.env.local`, logs e dados do D1 ficaram fora do Git.
- [ ] Verificar se o navegador aponta para o Worker local e se o Worker usa o simulador de pagamentos.
- [ ] Manter o identificador do banco de exemplo e os campos de notificação vazios.
- [ ] Rodar `npm run typecheck`, `npm test` e a [simulação Pix](README.md).
- [ ] Verificar a regra de deploy da `main` em [vercel.json](../../vercel.json) antes de enviar alterações.
