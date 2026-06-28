/**
 * Testes para src/routes/entregas.js (AS IS)
 *
 * Estratégia: mock de Entrega, Rastreamento, sequelize, authorization e logger.
 * Testa cada endpoint incluindo casos de sucesso, erro e validação.
 */

const express = require('express');
const request = require('supertest');

// Mocks antes dos requires
jest.mock('../utils/logger', () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
}));

// Mock do validation — validar passa direto (tests the route handler, not validation logic)
jest.mock('../middleware/validation', () => ({
    validar: () => (req, res, next) => {
        // Copy body to validated for compatibility
        req.validated = req.body;
        next();
    },
    criarEntregaSchema: {},
    atualizarEntregaSchema: {},
    atribuirEntregaSchema: {},
    atualizarStatusSchema: {},
}));

// Mock do authorization — permitirRoles passa direto, verificarPropriedade passa direto
jest.mock('../middleware/authorization', () => ({
    permitirRoles: () => (req, res, next) => next(),
    verificarPropriedade: (req, res, next) => {
        // Supports both sync and async callbacks
        try {
            const result = next();
            if (result && typeof result.catch === 'function') {
                result.catch(err => {
                    if (!res.headersSent) {
                        res.status(500).json({ error: 'Erro interno do servidor' });
                    }
                });
            }
        } catch (err) {
            if (!res.headersSent) {
                res.status(500).json({ error: 'Erro interno do servidor' });
            }
        }
    },
    VALID_ROLES: ['admin', 'cliente', 'driver'],
}));

// Mock dos modelos
const mockEntregaCreate = jest.fn();
const mockEntregaFindByPk = jest.fn();
const mockEntregaFindAll = jest.fn();
const mockEntregaFindOne = jest.fn();

jest.mock('../models', () => ({
    Entrega: {
        findByPk: (...args) => mockEntregaFindByPk(...args),
        findAll: (...args) => mockEntregaFindAll(...args),
        findAndCountAll: (...args) => mockEntregaFindAll(...args),
        findOne: (...args) => mockEntregaFindOne(...args),
        create: (...args) => mockEntregaCreate(...args),
    },
    Rastreamento: {
        create: jest.fn(),
    },
}));

// Mock axios for external validation (R11)
jest.mock('axios', () => ({
    get: jest.fn().mockResolvedValue({ data: { status: 'DISPONIVEL' } }),
    isAxiosError: jest.fn().mockReturnValue(false),
}));

jest.mock('../config/database', () => {
    const fn = jest.fn((name, col) => ({ fn: name, col }));
    const col = jest.fn((name) => ({ col: name }));
    return {
        sequelize: {
            query: jest.fn(),
            fn,
            col,
            constructor: {
                QueryTypes: { SELECT: 'SELECT' },
            },
        },
    };
});

const logger = require('../utils/logger');
const axios = require('axios');
const { Rastreamento } = require('../models');
const { sequelize } = require('../config/database');
const entregasRoutes = require('../routes/entregas');

function createApp(user) {
    const app = express();
    app.use(express.json());
    // Injeta req.user simulando authMiddleware
    app.use((req, res, next) => {
        req.user = user || { user_id: 1, role: 'admin' };
        next();
    });
    app.use('/api/entregas', entregasRoutes);
    return app;
}

