/**
 * Testes do middleware auth.js
 * Cobre validação JWT real, test mode, logging estruturado e todos os branches.
 *
 * Estratégia: usa jwt.sign() para gerar tokens válidos e variações
 * inválidas. TEST_MODE e NODE_ENV controlados por teste com
 * jest.resetModules() + jest.doMock() para isolamento completo.
 * Logger é mockado via jest.doMock() injetado no loadAuth().
 */

const jwt = require('jsonwebtoken');

const JWT_SECRET = 'a-very-long-secret-key-with-at-least-32-chars!!';
const JWT_OPTIONS = {
    algorithm: 'HS256',
    issuer: 'rotalog-auth',
    audience: 'rotalog-api',
};

function signToken(payload, options = {}) {
    return jwt.sign(payload, JWT_SECRET, {
        ...JWT_OPTIONS,
        expiresIn: options.expiresIn || '24h',
        ...options,
    });
}

const loggerMock = {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
};

function loadAuth(secret) {
    process.env.JWT_SECRET = secret || JWT_SECRET;
    jest.resetModules();
    jest.doMock('../utils/logger', () => loggerMock);
    return require('../middleware/auth');
}

function makeReqResNext(extraHeaders) {
    const req = { headers: { ...extraHeaders }, path: '/test', method: 'GET', ip: '127.0.0.1' };
    const res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn(),
    };
    const next = jest.fn();
    return { req, res, next };
}

