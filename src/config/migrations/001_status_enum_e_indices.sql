-- ADR-0002 R7: converte a coluna `status` de VARCHAR para ENUM e adiciona
-- índices para as consultas frequentes do model Entrega.
--
-- Seguro para re-execução (idempotente):
--   - TYPE criado com IF NOT EXISTS
-- - Coluna só é convertida se ainda for varchar (information_schema checa tipo)
-- - Índices criados com IF NOT EXISTS
-- - Dados preservados via cast status::text::entregas_status

SET search_path TO entregas;

-- 1) Criar o TYPE ENUM (idempotente)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'entregas_status') THEN
        CREATE TYPE entregas_status AS ENUM (
            'PENDENTE', 'ATRIBUIDA', 'EM_TRANSITO', 'ENTREGUE', 'CANCELADA'
        );
    END IF;
END$$;

-- 2) Converter a coluna `status` de VARCHAR para o ENUM (preserva dados)
--    Só executa se a coluna ainda for varchar (re-execução é no-op).
--    O PostgreSQL não converte o DEFAULT automaticamente, então dropamos
--    o default antes do cast e recriamos depois com o tipo ENUM.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'entregas'
          AND table_name   = 'entregas'
          AND column_name  = 'status'
          AND udt_name     = 'varchar'
    ) THEN
        ALTER TABLE entregas ALTER COLUMN status DROP DEFAULT;
        ALTER TABLE entregas
            ALTER COLUMN status TYPE entregas_status
            USING status::text::entregas_status;
        ALTER TABLE entregas ALTER COLUMN status SET DEFAULT 'PENDENTE'::entregas_status;
    END IF;
END$$;

-- 3) Garantir colunas que o model Entrega espera, mas que o migration.sql
--    original não cria (ex.: cliente_id). Adiciona só se faltar.
ALTER TABLE entregas ADD COLUMN IF NOT EXISTS cliente_id BIGINT;

-- 4) Índices do model Entrega que ainda não existem (R7)
CREATE INDEX IF NOT EXISTS idx_entregas_cliente_id      ON entregas(cliente_id);
CREATE INDEX IF NOT EXISTS idx_entregas_motorista_id    ON entregas(motorista_id);
CREATE INDEX IF NOT EXISTS idx_entregas_veiculo_placa   ON entregas(veiculo_placa);

-- 5) Índice de data_evento no rastreamento (consultas por período)
CREATE INDEX IF NOT EXISTS idx_rastreamentos_data_evento ON rastreamentos(data_evento);
