# ADR-0002: Refatorações de Segurança na Classe Entregas

## Status
Proposto

## Contexto

A rota `src/routes/entregas.js` e o modelo `src/models/Entrega.js` concentram a lógica de negócio de entregas do `rotalog-api-entregas`. Apesar das melhorias de autenticação/autorização já realizadas na ADR-0001 (middleware `auth.js`, RBAC, refresh tokens), os arquivos da classe Entregas mantêm uma série de vulnerabilidades mapeadas pela ADR-0002 do projeto raiz (ADR de segurança global do monorepo).

O estado atual apresenta: query SQL raw suscetível a injeção, ausência de máquina de estados para status, geração de identificadores via `Math.random`, validação de input inline e inconsistente, paginação inexistente, lógica de negócio acoplada às rotas, modelo sem ENUM/validações/índices/timestamps, endpoint `/pedido/:numeroPedido` sem autorização nem verificação de propriedade, mistura de callbacks e async/await, DELETE sem checagem de propriedade/estado, e atribuição sem validação contra o serviço `api-frotas`.

Os arquivos afetados são:
- `src/routes/entregas.js`
- `src/models/Entrega.js`

As vulnerabilidades correspondem aos CWEs: CWE-89 (SQL injection), CWE-670 (logic/software integrity), CWE-330 (insufficient randomness), CWE-20 (improper input validation), CWE-770/CWE-200 (unbounded/oversized resource consumption / information exposure), CWE-862 (missing authorization), CWE-703 (improper check/handling of exceptional conditions), CWE-501 (trust boundary violation).

## Decisão

Refatorar `entregas.js` e `Entrega.js` em 11 eixos, priorizando os de severidade Crítica/Alta. A implementação será documentada ponto a ponto abaixo, com exemplos de código. Após a implementação, espera-se eliminar todas as vulnerabilidades listadas e reduzir a superfície de ataque da classe Entregas.

## Refatorações Detalhadas

### R1. Substituir raw SQL por agregação do Sequelize (CWE-89)
**Prioridade:** Crítica

**Onde:** `GET /api/entregas/stats` — bloco `sequelize.query(query, ...)` no estado atual usa concatenação de string para montar a query. Qualquer injeção via futuro parâmetro de query propagaria diretamente ao banco.

**Solução proposta:** substituir por `Entrega.findAll` com agregações nativas do Sequelize + cache de 60s:

```js
const { fn, col } = require('sequelize');

router.get('/stats', permitirRoles('admin'), async (req, res) => {
    try {
        if (statsCache && Date.now() - statsCache.at < 60_000) {
            return res.json(statsCache.payload);
        }
        const stats = await Entrega.findAll({
            attributes: [
                'status',
                [fn('COUNT', col('id')), 'total'],
                [fn('AVG', col('distancia_km')), 'distancia_media'],
                [fn('AVG', col('peso_kg')), 'peso_medio'],
            ],
            group: ['status'],
            raw: true,
        });
        const payload = {
            total: stats.reduce((acc, s) => acc + parseInt(s.total, 10), 0),
            por_status: stats,
            gerado_em: new Date().toISOString(),
        };
        statsCache = { at: Date.now(), payload };
        res.json(payload);
    } catch (error) {
        logger.error('Erro ao buscar estatísticas', { error: error.message });
        res.status(500).json({ error: 'Erro ao buscar estatísticas' });
    }
});
```

Elimina a superfície de injeção por completo e adiciona cache para reduzir carga no banco.

---

### R2. Máquina de estados para transições de status (CWE-670)
**Prioridade:** Crítica

**Onde:** `PATCH /api/entregas/:id/status` — atualmente aceita qualquer transição (inclusive `ENTREGUE → PENDENTE`).

**Solução proposta:** definir matriz de transições válidas, extrair helper `podeTransicionar(de, para)`, rejeitar inválidas com 409.

```js
const TRANSICOES_VALIDAS = {
    PENDENTE:    ['ATRIBUIDA', 'CANCELADA'],
    ATRIBUIDA:   ['EM_TRANSITO', 'CANCELADA'],
    EM_TRANSITO: ['ENTREGUE', 'CANCELADA'],
    ENTREGUE:    [],            // terminal
    CANCELADA:   [],            // terminal
};

function podeTransicionar(de, para) {
    return Boolean(TRANSICOES_VALIDAS[de]) && TRANSICOES_VALIDAS[de].includes(para);
}
```

