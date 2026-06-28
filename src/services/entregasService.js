/**
 * Entregas Service
 *
 * Conforme ADR-0002 R6 (CWE-670):
 * - Centraliza lógica de negócio extraída das rotas
 * - Erros tipados com code para mapeamento HTTP
 * - Testável sem dependência de Express
 */

const logger = require('../utils/logger');
const { podeTransicionar, transicoesPermitidas, STATUS_VALIDOS } = require('../utils/stateMachine');

class AppError extends Error {
    constructor(message, code) {
        super(message);
        this.code = code;
    }
}

class EntregasService {
    constructor(Entrega, Rastreamento) {
        this.Entrega = Entrega;
        this.Rastreamento = Rastreamento;
    }

    async listarEntregas(where) {
        return this.Entrega.findAll({
            where,
            order: [['data_criacao', 'DESC']],
            include: [{
                model: this.Rastreamento,
                as: 'rastreamentos',
                limit: 5,
                order: [['data_evento', 'DESC']],
            }],
        });
    }

    async buscarEstatisticas(sequelize) {
        const stats = await this.Entrega.findAll({
            attributes: [
                'status',
                [sequelize.fn('COUNT', sequelize.col('id')), 'total'],
                [sequelize.fn('AVG', sequelize.col('distancia_km')), 'distancia_media'],
                [sequelize.fn('AVG', sequelize.col('peso_kg')), 'peso_medio'],
            ],
            group: ['status'],
            raw: true,
        });
        const total = stats.reduce((acc, s) => acc + parseInt(s.total, 10), 0);
        return { total, por_status: stats, gerado_em: new Date().toISOString() };
    }

    async buscarPorId(id) {
        const entrega = await this.Entrega.findByPk(id, {
            include: [{
                model: this.Rastreamento,
                as: 'rastreamentos',
                order: [['data_evento', 'DESC']],
            }],
        });
        if (!entrega) {
            throw new AppError('Entrega não encontrada', 'NOT_FOUND');
        }
        return entrega;
    }

    async buscarPorNumeroPedido(numeroPedido) {
        const entrega = await this.Entrega.findOne({
            where: { numero_pedido: numeroPedido },
        });
        if (!entrega) {
            throw new AppError('Pedido não encontrado', 'NOT_FOUND');
        }
        return entrega;
    }

    async criarEntrega(dados, usuario) {
        const numeroPedido = 'PED-' + Date.now() + '-' + require('crypto').randomUUID();

        let distanciaKm = null;
        if (dados.origem_lat && dados.origem_lng && dados.destino_lat && dados.destino_lng) {
            const dLat = Math.abs(dados.destino_lat - dados.origem_lat);
            const dLng = Math.abs(dados.destino_lng - dados.origem_lng);
            distanciaKm = Math.sqrt(dLat * dLat + dLng * dLng) * 111;
        }

        const tempoEstimado = distanciaKm ? Math.ceil(distanciaKm * 2) : null;

        const entrega = await this.Entrega.create({
            numero_pedido: numeroPedido,
            origem_endereco: dados.origem_endereco,
            destino_endereco: dados.destino_endereco,
            origem_lat: dados.origem_lat || null,
            origem_lng: dados.origem_lng || null,
            destino_lat: dados.destino_lat || null,
            destino_lng: dados.destino_lng || null,
            peso_kg: dados.peso_kg || null,
            distancia_km: distanciaKm,
            tempo_estimado_minutos: tempoEstimado,
            status: 'PENDENTE',
            observacoes: dados.observacoes || null,
            cliente_id: usuario ? (usuario.user_id || usuario.sub || null) : null,
            data_criacao: new Date(),
            data_atualizacao: new Date(),
        });

        await this.Rastreamento.create({
            entrega_id: entrega.id,
            evento: 'PEDIDO_CRIADO',
            descricao: 'Pedido de entrega criado: ' + numeroPedido,
            data_evento: new Date(),
        });

        logger.info('Entrega criada', { numeroPedido, userId: usuario ? usuario.user_id : null });

        return entrega;
    }

