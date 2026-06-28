/**
 * Entregas Routes
 *
 * Refatorado conforme ADR-0002:
 * - Validação centralizada via zod (R4)
 * - Lógica de negócio no entregasService (R6)
 * - Todos endpoints em async/await (R9)
 * - Autorização e verificação de propriedade (R8, R10)
 */

const crypto = require('crypto');
const express = require('express');
const router = express.Router();
const { Entrega, Rastreamento } = require('../models');
const { sequelize } = require('../config/database');
const { permitirRoles, verificarPropriedade } = require('../middleware/authorization');
const logger = require('../utils/logger');
const { validar, criarEntregaSchema, atualizarEntregaSchema, atribuirEntregaSchema, atualizarStatusSchema } = require('../middleware/validation');
const { EntregasService, AppError } = require('../services/entregasService');

const entregasService = new EntregasService(Entrega, Rastreamento);

function handleError(error, req, res) {
    if (error instanceof AppError) {
        var status = 500;
        if (error.code === 'NOT_FOUND') status = 404;
        if (error.code === 'INVALID_STATUS') status = 400;
        if (error.code === 'INVALID_TRANSITION') status = 409;
        if (error.code === 'EXTERNAL_VALIDATION_FAILED') status = error.status || 502;
        var body = { error: error.message };
        if (error.code === 'INVALID_TRANSITION') {
            body.de = error.de;
            body.para = error.para;
            body.transicoesPermitidas = error.transicoesPermitidas;
        }
        return res.status(status).json(body);
    }
    logger.error('Erro inesperado', { error: error.message, path: req.path });
    return res.status(500).json({ error: 'Erro interno do servidor' });
}

/**
 * GET /api/entregas - Listar entregas
 */
router.get('/', permitirRoles('admin', 'cliente', 'driver'), async (req, res) => {
    try {
        const where = {};
        if (req.query.veiculo) where.veiculo_placa = req.query.veiculo;
        if (req.query.status) where.status = req.query.status.toUpperCase();
        if (req.query.motorista_id) where.motorista_id = req.query.motorista_id;

        var page = Math.max(parseInt(req.query.page, 10) || 1, 1);
        var limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
        var trackingLimit = Math.min(Math.max(parseInt(req.query.trackingLimit, 10) || 5, 0), 20);

        const result = await entregasService.listarEntregas(where, page, limit, trackingLimit);
        res.json(result);
    } catch (error) {
        handleError(error, req, res);
    }
});

/**
 * GET /api/entregas/stats - Estatísticas
 */
router.get('/stats', permitirRoles('admin'), async (req, res) => {
    try {
        const stats = await entregasService.buscarEstatisticas(sequelize);
        res.json(stats);
    } catch (error) {
        handleError(error, req, res);
    }
});

/**
 * GET /api/entregas/:id - Buscar por ID
 */
router.get('/:id', permitirRoles('admin', 'cliente', 'driver'), async (req, res) => {
    try {
        const entrega = await entregasService.buscarPorId(req.params.id);
        req.entrega = entrega;
        verificarPropriedade(req, res, function () {
            res.json(entrega);
        });
    } catch (error) {
        handleError(error, req, res);
    }
});

/**
 * GET /api/entregas/pedido/:numeroPedido - Buscar por número do pedido
 */
router.get('/pedido/:numeroPedido', permitirRoles('admin', 'cliente', 'driver'), async (req, res) => {
    try {
        const entrega = await entregasService.buscarPorNumeroPedido(req.params.numeroPedido);
        req.entrega = entrega;
        verificarPropriedade(req, res, function () {
            res.json(entrega);
        });
    } catch (error) {
        handleError(error, req, res);
    }
});

/**
 * POST /api/entregas - Criar entrega
 */
router.post('/', permitirRoles('admin', 'cliente'), validar(criarEntregaSchema), async (req, res) => {
    try {
        const entrega = await entregasService.criarEntrega(req.validated, req.user);
        res.status(201).json(entrega);
    } catch (error) {
        handleError(error, req, res);
    }
});

/**
 * PUT /api/entregas/:id - Atualizar entrega
 */
router.put('/:id', permitirRoles('admin'), validar(atualizarEntregaSchema), async (req, res) => {
    try {
        const entrega = await entregasService.atualizarEntrega(req.params.id, req.validated);
        res.json(entrega);
    } catch (error) {
        handleError(error, req, res);
    }
});

/**
 * PATCH /api/entregas/:id/status - Atualizar status
 */
router.patch('/:id/status', permitirRoles('admin', 'driver'), validar(atualizarStatusSchema), async (req, res) => {
    try {
        const { status } = req.validated;
        const entrega = await Entrega.findByPk(req.params.id);

        if (!entrega) {
            return res.status(404).json({ error: 'Entrega não encontrada' });
        }

        req.entrega = entrega;

        verificarPropriedade(req, res, async function () {
            try {
                const updated = await entregasService.atualizarStatus(req.params.id, status);
                res.json(updated);
            } catch (error) {
                handleError(error, req, res);
            }
        });
    } catch (error) {
        handleError(error, req, res);
    }
});

/**
 * PATCH /api/entregas/:id/atribuir - Atribuir veículo e motorista
 */
router.patch('/:id/atribuir', permitirRoles('admin'), validar(atribuirEntregaSchema), async (req, res) => {
    try {
        const entrega = await entregasService.atribuirEntrega(req.params.id, req.validated);
        res.json(entrega);
    } catch (error) {
        handleError(error, req, res);
    }
});

/**
 * DELETE /api/entregas/:id - Cancelar entrega
 */
router.delete('/:id', permitirRoles('admin'), async (req, res) => {
    try {
        const entrega = await Entrega.findByPk(req.params.id);

        if (!entrega) {
            return res.status(404).json({ error: 'Entrega não encontrada' });
        }

        req.entrega = entrega;

        verificarPropriedade(req, res, async function () {
            try {
                const result = await entregasService.cancelarEntrega(req.params.id);
                res.json(result);
            } catch (error) {
                handleError(error, req, res);
            }
        });
    } catch (error) {
        handleError(error, req, res);
    }
});

module.exports = router;
