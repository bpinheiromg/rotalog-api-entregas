/**
 * Testes das rotas de autenticação (/api/auth)
 * Cobre login, refresh e logout.
 */

const request = require('supertest');
const express = require('express');

// Garantir JWT_SECRET antes de qualquer import
process.env.JWT_SECRET = process.env.JWT_SECRET || 'a-very-long-secret-key-with-at-least-32-chars!!';

// Mock do logger
jest.mock('../utils/logger', () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
}));

const authRoutes = require('../routes/auth');
const { _tokenFamilies } = require('../services/refreshTokenService');
const logger = require('../utils/logger');
const jwt = require('jsonwebtoken');

function createApp() {
    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    return app;
}

describe('Auth Routes', () => {
    let app;

    beforeAll(() => {
        app = createApp();
    });

    afterEach(() => {
        _tokenFamilies.clear();
        jest.clearAllMocks();
    });

    describe('POST /api/auth/login', () => {
        test('gera par de tokens com payload válido', async () => {
            const res = await request(app)
                .post('/api/auth/login')
                .send({ user_id: 42, email: 'user@rotalog.com', role: 'admin' });

            expect(res.status).toBe(200);
            expect(res.body).toHaveProperty('accessToken');
            expect(res.body).toHaveProperty('refreshToken');
        });

        test('retorna 400 quando user_id não é fornecido', async () => {
            const res = await request(app)
                .post('/api/auth/login')
                .send({ email: 'user@rotalog.com', role: 'admin' });

            expect(res.status).toBe(400);
            expect(res.body.error).toBe('user_id e role são obrigatórios');
        });

        test('retorna 400 quando role não é fornecido', async () => {
            const res = await request(app)
                .post('/api/auth/login')
                .send({ user_id: 42, email: 'user@rotalog.com' });

            expect(res.status).toBe(400);
            expect(res.body.error).toBe('user_id e role são obrigatórios');
        });

        test('retorna 400 para role inválido', async () => {
            const res = await request(app)
                .post('/api/auth/login')
                .send({ user_id: 42, role: 'hacker' });

            expect(res.status).toBe(400);
            expect(res.body.error).toMatch(/Role inválido/);
        });

        test('aceita role cliente', async () => {
            const res = await request(app)
                .post('/api/auth/login')
                .send({ user_id: 10, role: 'cliente' });

            expect(res.status).toBe(200);
        });

        test('aceita role driver', async () => {
            const res = await request(app)
                .post('/api/auth/login')
                .send({ user_id: 20, role: 'driver' });

            expect(res.status).toBe(200);
        });

        test('funciona sem email (usa string vazia)', async () => {
            const res = await request(app)
                .post('/api/auth/login')
                .send({ user_id: 42, role: 'admin' });

            expect(res.status).toBe(200);
            const decoded = jwt.decode(res.body.accessToken);
            expect(decoded.email).toBe('');
        });

        test('retorna 500 quandogenerateTokenPair lança erro', async () => {
            // Forçar erro limpando o JWT_SECRET temporariamente
            const originalSecret = process.env.JWT_SECRET;
            // O service já carregou o módulo com secret válido, então vamos mockar
            jest.doMock('../services/refreshTokenService', () => ({
                generateTokenPair: jest.fn(() => { throw new Error('DB error'); }),
                refreshTokens: jest.fn(),
                revokeFamily: jest.fn(),
                _tokenFamilies: new Map(),
            }));

            // Recriar app com o mock
            jest.resetModules();
            jest.doMock('../utils/logger', () => ({
                info: jest.fn(),
                warn: jest.fn(),
                error: jest.fn(),
                debug: jest.fn(),
            }));
            jest.doMock('../services/refreshTokenService', () => ({
                generateTokenPair: jest.fn(() => { throw new Error('DB error'); }),
                refreshTokens: jest.fn(),
                revokeFamily: jest.fn(),
                _tokenFamilies: new Map(),
            }));
            process.env.JWT_SECRET = originalSecret;

            const brokenAuthRoutes = require('../routes/auth');
            const brokenApp = express();
            brokenApp.use(express.json());
            brokenApp.use('/api/auth', brokenAuthRoutes);

            const res = await request(brokenApp)
                .post('/api/auth/login')
                .send({ user_id: 42, role: 'admin' });

            expect(res.status).toBe(500);
            expect(res.body.error).toBe('Erro interno do servidor');
        });

        test('loga login realizado', async () => {
            await request(app)
                .post('/api/auth/login')
                .send({ user_id: 42, role: 'admin' });

            expect(logger.info).toHaveBeenCalledWith('Login realizado', expect.objectContaining({
                userId: 42,
                role: 'admin',
            }));
        });
    });

    describe('POST /api/auth/refresh', () => {
        test('retorna novo par de tokens com refresh token válido', async () => {
            // Primeiro, fazer login
            const loginRes = await request(app)
                .post('/api/auth/login')
                .send({ user_id: 42, role: 'admin' });

            const { refreshToken } = loginRes.body;

            // Depois, usar refresh token
            const res = await request(app)
                .post('/api/auth/refresh')
                .send({ refreshToken });

            expect(res.status).toBe(200);
            expect(res.body).toHaveProperty('accessToken');
            expect(res.body).toHaveProperty('refreshToken');
            expect(res.body.refreshToken).not.toBe(refreshToken);
        });

        test('retorna 401 quando refreshToken não é fornecido', async () => {
            const res = await request(app)
                .post('/api/auth/refresh')
                .send({});

            expect(res.status).toBe(401);
            expect(res.body.error).toBe('Refresh token não fornecido');
        });

        test('retorna 401 quando refresh token é inválido', async () => {
            const res = await request(app)
                .post('/api/auth/refresh')
                .send({ refreshToken: 'invalid-token' });

            expect(res.status).toBe(401);
            expect(res.body.error).toBe('Refresh token inválido');
        });

        test('retorna 401 quando refresh token expirou', async () => {
            const expiredToken = jwt.sign(
                { user_id: 42, role: 'admin', familyId: 'fam_expired' },
                process.env.JWT_SECRET,
                { algorithm: 'HS256', issuer: 'rotalog-auth', audience: 'rotalog-api-refresh', expiresIn: '-1s' }
            );

            const res = await request(app)
                .post('/api/auth/refresh')
                .send({ refreshToken: expiredToken });

            expect(res.status).toBe(401);
            expect(res.body.error).toBe('Refresh token expirado');
        });

        test('retorna 403 quando detecta reuso de refresh token', async () => {
            const loginRes = await request(app)
                .post('/api/auth/login')
                .send({ user_id: 42, role: 'admin' });

            const { refreshToken } = loginRes.body;

            // Primeira rotação (normal)
            await request(app)
                .post('/api/auth/refresh')
                .send({ refreshToken });

            // Tentativa de reuso
            const res = await request(app)
                .post('/api/auth/refresh')
                .send({ refreshToken });

            expect(res.status).toBe(403);
            expect(res.body.error).toMatch(/reuso/);
        });
    });

    describe('POST /api/auth/logout', () => {
        test('revoga família de tokens e retorna sucesso', async () => {
            const loginRes = await request(app)
                .post('/api/auth/login')
                .send({ user_id: 42, role: 'admin' });

            const { refreshToken } = loginRes.body;

            const res = await request(app)
                .post('/api/auth/logout')
                .send({ refreshToken });

            expect(res.status).toBe(200);
            expect(res.body.message).toBe('Logout realizado com sucesso');
        });

        test('retorna 400 quando refreshToken não é fornecido', async () => {
            const res = await request(app)
                .post('/api/auth/logout')
                .send({});

            expect(res.status).toBe(400);
            expect(res.body.error).toBe('Refresh token não fornecido');
        });

        test('retorna 401 quando refresh token é inválido', async () => {
            const res = await request(app)
                .post('/api/auth/logout')
                .send({ refreshToken: 'invalid-token' });

            expect(res.status).toBe(401);
            expect(res.body.error).toBe('Refresh token inválido');
        });

        test('aceita refresh token expirado para logout', async () => {
            // Primeiro fazer login para ter uma família
            const loginRes = await request(app)
                .post('/api/auth/login')
                .send({ user_id: 42, role: 'admin' });

            const decoded = jwt.decode(loginRes.body.refreshToken);
            const familyId = decoded.familyId;

            // Criar um token expirado com a mesma família
            const expiredToken = jwt.sign(
                { user_id: 42, role: 'admin', familyId },
                process.env.JWT_SECRET,
                { algorithm: 'HS256', issuer: 'rotalog-auth', audience: 'rotalog-api-refresh', expiresIn: '-1s' }
            );

            const res = await request(app)
                .post('/api/auth/logout')
                .send({ refreshToken: expiredToken });

            expect(res.status).toBe(200);
        });

        test('retorna 500 quando revokeFamily lança erro inesperado', async () => {
            // Mockar revokeFamily para lançar erro
            jest.resetModules();
            jest.doMock('../utils/logger', () => ({
                info: jest.fn(),
                warn: jest.fn(),
                error: jest.fn(),
                debug: jest.fn(),
            }));
            jest.doMock('../services/refreshTokenService', () => ({
                generateTokenPair: jest.fn(() => ({
                    accessToken: 'at',
                    refreshToken: 'rt',
                })),
                refreshTokens: jest.fn(),
                revokeFamily: jest.fn(() => { throw new Error('Unexpected error'); }),
                _tokenFamilies: new Map(),
            }));
            process.env.JWT_SECRET = process.env.JWT_SECRET || 'a-very-long-secret-key-with-at-least-32-chars!!';

            const brokenAuthRoutes = require('../routes/auth');
            const brokenApp = express();
            brokenApp.use(express.json());
            brokenApp.use('/api/auth', brokenAuthRoutes);

            // Gerar um refresh token válido para o jwt.verify passar
            const validToken = jwt.sign(
                { user_id: 42, role: 'admin', familyId: 'fam_test' },
                process.env.JWT_SECRET,
                { algorithm: 'HS256', issuer: 'rotalog-auth', audience: 'rotalog-api-refresh', expiresIn: '7d' }
            );

            const res = await request(brokenApp)
                .post('/api/auth/logout')
                .send({ refreshToken: validToken });

            expect(res.status).toBe(500);
            expect(res.body.error).toBe('Erro interno do servidor');
        });

        test('funciona sem familyId no token (não revoga nada)', async () => {
            const tokenNoFamily = jwt.sign(
                { user_id: 42, role: 'admin' },
                process.env.JWT_SECRET,
                { algorithm: 'HS256', issuer: 'rotalog-auth', audience: 'rotalog-api-refresh', expiresIn: '7d' }
            );

            const res = await request(app)
                .post('/api/auth/logout')
                .send({ refreshToken: tokenNoFamily });

            expect(res.status).toBe(200);
            expect(res.body.message).toBe('Logout realizado com sucesso');
        });

        test('loga logout realizado', async () => {
            const loginRes = await request(app)
                .post('/api/auth/login')
                .send({ user_id: 42, role: 'admin' });

            await request(app)
                .post('/api/auth/logout')
                .send({ refreshToken: loginRes.body.refreshToken });

            expect(logger.info).toHaveBeenCalledWith('Logout realizado', expect.objectContaining({
                userId: 42,
            }));
        });
    });
});