    async atualizarEntrega(id, dados) {
        const entrega = await this.Entrega.findByPk(id);
        if (!entrega) {
            throw new AppError('Entrega não encontrada', 'NOT_FOUND');
        }

        if (dados.origem_endereco) entrega.origem_endereco = dados.origem_endereco;
        if (dados.destino_endereco) entrega.destino_endereco = dados.destino_endereco;
        if (dados.peso_kg !== undefined) entrega.peso_kg = dados.peso_kg;
        if (dados.observacoes !== undefined) entrega.observacoes = dados.observacoes;
        entrega.data_atualizacao = new Date();

        await entrega.save();
        return entrega;
    }

    async atualizarStatus(id, novoStatus) {
        const entrega = await this.Entrega.findByPk(id);
        if (!entrega) {
            throw new AppError('Entrega não encontrada', 'NOT_FOUND');
        }

        if (!STATUS_VALIDOS.includes(novoStatus)) {
            throw new AppError('Status inválido', 'INVALID_STATUS');
        }

        if (!podeTransicionar(entrega.status, novoStatus)) {
            const err = new AppError('Transição de estado inválida', 'INVALID_TRANSITION');
            err.de = entrega.status;
            err.para = novoStatus;
            err.transicoesPermitidas = transicoesPermitidas(entrega.status);
            throw err;
        }

        const statusAnterior = entrega.status;
        entrega.status = novoStatus;
        entrega.data_atualizacao = new Date();

        if (novoStatus === 'EM_TRANSITO') {
            entrega.data_coleta = new Date();
        }
        if (novoStatus === 'ENTREGUE') {
            entrega.data_entrega = new Date();
        }

        await entrega.save();

        await this.Rastreamento.create({
            entrega_id: entrega.id,
            evento: 'STATUS_ALTERADO',
            descricao: 'Status alterado de ' + statusAnterior + ' para ' + novoStatus,
            data_evento: new Date(),
        });

        logger.info('Status atualizado', { numeroPedido: entrega.numero_pedido, de: statusAnterior, para: novoStatus });

        return entrega;
    }

    async atribuirEntrega(id, dados) {
        const entrega = await this.Entrega.findByPk(id);
        if (!entrega) {
            throw new AppError('Entrega não encontrada', 'NOT_FOUND');
        }

        entrega.veiculo_placa = dados.veiculo_placa;
        entrega.motorista_id = dados.motorista_id;
        entrega.motorista_nome = dados.motorista_nome || null;
        entrega.veiculo_modelo = dados.veiculo_modelo || null;
        entrega.status = 'ATRIBUIDA';
        entrega.data_atualizacao = new Date();

        await entrega.save();

        await this.Rastreamento.create({
            entrega_id: entrega.id,
            evento: 'ENTREGA_ATRIBUIDA',
            descricao: 'Atribuída ao veículo ' + dados.veiculo_placa + ' e motorista #' + dados.motorista_id,
            data_evento: new Date(),
        });

        logger.info('Entrega atribuída', { numeroPedido: entrega.numero_pedido, veiculo: dados.veiculo_placa });

        return entrega;
    }

    async cancelarEntrega(id) {
        const entrega = await this.Entrega.findByPk(id);
        if (!entrega) {
            throw new AppError('Entrega não encontrada', 'NOT_FOUND');
        }

        if (entrega.status === 'ENTREGUE') {
            throw new AppError('Entregas finalizadas não podem ser canceladas', 'INVALID_TRANSITION');
        }

        entrega.status = 'CANCELADA';
        entrega.data_atualizacao = new Date();

        await entrega.save();

        await this.Rastreamento.create({
            entrega_id: entrega.id,
            evento: 'ENTREGA_CANCELADA',
            descricao: 'Entrega cancelada',
            data_evento: new Date(),
        });

        return { message: 'Entrega cancelada', entrega };
    }
}

module.exports = { EntregasService, AppError };
