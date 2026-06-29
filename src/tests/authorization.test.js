/**
 * Testes do Middleware de Autorização (RBAC)
 * Cobre permitirRoles e verificarPropriedade.
 */

// Mock do logger
jest.mock('../utils/logger', () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
}));

const logger = require('../utils/logger');
const { permitirRoles, verificarPropriedade, VALID_ROLES } = require('../middleware/authorization');

function makeReqResNext(user, entrega) {
    const req = {
        user: user || null,
        entrega: entrega || null,
        path: '/test',
        method: 'GET',
    };
    const res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn(),
    };
    const next = jest.fn();
    return { req, res, next };
}

describe('authorization middleware', () => {
    afterEach(() => {
        jest.clearAllMocks();
    });

    describe('permitirRoles', () => {
        test('lança erro para role inválido na configuração', () => {
            expect(() => permitirRoles('admin', 'hacker')).toThrow('Role inválido: "hacker"');
        });

        test('permite acesso quando role do usuário está na lista', () => {
            const middleware = permitirRoles('admin', 'cliente');
            const { req, res, next } = makeReqResNext({ user_id: 1, role: 'admin' });
            middleware(req, res, next);
            expect(next).toHaveBeenCalled();
            expect(res.status).not.toHaveBeenCalled();
        });

        test('permite acesso para role cliente', () => {
            const middleware = permitirRoles('admin', 'cliente');
            const { req, res, next } = makeReqResNext({ user_id: 2, role: 'cliente' });
            middleware(req, res, next);
            expect(next).toHaveBeenCalled();
        });

        test('permite acesso para role driver', () => {
            const middleware = permitirRoles('admin', 'driver');
            const { req, res, next } = makeReqResNext({ user_id: 3, role: 'driver' });
            middleware(req, res, next);
            expect(next).toHaveBeenCalled();
        });

        test('retorna 403 quando role do usuário não está na lista', () => {
            const middleware = permitirRoles('admin');
            const { req, res, next } = makeReqResNext({ user_id: 1, role: 'cliente' });
            middleware(req, res, next);
            expect(res.status).toHaveBeenCalledWith(403);
            expect(res.json).toHaveBeenCalledWith({ error: 'Acesso negado' });
            expect(next).not.toHaveBeenCalled();
        });

        test('retorna 401 quando req.user não existe (sem auth)', () => {
            const middleware = permitirRoles('admin');
            const { req, res, next } = makeReqResNext(null);
            middleware(req, res, next);
            expect(res.status).toHaveBeenCalledWith(401);
            expect(res.json).toHaveBeenCalledWith({ error: 'Autenticação necessária' });
            expect(next).not.toHaveBeenCalled();
        });

        test('retorna 403 quando usuário não tem role definido', () => {
            const middleware = permitirRoles('admin');
            const { req, res, next } = makeReqResNext({ user_id: 1 });
            middleware(req, res, next);
            expect(res.status).toHaveBeenCalledWith(403);
        });

        test('loga autorização concedida', () => {
            const middleware = permitirRoles('admin');
            const { req, res, next } = makeReqResNext({ user_id: 1, role: 'admin' });
            middleware(req, res, next);
            expect(logger.info).toHaveBeenCalledWith('Autorização concedida', expect.objectContaining({
                userRole: 'admin',
            }));
        });

        test('loga warning quando acesso negado', () => {
            const middleware = permitirRoles('admin');
            const { req, res, next } = makeReqResNext({ user_id: 1, role: 'cliente' });
            middleware(req, res, next);
            expect(logger.warn).toHaveBeenCalledWith('Acesso negado — role não permitido', expect.objectContaining({
                userRole: 'cliente',
                allowedRoles: ['admin'],
            }));
        });

        test('usa req.user.sub como fallback no log quando user_id não existe (acesso negado)', () => {
            const middleware = permitirRoles('admin');
            const { req, res, next } = makeReqResNext({ sub: '99', role: 'cliente' });
            middleware(req, res, next);
            expect(res.status).toHaveBeenCalledWith(403);
            expect(logger.warn).toHaveBeenCalledWith('Acesso negado — role não permitido', expect.objectContaining({
                userId: '99',
            }));
        });

        test('usa req.user.sub como fallback no log quando user_id não existe (acesso concedido)', () => {
            const middleware = permitirRoles('admin', 'cliente');
            const { req, res, next } = makeReqResNext({ sub: '99', role: 'cliente' });
            middleware(req, res, next);
            expect(next).toHaveBeenCalled();
            expect(logger.info).toHaveBeenCalledWith('Autorização concedida', expect.objectContaining({
                userId: '99',
            }));
        });

        test('aceita array de roles como argumento', () => {
            const middleware = permitirRoles(['admin', 'driver']);
            const { req, res, next } = makeReqResNext({ user_id: 1, role: 'driver' });
            middleware(req, res, next);
            expect(next).toHaveBeenCalled();
        });
    });

    describe('verificarPropriedade', () => {
        test('admin sempre tem acesso', () => {
            const { req, res, next } = makeReqResNext(
                { user_id: 1, role: 'admin' },
                { id: 100, cliente_id: 999, motorista_id: 888 }
            );
            verificarPropriedade(req, res, next);
            expect(next).toHaveBeenCalled();
            expect(res.status).not.toHaveBeenCalled();
        });

        test('cliente acessa sua própria entrega', () => {
            const { req, res, next } = makeReqResNext(
                { user_id: 42, role: 'cliente' },
                { id: 100, cliente_id: 42, motorista_id: null }
            );
            verificarPropriedade(req, res, next);
            expect(next).toHaveBeenCalled();
        });

        test('cliente é negado para entrega de outro cliente', () => {
            const { req, res, next } = makeReqResNext(
                { user_id: 42, role: 'cliente' },
                { id: 100, cliente_id: 99, motorista_id: null }
            );
            verificarPropriedade(req, res, next);
            expect(res.status).toHaveBeenCalledWith(403);
            expect(res.json).toHaveBeenCalledWith({ error: 'Acesso negado' });
            expect(next).not.toHaveBeenCalled();
        });

        test('driver acessa entrega atribuída a ele', () => {
            const { req, res, next } = makeReqResNext(
                { user_id: 10, role: 'driver' },
                { id: 100, cliente_id: 42, motorista_id: 10 }
            );
            verificarPropriedade(req, res, next);
            expect(next).toHaveBeenCalled();
        });

        test('driver é negado para entrega de outro motorista', () => {
            const { req, res, next } = makeReqResNext(
                { user_id: 10, role: 'driver' },
                { id: 100, cliente_id: 42, motorista_id: 99 }
            );
            verificarPropriedade(req, res, next);
            expect(res.status).toHaveBeenCalledWith(403);
            expect(res.json).toHaveBeenCalledWith({ error: 'Acesso negado' });
            expect(next).not.toHaveBeenCalled();
        });

        test('retorna 401 quando req.user não existe', () => {
            const { req, res, next } = makeReqResNext(null, { id: 100 });
            verificarPropriedade(req, res, next);
            expect(res.status).toHaveBeenCalledWith(401);
        });

        test('retorna 500 quando req.entrega não existe', () => {
            const { req, res, next } = makeReqResNext({ user_id: 1, role: 'admin' }, null);
            verificarPropriedade(req, res, next);
            expect(res.status).toHaveBeenCalledWith(500);
            expect(logger.error).toHaveBeenCalledWith(
                'verificarPropriedade chamado sem req.entrega definido',
                expect.any(Object)
            );
        });

        test('retorna 403 para role desconhecido', () => {
            const { req, res, next } = makeReqResNext(
                { user_id: 1, role: 'guest' },
                { id: 100, cliente_id: 1, motorista_id: null }
            );
            verificarPropriedade(req, res, next);
            expect(res.status).toHaveBeenCalledWith(403);
        });

        test('loga warning quando cliente acessa entrega de outro', () => {
            const { req, res, next } = makeReqResNext(
                { user_id: 42, role: 'cliente' },
                { id: 100, cliente_id: 99, motorista_id: null }
            );
            verificarPropriedade(req, res, next);
            expect(logger.warn).toHaveBeenCalledWith(
                'Cliente tentando acessar entrega de outro cliente',
                expect.objectContaining({ userId: 42 })
            );
        });

        test('loga warning quando driver acessa entrega de outro', () => {
            const { req, res, next } = makeReqResNext(
                { user_id: 10, role: 'driver' },
                { id: 100, cliente_id: 42, motorista_id: 99 }
            );
            verificarPropriedade(req, res, next);
            expect(logger.warn).toHaveBeenCalledWith(
                'Driver tentando acessar entrega de outro motorista',
                expect.objectContaining({ userId: 10 })
            );
        });

        test('cliente com entrega sem cliente_id passa (recurso sem dono definido)', () => {
            const { req, res, next } = makeReqResNext(
                { user_id: 42, role: 'cliente' },
                { id: 100, cliente_id: null, motorista_id: null }
            );
            verificarPropriedade(req, res, next);
            expect(next).toHaveBeenCalled();
        });

        test('driver com entrega sem motorista_id passa (recurso não atribuído)', () => {
            const { req, res, next } = makeReqResNext(
                { user_id: 10, role: 'driver' },
                { id: 100, cliente_id: 42, motorista_id: null }
            );
            verificarPropriedade(req, res, next);
            expect(next).toHaveBeenCalled();
        });

        test('compara IDs como string (evita TypeError com tipos diferentes)', () => {
            const { req, res, next } = makeReqResNext(
                { user_id: '42', role: 'cliente' },
                { id: 100, cliente_id: 42, motorista_id: null }
            );
            verificarPropriedade(req, res, next);
            expect(next).toHaveBeenCalled();
        });

        test('usa req.user.sub quando user_id não existe', () => {
            const { req, res, next } = makeReqResNext(
                { sub: '42', role: 'cliente' },
                { id: 100, cliente_id: 42, motorista_id: null }
            );
            verificarPropriedade(req, res, next);
            expect(next).toHaveBeenCalled();
        });
    });

    describe('VALID_ROLES', () => {
        test('contém admin, cliente e driver', () => {
            expect(VALID_ROLES).toEqual(['admin', 'cliente', 'driver']);
        });
    });
});