describe('Entregas Routes (AS IS)', () => {
    let app;

    beforeAll(() => {
        app = createApp();
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    // =========================================================
    // GET /api/entregas
    // =========================================================
    describe('GET /api/entregas', () => {
        test('retorna entregas paginadas', async () => {
            mockEntregaFindAll.mockResolvedValue({ rows: [{ id: 1, numero_pedido: 'PED-1', status: 'PENDENTE' }], count: 1 });
            const res = await request(app).get('/api/entregas');
            expect(res.status).toBe(200);
            expect(res.body.data).toHaveLength(1);
            expect(res.body.total).toBe(1);
            expect(res.body.page).toBe(1);
            expect(res.body.totalPages).toBe(1);
        });

        test('aplica filtro por veiculo', async () => {
            mockEntregaFindAll.mockResolvedValue({ rows: [], count: 0 });
            const res = await request(app).get('/api/entregas?veiculo=ABC1234');
            expect(res.status).toBe(200);
        });

        test('aplica filtro por status (converte para uppercase)', async () => {
            mockEntregaFindAll.mockResolvedValue({ rows: [], count: 0 });
            const res = await request(app).get('/api/entregas?status=pendente');
            expect(res.status).toBe(200);
        });

        test('aplica filtro por motorista_id', async () => {
            mockEntregaFindAll.mockResolvedValue({ rows: [], count: 0 });
            const res = await request(app).get('/api/entregas?motorista_id=42');
            expect(res.status).toBe(200);
        });

        test('retorna 500 quando Entrega.findAll falha', async () => {
            mockEntregaFindAll.mockRejectedValue(new Error('DB error'));
            const res = await request(app).get('/api/entregas');
            expect(res.status).toBe(500);
            expect(res.body.error).toBe('Erro interno do servidor');
        });
    });

    // =========================================================
    // GET /api/entregas/stats
    // =========================================================
    describe('GET /api/entregas/stats', () => {
        test('retorna estatísticas agregadas', async () => {
            mockEntregaFindAll.mockResolvedValue([
                { status: 'PENDENTE', total: '5', distancia_media: '10', peso_medio: '2' },
                { status: 'ENTREGUE', total: '3', distancia_media: '20', peso_medio: '3' },
            ]);
            const res = await request(app).get('/api/entregas/stats');
            expect(res.status).toBe(200);
            expect(res.body.total).toBe(8);
            expect(res.body.por_status).toHaveLength(2);
            expect(res.body.gerado_em).toBeDefined();
        });

        test('retorna 500 quando Entrega.findAll falha', async () => {
            mockEntregaFindAll.mockRejectedValue(new Error('DB error'));
            const res = await request(app).get('/api/entregas/stats');
            expect(res.status).toBe(500);
        });
    });

    // =========================================================
    // GET /api/entregas/:id
    // =========================================================
    describe('GET /api/entregas/:id', () => {
        test('retorna entrega por ID', async () => {
            mockEntregaFindByPk.mockResolvedValue({ id: 1, status: 'PENDENTE' });
            const res = await request(app).get('/api/entregas/1');
            expect(res.status).toBe(200);
            expect(res.body.id).toBe(1);
        });

        test('retorna 404 quando entrega não existe', async () => {
            mockEntregaFindByPk.mockResolvedValue(null);
            const res = await request(app).get('/api/entregas/999');
            expect(res.status).toBe(404);
            expect(res.body.error).toBe('Entrega não encontrada');
        });

        test('retorna 500 quando Entrega.findByPk falha', async () => {
            mockEntregaFindByPk.mockRejectedValue(new Error('DB error'));
            const res = await request(app).get('/api/entregas/1');
            expect(res.status).toBe(500);
            expect(res.body.error).toBe('Erro interno do servidor');
        });
    });

    // =========================================================
    // GET /api/entregas/pedido/:numeroPedido
    // =========================================================
    describe('GET /api/entregas/pedido/:numeroPedido', () => {
        test('retorna entrega por número de pedido', async () => {
            mockEntregaFindOne.mockResolvedValue({ id: 1, numero_pedido: 'PED-123' });
            const res = await request(app).get('/api/entregas/pedido/PED-123');
            expect(res.status).toBe(200);
            expect(res.body.numero_pedido).toBe('PED-123');
        });

        test('retorna 404 quando pedido não existe', async () => {
            mockEntregaFindOne.mockResolvedValue(null);
            const res = await request(app).get('/api/entregas/pedido/PED-999');
            expect(res.status).toBe(404);
            expect(res.body.error).toBe('Pedido não encontrado');
        });

        test('retorna 500 quando Entrega.findOne falha', async () => {
            mockEntregaFindOne.mockRejectedValue(new Error('DB error'));
            const res = await request(app).get('/api/entregas/pedido/PED-1');
            expect(res.status).toBe(500);
            expect(res.body.error).toBe('Erro interno do servidor');
        });
    });

    // =========================================================
    // POST /api/entregas
    // =========================================================
    describe('POST /api/entregas', () => {
        const baseBody = {
            origem_endereco: 'Rua A, 1',
            destino_endereco: 'Rua B, 2',
        };

        test('cria entrega com sucesso', async () => {
            const entrega = { id: 1, numero_pedido: 'PED-123', status: 'PENDENTE' };
            mockEntregaCreate.mockResolvedValue(entrega);
            Rastreamento.create.mockResolvedValue({});

            const res = await request(app)
                .post('/api/entregas')
                .send(baseBody);

            expect(res.status).toBe(201);
            expect(res.body.id).toBe(1);
            expect(Rastreamento.create).toHaveBeenCalledWith(
                expect.objectContaining({ evento: 'PEDIDO_CRIADO' })
            );
        });

        test('calcula distancia e tempo com coordenadas', async () => {
            mockEntregaCreate.mockResolvedValue({ id: 2, distancia_km: 500 });
            Rastreamento.create.mockResolvedValue({});

            const res = await request(app)
                .post('/api/entregas')
                .send({
                    ...baseBody,
                    origem_lat: -23.5,
                    origem_lng: -46.6,
                    destino_lat: -22.9,
                    destino_lng: -43.2,
                });

            expect(res.status).toBe(201);
            const createArgs = mockEntregaCreate.mock.calls[0][0];
            expect(createArgs.distancia_km).toBeDefined();
            expect(createArgs.tempo_estimado_minutos).toBeDefined();
        });

        test('não calcula distância sem todas as coordenadas', async () => {
            mockEntregaCreate.mockResolvedValue({ id: 3 });
            Rastreamento.create.mockResolvedValue({});

            await request(app)
                .post('/api/entregas')
                .send({
                    ...baseBody,
                    origem_lat: -23.5,
                    // sem origem_lng
                });

            const createArgs = mockEntregaCreate.mock.calls[0][0];
            expect(createArgs.distancia_km).toBeNull();
            expect(createArgs.tempo_estimado_minutos).toBeNull();
        });

        test('define cliente_id a partir de req.user.sub quando user_id ausente', async () => {
            mockEntregaCreate.mockResolvedValue({ id: 5 });
            Rastreamento.create.mockResolvedValue({});

            const userApp = createApp({ sub: 'sub-99', role: 'cliente' });
            await request(userApp)
                .post('/api/entregas')
                .send(baseBody);

            const createArgs = mockEntregaCreate.mock.calls[0][0];
            expect(createArgs.cliente_id).toBe('sub-99');
        });

        test('define cliente_id null quando req.user não existe', async () => {
            mockEntregaCreate.mockResolvedValue({ id: 6 });
            Rastreamento.create.mockResolvedValue({});

            // App sem injeção de user
            const noUserApp = express();
            noUserApp.use(express.json());
            // Não injeta req.user — simulando auth não configurado
            noUserApp.use('/api/entregas', entregasRoutes);

            await request(noUserApp)
                .post('/api/entregas')
                .send(baseBody);

            // Encontra a chamada do create deste teste (última)
            const lastCallIdx = mockEntregaCreate.mock.calls.length - 1;
            const createArgs = mockEntregaCreate.mock.calls[lastCallIdx][0];
            expect(createArgs.cliente_id).toBeNull();
        });

        test('define cliente_id null quando user_id e sub são ausentes', async () => {
            mockEntregaCreate.mockResolvedValue({ id: 7 });
            Rastreamento.create.mockResolvedValue({});

            const userApp = createApp({ role: 'cliente' }); // sem user_id e sem sub
            await request(userApp)
                .post('/api/entregas')
                .send(baseBody);

            const createArgs = mockEntregaCreate.mock.calls[0][0];
            expect(createArgs.cliente_id).toBeNull();
        });

        test('loga criação de entrega', async () => {
            mockEntregaCreate.mockResolvedValue({ id: 8, numero_pedido: 'PED-123' });
            Rastreamento.create.mockResolvedValue({});

            await request(app).post('/api/entregas').send(baseBody);

            expect(logger.info).toHaveBeenCalledWith('Entrega criada', expect.objectContaining({
                numeroPedido: expect.any(String),
            }));
        });

        test('define cliente_id a partir do usuário autenticado', async () => {
            mockEntregaCreate.mockResolvedValue({ id: 4 });
            Rastreamento.create.mockResolvedValue({});

            const userApp = createApp({ user_id: 42, role: 'cliente' });
            await request(userApp)
                .post('/api/entregas')
                .send(baseBody);

            const createArgs = mockEntregaCreate.mock.calls[0][0];
            expect(createArgs.cliente_id).toBe(42);
        });

        test('retorna 500 quando Entrega.create falha', async () => {
            mockEntregaCreate.mockRejectedValue(new Error('DB error'));

            const res = await request(app)
                .post('/api/entregas')
                .send(baseBody);

            expect(res.status).toBe(500);
            expect(res.body.error).toBe('Erro interno do servidor');
        });
    });

    // =========================================================
    // PUT /api/entregas/:id
    // =========================================================
    describe('PUT /api/entregas/:id', () => {
        test('atualiza entrega com sucesso', async () => {
            const entrega = {
                id: 1,
                origem_endereco: 'old',
                destino_endereco: 'old',
                peso_kg: 10,
                observacoes: null,
                data_atualizacao: null,
                save: jest.fn().mockResolvedValue(this),
            };
            mockEntregaFindByPk.mockResolvedValue(entrega);

            const res = await request(app)
                .put('/api/entregas/1')
                .send({ origem_endereco: 'new', destino_endereco: 'new2' });

            expect(res.status).toBe(200);
            expect(entrega.origem_endereco).toBe('new');
            expect(entrega.destino_endereco).toBe('new2');
            expect(entrega.save).toHaveBeenCalled();
        });

        test('atualiza peso_kg e observacoes', async () => {
            const entrega = {
                peso_kg: null,
                observacoes: null,
                data_atualizacao: null,
                save: jest.fn().mockResolvedValue(this),
            };
            mockEntregaFindByPk.mockResolvedValue(entrega);

            const res = await request(app)
                .put('/api/entregas/1')
                .send({ peso_kg: 15, observacoes: 'fragil' });

            expect(res.status).toBe(200);
            expect(entrega.peso_kg).toBe(15);
            expect(entrega.observacoes).toBe('fragil');
        });

        test('retorna 404 quando entrega não existe', async () => {
            mockEntregaFindByPk.mockResolvedValue(null);
            const res = await request(app).put('/api/entregas/999').send({});
            expect(res.status).toBe(404);
            expect(res.body.error).toBe('Entrega não encontrada');
        });

        test('retorna 500 quando save falha', async () => {
            const entrega = {
                data_atualizacao: null,
                save: jest.fn().mockRejectedValue(new Error('DB error')),
            };
            mockEntregaFindByPk.mockResolvedValue(entrega);

            const res = await request(app).put('/api/entregas/1').send({});
            expect(res.status).toBe(500);
        });
    });

    // =========================================================
    // PATCH /api/entregas/:id/status
    // =========================================================
    describe('PATCH /api/entregas/:id/status', () => {
        test('atualiza status com sucesso', async () => {
            const entrega = {
                id: 1,
                status: 'PENDENTE',
                numero_pedido: 'PED-1',
                data_atualizacao: null,
                save: jest.fn().mockResolvedValue(this),
            };
            mockEntregaFindByPk.mockResolvedValue(entrega);
            Rastreamento.create.mockResolvedValue({});

            const res = await request(app)
                .patch('/api/entregas/1/status')
                .send({ status: 'ATRIBUIDA' });

            expect(res.status).toBe(200);
            expect(entrega.status).toBe('ATRIBUIDA');
            expect(entrega.save).toHaveBeenCalled();
            expect(Rastreamento.create).toHaveBeenCalledWith(
                expect.objectContaining({ evento: 'STATUS_ALTERADO' })
            );
        });

        test('define data_coleta quando status é EM_TRANSITO', async () => {
            const entrega = {
                status: 'ATRIBUIDA',
                numero_pedido: 'PED-1',
                data_atualizacao: null,
                save: jest.fn().mockResolvedValue(this),
            };
            mockEntregaFindByPk.mockResolvedValue(entrega);
            Rastreamento.create.mockResolvedValue({});

            await request(app)
                .patch('/api/entregas/1/status')
                .send({ status: 'EM_TRANSITO' });

            expect(entrega.data_coleta).toBeDefined();
        });

        test('define data_entrega quando status é ENTREGUE', async () => {
            const entrega = {
                status: 'EM_TRANSITO',
                numero_pedido: 'PED-1',
                data_atualizacao: null,
                save: jest.fn().mockResolvedValue(this),
            };
            mockEntregaFindByPk.mockResolvedValue(entrega);
            Rastreamento.create.mockResolvedValue({});

            await request(app)
                .patch('/api/entregas/1/status')
                .send({ status: 'ENTREGUE' });

            expect(entrega.data_entrega).toBeDefined();
        });

        test('retorna 404 quando entrega não existe', async () => {
            mockEntregaFindByPk.mockResolvedValue(null);
            const res = await request(app)
                .patch('/api/entregas/999/status')
                .send({ status: 'ENTREGUE' });
            expect(res.status).toBe(404);
        });

        test('retorna 400 quando status é inválido', async () => {
            const entrega = { status: 'PENDENTE', save: jest.fn() };
            mockEntregaFindByPk.mockResolvedValue(entrega);

            const res = await request(app)
                .patch('/api/entregas/1/status')
                .send({ status: 'INVALIDO' });

            expect(res.status).toBe(400);
            expect(res.body.error).toBe('Status inválido');
        });

        test('retorna 409 quando transição de estado é inválida', async () => {
            const entrega = {
                status: 'ENTREGUE',
                numero_pedido: 'PED-1',
                save: jest.fn(),
            };
            mockEntregaFindByPk.mockResolvedValue(entrega);

            const res = await request(app)
                .patch('/api/entregas/1/status')
                .send({ status: 'PENDENTE' });

            expect(res.status).toBe(409);
            expect(res.body.error).toBe('Transição de estado inválida');
            expect(res.body.de).toBe('ENTREGUE');
            expect(res.body.para).toBe('PENDENTE');
            expect(res.body.transicoesPermitidas).toEqual([]);
        });

        test('retorna 500 quando Entrega.findByPk falha no status', async () => {
            mockEntregaFindByPk.mockRejectedValue(new Error('DB error'));

            const res = await request(app)
                .patch('/api/entregas/1/status')
                .send({ status: 'CANCELADA' });

            expect(res.status).toBe(500);
        });

        test('retorna 500 quando save falha', async () => {
            const entrega = {
                status: 'PENDENTE',
                numero_pedido: 'PED-1',
                data_atualizacao: null,
                save: jest.fn().mockRejectedValue(new Error('DB error')),
            };
            mockEntregaFindByPk.mockResolvedValue(entrega);

            const res = await request(app)
                .patch('/api/entregas/1/status')
                .send({ status: 'CANCELADA' });

            expect(res.status).toBe(500);
        });
    });

    // =========================================================
    // PATCH /api/entregas/:id/atribuir
    // =========================================================
    describe('PATCH /api/entregas/:id/atribuir', () => {
        test('atribui veículo e motorista com sucesso', async () => {
            const entrega = {
                id: 1,
                numero_pedido: 'PED-1',
                data_atualizacao: null,
                save: jest.fn().mockResolvedValue(this),
            };
            mockEntregaFindByPk.mockResolvedValue(entrega);
            Rastreamento.create.mockResolvedValue({});

            const res = await request(app)
                .patch('/api/entregas/1/atribuir')
                .send({ veiculo_placa: 'ABC1234', motorista_id: 10, motorista_nome: 'João', veiculo_modelo: 'Fusca' });

            expect(res.status).toBe(200);
            expect(entrega.veiculo_placa).toBe('ABC1234');
            expect(entrega.motorista_id).toBe(10);
            expect(entrega.motorista_nome).toBe('João');
            expect(entrega.veiculo_modelo).toBe('Fusca');
            expect(entrega.status).toBe('ATRIBUIDA');
            expect(Rastreamento.create).toHaveBeenCalledWith(
                expect.objectContaining({ evento: 'ENTREGA_ATRIBUIDA' })
            );
        });

        test('retorna 409 quando veículo não está disponível (validação externa)', async () => {
            const entrega = {
                id: 1, numero_pedido: 'PED-1', data_atualizacao: null,
                save: jest.fn(),
            };
            mockEntregaFindByPk.mockResolvedValue(entrega);
            // Mock axios para veículo indisponível
            axios.get.mockImplementation((url) => {
                if (url.includes('/veiculos/')) {
                    return Promise.resolve({ data: { status: 'EM_USO' } });
                }
                return Promise.resolve({ data: { status: 'DISPONIVEL' } });
            });

            const res = await request(app)
                .patch('/api/entregas/1/atribuir')
                .send({ veiculo_placa: 'ABC1D23', motorista_id: 10 });

            expect(res.status).toBe(409);
            expect(res.body.error).toContain('não está disponível');
        });

        test('retorna 502 quando api-frotas está fora do ar', async () => {
            const entrega = {
                id: 1, numero_pedido: 'PED-1', data_atualizacao: null,
                save: jest.fn(),
            };
            mockEntregaFindByPk.mockResolvedValue(entrega);
            // Mock axios para falha de rede
            axios.get.mockRejectedValue(new Error('Network Error'));
            axios.isAxiosError.mockReturnValue(true);

            const res = await request(app)
                .patch('/api/entregas/1/atribuir')
                .send({ veiculo_placa: 'ABC1D23', motorista_id: 10 });

            expect(res.status).toBe(502);
            expect(res.body.error).toContain('Falha ao validar recursos');
        });

        test('atribui sem motorista_nome e veiculo_modelo (opcionais)', async () => {
            const entrega = {
                id: 1,
                numero_pedido: 'PED-1',
                data_atualizacao: null,
                save: jest.fn().mockResolvedValue(this),
            };
            mockEntregaFindByPk.mockResolvedValue(entrega);
            Rastreamento.create.mockResolvedValue({});
            // Restaurar axios mock para sucesso
            axios.get.mockResolvedValue({ data: { status: 'DISPONIVEL' } });
            axios.isAxiosError.mockReturnValue(false);

            const res = await request(app)
                .patch('/api/entregas/1/atribuir')
                .send({ veiculo_placa: 'ABC1234', motorista_id: 10 });

            expect(res.status).toBe(200);
            expect(entrega.motorista_nome).toBeNull();
            expect(entrega.veiculo_modelo).toBeNull();
        });

        test('retorna 404 quando entrega não existe', async () => {
            mockEntregaFindByPk.mockResolvedValue(null);
            const res = await request(app)
                .patch('/api/entregas/999/atribuir')
                .send({ veiculo_placa: 'ABC1234', motorista_id: 10 });
            expect(res.status).toBe(404);
        });

        test('retorna 500 quando save falha', async () => {
            const entrega = {
                id: 1,
                numero_pedido: 'PED-1',
                data_atualizacao: null,
                save: jest.fn().mockRejectedValue(new Error('DB error')),
            };
            mockEntregaFindByPk.mockResolvedValue(entrega);
            // Restaurar axios mock para sucesso
            axios.get.mockResolvedValue({ data: { status: 'DISPONIVEL' } });
            axios.isAxiosError.mockReturnValue(false);

            const res = await request(app)
                .patch('/api/entregas/1/atribuir')
                .send({ veiculo_placa: 'ABC1234', motorista_id: 10 });

            expect(res.status).toBe(500);
        });
    });

    // =========================================================
    // DELETE /api/entregas/:id
    // =========================================================
    describe('DELETE /api/entregas/:id', () => {
        test('cancela entrega com sucesso', async () => {
            const entrega = {
                id: 1,
                status: 'PENDENTE',
                data_atualizacao: null,
                save: jest.fn().mockResolvedValue(this),
            };
            mockEntregaFindByPk.mockResolvedValue(entrega);
            Rastreamento.create.mockResolvedValue({});

            const res = await request(app).delete('/api/entregas/1');

            expect(res.status).toBe(200);
            expect(res.body.message).toBe('Entrega cancelada');
            expect(entrega.status).toBe('CANCELADA');
            expect(entrega.save).toHaveBeenCalled();
            expect(Rastreamento.create).toHaveBeenCalledWith(
                expect.objectContaining({ evento: 'ENTREGA_CANCELADA' })
            );
        });

        test('retorna 409 quando tenta cancelar entrega já ENTREGUE', async () => {
            const entrega = {
                id: 1,
                status: 'ENTREGUE',
                data_atualizacao: null,
                save: jest.fn(),
            };
            mockEntregaFindByPk.mockResolvedValue(entrega);

            const res = await request(app).delete('/api/entregas/1');
            expect(res.status).toBe(409);
            expect(res.body.error).toBe('Entregas finalizadas não podem ser canceladas');
            expect(entrega.save).not.toHaveBeenCalled();
        });

        test('retorna 404 quando entrega não existe', async () => {
            mockEntregaFindByPk.mockResolvedValue(null);
            const res = await request(app).delete('/api/entregas/999');
            expect(res.status).toBe(404);
            expect(res.body.error).toBe('Entrega não encontrada');
        });

        test('retorna 500 quando Entrega.findByPk falha no delete', async () => {
            mockEntregaFindByPk.mockRejectedValue(new Error('DB error'));
            const res = await request(app).delete('/api/entregas/1');
            expect(res.status).toBe(500);
        });

        test('retorna 500 quando save falha', async () => {
            const entrega = {
                status: 'PENDENTE',
                data_atualizacao: null,
                save: jest.fn().mockRejectedValue(new Error('DB error')),
            };
            mockEntregaFindByPk.mockResolvedValue(entrega);

            const res = await request(app).delete('/api/entregas/1');
            expect(res.status).toBe(500);
        });
    });
});
