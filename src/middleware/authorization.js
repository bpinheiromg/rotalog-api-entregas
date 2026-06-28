/**
 * Authorization Middleware (RBAC)
 *
 * Implementa controle de acesso baseado em roles conforme ADR-0002 vulnerabilidade #8.
 * FIXME original: "Sem role-based access control"
 *
 * Roles: admin, cliente, driver
 * - admin   → acesso total
 * - cliente → acesso apenas a recursos próprios (cliente_id === req.user.user_id)
 * - driver  → acesso a entregas atribuídas a si (motorista_id === req.user.user_id)
 *
 * Uso:
 *   router.patch('/:id/status', verificarAutorizacao('admin', 'driver'), handler)
 *   router.get('/', permitirRoles('admin', 'cliente'), handler)
 */

const logger = require('../utils/logger');

const VALID_ROLES = ['admin', 'cliente', 'driver'];

/**
 * Middleware que verifica se o usuário autenticado tem uma das roles permitidas.
 * Deve ser usado DEPOIS do authMiddleware (que define req.user).
 */
function permitirRoles(...roles) {
    const allowedRoles = roles.flat();

    for (const role of allowedRoles) {
        if (!VALID_ROLES.includes(role)) {
            throw new Error(`Role inválido: "${role}". Roles válidos: ${VALID_ROLES.join(', ')}`);
        }
    }

    return function (req, res, next) {
        if (!req.user) {
            logger.warn('Autorização sem autenticação prévia', { path: req.path });
            return res.status(401).json({ error: 'Autenticação necessária' });
        }

        const userRole = req.user.role;

        if (!userRole || !allowedRoles.includes(userRole)) {
            logger.warn('Acesso negado — role não permitido', {
                userId: req.user.user_id || req.user.sub,
                userRole,
                allowedRoles,
                path: req.path,
                method: req.method,
            });
            return res.status(403).json({ error: 'Acesso negado' });
        }

        logger.info('Autorização concedida', {
            userId: req.user.user_id || req.user.sub,
            userRole,
            path: req.path,
        });
        next();
    };
}

/**
 * Middleware que verifica propriedade do recurso.
 * Admin acessa tudo; cliente só seus recursos; driver só entregas atribuídas a ele.
 * Deve ser usado DEPOIS do authMiddleware e da busca do recurso.
 * Espera que req.entrega já esteja definido pelo handler anterior.
 */
function verificarPropriedade(req, res, next) {
    if (!req.user) {
        logger.warn('Verificação de propriedade sem autenticação', { path: req.path });
        return res.status(401).json({ error: 'Autenticação necessária' });
    }

    if (!req.entrega) {
        logger.error('verificarPropriedade chamado sem req.entrega definido', {
            path: req.path,
            userId: req.user.user_id,
        });
        return res.status(500).json({ error: 'Erro interno do servidor' });
    }

    const userRole = req.user.role;
    const userId = req.user.user_id || req.user.sub;

    // Admin tem acesso a tudo
    if (userRole === 'admin') {
        return next();
    }

    // Cliente só acessa suas próprias entregas
    if (userRole === 'cliente') {
        if (req.entrega.cliente_id && String(req.entrega.cliente_id) !== String(userId)) {
            logger.warn('Cliente tentando acessar entrega de outro cliente', {
                userId,
                entregaId: req.entrega.id,
                clienteId: req.entrega.cliente_id,
            });
            return res.status(403).json({ error: 'Acesso negado' });
        }
        return next();
    }

    // Driver só acessa entregas atribuídas a ele
    if (userRole === 'driver') {
        if (req.entrega.motorista_id && String(req.entrega.motorista_id) !== String(userId)) {
            logger.warn('Driver tentando acessar entrega de outro motorista', {
                userId,
                entregaId: req.entrega.id,
                motoristaId: req.entrega.motorista_id,
            });
            return res.status(403).json({ error: 'Acesso negado' });
        }
        return next();
    }

    // Role desconhecido
    logger.warn('Role desconhecido na verificação de propriedade', { userRole, userId });
    return res.status(403).json({ error: 'Acesso negado' });
}

module.exports = { permitirRoles, verificarPropriedade, VALID_ROLES };
