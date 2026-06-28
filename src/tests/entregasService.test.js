/**
 * Testes do EntregasService
 * ADR-0002 R6
 */

jest.mock('../utils/logger', () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
}));

jest.mock('axios');

const axios = require('axios');
const { EntregasService, AppError } = require('../services/entregasService');
const logger = require('../utils/logger');

const mockEntrega = {
    findByPk: jest.fn(),
    findAll: jest.fn(),
    findAndCountAll: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(),
};
const mockRastreamento = {
    create: jest.fn(),
};

const service = new EntregasService(mockEntrega, mockRastreamento);

afterEach(() => {
    jest.clearAllMocks();
});

describe('EntregasService', () => {
    describe('listarEntregas', () => {
        test('retorna entregas paginadas', async () => {
            mockEntrega.findAndCountAll.mockResolvedValue({ rows: [{ id: 1 }], count: 15 });
            const result = await service.listarEntregas({ status: 'PENDENTE' }, 2, 10, 5);
            expect(result.data).toHaveLength(1);
            expect(result.total).toBe(15);
            expect(result.page).toBe(2);
            expect(result.limit).toBe(10);
            expect(result.totalPages).toBe(2);
            const callArgs = mockEntrega.findAndCountAll.mock.calls[0][0];
            expect(callArgs.where.status).toBe('PENDENTE');
            expect(callArgs.limit).toBe(10);
            expect(callArgs.offset).toBe(10); // (page-1) * limit
            expect(callArgs.include[0].limit).toBe(5);
        });
    });

    describe('buscarEstatisticas', () => {
        test('retorna estatísticas agregadas', async () => {
            mockEntrega.findAll.mockResolvedValue([
                { status: 'PENDENTE', total: '5', distancia_media: '10', peso_medio: '2' },
            ]);
            const mockSequelize = {
                fn: jest.fn((n, c) => ({ fn: n, col: c })),
                col: jest.fn((n) => ({ col: n })),
            };
            const result = await service.buscarEstatisticas(mockSequelize);
            expect(result.total).toBe(5);
            expect(result.por_status).toHaveLength(1);
            expect(result.gerado_em).toBeDefined();
        });
    });

    describe('buscarPorId', () => {
        test('retorna entrega encontrada', async () => {
            mockEntrega.findByPk.mockResolvedValue({ id: 1, status: 'PENDENTE' });
            const result = await service.buscarPorId(1);
            expect(result.id).toBe(1);
        });

        test('lança NOT_FOUND quando não existe', async () => {
            mockEntrega.findByPk.mockResolvedValue(null);
            await expect(service.buscarPorId(999)).rejects.toThrow('Entrega não encontrada');
            await expect(service.buscarPorId(999)).rejects.toMatchObject({ code: 'NOT_FOUND' });
        });
    });

    describe('buscarPorNumeroPedido', () => {
        test('retorna entrega pelo número', async () => {
            mockEntrega.findOne.mockResolvedValue({ id: 1, numero_pedido: 'PED-123' });
            const result = await service.buscarPorNumeroPedido('PED-123');
            expect(result.numero_pedido).toBe('PED-123');
        });

        test('lança NOT_FOUND quando não existe', async () => {
            mockEntrega.findOne.mockResolvedValue(null);
            await expect(service.buscarPorNumeroPedido('PED-999')).rejects.toMatchObject({ code: 'NOT_FOUND' });
        });
    });

    describe('criarEntrega', () => {
        const dados = { origem_endereco: 'A', destino_endereco: 'B' };

        test('cria entrega com sucesso', async () => {
            mockEntrega.create.mockResolvedValue({ id: 1 });
            mockRastreamento.create.mockResolvedValue({});
            const result = await service.criarEntrega(dados, { user_id: 42, role: 'admin' });
            expect(result.id).toBe(1);
            expect(mockEntrega.create).toHaveBeenCalledWith(
                expect.objectContaining({ cliente_id: 42, status: 'PENDENTE' })
            );
            expect(mockRastreamento.create).toHaveBeenCalledWith(
                expect.objectContaining({ evento: 'PEDIDO_CRIADO' })
            );
        });

        test('calcula distância com coordenadas', async () => {
            mockEntrega.create.mockResolvedValue({ id: 2 });
            mockRastreamento.create.mockResolvedValue({});
            await service.criarEntrega({
                ...dados,
                origem_lat: -23.5, origem_lng: -46.6,
                destino_lat: -22.9, destino_lng: -43.2,
            }, { user_id: 1 });
            const createArgs = mockEntrega.create.mock.calls[0][0];
            expect(createArgs.distancia_km).toBeDefined();
            expect(createArgs.tempo_estimado_minutos).toBeDefined();
        });

        test('usa sub quando user_id ausente', async () => {
            mockEntrega.create.mockResolvedValue({ id: 3 });
            mockRastreamento.create.mockResolvedValue({});
            await service.criarEntrega(dados, { sub: 'sub-99', role: 'cliente' });
            const createArgs = mockEntrega.create.mock.calls[0][0];
            expect(createArgs.cliente_id).toBe('sub-99');
        });

        test('cliente_id null sem usuário', async () => {
            mockEntrega.create.mockResolvedValue({ id: 4 });
            mockRastreamento.create.mockResolvedValue({});
            await service.criarEntrega(dados, null);
            const createArgs = mockEntrega.create.mock.calls[0][0];
            expect(createArgs.cliente_id).toBeNull();
        });
    });

    describe('atualizarEntrega', () => {
        test('atualiza campos e salva', async () => {
            const entrega = {
                origem_endereco: 'old',
                data_atualizacao: null,
                save: jest.fn().mockResolvedValue(this),
            };
            mockEntrega.findByPk.mockResolvedValue(entrega);
            const result = await service.atualizarEntrega(1, { origem_endereco: 'new' });
            expect(entrega.origem_endereco).toBe('new');
            expect(entrega.save).toHaveBeenCalled();
        });

        test('lança NOT_FOUND quando não existe', async () => {
            mockEntrega.findByPk.mockResolvedValue(null);
            await expect(service.atualizarEntrega(999, {})).rejects.toMatchObject({ code: 'NOT_FOUND' });
        });
    });

    describe('atualizarStatus', () => {
        test('atualiza status com sucesso', async () => {
            const entrega = {
                status: 'PENDENTE', numero_pedido: 'PED-1',
                data_atualizacao: null, save: jest.fn().mockResolvedValue(this),
            };
            mockEntrega.findByPk.mockResolvedValue(entrega);
            mockRastreamento.create.mockResolvedValue({});
            const result = await service.atualizarStatus(1, 'ATRIBUIDA');
            expect(entrega.status).toBe('ATRIBUIDA');
            expect(mockRastreamento.create).toHaveBeenCalled();
        });

        test('define data_coleta em EM_TRANSITO', async () => {
            const entrega = {
                status: 'ATRIBUIDA', numero_pedido: 'PED-1',
                data_atualizacao: null, save: jest.fn().mockResolvedValue(this),
            };
            mockEntrega.findByPk.mockResolvedValue(entrega);
            mockRastreamento.create.mockResolvedValue({});
            await service.atualizarStatus(1, 'EM_TRANSITO');
            expect(entrega.data_coleta).toBeDefined();
        });

        test('define data_entrega em ENTREGUE', async () => {
            const entrega = {
                status: 'EM_TRANSITO', numero_pedido: 'PED-1',
                data_atualizacao: null, save: jest.fn().mockResolvedValue(this),
            };
            mockEntrega.findByPk.mockResolvedValue(entrega);
            mockRastreamento.create.mockResolvedValue({});
            await service.atualizarStatus(1, 'ENTREGUE');
            expect(entrega.data_entrega).toBeDefined();
        });

        test('lança NOT_FOUND', async () => {
            mockEntrega.findByPk.mockResolvedValue(null);
            await expect(service.atualizarStatus(999, 'ENTREGUE')).rejects.toMatchObject({ code: 'NOT_FOUND' });
        });

        test('lança INVALID_STATUS para status desconhecido', async () => {
            mockEntrega.findByPk.mockResolvedValue({ status: 'PENDENTE' });
            await expect(service.atualizarStatus(1, 'INVALIDO')).rejects.toMatchObject({ code: 'INVALID_STATUS' });
        });

        test('lança INVALID_TRANSITION para transição inválida', async () => {
            mockEntrega.findByPk.mockResolvedValue({ status: 'ENTREGUE' });
            try {
                await service.atualizarStatus(1, 'PENDENTE');
                fail('should have thrown');
            } catch (error) {
                expect(error.code).toBe('INVALID_TRANSITION');
                expect(error.de).toBe('ENTREGUE');
                expect(error.para).toBe('PENDENTE');
                expect(error.transicoesPermitidas).toEqual([]);
            }
        });
    });

    describe('atribuirEntrega', () => {
        test('atribui veículo e motorista após validação externa', async () => {
            const entrega = {
                numero_pedido: 'PED-1', data_atualizacao: null,
                save: jest.fn().mockResolvedValue(this),
            };
            mockEntrega.findByPk.mockResolvedValue(entrega);
            mockRastreamento.create.mockResolvedValue({});
            // Mock validação externa — ambos disponíveis
            axios.get.mockImplementation((url) => {
                if (url.includes('/veiculos/')) {
                    return Promise.resolve({ data: { status: 'DISPONIVEL' } });
                }
                return Promise.resolve({ data: { status: 'DISPONIVEL' } });
            });
            const result = await service.atribuirEntrega(1, {
                veiculo_placa: 'ABC1D23', motorista_id: 10,
            });
            expect(entrega.veiculo_placa).toBe('ABC1D23');
            expect(entrega.motorista_id).toBe(10);
            expect(entrega.status).toBe('ATRIBUIDA');
        });

        test('lança NOT_FOUND', async () => {
            mockEntrega.findByPk.mockResolvedValue(null);
            await expect(service.atribuirEntrega(999, {
                veiculo_placa: 'ABC1D23', motorista_id: 1,
            })).rejects.toMatchObject({ code: 'NOT_FOUND' });
        });
    });

    describe('validarRecursos', () => {
        test('retorna veículo e motorista quando ambos disponíveis', async () => {
            axios.get.mockImplementation((url) => {
                if (url.includes('/veiculos/')) {
                    return Promise.resolve({ data: { status: 'DISPONIVEL', placa: 'ABC1D23' } });
                }
                return Promise.resolve({ data: { status: 'DISPONIVEL', id: 10 } });
            });
            const result = await service.validarRecursos('ABC1D23', 10);
            expect(result.veiculo.status).toBe('DISPONIVEL');
            expect(result.motorista.status).toBe('DISPONIVEL');
        });

        test('lança EXTERNAL_VALIDATION_FAILED quando veículo indisponível', async () => {
            axios.get.mockImplementation((url) => {
                if (url.includes('/veiculos/')) {
                    return Promise.resolve({ data: { status: 'EM_USO' } });
                }
                return Promise.resolve({ data: { status: 'DISPONIVEL' } });
            });
            try {
                await service.validarRecursos('ABC1D23', 10);
                fail('should throw');
            } catch (error) {
                expect(error.code).toBe('EXTERNAL_VALIDATION_FAILED');
                expect(error.status).toBe(409);
                expect(error.message).toContain('não está disponível');
            }
        });

        test('lança EXTERNAL_VALIDATION_FAILED quando motorista indisponível', async () => {
            axios.get.mockImplementation((url) => {
                if (url.includes('/veiculos/')) {
                    return Promise.resolve({ data: { status: 'DISPONIVEL' } });
                }
                return Promise.resolve({ data: { status: 'OCUPADO' } });
            });
            try {
                await service.validarRecursos('ABC1D23', 10);
                fail('should throw');
            } catch (error) {
                expect(error.code).toBe('EXTERNAL_VALIDATION_FAILED');
                expect(error.status).toBe(409);
                expect(error.message).toContain('Motorista');
            }
        });

        test('lança EXTERNAL_VALIDATION_FAILED com status 404 quando veículo não existe', async () => {
            var notFoundErr = new Error('Not Found');
            notFoundErr.response = { status: 404 };
            axios.isAxiosError.mockReturnValue(true);
            axios.get.mockRejectedValue(notFoundErr);
            try {
                await service.validarRecursos('INVALID', 99);
                fail('should throw');
            } catch (error) {
                expect(error.code).toBe('EXTERNAL_VALIDATION_FAILED');
                expect(error.status).toBe(404);
                expect(error.message).toContain('não encontrado');
            }
        });

        test('lança EXTERNAL_VALIDATION_FAILED com status 502 quando api-frotas falha', async () => {
            axios.isAxiosError.mockReturnValue(true);
            var netErr = new Error('Network Error');
            netErr.response = { status: 500 };
            axios.get.mockRejectedValue(netErr);
            try {
                await service.validarRecursos('ABC1D23', 10);
                fail('should throw');
            } catch (error) {
                expect(error.code).toBe('EXTERNAL_VALIDATION_FAILED');
                expect(error.status).toBe(502);
                expect(error.message).toContain('Falha ao validar recursos');
            }
        });

        test('propaga EXTERNAL_VALIDATION_FAILED existente', async () => {
            var existingErr = new AppError('Veículo indisponível', 'EXTERNAL_VALIDATION_FAILED');
            existingErr.status = 409;
            axios.get.mockRejectedValue(existingErr);
            axios.isAxiosError.mockReturnValue(false);
            await expect(service.validarRecursos('ABC1D23', 10)).rejects.toMatchObject({
                code: 'EXTERNAL_VALIDATION_FAILED',
                status: 409,
            });
        });
    });

    describe('cancelarEntrega', () => {
        test('cancela entrega PENDENTE', async () => {
            const entrega = {
                status: 'PENDENTE', data_atualizacao: null,
                save: jest.fn().mockResolvedValue(this),
            };
            mockEntrega.findByPk.mockResolvedValue(entrega);
            mockRastreamento.create.mockResolvedValue({});
            const result = await service.cancelarEntrega(1);
            expect(result.message).toBe('Entrega cancelada');
            expect(entrega.status).toBe('CANCELADA');
        });

        test('lança INVALID_TRANSITION para ENTREGUE', async () => {
            const entrega = { status: 'ENTREGUE', save: jest.fn() };
            mockEntrega.findByPk.mockResolvedValue(entrega);
            await expect(service.cancelarEntrega(1)).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
        });

        test('lança NOT_FOUND', async () => {
            mockEntrega.findByPk.mockResolvedValue(null);
            await expect(service.cancelarEntrega(999)).rejects.toMatchObject({ code: 'NOT_FOUND' });
        });
    });
});
