/**
 * Auth Routes — Login e Refresh Token
 *
 * Conforme ADR-0002:
 * - POST /api/auth/login    → gera par (accessToken + refreshToken)
 * - POST /api/auth/refresh  → rotaciona refresh token e gera novo par
 * - POST /api/auth/logout   → revoga família de tokens
 *
 * FIXME original: "Sem refresh token"
 */

const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const logger = require('../utils/logger');
const { generateTokenPair, refreshTokens, revokeFamily } = require('../services/refreshTokenService');

const JWT_SECRET = process.env.JWT_SECRET;

/**
 * POST /api/auth/login
 *
 * Em produção, este endpoint validaria credenciais contra BD/Auth provider.
 * Aqui aceita payload { user_id, email, role } para gerar tokens
 * (auth real será integrado com o serviço de usuários).
 */
router.post('/login', function (req, res) {
    try {
        const { user_id, email, role } = req.body;

        if (!user_id || !role) {
            return res.status(400).json({ error: 'user_id e role são obrigatórios' });
        }

        const validRoles = ['admin', 'cliente', 'driver'];
        if (!validRoles.includes(role)) {
            return res.status(400).json({ error: 'Role inválido. Valores aceitos: admin, cliente, driver' });
        }

        const payload = { user_id, email: email || '', role };
        const tokens = generateTokenPair(payload);

        logger.info('Login realizado', { userId: user_id, role });

        return res.json(tokens);
    } catch (error) {
        logger.error('Erro no login', { error: error.message });
        return res.status(500).json({ error: 'Erro interno do servidor' });
    }
});

/**
 * POST /api/auth/refresh
 */
router.post('/refresh', function (req, res) {
    try {
        const { refreshToken } = req.body;

        if (!refreshToken) {
            return res.status(401).json({ error: 'Refresh token não fornecido' });
        }

        const tokens = refreshTokens(refreshToken);
        return res.json(tokens);
    } catch (error) {
        if (error.name === 'TokenExpiredError') {
            return res.status(401).json({ error: 'Refresh token expirado' });
        }
        if (error.name === 'TokenReuseError') {
            return res.status(403).json({ error: 'Refresh token revogado — reuso detectado' });
        }
        return res.status(401).json({ error: error.message });
    }
});

/**
 * POST /api/auth/logout
 */
router.post('/logout', function (req, res) {
    try {
        const { refreshToken } = req.body;

        if (!refreshToken) {
            return res.status(400).json({ error: 'Refresh token não fornecido' });
        }

        let decoded;
        try {
            decoded = jwt.verify(refreshToken, JWT_SECRET, {
                algorithms: ['HS256'],
                issuer: 'rotalog-auth',
                audience: 'rotalog-api-refresh',
                ignoreExpiration: true, // Permite logout com token expirado
            });
        } catch (error) {
            return res.status(401).json({ error: 'Refresh token inválido' });
        }

        const familyId = decoded.familyId;
        if (familyId) {
            revokeFamily(familyId);
        }

        logger.info('Logout realizado', { userId: decoded.user_id, familyId });

        return res.json({ message: 'Logout realizado com sucesso' });
    } catch (error) {
        logger.error('Erro no logout', { error: error.message });
        return res.status(500).json({ error: 'Erro interno do servidor' });
    }
});

module.exports = router;