No handler:
```js
const statusValidos = Object.keys(TRANSICOES_VALIDAS);
if (!statusValidos.includes(status)) {
    return res.status(400).json({ error: 'Status inválido', statusValidos });
}
if (!podeTransicionar(entrega.status, status)) {
    return res.status(409).json({
        error: 'Transição de estado inválida',
        de: entrega.status, para: status,
        transicoesPermitidas: TRANSICOES_VALIDAS[entrega.status] || [],
    });
}
```

---

### R3. UUID no lugar de Math.random (CWE-330)
**Prioridade:** Alta

**Onde:** `POST /api/entregas` — `numeroPedido = 'PED-' + Date.now() + '-' + Math.floor(Math.random() * 1000)` gera apenas ~1000 combinações por ms, colisível e previsível.

**Solução proposta:** usar `crypto.randomUUID()` (Nativo do Node 15+, sem dependência extra). Manter prefixo `PED-` para legibilidade humana:

```js
const crypto = require('crypto');
const numeroPedido = 'PED-' + Date.now() + '-' + crypto.randomUUID();
```

UUID v4 fornece 122 bits de aleatoriedade; colisões são estatisticamente irrelevantes.

---

### R4. Centralizar validação em middleware (CWE-20)
**Prioridade:** Alta

**Onde:** `POST /api/entregas`, `PUT /api/entregas/:id`, `PATCH /api/entregas/:id/atribuir` — há validação inline (`!origem_endereco || !destino_endereco`) e campos como `peso_kg`, coordenadas, `veiculo_placa` e `motorista_id` sem qualquer checagem.

**Solução proposta:** criar `src/middleware/validation.js` com schemas. Exemplo usando **zod** (leve, TypeScript-friendly):

```js
const { z } = require('zod');

const criarEntregaSchema = z.object({
    origem_endereco:  z.string().min(1, 'origem_endereco obrigatório'),
    destino_endereco: z.string().min(1, 'destino_endereco obrigatório'),
    peso_kg:          z.number().min(0).optional(),
    origem_lat:       z.number().min(-90).max(90).optional(),
    origem_lng:       z.number().min(-180).max(180).optional(),
    destino_lat:      z.number().min(-90).max(90).optional(),
    destino_lng:      z.number().min(-180).max(180).optional(),
    observacoes:      z.string().max(1000).optional(),
});

const atribuirEntregaSchema = z.object({
    veiculo_placa: z.string()
        .regex(/^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/, 'placa deve ser Mercosul (ABC1D23) ou antigo (ABC1234)'),
    motorista_id:  z.number().int().positive('motorista_id deve ser inteiro > 0'),
    motorista_nome: z.string().max(100).optional(),
    veiculo_modelo: z.string().max(100).optional(),
});
```

Middleware genérico de validação:
```js
function validar(schema, source = 'body') {
    return (req, res, next) => {
        const result = schema.safeParse(req[source]);
        if (!result.success) {
            return res.status(400).json({ error: 'Dados inválidos', detalhes: result.error.issues });
        }
        req.validated = result.data;
        next();
    };
}
```

Uso: `router.post('/', permitirRoles('admin', 'cliente'), validar(criarEntregaSchema), async (req, res) => { ... })`. A rota consome `req.validated` em vez de `req.body`.

---

### R5. Paginação e teto no include de rastreamentos (CWE-770, CWE-200)
**Prioridade:** Alta

**Onde:** `GET /api/entregas` (sem paginação) e include de `rastreamentos` com `limit: 5` hardcoded.

**Solução proposta:** aceitar `page`/`limit` via query com teto de 100, parametrizar ambos.

```js
router.get('/', permitirRoles('admin', 'cliente', 'driver'), async (req, res) => {
    try {
        const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
        const offset = (page - 1) * limit;
        const trackingLimit = Math.min(Math.max(parseInt(req.query.trackingLimit, 10) || 5, 0), 20);

        const { count, rows } = await Entrega.findAndCountAll({
            where,
            order: [['data_criacao', 'DESC']],
            limit, offset,
            include: [{ model: Rastreamento, as: 'rastreamentos', limit: trackingLimit,
                        order: [['data_evento', 'DESC']] }],
        });

        res.json({
            data: rows,
            total: count,
            page, limit,
            totalPages: Math.ceil(count / limit),
        });
    } catch (error) { /* ... */ }
});
```