describe('auth middleware', () => {
    let originalNodeEnv;
    let originalJwtSecret;
    let originalTestMode;
    let originalTestToken;

    beforeAll(() => {
        originalNodeEnv = process.env.NODE_ENV;
        originalJwtSecret = process.env.JWT_SECRET;
        originalTestMode = process.env.TEST_MODE;
        originalTestToken = process.env.TEST_TOKEN;
    });

    afterAll(() => {
        if (originalNodeEnv === undefined) {
            delete process.env.NODE_ENV;
        } else {
            process.env.NODE_ENV = originalNodeEnv;
        }
        if (originalJwtSecret === undefined) {
            delete process.env.JWT_SECRET;
        } else {
            process.env.JWT_SECRET = originalJwtSecret;
        }
        if (originalTestMode === undefined) {
            delete process.env.TEST_MODE;
        } else {
            process.env.TEST_MODE = originalTestMode;
        }
        if (originalTestToken === undefined) {
            delete process.env.TEST_TOKEN;
        } else {
            process.env.TEST_TOKEN = originalTestToken;
        }
    });

    afterEach(() => {
        delete process.env.NODE_ENV;
        delete process.env.JWT_SECRET;
        delete process.env.TEST_MODE;
        delete process.env.TEST_TOKEN;
        jest.clearAllMocks();
    });

    describe('startup validation', () => {
        test('lança erro se JWT_SECRET não está definido', () => {
            delete process.env.JWT_SECRET;
            jest.resetModules();
            jest.doMock('../utils/logger', () => loggerMock);
            expect(() => require('../middleware/auth')).toThrow(
                'JWT_SECRET must be set and at least 32 characters'
            );
        });

        test('lança erro se JWT_SECRET tem menos de 32 caracteres', () => {
            process.env.JWT_SECRET = 'short-key';
            jest.resetModules();
            jest.doMock('../utils/logger', () => loggerMock);
            expect(() => require('../middleware/auth')).toThrow(
                'JWT_SECRET must be set and at least 32 characters'
            );
        });
    });

    describe('validação JWT real', () => {
        test('retorna 401 quando não há header de autorização e loga warning', () => {
            const auth = loadAuth();
            const { req, res, next } = makeReqResNext();
            auth(req, res, next);
            expect(res.status).toHaveBeenCalledWith(401);
            expect(res.json).toHaveBeenCalledWith({ error: 'Token não fornecido' });
            expect(next).not.toHaveBeenCalled();
            expect(loggerMock.warn).toHaveBeenCalledWith('Token não fornecido', expect.objectContaining({
                path: '/test',
                method: 'GET',
            }));
        });

        test('retorna 401 quando header não começa com Bearer e loga scheme', () => {
            const auth = loadAuth();
            const { req, res, next } = makeReqResNext({ authorization: 'Basic abc123' });
            auth(req, res, next);
            expect(res.status).toHaveBeenCalledWith(401);
            expect(res.json).toHaveBeenCalledWith({ error: 'Token mal formatado' });
            expect(next).not.toHaveBeenCalled();
            expect(loggerMock.warn).toHaveBeenCalledWith('Token mal formatado', expect.objectContaining({
                scheme: 'Basic',
            }));
        });

        test('retorna 401 quando header tem mais de duas partes', () => {
            const auth = loadAuth();
            const { req, res, next } = makeReqResNext({ authorization: 'Bearer token extra' });
            auth(req, res, next);
            expect(res.status).toHaveBeenCalledWith(401);
            expect(res.json).toHaveBeenCalledWith({ error: 'Token mal formatado' });
            expect(next).not.toHaveBeenCalled();
        });

        test('retorna 401 quando token está vazio (string vazia após Bearer) e loga warning', () => {
            const auth = loadAuth();
            const { req, res, next } = makeReqResNext({ authorization: 'Bearer ' });
            auth(req, res, next);
            expect(res.status).toHaveBeenCalledWith(401);
            expect(res.json).toHaveBeenCalledWith({ error: 'Token inválido' });
            expect(next).not.toHaveBeenCalled();
            expect(loggerMock.warn).toHaveBeenCalledWith('Token vazio após Bearer', expect.objectContaining({
                path: '/test',
            }));
        });

        test('retorna 401 quando token JWT é inválido (não decodificável) e loga warning', () => {
            const auth = loadAuth();
            const { req, res, next } = makeReqResNext({ authorization: 'Bearer not-a-real-jwt-token' });
            auth(req, res, next);
            expect(res.status).toHaveBeenCalledWith(401);
            expect(res.json).toHaveBeenCalledWith({ error: 'Token inválido' });
            expect(next).not.toHaveBeenCalled();
            expect(loggerMock.warn).toHaveBeenCalledWith('Token inválido', expect.objectContaining({
                errorName: expect.any(String),
            }));
        });

        test('retorna 401 com "Token expirado" quando token está expirado e loga expiredAt', () => {
            const auth = loadAuth();
            const { req, res, next } = makeReqResNext();
            const expiredToken = signToken(
                { user_id: 1, role: 'admin' },
                { expiresIn: '-1s' }
            );
            req.headers.authorization = 'Bearer ' + expiredToken;
            auth(req, res, next);
            expect(res.status).toHaveBeenCalledWith(401);
            expect(res.json).toHaveBeenCalledWith({ error: 'Token expirado' });
            expect(next).not.toHaveBeenCalled();
            expect(loggerMock.warn).toHaveBeenCalledWith('Token expirado', expect.objectContaining({
                expiredAt: expect.any(Date),
            }));
        });

        test('retorna 401 quando token tem issuer incorreto', () => {
            const auth = loadAuth();
            const { req, res, next } = makeReqResNext();
            const wrongIssuerToken = jwt.sign(
                { user_id: 1, role: 'admin' },
                JWT_SECRET,
                { algorithm: 'HS256', issuer: 'wrong-issuer', audience: 'rotalog-api', expiresIn: '24h' }
            );
            req.headers.authorization = 'Bearer ' + wrongIssuerToken;
            auth(req, res, next);
            expect(res.status).toHaveBeenCalledWith(401);
            expect(res.json).toHaveBeenCalledWith({ error: 'Token inválido' });
            expect(next).not.toHaveBeenCalled();
        });

        test('retorna 401 quando token tem audience incorreto', () => {
            const auth = loadAuth();
            const { req, res, next } = makeReqResNext();
            const wrongAudToken = jwt.sign(
                { user_id: 1, role: 'admin' },
                JWT_SECRET,
                { algorithm: 'HS256', issuer: 'rotalog-auth', audience: 'wrong-audience', expiresIn: '24h' }
            );
            req.headers.authorization = 'Bearer ' + wrongAudToken;
            auth(req, res, next);
            expect(res.status).toHaveBeenCalledWith(401);
            expect(res.json).toHaveBeenCalledWith({ error: 'Token inválido' });
            expect(next).not.toHaveBeenCalled();
        });

        test('retorna 401 quando token foi assinado com secret diferente', () => {
            const auth = loadAuth();
            const { req, res, next } = makeReqResNext();
            const wrongSecretToken = jwt.sign(
                { user_id: 1, role: 'admin' },
                'another-secret-that-is-very-long-at-least-32!!',
                { algorithm: 'HS256', issuer: 'rotalog-auth', audience: 'rotalog-api', expiresIn: '24h' }
            );
            req.headers.authorization = 'Bearer ' + wrongSecretToken;
            auth(req, res, next);
            expect(res.status).toHaveBeenCalledWith(401);
            expect(res.json).toHaveBeenCalledWith({ error: 'Token inválido' });
            expect(next).not.toHaveBeenCalled();
        });

        test('chama next() e injeta req.user quando token JWT é válido e loga info', () => {
            const auth = loadAuth();
            const { req, res, next } = makeReqResNext();
            const validToken = signToken({ user_id: 42, email: 'user@rotalog.com', role: 'admin' });
            req.headers.authorization = 'Bearer ' + validToken;
            auth(req, res, next);
            expect(next).toHaveBeenCalled();
            expect(req.user).toMatchObject({
                user_id: 42,
                email: 'user@rotalog.com',
                role: 'admin',
                iss: 'rotalog-auth',
                aud: 'rotalog-api',
            });
            expect(res.status).not.toHaveBeenCalled();
            expect(loggerMock.info).toHaveBeenCalledWith('Token válido', expect.objectContaining({
                userId: 42,
                role: 'admin',
            }));
        });

        test('token válido com sub em vez de user_id usa sub como userId no log', () => {
            const auth = loadAuth();
            const { req, res, next } = makeReqResNext();
            const validToken = signToken({ sub: '77', role: 'driver' });
            req.headers.authorization = 'Bearer ' + validToken;
            auth(req, res, next);
            expect(next).toHaveBeenCalled();
            expect(req.user.sub).toBe('77');
            expect(loggerMock.info).toHaveBeenCalledWith('Token válido', expect.objectContaining({
                userId: '77',
                role: 'driver',
            }));
        });

        test('token válido com role cliente também funciona', () => {
            const auth = loadAuth();
            const { req, res, next } = makeReqResNext();
            const validToken = signToken({ user_id: 10, email: 'client@rotalog.com', role: 'cliente' });
            req.headers.authorization = 'Bearer ' + validToken;
            auth(req, res, next);
            expect(next).toHaveBeenCalled();
            expect(req.user.role).toBe('cliente');
        });
    });

    describe('TEST_MODE (desenvolvimento)', () => {
        test('permite acesso com x-test-token válido quando TEST_MODE=true e NODE_ENV=development e loga info', () => {
            process.env.NODE_ENV = 'development';
            process.env.TEST_MODE = 'true';
            process.env.TEST_TOKEN = 'test-secret-token-for-dev';
            const auth = loadAuth();
            const { req, res, next } = makeReqResNext({ 'x-test-token': 'test-secret-token-for-dev' });
            auth(req, res, next);
            expect(next).toHaveBeenCalled();
            expect(req.user).toEqual({ id: 999, name: 'Test User', role: 'admin' });
            expect(res.status).not.toHaveBeenCalled();
            expect(loggerMock.info).toHaveBeenCalledWith('Auth bypass via test token', expect.objectContaining({
                mode: 'test',
            }));
        });

        test('rejeita x-test-token incorreto mesmo com TEST_MODE=true', () => {
            process.env.NODE_ENV = 'development';
            process.env.TEST_MODE = 'true';
            process.env.TEST_TOKEN = 'test-secret-token-for-dev';
            const auth = loadAuth();
            const { req, res, next } = makeReqResNext({ 'x-test-token': 'wrong-token' });
            auth(req, res, next);
            // Cai na validação JWT normal, que vai falhar por não ter authorization header
            expect(res.status).toHaveBeenCalledWith(401);
            expect(next).not.toHaveBeenCalled();
        });

        test('ignora TEST_MODE quando NODE_ENV não é development', () => {
            process.env.NODE_ENV = 'production';
            process.env.TEST_MODE = 'true';
            process.env.TEST_TOKEN = 'test-secret-token-for-dev';
            const auth = loadAuth();
            const { req, res, next } = makeReqResNext({ 'x-test-token': 'test-secret-token-for-dev' });
            auth(req, res, next);
            // TEST_MODE é ignorado em produção
            expect(res.status).toHaveBeenCalledWith(401);
            expect(next).not.toHaveBeenCalled();
        });

        test('ignora TEST_MODE quando TEST_MODE não é true', () => {
            process.env.NODE_ENV = 'development';
            process.env.TEST_MODE = 'false';
            process.env.TEST_TOKEN = 'test-secret-token-for-dev';
            const auth = loadAuth();
            const { req, res, next } = makeReqResNext({ 'x-test-token': 'test-secret-token-for-dev' });
            auth(req, res, next);
            // TEST_MODE=false, ignora o header de teste
            expect(res.status).toHaveBeenCalledWith(401);
            expect(next).not.toHaveBeenCalled();
        });
    });
});
