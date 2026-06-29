# ADR-0003: Documentação OpenAPI/Swagger do serviço de Entregas

## Status
Proposto

## Contexto

O serviço `rotalog-api-entregas` (Node.js/Express) é um dos três backends do monorepo RotaLog, mas **nunca possuiu documentação de interfaces**. Não existe nenhum arquivo `openapi`/`swagger` (json/yaml) versionado e nenhum endpoint de documentação (ex.: `/api-docs`) — confirmado por varredura no repositório.

Essa lacuna tem duas consequências práticas:

1. **Falha no CI.** O workflow `.github/workflows/ci.yml` executa, na etapa Node, `npm ci` seguido de `npm teste`. O commit `22d4dee` ("Fix GitAction error because of Swagger") ajustou o `package-lock.json` para contornar um erro, mas **não gerou o Swagger** — apenas tapou o sintoma. A causa raiz era dessincronia entre `package.json` e `package-lock.json` (o lock referenciava `cors@2.8.6`, `pg-hstore@2.3.4`, `object-assign@4.1.1`, `underscore@1.13.8` sem contrapartida exata no `package.json`), e o `npm ci` — que é estrito — abortava. O ajuste anterior editou o lock na mão para remover as entradas órfãs, mas a dessincronia pode voltar sempre que alguém rodar `npm install` novamente: é um curto-circuito, não uma correção.

2. **Ausência de contrato documentado.** Os ~20 endpoints do serviço (health, auth, entregas, rastreamento, frotas) são conhecidos apenas pelo código e pelo bloco "Endpoints disponíveis" impresso no startup de `src/index.js`. Não há contrato versionado que sirva de referência para o frontend, para testes de contrato ou para validação automatizada.

O serviço irmão `rotalog-api-frotas` (Java/Spring Boot) gera a documentação em runtime via Springdoc/Swagger UI. O serviço de entregas precisa de um equivalente adequado ao stack Node.

## Decisão

Adotar **documentação OpenAPI 3.0 estática versionada** + **UI servida em runtime**:

- Criar `rotalog-api-entregas/docs/openapi.yaml` (OpenAPI 3.0) como **fonte de verdade** versionada, espelhando todas as interfaces atuais.
- Servir a UI em `/api-docs` via `swagger-ui-express`, carregando o `.yaml` com `js-yaml`.
- Redirecionar `GET /` para `/api-docs` para descoberta.
- Validar o `.yaml` no CI (parse + opcionalmente `swagger-cli validate`) e **travar o CI contra regressão de sync** do `package-lock.json`, para que o erro do `npm ci` não volte.

### Alternativas consideradas

| Abordagem | Prós | Contras | Veredito |
|---|---|---|---|
| **openapi.yaml estático + swagger-ui (escolhida)** | Fonte de verdade versionada; validável no CI; espelha o modelo de doc em runtime da API-Java; sem acoplar anotações ao código. | Exige manter o .yaml sincronizado com as rotas manualmente. | ✅ Adotada |
| swagger-jsdoc (anotações JSDoc no código) | Doc vive junto ao código; geração automática. | Acopla anotações a todo endpoint; exige disciplina contínua; mais uma dependência dev; saída gerada não é tão fácil de revisar em PR. | ❌ Descartada |
| Apenas openapi.yaml, sem UI | Escopo mínimo. | Não resolve "ver a documentação rodando"; pouco útil para o frontend consumir. | ❌ Descartada |

## Inventário de interfaces (anexo)

Base: `http://localhost:3000` (`PORT`, default 3000). Auth via `Authorization: Bearer <JWT>` (HS256, issuer `rotalog-auth`, audience `rotalog-api`).

### Health (público)
- `GET /api/health` → `{ service, status, timestamp, version, dependencies }`

### Auth (`/api/auth`, público)
- `POST /api/auth/login` — body `{ user_id, email?, role }` → `{ accessToken, refreshToken }`
- `POST /api/auth/refresh` — body `{ refreshToken }` → novo par
- `POST /api/auth/logout` — body `{ refreshToken }` → `{ message }`

### Entregas (`/api/entregas`, auth + RBAC)
- `GET /api/entregas` — lista paginada (query: `veiculo, status, motorista_id, page, limit[1..100], trackingLimit[0..20]`)
- `GET /api/entregas/stats` — estatísticas (admin)
- `GET /api/entregas/:id` — por ID (verifica propriedade)
- `GET /api/entregas/pedido/:numeroPedido` — por pedido (verifica propriedade)
- `POST /api/entregas` — cria (validação zod)
- `PUT /api/entregas/:id` — atualiza (validação zod)
- `PATCH /api/entregas/:id/status` — muda status (máquina de estados)
- `PATCH /api/entregas/:id/atribuir` — atribui veículo/motorista (validação externa api-frotas)
- `DELETE /api/entregas/:id` — cancela

### Rastreamento (`/api/rastreamento`, público — FIXME sem auth)
- `GET /api/rastreamento/:entregaId`
- `POST /api/rastreamento/:entregaId`
- `GET /api/rastreamento/:entregaId/ultimo`
- `GET /api/rastreamento/pedido/:numeroPedido`

### Frotas (`/api/frotas`, auth; proxy do api-frotas)
- `GET /api/frotas/veiculos/disponiveis`
- `GET /api/frotas/veiculos/:placa`
- `GET /api/frotas/veiculos/:placa/disponibilidade`
- `GET /api/frotas/motoristas/:id`

### Schemas
- `Entrega` (id, numero_pedido, veiculo_placa, motorista_id, cliente_id, motorista_nome, veiculo_modelo, origem_endereco, origem_lat, origem_lng, destino_endereco, destino_lat, destino_lng, peso_kg, distancia_km, tempo_estimado_minutos, status ENUM, observacoes, datas)
- `Rastreamento` (id, entrega_id, latitude, longitude, evento, descricao, data_evento)
- `TokenPair`, requests (`Login`, `Refresh`, `Logout`, `EntregaCreate`, `EntregaUpdate`, `EntregaAtribuir`, `StatusUpdate`, `RastreamentoCreate`), `Erro`, `Health`

## Mudanças Realizadas

1. **`docs/openapi.yaml`** — criado com todos os paths, schemas, `securitySchemes.bearerAuth`, `servers`, `tags`.
2. **`src/index.js`** — integração com `swagger-ui-express` + `js-yaml`; montagem de `/api-docs`; redirect de `/` para `/api-docs`; startup log atualizado.
3. **`package.json`** — adição de `swagger-ui-express` e `js-yaml` em `dependencies` (runtime).
4. **`package-lock.json`** — regenerado canonicamente via `npm install` após as novas deps (sincronia com `package.json`).
5. **`.github/workflows/ci.yml`** — etapa Node passa a validar o `docs/openapi.yaml` e a checar sync do `package-lock.json` (contra a regressão que causou o erro original).

## Consequências

- **Positivas:** contrato de interfaces versionado e revisável em PR; UI interativa em `/api-docs`; CI protegido contra a dessincronia package.json↔lock que quebrava o `npm ci`.
- **Negativas/manutenção:** o `.yaml` é mantido manualmente — novas rotas/schemas devem ser refletidas nele (a validação no CI lembra disso). Dependências de runtime adicionadas (`swagger-ui-express`, `js-yaml`) aumentam levemente a superfície de supply-chain, mas são mantidas pelo ecossistema Express.
- **Risco residual:** se alguém rodar `npm install` sem commitar o lock regenerado, a dessincronia volta. Mitigação: cheque de sync no CI (passo 5).