`findAndCountAll` retorna `total` para paginação no cliente. Tetos (100 na lista principal, 20 no rastreamento) mitigam consumo ilimitado e exposição em massa de dados.

---

### R6. Mover lógica de negócio para um service (CWE-670)
**Prioridade:** Média (com impacto crítico na manutenibilidade e na correta aplicação de R2/R10/R11)

**Onde:** `POST /`, `PATCH /:id/status`, `PATCH /:id/atribuir`, `DELETE /:id` — todas as regras de negócio (transição de estado, cancelamento, rastreamento, chamada ao `api-frotas`) estão inline na rota.

**Solução proposta:** criar `src/services/entregasService.js`:

```js
class EntregasService {
    async criarEntrega(dados, usuario) { /* validação + persistência + rastreamento + evento */ }
    async atualizarStatus(id, status, usuario) { /* máquina de estados + auditoria */ }
    async atribuirEntrega(id, dados, usuario) { /* chamada api-frotas + persistência */ }
    async cancelarEntrega(id, usuario) { /* checagem estado ENTREGUE + persistência */ }
    async buscarPorId(id) { /* find + include */ }
}
module.exports = new EntregasService();
```

A rota passa a ser "validar → chamar service → responder":

```js
router.patch('/:id/status', permitirRoles('admin', 'driver'), async (req, res) => {
    try {
        const entrega = await entregasService.atualizarStatus(req.params.id, req.body.status, req.user);
        res.json(entrega);
    } catch (error) {
        if (error.code === 'INVALID_TRANSITION') return res.status(409).json({ error: error.message });
        if (error.code === 'NOT_FOUND') return res.status(404).json({ error: 'Entrega não encontrada' });
        logger.error('Erro ao atualizar status', { error: error.message });
        res.status(500).json({ error: 'Erro interno do servidor' });
    }
});
```

O service lança erros tipados (`code: 'INVALID_TRANSITION'`, `'NOT_FOUND'`, `'FORBIDDEN'`, `'EXTERNAL_VALIDATION_FAILED'`) que a rota mapeia para status HTTP.

---

### R7. Model Entrega: ENUM + validações + índices + timestamps (CWE-20)
**Prioridade:** Alta

**Onde:** `src/models/Entrega.js` — `status` é `STRING(20)`; campos numéricos sem validação; sem índices; `timestamps: false` com campos manuais.

**Solução proposta:**

```js
status: {
    type: DataTypes.ENUM('PENDENTE', 'ATRIBUIDA', 'EM_TRANSITO', 'ENTREGUE', 'CANCELADA'),
    allowNull: false,
    defaultValue: 'PENDENTE',
},
peso_kg:         { type: DataTypes.DECIMAL(10, 2), allowNull: true, validate: { min: 0 } },
origem_lat:      { type: DataTypes.DECIMAL(10, 7), allowNull: true, validate: { min: -90, max: 90 } },
origem_lng:      { type: DataTypes.DECIMAL(10, 7), allowNull: true, validate: { min: -180, max: 180 } },
destino_lat:     { /* mesma validação */ },
destino_lng:     { /* mesma validação */ },
veiculo_placa:   { type: DataTypes.STRING(7), allowNull: true,
                   validate: { is: /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/i } },
```

Índices (na opção do `define`):
```js
indexes: [
    { fields: ['status'] },
    { fields: ['cliente_id'] },
    { fields: ['motorista_id'] },
    { fields: ['veiculo_placa'] },
    { fields: ['numero_pedido'], unique: true },
],
timestamps: true,   // habilita createdAt / updatedAt automáticos
```

Hooks de auditoria:
```js
hooks: {
    afterCreate: (entrega, options) => auditoriaService.registrar('ENTREGA_CRIADA', entrega),
    afterUpdate: (entrega, options) => auditoriaService.registrar('ENTREGA_ATUALIZADA', entrega),
},
```

A migração correspondente deve trocar a coluna `status` no banco (`ALTER TABLE ... TYPE`) via novo script SQL em `src/config/migrations/`.

---

### R8. Corrigir endpoint `/pedido/:numeroPedido` (CWE-862)
**Prioridade:** Alta

**Onde:** `GET /api/entregas/pedido/:numeroPedido` — atualmente sem nenhum middleware de autorização (todo usuário autenticado vê qualquer pedido) e em callback style.

**Solução proposta:**

