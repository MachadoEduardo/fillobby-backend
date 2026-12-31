# Fillobby — Backend

API REST do Fillobby, aplicação para grupos de amigos escolherem jogos e organizarem partidas. O fluxo principal reúne grupo, sugestões, votação, seleção de participantes, prontidão e histórico. O backend concentra autenticação, permissões e regras das sugestões e partidas; o cliente React está no repositório irmão `fillobby-frontend`.

## Requisitos e configuração

Use Node.js 24.21.0 e npm 11.19.0 (veja `.nvmrc` e `package.json`). Para desenvolvimento nativo, tenha um MongoDB com replica set: as operações entre coleções usam transações. Copie `.env.example` para `.env` e ajuste `MONGO_URI`, `JWT_SECRET` e `FRONTEND_URL`. Não versione o `.env`. Para os testes de integração, veja [Banco de testes](#banco-de-testes).

```bash
nvm use
npm ci
npm run dev
```

A API fica em `http://localhost:3000` por padrão. O contrato dos endpoints, parâmetros e respostas está em [`docs/openapi.yaml`](docs/openapi.yaml).

Para recuperação de senha e verificação de e-mail, configure `RESEND_API_KEY` com uma chave real do Resend (substitua `re_xxxxxxxxx` do exemplo) e `MAIL_FROM`. Em testes iniciais, pode usar `MAIL_FROM=onboarding@resend.dev`, mas esse remetente só pode enviar para o endereço da própria conta Resend. Para enviar a outros usuários, verifique um domínio no Resend e use um remetente desse domínio. Configure `APP_PUBLIC_URL` com a URL pública do frontend, para gerar os links. Em produção, a chave e o remetente são obrigatórios. Os access tokens duram 15 minutos; as sessões são renovadas por cookie HttpOnly durante até 30 dias. Ao implantar a mudança, usuários com JWT antigo precisarão entrar novamente.

Os limites de tentativas são contados por IP. Como o navegador chega à API pelo proxy do frontend, configure `PROXY_SECRET` com o mesmo valor aleatório longo nos dois serviços (por exemplo, gerado com `openssl rand -hex 32`): a API só aceita o IP informado pelo proxy quando o segredo confere. Sem ele, todos os usuários dividem o mesmo limite. Não usamos `trust proxy` porque a API também aceita acesso direto e, com caminhos de tamanhos diferentes, o cliente poderia forjar o IP.

## Verificação de saúde

`GET /health` consulta o banco e responde 200 ou, com o banco fora do ar, 503 em até 3 segundos. Em produção:

- no Render, em **Settings > Health Checks**, use o caminho `/health`: após 60 segundos de falhas seguidas, o Render reinicia o serviço e notifica conforme as configurações da conta;
- em um monitor externo, use a URL pública com `/health`, para ser avisado mesmo se o próprio Render falhar. As consultas frequentes também mantêm o plano gratuito acordado, consumindo as 750 horas mensais do workspace.

A rota `/` só indica que o processo está no ar.

## Solução completa com Docker

Mantenha `fillobby-backend` e `fillobby-frontend` como diretórios irmãos. A partir deste diretório:

```bash
docker compose up --build
```

Isso inicia MongoDB, API (`http://localhost:3000`) e frontend (`http://localhost:5173`) para desenvolvimento. Encerre com `docker compose down`; os volumes permanecem para a próxima execução. O Compose usa configuração local de desenvolvimento, não de produção.

O Compose lê `RESEND_API_KEY` e `MAIL_FROM` do `.env` deste diretório; após alterar essas variáveis, recrie o backend com `docker compose up -d --build --force-recreate backend`. Verifique erros do provedor em `docker compose logs backend` (sem imprimir a chave).

## Verificação

| Comando | Finalidade |
| --- | --- |
| `npm run lint` | Verifica o código com ESLint |
| `npm run format` | Formata o JavaScript com Prettier após alterações |
| `npm run format:check` | Confere a formatação sem modificar arquivos; também roda na CI |
| `npm run lint:openapi` | Valida o contrato da API |
| `npm test` | Executa testes unitários e de integração; estes exigem `TEST_MONGO_URI` |
| `npm run test:ci` | Exige `TEST_MONGO_URI` e impede integrações ignoradas |

Os testes E2E com Playwright ficam no frontend; seu README descreve como iniciar o ambiente isolado e executá-los.

### Banco de testes

Os testes de integração **apagam coleções inteiras** do banco em `TEST_MONGO_URI`. Por isso, a suíte se recusa a rodar, antes de conectar, se o nome do banco não terminar em `_test` ou se o endereço não for local (`localhost`, `127.0.0.1`, `::1` ou `mongodb`, o serviço do Compose). A regra está em `tests/support/test-database.js` e vale também na CI. Sem `TEST_MONGO_URI`, só os testes unitários rodam.

Suba apenas o MongoDB local, já em replica set:

```bash
docker compose run --rm mongo-init
```

No `.env`, use o valor do `.env.example`:

```env
TEST_MONGO_URI=mongodb://127.0.0.1:27017/fillobby_test?directConnection=true
```

O `directConnection=true` é necessário fora do Docker porque o replica set se anuncia como `mongodb:27017`, nome que só existe na rede do Compose. Encerre com `docker compose down`.

Com o Compose completo ativo, também é possível rodar os testes sem configurar o host: `docker compose exec backend npm run test:ci`.

### Contrato da API

Ao alterar a API pública, atualize o OpenAPI e os testes de contrato em `tests/openapi-contract.test.js`. A implementação e as regras de domínio estão organizadas em `src/modules/`, com modelos em `src/models/`.

### Mudança nos dois repositórios

A CI testa cada PR com a branch **de mesmo nome** do `fillobby-frontend`, quando ela existe, ou com a `main`. Em uma mudança coordenada:

1. use o mesmo nome de branch nos dois repositórios e envie as duas antes de abrir os PRs; se uma foi enviada depois, use **Re-run all jobs** na CI da outra ("Re-run failed jobs" reaproveita a referência antiga);
2. mantenha as duas atualizadas com a `main` do próprio repositório: a CI falha se a branch irmã não contiver a `main` de lá;
3. faça o merge do backend primeiro e apague a branch dele em seguida, pois o merge a deixa atrás da `main`;
4. faça o merge do frontend e apague a branch dele também.

**Todo PR que altera `docs/openapi.yaml` é uma mudança coordenada**, mesmo que nenhuma tela mude: a CI compara o arquivo com a cópia do frontend e falha logo no início se forem diferentes. Nesse caso, a branch de mesmo nome no frontend leva só a cópia e os tipos gerados (veja "Contrato da API" no README de lá).

No push para a `main` a comparação não roda, porque entre os dois merges a cópia fica atrasada por alguns minutos. O E2E continua rodando contra a `main` do frontend: se falhar ali, a API nova é incompatível com o site atual e o merge do frontend é urgente. O disparo manual compara sempre, inclusive na `main`.

Para testar outra combinação, dispare a CI manualmente e informe `companion_ref` (branch ou SHA), que tem prioridade e não exige que a referência contenha a `main`.

O contrato `3.0.0` separa sugestões (`queue`) de partidas (`game-sessions`). Atualize backend e frontend juntos e use um banco local novo se seus dados descartáveis ainda utilizarem o ciclo anterior. Não há migração nem exclusão automática. Veja [a decisão e o escopo](docs/decisions/game-sessions.md).
