/**
 * Entrega Model
 *
 * Refatorado conforme ADR-0002 R7:
 * - Status como ENUM
 * - Validações nos campos numéricos e placa
 * - Índices para consultas frequentes
 * - timestamps automáticos (createdAt/updatedAt)
 */

const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');
const logger = require('../utils/logger');

const Entrega = sequelize.define('Entrega', {
    id: {
        type: DataTypes.BIGINT,
        primaryKey: true,
        autoIncrement: true,
    },
    numero_pedido: {
        type: DataTypes.STRING(50),
        allowNull: false,
        unique: true,
    },
    veiculo_placa: {
        type: DataTypes.STRING(7),
        allowNull: true,
        validate: {
            is: {
                args: /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/i,
                msg: 'Placa deve estar no formato Mercosul (ABC1D23) ou antigo (ABC1234)',
            },
        },
    },
    motorista_id: {
        type: DataTypes.BIGINT,
        allowNull: true,
    },
    cliente_id: {
        type: DataTypes.BIGINT,
        allowNull: true,
    },
    motorista_nome: {
        type: DataTypes.STRING(100),
        allowNull: true,
    },
    veiculo_modelo: {
        type: DataTypes.STRING(100),
        allowNull: true,
    },
    origem_endereco: {
        type: DataTypes.STRING(255),
        allowNull: false,
    },
    origem_lat: {
        type: DataTypes.DECIMAL(10, 7),
        allowNull: true,
        validate: { min: -90, max: 90 },
    },
    origem_lng: {
        type: DataTypes.DECIMAL(10, 7),
        allowNull: true,
        validate: { min: -180, max: 180 },
    },
    destino_endereco: {
        type: DataTypes.STRING(255),
        allowNull: false,
    },
    destino_lat: {
        type: DataTypes.DECIMAL(10, 7),
        allowNull: true,
        validate: { min: -90, max: 90 },
    },
    destino_lng: {
        type: DataTypes.DECIMAL(10, 7),
        allowNull: true,
        validate: { min: -180, max: 180 },
    },
    peso_kg: {
        type: DataTypes.DECIMAL(10, 2),
        allowNull: true,
        validate: { min: 0 },
    },
    distancia_km: {
        type: DataTypes.DECIMAL(10, 2),
        allowNull: true,
    },
    tempo_estimado_minutos: {
        type: DataTypes.INTEGER,
        allowNull: true,
    },
    status: {
        type: DataTypes.ENUM('PENDENTE', 'ATRIBUIDA', 'EM_TRANSITO', 'ENTREGUE', 'CANCELADA'),
        allowNull: false,
        defaultValue: 'PENDENTE',
    },
    observacoes: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    data_criacao: {
        type: DataTypes.DATE,
        defaultValue: DataTypes.NOW,
    },
    data_atualizacao: {
        type: DataTypes.DATE,
        defaultValue: DataTypes.NOW,
    },
    data_coleta: {
        type: DataTypes.DATE,
        allowNull: true,
    },
    data_entrega: {
        type: DataTypes.DATE,
        allowNull: true,
    },
}, {
    tableName: 'entregas',
    timestamps: false, // Mantido como false pois usamos data_criacao/data_atualizacao manuais
    indexes: [
        { fields: ['status'] },
        { fields: ['cliente_id'] },
        { fields: ['motorista_id'] },
        { fields: ['veiculo_placa'] },
        { fields: ['numero_pedido'], unique: true },
    ],
    hooks: {
        afterCreate: function (entrega) {
            logger.info('Entrega criada (hook)', { id: entrega.id, numeroPedido: entrega.numero_pedido });
        },
        afterUpdate: function (entrega) {
            logger.info('Entrega atualizada (hook)', { id: entrega.id, status: entrega.status });
        },
    },
});

module.exports = Entrega;