```js
router.get('/pedido/:numeroPedido', permitirRoles('admin', 'cliente', 'driver'), async (req, res) => {
    try {
        const entrega = await Entrega.findOne({ where: { numero_pedido: req.params.numeroPedido } });
        if (!entrega) {
            return res.status(404).json({ error: 'Pedido não encontrado' });
        }
        req.entrega = entrega;
        return verificarPropriedade(req, res, () => res.json(entrega));
    } catch (error) {
        logger.error('Erro ao buscar pedido', { error: error.message });
        res.status(500).json({ error: 'Erro interno do servidor' });
    }
});
```

`permitirRoles` + `verificarPropriedade` (já existentes, ADR-0001) garantem que cliente/driver só vejam seus próprios pedidos.

---

### R9. Padronizar async/await (CWE-703)
**Prioridade:** Baixa/Média (consistencia e tratamento de exceções)

**Onde:** `GET /stats`, `GET /pedido/:numeroPedido`, `DELETE /:id` — atualmente usam encadeamento `.then()/.catch()`. O tratamento de erro é inconsistente: alguns handlers expõem `error.message` (`{ error: 'Erro ao atualizar entrega' }` vs `{ error: 'Erro interno do servidor' }`).

**Solução proposta:** converter todos para `async/await` com bloco `try/catch` e resposta genérica em 500 (seguindo o padrão já adotado em `/:id` e `POST /` após ADR-0001). Padronizar:

```js
} catch (error) {
    logger.error('Erro ao <ação>', { error: error.message });
    res.status(500).json({ error: 'Erro interno do servidor' });
}
```

Nunca repassar `error.message` na resposta 500 (mitiga CWE-209).

---

### R10. Status/DELETE sem verificação de propriedade (CWE-862)
**Prioridade:** Crítica

**Onde:** `PATCH /:id/status` e `DELETE /:id` — hoje admitem `permitirRoles` mas não `verificarPropriedade`; um `driver` pode mudar status/entregar alheias.

**Solução proposta:** buscar a entrega, anexar em `req.entrega` e chamar `verificarPropriedade` antes da mutação.

```js
router.patch('/:id/status', permitirRoles('admin', 'driver'), async (req, res) => {
    try {
        const entrega = await Entrega.findByPk(req.params.id);
        if (!entrega) return res.status(404).json({ error: 'Entrega não encontrada' });
        req.entrega = entrega;
        // verificarPropriedade: 403 se driver tentar alterar entrega que não lhe pertence
        verificarPropriedade(req, res, async () => {
            // ... máquina de estados + persistência ...
        });
    } catch (error) { /* ... */ }
});
```

No `DELETE`, bloquear cancelamento de entrega já `ENTREGUE` (409):
```js
if (entrega.status === 'ENTREGUE') {
    return res.status(409).json({ error: 'Entregues finalizadas não podem ser canceladas' });
}
```

---

### R11. Validação externa na atribuição (CWE-501)
**Prioridade:** Alta

**Onde:** `PATCH /api/entregas/:id/atribuir` — atualmente persiste `veiculo_placa` e `motorista_id` sem confirmar que existem no `api-frotas` (ou se estão disponíveis).

**Solução proposta:** antes de persistir, chamar o `api-frotas` para validar veículo, motorista e disponibilidade. Centralizar essa chamada no service (R6) para evitar acoplamento na rota.

```js
// src/services/entregasService.js
const axios = require('axios');
const FROTAS_API = process.env.FROTAS_API_URL || 'http://localhost:8080';

async validarRecursos(placa, motoristaId) {
    try {
        const [veiculo, motorista] = await Promise.all([
            axios.get(`${FROTAS_API}/api/veiculos/${placa}`),
            axios.get(`${FROTAS_API}/api/motoristas/${motoristaId}`),
        ]);
        if (veiculo.data.status !== 'DISPONIVEL') {
            const err = new Error(`Veículo ${placa} não está disponível (status ${veiculo.data.status})`);
            err.code = 'EXTERNAL_VALIDATION_FAILED'; err.status = 409;
            throw err;
        }
        if (motorista.data.status !== 'DISPONIVEL') {
            const err = new Error(`Motorista ${motoristaId} não está disponível`);
            err.code = 'EXTERNAL_VALIDATION_FAILED'; err.status = 409;
            throw err;
        }
        return { veiculo: veiculo.data, motorista: motorista.data };
    } catch (error) {
        if (axios.isAxiosError(error) && error.response?.status === 404) {
            const e = new Error('Veículo ou motorista não encontrado no serviço de frotas');
            e.code = 'EXTERNAL_VALIDATION_FAILED'; e.status = 404;
            throw e;
        }
        if (error.code === 'EXTERNAL_VALIDATION_FAILED') throw error;
        const e = new Error('Falha ao validar recursos externos');
        e.code = 'EXTERNAL_VALIDATION_FAILED'; e.status = 502;
        throw e;
    }
}
```

