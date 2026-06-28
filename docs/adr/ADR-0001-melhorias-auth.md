# ADR-0001: Melhorias de Segurança no Middleware de Autenticação (auth.js)

## Status
Aceito

## Contexto

O middleware de autenticação original (`src/middleware/auth.js`) apresentava múltiplas vulnerabilidades críticas de segurança, documentadas em linha via FIXMEs e posteriormente mapeadas pela ADR-0002 do projeto raiz. O código foi originalmente copiado de um exemplo do StackOverflow (2020) e nunca recebeu validação real.

As vulnerabilidades identificadas eram:

1. **Validação fake de JWT** — o token era considerado válido se não estivesse vazio e tivesse 10+ caracteres. Não havia verificação de assinatura, expiração, emissor ou audiência. Qualquer string arbitrária com 10+ caracteres era aceita como token válido.
2. **Bypass total de autenticação em desenvolvimento** — quando `NODE_ENV !== 'production'`, o middleware chamava `next()` incondicionalmente, sem definir `req.user`. Em ambientes não-produção (dev, CI, staging), toda a API ficava sem autenticação.
3. **Segredo JWT hardcoded** — `JWT_SECRET` caía em `'super-secret-key-that-should-not-be-hardcoded'` caso a variável de ambiente não fosse definida, valor commitado no repositório.
4. **Usuário fake hardcoded** — `req.user = { id: 1, nome: 'Admin', role: 'admin' }` era injetado para qualquer token, sem decodificação real.
5. **Logging via `console.log`** — mensagens de auth misturadas à saída padrão, sem estrutura, sem níveis, inadequado para produção.
6. **Ausência de refresh tokens** — sem renovação de sessão (FIXME original).
7. **Ausência de RBAC** — sem controle de acesso por role (FIXME original).

Essas falhas correspondem às vulnerabilidades #2 (JWT fake validation) e #3 (auth bypass) da ADR-0002 raiz.

## Decisão

Refatorar `src/middleware/auth.js` para realizar validação real de JWT com a biblioteca `jsonwebtoken`, eliminar o bypass por `NODE_ENV`, exigir `JWT_SECRET` com comprimento mínimo, e substituir `console.log` por logging estruturado via winston. Em um segundo commit, implementar refresh tokens com rotação e um novo middleware de autorização RBAC (`src/middleware/authorization.js`).

As mudanças foram realizadas em dois commits sequenciais, cada um com cobertura de testes de 100%.

## Mudanças Realizadas

### 1. Validação real de JWT (commit `073951f`)

Substituída a checagem de tamanho por `jwt.verify()` com opções explícitas.

**Antes:**
```js
const JWT_SECRET = process.env.JWT_SECRET || 'super-secret-key-that-should-not-be-hardcoded';
// ...
if (!token || token.length < 10) {
    return res.status(401).json({ error: 'Token inválido' });
}
console.log('[AUTH] Token aceito (sem validação real)');
req.user = { id: 1, nome: 'Admin', role: 'admin' };
next();
```

**Depois:**
```js
const jwt = require('jsonwebtoken');
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) {
    throw new Error('JWT_SECRET must be set and at least 32 characters');
}
const JWT_OPTIONS = {
    algorithms: ['HS256'],
    issuer: 'rotalog-auth',
    audience: 'rotalog-api',
    maxAge: '24h',
};
// ...
const decoded = jwt.verify(token, JWT_SECRET, JWT_OPTIONS);
req.user = decoded;
```

Passa a rejeitar tokens expirados (`TokenExpiredError` → 401 "Token expirado") e tokens com assinatura inválida (401 "Token inválido").

### 2. Remoção do bypass por NODE_ENV (commit `073951f`)

**Antes:**
```js
if (process.env.NODE_ENV !== 'production') {
    console.log('[AUTH] Bypass em desenvolvimento');
    return next();
}
```

**Depois:** o bloco foi removido. Foi introduzido um modo de teste explícito e restrito, que só ativa com duas condições simultâneas (`TEST_MODE === 'true'` E `NODE_ENV === 'development'`) E header `x-test-token` correspondente a `TEST_TOKEN`. Fora dessas condições, todo request exige JWT válido.

### 3. Logging estruturado com winston (commit `073951f`)

Substituídos todos os `console.log`/`console.error` por um logger centralizado em `src/utils/logger.js`. Eventos de auth (`Token não fornecido`, `Token expirado`, `Token válido`, `Auth bypass via test token`) são emitidos com nível (`info`/`warn`) e metadados estruturados (`path`, `method`, `ip`, `userId`, `role`).

