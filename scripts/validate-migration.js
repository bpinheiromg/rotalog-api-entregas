/**
 * Valida a migration 001 (ADR-0002 R7) contra o banco real.
 *
 * Aplica o SQL em src/config/migrations/001_status_enum_e_indices.sql e
 * roda validateSchema. Útil para confirmar em desenvolvimento que o ENUM
 * e os índices foram criados sem erros. Não substitui os testes Jest.
 *
 * Uso: node scripts/validate-migration.js
 */

const fs = require('fs');
const path = require('path');
const { sequelize } = require('../src/config/database');
const { applyMigration, validateSchema, getMigrationSql } = require('../src/utils/applyMigration');

async function main() {
    const sql = getMigrationSql();
    if (!sql || !sql.includes('entregas_status')) {
        console.error('ERRO: SQL da migration não encontrado ou sem referência ao ENUM.');
        process.exit(1);
    }

    console.log('Aplicando migration 001...');
    await applyMigration(sequelize);

    console.log('Validando schema resultante...');
    const report = await validateSchema(sequelize);

    console.log('Relatório:', JSON.stringify(report, null, 2));

    if (!report.ok) {
        console.error('ERRO: schema fora do esperado após a migration.');
        process.exit(1);
    }
    console.log('OK: migration aplicada e schema validado.');
}

main()
    .then(() => sequelize.close())
    .then(() => process.exit(0))
    .catch((err) => {
        console.error('FALHA:', err.message);
        process.exit(1);
    });
