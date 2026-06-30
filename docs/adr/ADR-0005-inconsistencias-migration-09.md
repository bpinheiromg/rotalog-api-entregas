# ADR-0005: Inconsistências entre ADR-0002 R7, migration 09 e estado real do banco

## Status
Proposto

## Contexto

A migration `09-migration-entregas-r7.sql` (em `rotalog-workspace/tools/scripts/`) foi criada para mapear as mudanças de banco decorrentes da ADR-0002 R7 (model Entrega: ENUM + validações + índices + timestamps) e da ADR-0001 (coluna `cliente_id`).

Ao verificar o banco de dados online contra o que o script documenta, constatou-se que o script está **correto e funcional** — o banco reflete exatamente os 6 itens do header original. Porém, a ADR-0002 R7 é mais ampla do que o script cobre, e o estado real do banco revela lacunas e conflitos de ownership entre o que é definido via migration SQL manual e o que é definido via Sequelize sync (model `Entrega.js`).

Esta ADR documenta essas inconsistências para que decisões sobre correção possam ser tomadas explicitamente.

## Metodologia da verificação

Consulta direta ao banco PostgreSQL (`rotalog`, schema `entregas`) com `pg` via Node, consultando:
- `pg_type` + `pg_enum` (ENUMs do schema)
- `information_schema.columns` (colunas e tipos)
- `pg_indexes` (índices existentes)
- `pg_constraint` (constraints)

## Estado verificado do banco (tabela `entregas.entregas`)

| Coluna | Tipo | Nullable | Default |
|---|---|---|---|
| id | bigint | NO | nextval('entregas.entregas_id_seq') |
| numero_pedido | varchar(50) | NO | — |
| veiculo_placa | varchar(7) | YES | — |
| motorista_id | bigint | YES | — |
| motorista_nome | varchar(100) | YES | — |
| veiculo_modelo | varchar(100) | YES | — |
| origem_endereco | varchar(255) | NO | — |
| origem_lat | numeric(10,7) | YES | — |
| origem_lng | numeric(10,7) | YES | — |
| destino_endereco | varchar(255) | NO | — |
| destino_lat | numeric(10,7) | YES | — |
| destino_lng | numeric(10,7) | YES | — |
| peso_kg | numeric(10,2) | YES | — |
| distancia_km | numeric(10,2) | YES | — |
| tempo_estimado_minutos | integer | YES | — |
| status | entregas.entregas_status (ENUM) | NO | 'PENDENTE'::entregas.entregas_status |
| observacoes | text | YES | — |
| data_criacao | timestamp | YES | now() |
| data_atualizacao | timestamp | YES | now() |
| data_coleta | timestamp | YES | — |
| data_entrega | timestamp | YES | — |
| cliente_id | bigint | YES | — |

ENUM `entregas.entregas_status`: `PENDENTE, ATRIBUIDA, EM_TRANSITO, ENTREGUE, CANCELADA` (ordem 1–5).

### Índices presentes no schema entregas

| Índice | Definição |
|---|---|
| entregas_pkey | PRIMARY KEY (id) |
| entregas_numero_pedido_key | UNIQUE (numero_pedido) |
| entregas_numero_pedido | UNIQUE (numero_pedido) — duplicado |
| entregas_status | btree (status) — criado pelo Sequelize |
| entregas_cliente_id | btree (cliente_id) — criado pelo Sequelize |
| entregas_motorista_id | btree (motorista_id) — criado pelo Sequelize |
| entregas_veiculo_placa | btree (veiculo_placa) — criado pelo Sequelize |
| idx_entregas_cliente_id | btree (cliente_id) — criado pela migration 09 |
| idx_entregas_motorista_id | btree (motorista_id) — criado pela migration 09 |
| idx_entregas_veiculo_placa | btree (veiculo_placa) — criado pela migration 09 |
| idx_rastreamentos_data_evento | btree (data_evento) — criado pela migration 09 |
| rastreamentos_pkey | PRIMARY KEY (id) |

### Sequences

- `entregas_id_seq`
- `rastreamentos_id_seq`

