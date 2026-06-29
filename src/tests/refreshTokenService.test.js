/**
 * Testes do Refresh Token Service
 * Cobre geração de par, rotação, detecção de reuso e limpeza.
 */

const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'a-very-long-secret-key-with-at-least-32-chars!!';
process.env.JWT_SECRET = JWT_SECRET;

const { generateTokenPair, refreshTokens, revokeFamily, cleanupExpiredFamilies, _tokenFamilies } = require('../services/refreshTokenService');

// Mock do logger
jest.mock('../utils/logger', () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
}));

const logger = require('../utils/logger');

const PAYLOAD = { user_id: 42, email: 'user@rotalog.com', role: 'admin' };

describe('refreshTokenService', () => {
    describe('startup validation', () => {
        test('lança erro se JWT_SECRET não está definido', () => {
            const originalSecret = process.env.JWT_SECRET;
            delete process.env.JWT_SECRET;
            jest.resetModules();
            jest.doMock('../utils/logger', () => ({
                info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(),
            }));
            expect(() => require('../services/refreshTokenService')).toThrow(
                'JWT_SECRET must be set and at least 32 characters'
            );
            process.env.JWT_SECRET = originalSecret;
        });
    });

    afterEach(() => {
        _tokenFamilies.clear();
        jest.clearAllMocks();
    });

    describe('generateTokenPair', () => {
        test('gera accessToken e refreshToken válidos', () => {
            const tokens = generateTokenPair(PAYLOAD);
            expect(tokens).toHaveProperty('accessToken');
            expect(tokens).toHaveProperty('refreshToken');

            // Verificar accessToken
            const accessDecoded = jwt.verify(tokens.accessToken, JWT_SECRET, {
                algorithms: ['HS256'],
                issuer: 'rotalog-auth',
                audience: 'rotalog-api',
            });
            expect(accessDecoded.user_id).toBe(42);
            expect(accessDecoded.role).toBe('admin');

            // Verificar refreshToken
            const refreshDecoded = jwt.verify(tokens.refreshToken, JWT_SECRET, {
                algorithms: ['HS256'],
                issuer: 'rotalog-auth',
                audience: 'rotalog-api-refresh',
            });
            expect(refreshDecoded.user_id).toBe(42);
            expect(refreshDecoded.familyId).toMatch(/^fam_/);
        });

        test('registra família de tokens como válida', () => {
            const tokens = generateTokenPair(PAYLOAD);
            const decoded = jwt.decode(tokens.refreshToken);
            expect(_tokenFamilies.has(decoded.familyId)).toBe(true);
            expect(_tokenFamilies.get(decoded.familyId).valid).toBe(true);
        });

        test('usa payload.sub como fallback no log quando user_id ausente', () => {
            generateTokenPair({ sub: 'sub-123', email: 'test@rotalog.com', role: 'admin' });
            expect(logger.info).toHaveBeenCalledWith('Token pair generated', expect.objectContaining({
                userId: 'sub-123',
            }));
        });

        test('loga geração de token pair', () => {
            generateTokenPair(PAYLOAD);
            expect(logger.info).toHaveBeenCalledWith('Token pair generated', expect.objectContaining({
                userId: 42,
            }));
        });
    });

    describe('refreshTokens', () => {
        test('rotaciona refresh token e retorna novo par', () => {
            const original = generateTokenPair(PAYLOAD);
            const newTokens = refreshTokens(original.refreshToken);

            expect(newTokens).toHaveProperty('accessToken');
            expect(newTokens).toHaveProperty('refreshToken');

            // Novo refreshToken deve ser diferente (rotação)
            expect(newTokens.refreshToken).not.toBe(original.refreshToken);

            // Família original deve estar revogada
            const originalDecoded = jwt.decode(original.refreshToken);
            expect(_tokenFamilies.get(originalDecoded.familyId).valid).toBe(false);
        });

        test('lança erro quando refresh token não fornecido', () => {
            expect(() => refreshTokens()).toThrow('Refresh token não fornecido');
        });

        test('lança erro quando refresh token está vazio', () => {
            expect(() => refreshTokens('')).toThrow('Refresh token não fornecido');
        });

        test('lança erro quando refresh token é inválido (não é JWT)', () => {
            expect(() => refreshTokens('not-a-jwt')).toThrow('Refresh token inválido');
        });

        test('lança erro quando refresh token expirou', () => {
            const expiredToken = jwt.sign(
                { ...PAYLOAD, familyId: 'fam_expired' },
                JWT_SECRET,
                { algorithm: 'HS256', issuer: 'rotalog-auth', audience: 'rotalog-api-refresh', expiresIn: '-1s' }
            );
            expect(() => refreshTokens(expiredToken)).toThrow('Refresh token inválido');
        });

        test('lança erro quando refresh token foi assinado com secret errado', () => {
            const wrongToken = jwt.sign(
                { ...PAYLOAD, familyId: 'fam_wrong' },
                'another-secret-that-is-very-long-at-least-32!!',
                { algorithm: 'HS256', issuer: 'rotalog-auth', audience: 'rotalog-api-refresh', expiresIn: '7d' }
            );
            expect(() => refreshTokens(wrongToken)).toThrow('Refresh token inválido');
        });

        test('lança erro quando família de tokens não existe', () => {
            const token = jwt.sign(
                { ...PAYLOAD, familyId: 'fam_nonexistent' },
                JWT_SECRET,
                { algorithm: 'HS256', issuer: 'rotalog-auth', audience: 'rotalog-api-refresh', expiresIn: '7d' }
            );
            expect(() => refreshTokens(token)).toThrow('Refresh token inválido');
        });

        test('detecta reuso e lança TokenReuseError', () => {
            const original = generateTokenPair(PAYLOAD);
            // Primeiro uso (rotação normal)
            refreshTokens(original.refreshToken);
            // Tentativa de reuso do mesmo token
            expect(() => refreshTokens(original.refreshToken)).toThrow('Refresh token revogado');
        });

        test('remove família do mapa após detecção de reuso', () => {
            const original = generateTokenPair(PAYLOAD);
            const decoded = jwt.decode(original.refreshToken);
            const familyId = decoded.familyId;

            refreshTokens(original.refreshToken); // primeira rotação

            expect(() => refreshTokens(original.refreshToken)).toThrow(); // reuso

            // Família deve ter sido removida
            expect(_tokenFamilies.has(familyId)).toBe(false);
        });

        test('loga rotação de token', () => {
            const original = generateTokenPair(PAYLOAD);
            refreshTokens(original.refreshToken);
            expect(logger.info).toHaveBeenCalledWith('Refresh token rotacionado', expect.objectContaining({
                userId: 42,
            }));
        });

        test('loga erro quando refresh token inválido', () => {
            try { refreshTokens('invalid'); } catch (e) { /* expected */ }
            expect(logger.warn).toHaveBeenCalledWith('Refresh token inválido', expect.any(Object));
        });

        test('loga erro crítico quando detecta reuso', () => {
            const original = generateTokenPair(PAYLOAD);
            refreshTokens(original.refreshToken);
            try { refreshTokens(original.refreshToken); } catch (e) { /* expected */ }
            expect(logger.error).toHaveBeenCalledWith(
                'Reuso de refresh token detectado — família revogada',
                expect.objectContaining({ familyId: expect.any(String) })
            );
        });

        test('usa decoded.sub no log de reuso quando user_id está ausente', () => {
            const payloadNoUserId = { sub: 'user-sub-123', email: 'test@rotalog.com', role: 'admin' };
            const original = generateTokenPair(payloadNoUserId);
            refreshTokens(original.refreshToken);
            try { refreshTokens(original.refreshToken); } catch (e) { /* expected */ }
            expect(logger.error).toHaveBeenCalledWith(
                'Reuso de refresh token detectado — família revogada',
                expect.objectContaining({ userId: 'user-sub-123' })
            );
        });

        test('usa payload.sub no log de rotação quando user_id está ausente', () => {
            const payloadNoUserId = { sub: 'user-sub-456', email: 'test@rotalog.com', role: 'admin' };
            const original = generateTokenPair(payloadNoUserId);
            const newTokens = refreshTokens(original.refreshToken);
            expect(newTokens).toHaveProperty('accessToken');
            expect(logger.info).toHaveBeenCalledWith('Refresh token rotacionado', expect.objectContaining({
                userId: 'user-sub-456',
            }));
        });
    });

    describe('revokeFamily', () => {
        test('revoga família existente', () => {
            const tokens = generateTokenPair(PAYLOAD);
            const decoded = jwt.decode(tokens.refreshToken);
            const familyId = decoded.familyId;

            expect(_tokenFamilies.get(familyId).valid).toBe(true);
            revokeFamily(familyId);
            expect(_tokenFamilies.get(familyId).valid).toBe(false);
        });

        test('não lança erro para família inexistente', () => {
            expect(() => revokeFamily('fam_nonexistent')).not.toThrow();
        });

        test('loga revogação', () => {
            const tokens = generateTokenPair(PAYLOAD);
            const decoded = jwt.decode(tokens.refreshToken);
            revokeFamily(decoded.familyId);
            expect(logger.info).toHaveBeenCalledWith('Família de tokens revogada', { familyId: decoded.familyId });
        });
    });

    describe('cleanupExpiredFamilies', () => {
        test('remove famílias revogadas há mais de 7 dias', () => {
            const tokens = generateTokenPair(PAYLOAD);
            const decoded = jwt.decode(tokens.refreshToken);
            const familyId = decoded.familyId;

            // Revogar e simular que foi há mais de 7 dias
            revokeFamily(familyId);
            const family = _tokenFamilies.get(familyId);
            family.revokedAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();

            const cleaned = cleanupExpiredFamilies();
            expect(cleaned).toBe(1);
            expect(_tokenFamilies.has(familyId)).toBe(false);
        });

        test('não remove famílias revogadas recentemente', () => {
            const tokens = generateTokenPair(PAYLOAD);
            const decoded = jwt.decode(tokens.refreshToken);

            revokeFamily(decoded.familyId);
            // revokedAt é "agora", então não deve ser limpa

            const cleaned = cleanupExpiredFamilies();
            expect(cleaned).toBe(0);
            expect(_tokenFamilies.has(decoded.familyId)).toBe(true);
        });

        test('não remove famílias ainda válidas', () => {
            generateTokenPair(PAYLOAD);
            // Família válida não deve ser removida
            const cleaned = cleanupExpiredFamilies();
            expect(cleaned).toBe(0);
            expect(_tokenFamilies.size).toBe(1);
        });

        test('retorna 0 quando não há famílias para limpar', () => {
            const cleaned = cleanupExpiredFamilies();
            expect(cleaned).toBe(0);
        });

        test('loga quando remove famílias', () => {
            const tokens = generateTokenPair(PAYLOAD);
            const decoded = jwt.decode(tokens.refreshToken);
            revokeFamily(decoded.familyId);
            _tokenFamilies.get(decoded.familyId).revokedAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();

            cleanupExpiredFamilies();
            expect(logger.info).toHaveBeenCalledWith('Famílias de tokens expiradas removidas', { count: 1 });
        });
    });
});
