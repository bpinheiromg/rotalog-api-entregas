/**
 * Refresh Token Service
 *
 * Implementa rotação de refresh tokens conforme ADR-0002:
 * - Refresh tokens com 7 dias de expiração
 * - Rotação: cada uso gera novo par (access + refresh)
 * - Invalidação por família (detecção de reuso)
 * - Armazenamento em memória (produção deve usar Redis/BD)
 *
 * FIXME original: "Sem refresh token"
 */

const jwt = require('jsonwebtoken');
const logger = require('../utils/logger');

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) {
    throw new Error('JWT_SECRET must be set and at least 32 characters');
}

const ACCESS_TOKEN_OPTIONS = {
    algorithm: 'HS256',
    issuer: 'rotalog-auth',
    audience: 'rotalog-api',
    expiresIn: '24h',
};

const REFRESH_TOKEN_OPTIONS = {
    algorithm: 'HS256',
    issuer: 'rotalog-auth',
    audience: 'rotalog-api-refresh',
    expiresIn: '7d',
};

// Armazenamento em memória — em produção usar Redis ou tabela no BD
const tokenFamilies = new Map();

function generateTokenPair(payload) {
    const accessToken = jwt.sign(payload, JWT_SECRET, ACCESS_TOKEN_OPTIONS);
    const familyId = 'fam_' + Date.now() + '_' + Math.random().toString(36).substring(2);
    const refreshToken = jwt.sign(
        { ...payload, familyId },
        JWT_SECRET,
        REFRESH_TOKEN_OPTIONS
    );

    tokenFamilies.set(familyId, { valid: true, revokedAt: null });

    logger.info('Token pair generated', {
        userId: payload.user_id || payload.sub,
        familyId,
    });

    return { accessToken, refreshToken };
}

function refreshTokens(refreshToken) {
    if (!refreshToken) {
        const err = new Error('Refresh token não fornecido');
        err.name = 'MissingTokenError';
        throw err;
    }

    let decoded;
    try {
        decoded = jwt.verify(refreshToken, JWT_SECRET, {
            algorithms: ['HS256'],
            issuer: 'rotalog-auth',
            audience: 'rotalog-api-refresh',
        });
    } catch (error) {
        logger.warn('Refresh token inválido', { errorName: error.name });
        const err = new Error('Refresh token inválido');
        err.name = error.name === 'TokenExpiredError' ? 'TokenExpiredError' : 'InvalidTokenError';
        throw err;
    }

    const familyId = decoded.familyId;
    if (!familyId || !tokenFamilies.has(familyId)) {
        logger.warn('Refresh token com família desconhecida', { familyId });
        const err = new Error('Refresh token inválido');
        err.name = 'InvalidTokenError';
        throw err;
    }

    const family = tokenFamilies.get(familyId);
    if (!family.valid) {
        // Reuso detectado: invalidar toda a família
        logger.error('Reuso de refresh token detectado — família revogada', {
            familyId,
            userId: decoded.user_id || decoded.sub,
            revokedAt: family.revokedAt,
        });
        tokenFamilies.delete(familyId);
        const err = new Error('Refresh token revogado — possível reuso detectado');
        err.name = 'TokenReuseError';
        throw err;
    }

    // Rotação: revogar token antigo e gerar novo par
    family.valid = false;
    family.revokedAt = new Date().toISOString();

    const payload = {
        user_id: decoded.user_id,
        sub: decoded.sub,
        email: decoded.email,
        role: decoded.role,
    };

    const newPair = generateTokenPair(payload);

    logger.info('Refresh token rotacionado', {
        userId: payload.user_id || payload.sub,
        oldFamilyId: familyId,
    });

    return newPair;
}

function revokeFamily(familyId) {
    if (tokenFamilies.has(familyId)) {
        const family = tokenFamilies.get(familyId);
        family.valid = false;
        family.revokedAt = new Date().toISOString();
        logger.info('Família de tokens revogada', { familyId });
    }
}

// Limpeza de famílias expiradas (chamar periodicamente)
function cleanupExpiredFamilies() {
    const now = Date.now();
    let cleaned = 0;
    for (const [familyId, family] of tokenFamilies.entries()) {
        // Remove famílias revogadas há mais de 7 dias
        if (!family.valid && family.revokedAt) {
            const revokedTime = new Date(family.revokedAt).getTime();
            if (now - revokedTime > 7 * 24 * 60 * 60 * 1000) {
                tokenFamilies.delete(familyId);
                cleaned++;
            }
        }
    }
    if (cleaned > 0) {
        logger.info('Famílias de tokens expiradas removidas', { count: cleaned });
    }
    return cleaned;
}

module.exports = {
    generateTokenPair,
    refreshTokens,
    revokeFamily,
    cleanupExpiredFamilies,
    // Apenas para testes
    _tokenFamilies: tokenFamilies,
};