## Inconsistências identificadas

### I1. Índices duplicados (cliente_id, motorista_id, veiculo_placa)

**Onde:** passo 4 da migration 09 vs Sequelize sync.

**Constatação:** o script cria `idx_entregas_cliente_id`, `idx_entregas_motorista_id` e `idx_entregas_veiculo_placa`, mas o Sequelize sync já criou índices homônimos `entregas_cliente_id`, `entregas_motorista_id` e `entregas_veiculo_placa`. Cada par aponta para a mesma coluna com o mesmo método (btree).

**Impacto:** dobra o custo de INSERT/UPDATE/DELETE sem ganho de leitura. Ocupa disco extra. O planejador de queries do PostgreSQL pode ficar indeciso entre dois índices idênticos.

**Correção aplicada no script:** passo 7 adicionado para remover os índices duplicados do Sequelize quando o `idx_*` correspondente já existir. O passo 4 usa `CREATE INDEX IF NOT EXISTS` para não falhar caso o Sequelize ainda não tenha criado o índice.

---

### I2. Índice duplicado `entregas_numero_pedido`

**Onde:** histórico de migrations + Sequelize.

**Constatação:** o banco possui dois índices UNIQUE sobre `numero_pedido`:
- `entregas_numero_pedido_key` (padrão Sequelize, sufixo `_key`)
- `entregas_numero_pedido` (criado por migration manual)

**Impacto:** mesmo problema de I1 — custo duplo de escrita para a mesma garantia de unicidade.

**Sugestão:** manter `entregas_numero_pedido_key` (padrão Sequelize) e remover `entregas_numero_pedido` em migration futura, ou vice-versa. Requer decisão de padrão de nomenclatura.

---

### I3. Timestamps: `data_criacao`/`data_atualizacao` vs `createdAt`/`updatedAt`

**Onde:** ADR-0002 R7 prevê `timestamps: true` no model.

**Constatação:** o banco possui `data_criacao` e `data_atualizacao` (nomes em português, padrão pré-existente). A ADR fala em `timestamps: true` (que no Sequelize gera `createdAt`/`updatedAt` em inglês), mas não especifica se deve renomear as colunas ou coexistir.

**Impacto:** se o model Entrega.js for alterado para `timestamps: true` sem renomear as colunas existentes, o Sequelize criará **novas colunas** `createdAt`/`updatedAt` ao rodar sync, resultando em 4 colunas de timestamp com semântica duplicada.

**Sugestão:** decidir explicitamente:
- (a) manter `data_criacao`/`data_atualizacao` e desativar timestamps no model com `timestamps: false`, mantendo os campos manuais; ou
- (b) renomear as colunas via migration e ativar `timestamps: true` no model.

---

### I4. Colunas de validação não alteradas pela migration

**Onde:** ADR-0002 R7 prevê `DECIMAL(10,2)` para `peso_kg`, `DECIMAL(10,7)` para coordenadas, `STRING(7)` para `veiculo_placa`.

**Constatação:** os tipos no banco já estão `numeric(10,2)`, `numeric(10,7)` e `varchar(7)` respectivamente. Isso indica que o Sequelize sync já aplicou essas definições (ou seed/migration anterior). O script 09 **não** altera essas colunas.

**Impacto:** o script é silencioso sobre o tema. Um leitor que compare o banco com a ADR pode assumir que faltam alterações.

**Correção aplicada no script:** nota no header explicitando que tipos de coluna são responsabilidade do Sequelize sync, não desta migration.

---

### I5. Hooks de auditoria não implementados

**Onde:** ADR-0002 R7 prevê `afterCreate`/`afterUpdate` chamando `auditoriaService.registrar(...)`.

**Constatação:** não há tabela de auditoria no schema `entregas`, nem colunas de auditoria na tabela `entregas`. O service layer (`src/services/entregasService.js`) pode ou não estar implementado.

**Impacto:** a ADR promete auditoria, mas nem o banco nem o script preparam o terreno. Se o service for implementado sem a tabela, falhará em runtime.