### 4. Refresh tokens com rotação (commit `d7aa353`)

Implementado em `src/services/refreshTokenService.js` e `src/routes/auth.js`:
- Par de tokens: access token (24h) + refresh token (7d).
- Rotação de refresh token: a cada uso, um novo refresh token é emitido e o anterior é invalidado.
- Detecção de reuso baseada em "family": se um refresh token já revogado for reutilizado, toda a família é revogada (indica roubo).
- Endpoints `POST /api/auth/login`, `/refresh`, `/logout`.
- Claim `sub` preservado através da rotação.

### 5. Middleware de autorização RBAC (commit `d7aa353`)

Novo arquivo `src/middleware/authorization.js` exportando:
- `permitirRoles(...roles)` — restringe rota a roles válidas (`admin`, `cliente`, `driver`). Valida role em tempo de definição (lança se role desconhecida) e em tempo de request (403 se `req.user.role` não permitida).
- `verificarPropriedade(req, res, next)` — pós-autenticação, compara `req.user` com `req.entrega`:
  - `admin` → acesso total.
  - `cliente` → só se `entrega.cliente_id === req.user.user_id`.
  - `driver` → só se `entrega.motorista_id === req.user.user_id`.
  - 403 em caso de acesso indevido.

### 6. Aplicação de RBAC nas rotas de entregas (commit `d7aa353`)

Cada rota de `src/routes/entregas.js` recebeu `permitirRoles` adequado:
- `GET /`, `GET /:id` → `admin`, `cliente`, `driver`.
- `GET /stats` → `admin`.
- `POST /` → `admin`, `cliente`.
- `PUT /:id`, `PATCH /:id/atribuir`, `DELETE /:id` → `admin`.
- `PATCH /:id/status` → `admin`, `driver`.
- `GET /:id` → `verificarPropriedade` após buscar a entrega.

### 7. Campo `cliente_id` no model Entrega (commit `d7aa353`)

Adicionado `cliente_id` (BIGINT, nullable) ao model `src/models/Entrega.js` para viabilizar a checagem de propriedade. Na criação (`POST /`), `cliente_id` é preenchido a partir de `req.user.user_id || req.user.sub`.

### 8. Respostas de erro genéricas (commit `d7aa353`)

Em `POST /api/entregas`, a resposta de erro 500 deixou de expor `error.message` (`{ error: 'Erro ao criar entrega', detalhes: error.message }`) e passou a retornar `{ error: 'Erro interno do servidor' }`, mitigando vazamento de detalhes internos (vulnerabilidade #6 da ADR-0002 raiz).

## Consequências

**Positivas:**
- Autenticação real: tokens sem assinatura válida ou expirados são rejeitados.
- Segredo não mais hardcoded; a aplicação falha ao iniciar sem `JWT_SECRET` adequado (fail-fast).
- RBAC granular por role e propriedade de recurso.
- Refresh tokens com rotação reduzem janela de exposição em caso de vazamento de access token.
- Logging estruturado habilita monitoramento e auditoria.
- Cobertura de testes: 18 testes no commit `073951f` (100% statements/branches/functions/lines em auth.js); 93 testes no commit `d7aa353` (auth + authorization + refresh).

**Negativas / trade-offs:**
- O modo teste (`TEST_MODE`) reintroduz um bypass, porém restrito a `NODE_ENV=development` com token explícito. Risco aceitável desde que `TEST_MODE` e `TEST_TOKEN` nunca sejam definidos em produção.
- `verificarPropriedade` depende de `req.entrega` estar definido pelo handler anterior; ordem de middlewares passa a ser relevante.
- `cliente_id` nullable: entregas antigas criadas antes da migração terão `cliente_id = NULL`, e a checagem de propriedade para `cliente` permite acesso quando `cliente_id` é nulo (condicional `if (req.entrega.cliente_id && ...)`). Isso é compatível para trás, mas significa que entregas legadas não são "donadas" de ninguém.

## Commits Relacionados

- `073951f` — *implement real JWT validation and structured logging per ADR-0002* (auth.js: validação real, remoção do bypass, JWT_SECRET obrigatório 32+, TEST_MODE explícito, winston logger, 18 testes).
- `d7aa353` — *add refresh tokens and RBAC authorization per ADR-0002* (refresh token service, authorization.js com `permitirRoles`/`verificarPropriedade`, RBAC aplicado em entregas.js, campo `cliente_id`, respostas de erro genéricas, 93 testes).
