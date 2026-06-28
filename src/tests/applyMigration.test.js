/**
 * Testes do módulo applyMigration (ADR-0002 R7).
 *
 * Estratégia: testa a lógica JS do módulo (leitura do SQL, validateSchema com
 * sequelize mockado) sem precisar de banco real — espelhando a filosofia do
 * projeto (testes unitários com mock). A validação do SQL contra o banco real
 * fica em scripts/validate-migration.js (rodado manualmente).
 */

jest.mock('../utils/logger', () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
}));

const logger = require('../utils/logger');
const { applyMigration, validateSchema, getMigrationSql, MIGRATION_FILE } = require('../utils/applyMigration');
const path = require('path');

describe('applyMigration (ADR-0002 R7)', () => {
    describe('getMigrationSql', () => {
        test('retorna o conteúdo do arquivo SQL', () => {
            const sql = getMigrationSql();
            expect(typeof sql).toBe('string');
            expect(sql.length).toBeGreaterThan(0);
        });

        test('referencia o TYPE ENUM entregas_status', () => {
            expect(getMigrationSql()).toMatch(/entregas_status/);
        });

        test('é idempotente (IF NOT EXISTS / checagem de udt_name)', () => {
            const sql = getMigrationSql();
            expect(sql).toMatch(/IF NOT EXISTS/);
            expect(sql).toMatch(/udt_name/);
        });

        test('preserva dados via cast ao converter a coluna', () => {
            expect(getMigrationSql()).toMatch(/USING status::text::entregas_status/);
        });

        test('adiciona os índices exigidos pelo model Entrega', () => {
            const sql = getMigrationSql();
            expect(sql).toMatch(/idx_entregas_cliente_id/);
            expect(sql).toMatch(/idx_entregas_motorista_id/);
            expect(sql).toMatch(/idx_entregas_veiculo_placa/);
            expect(sql).toMatch(/idx_rastreamentos_data_evento/);
        });

        test('aponta para o arquivo correto em config/migrations/', () => {
            expect(MIGRATION_FILE).toMatch(/config[\\/]migrations[\\/]001_status_enum_e_indices\.sql$/);
        });
    });

    describe('validateSchema com sequelize mockado', () => {
        test('report.ok = true quando status é ENUM e não faltam índices', async () => {
            const sequelize = {
                query: jest.fn()
                    // 1a chamada: checagem do udt_name da coluna status
                    .mockResolvedValueOnce([[{ udt_name: 'entregas_status' }]])
                    // 2a chamada: lista de índices existentes
                    .mockResolvedValueOnce([[
                        { indexname: 'idx_entregas_cliente_id' },
                        { indexname: 'idx_entregas_motorista_id' },
                        { indexname: 'idx_entregas_veiculo_placa' },
                        { indexname: 'idx_rastreamentos_data_evento' },
                    ]])
                    // 3a chamada: COUNT de entregas
                    .mockResolvedValueOnce([[{ total: 42 }]]),
            };

            const report = await validateSchema(sequelize);

            expect(report.ok).toBe(true);
            expect(report.checks.statusIsEnum).toBe(true);
            expect(report.checks.missingIndexes).toHaveLength(0);
            expect(report.checks.totalEntregas).toBe(42);
        });

        test('report.ok = false quando status ainda é varchar', async () => {
            const sequelize = {
                query: jest.fn()
                    .mockResolvedValueOnce([[{ udt_name: 'varchar' }]])
                    .mockResolvedValueOnce([[]])
                    .mockResolvedValueOnce([[{ total: 0 }]]),
            };

            const report = await validateSchema(sequelize);
            expect(report.ok).toBe(false);
            expect(report.checks.statusIsEnum).toBe(false);
        });

        test('report.ok = false quando faltam índices', async () => {
            const sequelize = {
                query: jest.fn()
                    .mockResolvedValueOnce([[{ udt_name: 'entregas_status' }]])
                    .mockResolvedValueOnce([[{ indexname: 'idx_entregas_cliente_id' }]]) // só 1 dos 4
                    .mockResolvedValueOnce([[{ total: 1 }]]),
            };

            const report = await validateSchema(sequelize);
            expect(report.ok).toBe(false);
            expect(report.checks.missingIndexes).toEqual(
                expect.arrayContaining([
                    'idx_entregas_motorista_id',
                    'idx_entregas_veiculo_placa',
                    'idx_rastreamentos_data_evento',
                ]),
            );
        });
    });

    describe('applyMigration com sequelize mockado', () => {
        test('executa o SQL da migration uma única vez', async () => {
            const query = jest.fn().mockResolvedValue(undefined);
            const sequelize = { query };

            await applyMigration(sequelize);

            expect(query).toHaveBeenCalledTimes(1);
            expect(query).toHaveBeenCalledWith(expect.stringContaining('entregas_status'));
            expect(logger.info).toHaveBeenCalledWith(
                'Migration 001 aplicada',
                expect.objectContaining({ file: expect.stringContaining('001_status_enum_e_indices.sql') }),
            );
        });
    });
});