**Sugestão:** criar migration para tabela `auditoria` (ou coluna de log) antes de implementar o service, ou postergar os hooks para iteração futura e documentar no backlog.

---

### I6. Escopo da migration vs escopo da ADR R7

**Onde:** header da migration 09.

**Constatação:** o header lista 6 itens (ENUM, status, cliente_id, índices, rastreamentos, cleanup). A ADR-0002 R7 tem 6 eixos (status ENUM, validações de coluna, índices, timestamps, hooks de auditoria). O script foca apenas no que toca banco diretamente via SQL.

**Impacto:** o leitor que olha apenas o script não percebe que R7 é maior. Os itens de validação (tipos de coluna) e auditoria ficam invisíveis.

**Correção aplicada no script:** nota no header explicitando o escopo e apontando para esta ADR-0005.

---

### I7. ENUM: idempotência verifica existência, não valores

**Onde:** passo 1 da migration 09.

**Constatação:** o bloco `IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'entregas_status' ...)` só verifica se o tipo existe, não se os valores estão corretos. Se o ENUM existir com valores diferentes (ex.: legacy `CRIADA`, `EM_ANDAMENTO`), o script não detecta nem atualiza.

**Impacto:** em ambientes com ENUM legado divergente, a migration não falha mas também não corrige.

**Sugestão:** em iteração futura, adicionar verificação de valores do ENUM (comparando com `pg_enum`). Por ora, o ambiente de desenvolvimento está consistente.

---

### I8. Sem transação envolvendo todo o script

**Onde:** estrutura geral do script.

**Constatação:** cada bloco `DO $$ ... $$` é atômico, mas o script inteiro não é envolvido em `BEGIN`/`COMMIT`. Se o passo 5 falhar (ex.: permissão insuficiente), os passos 1–4 já terão sido aplicados sem rollback.

**Impacto:** em produção, pode deixar o schema em estado parcialmente migrado.

**Sugestão:** envolver todo o script em `BEGIN; ... COMMIT;` ou usar `SET CONSTRAINTS` apropriado. Requer cuidado com `DO $$` dentro de transação (funciona, mas `COMMIT` dentro de `DO $$` não é permitido).

---

### I9. Localização do script não segue convenção da ADR

**Onde:** ADR-0002 R7 menciona "novo script SQL em `src/config/migrations/`".

**Constatação:** o script está em `rotalog-workspace/tools/scripts/09-migration-entregas-r7.sql`, não em `rotalog-api-entregas/src/config/migrations/`.

**Impacto:** o script vive fora do repositório da API entregas, no workspace raiz. Isso pode dificultar descoberta e versionamento junto ao código.

**Sugestão:** decidir se o script deve ser migrado para `rotalog-api-entregas/src/config/migrations/` ou se a localização em `tools/scripts` é intencional (workspace-level). Atualizar a referência na ADR-0002 ou criar symlink.

---

## Decisão

1. **I1, I2 (índices duplicados):** correção aplicada diretamente no script 09 (passo 7). Executar a migration corrigida para limpar os duplicados.
2. **I3 (timestamps):** decisão pendente — requer alinhamento com o estado do model `Entrega.js`. Enquanto não decidido, manter `timestamps: false` no model e os campos manuais.
3. **I4 (validações):** apenas documental — o banco já está correto, o script foi atualizado para explicitar que não altera tipos.
4. **I5 (auditoria):** postergado para backlog — requer design da tabela de auditoria.
5. **I6 (escopo):** correção documental aplicada no header do script.
6. **I7, I8, I9:** melhorias futuras — não bloqueiam a migração atual.

## Referências

- ADR-0002 (`rotalog-api-entregas/docs/adr/ADR-0002-refatoracoes-entregas.md`) — ADR de origem com as 11 refatorações.
- ADR-0001 (`rotalog-api-entregas/docs/adr/ADR-0001-melhorias-auth.md`) — melhorias de auth que introduziram `verificarPropriedade`.
- Migration script `rotalog-workspace/tools/scripts/09-migration-entregas-r7.sql` — objeto desta análise.