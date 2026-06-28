/**
 * Aplica e valida a migration 001 (ENUM `status` + índices) do ADR-0002 R7.
 *
 * Encapsula a lógica de migração em JS para ser testável (cobertura ≥90%).
 * O SQL em si vive em src/config/migrations/001_status_enum_e_indices.sql.
 */

const fs = require('fs');
const path = require('path');
const logger = require('./logger');

const MIGRATION_FILE = path.join(__dirname, '..', 'config', 'migrations', '001_status_enum_e_indices.sql');

function getMigrationSql() {
    return fs.readFileSync(MIGRATION_FILE, 'utf8');
}

/**
 * Aplica a migration no sequelize informado. Seguro para re-execução.
 */
async function applyMigration(sequelize) {
    const sql = getMigrationSql();
    // Uma única string; o PostgreSQL executa os blocos DO em ordem.
    await sequelize.query(sql);
    logger.info('Migration 001 aplicada', { file: MIGRATION_FILE });
}

/**
 * Valida se o schema está conforme o esperado após a migration.
 * Retorna um relatório; não lança exceção para permitir asserções granulares.
 */
async function validateSchema(sequelize) {
    const report = { ok: true, checks: {} };

    // 1) Coluna `status` deve ser do tipo ENUM (udt_name = entregas_status)
    const [cols] = await sequelize.query(`
        SELECT udt_name
        FROM information_schema.columns
        WHERE table_schema = 'entregas' AND table_name = 'entregas' AND column_name = 'status'
    `);
    const statusIsEnum = cols.length === 1 && cols[0].udt_name === 'entregas_status';
    report.checks.statusIsEnum = statusIsEnum;
    if (!statusIsEnum) report.ok = false;

    // 2) Índices esperados existem
    const expectedIndexes = [
        'idx_entregas_cliente_id',
        'idx_entregas_motorista_id',
        'idx_entregas_veiculo_placa',
        'idx_rastreamentos_data_evento',
    ];
    const [idxRows] = await sequelize.query(`
        SELECT indexname FROM pg_indexes
        WHERE schemaname = 'entregas' AND tablename IN ('entregas', 'rastreamentos')
    `);
    const existing = idxRows.map((r) => r.indexname);
    report.checks.missingIndexes = expectedIndexes.filter((i) => !existing.includes(i));
    if (report.checks.missingIndexes.length > 0) report.ok = false;

    // 3) Dados preservados: a tabela continua legível e status válidos
    const [countRows] = await sequelize.query(`SELECT COUNT(*)::int AS total FROM entregas.entregas`);
    report.checks.totalEntregas = countRows[0].total;

    return report;
}

module.exports = { applyMigration, validateSchema, getMigrationSql, MIGRATION_FILE };