Em `atribuirEntrega`, chamar `validarRecursos` antes de `entrega.save()`. Em caso de indisponibilidade ou inexistência, propagar código que a rota mapeia para 404/409/502. Timeout e circuit breaker são recomendáveis em iterações futuras.

---

### Bônus R12. Corrigir cálculo de distância (não-listado, FIXME existente)
O cálculo `Math.sqrt(dLat*dLat + dLng*dLng) * 111` é uma aproximação grosseira documentada como FIXME. Embora não seja condição de segurança, afeta decisões de negócio (tempo estimado). Sugerir, em iteração futura, fórmula de Haversine ou delegar ao `api-frotas`. Não tem prioridade nesta ADR.

## Ordem de Sugerida de Implementação

Sequência recomendada, começando pelo que mitiga as falhas mais graves e prepara o terreno para as demais:

1. **R10** (verificação de propriedade em status/DELETE) — impacto imediato em autorização fraca.
2. **R2** (máquina de estados) — mitiga transições inválidas; pré-requisito do service.
3. **R1** (raw SQL → Sequelize aggregation) — elimina SQL injection.
4. **R3** (UUID) — mudança cirúrgica, baixo risco.
5. **R7** (model: ENUM + validações + índices + timestamps) — fundação para as validações.
6. **R4** (middleware de validação) — consolida a R7 no boundary HTTP.
7. **R6** (service layer) — centraliza regras para R10/R2/R11.
8. **R11** (validação externa na atribuição) — depende do service.
9. **R8** (corrigir `/pedido/:numeroPedido`) — precisa do `verificarPropriedade` da ADR-0001 (já resolvido) + R6.
10. **R5** (paginação) — independe das demais, pode ser feita em paralelo.
11. **R9** (async/await) — pode ser feito como limpeza final; converte os últimos `.then/.catch`.

R5 e R9 podem ser executadas em paralelo às demais (são auto-contidas). R12 fica para backlog.

## Consequências

**Positivas:**
- Eliminação de todas as vulnerabilidades críticas: SQL injection (R1), transições inválidas (R2), identificadores previsíveis (R3), autorização ausente (R8/R10), input não validado na borda (R4/R7), lógica acoplada (R6).
- Superfície de ataque reduzida para confiança no `api-frotas` em vez de aceitar dados não verificados (R11).
- Consistência de estilo (async/await unificado, respostas de erro genéricas).
- Modelo auditável e performático (índices + hooks).
- Paginação mitiga negação de serviço por respostas descontroladas (R5).

**Negativas / riscos:**
- **Migração do ENUM:** trocar `status` de `STRING` para `ENUM` requer script de迁移 cuidadoso (postgres exige `CREATE TYPE` ou cast). Risco de downtime se não feito com compatibilidade para trás.
- **Performance do `validarRecursos` (R11):** duas chamadas HTTP síncronas na atribuição aumentam latência. Mitigar com caching de disponibilidade e timeout curto.
- **Breaking change de API:** a paginação (R5) muda o formato de resposta de `GET /api/entregas` de array para `{ data, total, page, limit, totalPages }`. O `api-frotas` e o frontend consomem esse endpoint — requer coordenação entre subprojetos.
- **R6 (service) introduz uma camada:** em um projeto pequeno pode parecer over-engineering; o benefício é isolar as regras testáveis sem HTTP. Avaliar custo/benefício após implementar as refatorações críticas.
- **R4+R7 sobrepõem validações:** middleware (borda) e model (persistência) validarão os mesmos campos. É intencional (defesa em profundidade), mas duplica schemas. O middleware falha rápido (400) e o model é a última trincheira.

## Referências

- ADR-0002 do projeto raiz (monorepo `rotalog`) — ADR de segurança global que originou estas refatorações.
- ADR-0001 deste subprojeto — melhorias já realizadas em `auth.js` e `authorization.js` (RBAC, refresh tokens), pré-requisito para R8/R10.
- CWE-89, CWE-670, CWE-330, CWE-20, CWE-770, CWE-200, CWE-862, CWE-703, CWE-501 — MITRE Common Weakness Enumeration.
