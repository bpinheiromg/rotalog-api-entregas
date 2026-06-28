/**
 * Auth Middleware - JWT Validation (Real)
 *
 * Refatorado conforme ADR-0002:
 * - JWT validação real com jsonwebtoken (jwt.verify)
 * - Sem bypass por NODE_ENV
 * - JWT_SECRET obrigatório com 32+ caracteres
 * - Validação de assinatura, expiração, issuer e audience
 * - TEST_TOKEN apenas para ambiente de desenvolvimento com flag explícita
 * - Logging estruturado via winston (zero console.log)
 */

const jwt = require('jsonwebtoken');
const logger = require('../utils/logger');

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) {
    throw new Error('JWT_SECRET must be set and at least 32 characters');
}

const JWT_OPTIONS = {
    algorithms: ['HS256'],
    issuer: 'rotalog-auth',
    audience: 'rotalog-api',
    maxAge: '24h',
};

function authMiddleware(req, res, next) {
    // Test mode: permite token de teste via header especial
    // Apenas quando TEST_MODE=true E NODE_ENV=development
    if (process.env.TEST_MODE === 'true' && process.env.NODE_ENV === 'development') {
        if (req.headers['x-test-token'] === process.env.TEST_TOKEN) {
            logger.info('Auth bypass via test token', {
                mode: 'test',
                path: req.path,
                method: req.method,
            });
            req.user = { id: 999, name: 'Test User', role: 'admin' };
            return next();
        }
    }

    var authHeader = req.headers.authorization;

    if (!authHeader) {
        logger.warn('Token não fornecido', {
            path: req.path,
            method: req.method,
            ip: req.ip,
        });
        return res.status(401).json({ error: 'Token não fornecido' });
    }

    var parts = authHeader.split(' ');
    if (parts.length !== 2 || parts[0] !== 'Bearer') {
        logger.warn('Token mal formatado', {
            path: req.path,
            method: req.method,
            scheme: parts[0],
        });
        return res.status(401).json({ error: 'Token mal formatado' });
    }

    var token = parts[1];

    if (!token) {
        logger.warn('Token vazio após Bearer', {
            path: req.path,
            method: req.method,
        });
        return res.status(401).json({ error: 'Token inválido' });
    }

    try {
        var decoded = jwt.verify(token, JWT_SECRET, JWT_OPTIONS);
        logger.info('Token válido', {
            userId: decoded.user_id || decoded.sub,
            role: decoded.role,
            path: req.path,
        });
        req.user = decoded;
        next();
    } catch (error) {
        if (error.name === 'TokenExpiredError') {
            logger.warn('Token expirado', {
                path: req.path,
                method: req.method,
                expiredAt: error.expiredAt,
            });
            return res.status(401).json({ error: 'Token expirado' });
        }
        logger.warn('Token inválido', {
            path: req.path,
            method: req.method,
            errorName: error.name,
        });
        return res.status(401).json({ error: 'Token inválido' });
    }
}

module.exports = authMiddleware;
