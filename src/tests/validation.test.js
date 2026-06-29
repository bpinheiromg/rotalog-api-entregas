/**
 * Testes do Middleware de Validação (zod)
 * ADR-0002 R4 (CWE-20)
 */

const { z } = require('zod');
const { validar, criarEntregaSchema, atualizarEntregaSchema, atribuirEntregaSchema, atualizarStatusSchema } = require('../middleware/validation');

function makeReqResNext(body, source) {
    const req = { [source || 'body']: body };
    const res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn(),
    };
    const next = jest.fn();
    return { req, res, next };
}

describe('validation middleware', () => {
    afterEach(() => {
        jest.clearAllMocks();
    });

    describe('validar (generic)', () => {
        test('passa quando dados são válidos', () => {
            const schema = criarEntregaSchema;
            const middleware = validar(schema);
            const { req, res, next } = makeReqResNext({
                origem_endereco: 'Rua A',
                destino_endereco: 'Rua B',
            });
            middleware(req, res, next);
            expect(next).toHaveBeenCalled();
            expect(req.validated).toBeDefined();
            expect(res.status).not.toHaveBeenCalled();
        });

        test('retorna 400 quando dados são inválidos', () => {
            const schema = criarEntregaSchema;
            const middleware = validar(schema);
            const { req, res, next } = makeReqResNext({});
            middleware(req, res, next);
            expect(res.status).toHaveBeenCalledWith(400);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                error: 'Dados inválidos',
                detalhes: expect.any(Array),
            }));
            expect(next).not.toHaveBeenCalled();
        });

        test('permite usar source diferente de body (query)', () => {
            const schema = z.object({ page: z.number().optional() });
            const middleware = validar(schema, 'query');
            const req = { query: { page: 1 } };
            const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
            const next = jest.fn();
            middleware(req, res, next);
            expect(next).toHaveBeenCalled();
            expect(req.validated).toEqual({ page: 1 });
        });
    });

    describe('criarEntregaSchema', () => {
        test('aceita payload mínimo válido', () => {
            const result = criarEntregaSchema.safeParse({
                origem_endereco: 'Rua A',
                destino_endereco: 'Rua B',
            });
            expect(result.success).toBe(true);
        });

        test('aceita payload com coordenadas', () => {
            const result = criarEntregaSchema.safeParse({
                origem_endereco: 'Rua A',
                destino_endereco: 'Rua B',
                origem_lat: -23.5,
                origem_lng: -46.6,
                destino_lat: -22.9,
                destino_lng: -43.2,
                peso_kg: 10,
            });
            expect(result.success).toBe(true);
        });

        test('rejeita sem origem_endereco', () => {
            const result = criarEntregaSchema.safeParse({ destino_endereco: 'B' });
            expect(result.success).toBe(false);
        });

        test('rejeita peso_kg negativo', () => {
            const result = criarEntregaSchema.safeParse({
                origem_endereco: 'A',
                destino_endereco: 'B',
                peso_kg: -5,
            });
            expect(result.success).toBe(false);
        });

        test('rejeita lat fora do range', () => {
            const result = criarEntregaSchema.safeParse({
                origem_endereco: 'A',
                destino_endereco: 'B',
                origem_lat: 100,
            });
            expect(result.success).toBe(false);
        });

        test('rejeita observacoes maior que 1000 chars', () => {
            const result = criarEntregaSchema.safeParse({
                origem_endereco: 'A',
                destino_endereco: 'B',
                observacoes: 'x'.repeat(1001),
            });
            expect(result.success).toBe(false);
        });
    });

    describe('atualizarEntregaSchema', () => {
        test('aceita payload parcial', () => {
            const result = atualizarEntregaSchema.safeParse({ peso_kg: 5 });
            expect(result.success).toBe(true);
        });

        test('rejeita peso_kg negativo', () => {
            const result = atualizarEntregaSchema.safeParse({ peso_kg: -1 });
            expect(result.success).toBe(false);
        });
    });

    describe('atribuirEntregaSchema', () => {
        test('aceita placa e motorista válidos', () => {
            const result = atribuirEntregaSchema.safeParse({
                veiculo_placa: 'ABC1D23',
                motorista_id: 1,
            });
            expect(result.success).toBe(true);
        });

        test('rejeita placa inválida', () => {
            const result = atribuirEntregaSchema.safeParse({
                veiculo_placa: 'invalid',
                motorista_id: 1,
            });
            expect(result.success).toBe(false);
        });

        test('rejeita motorista_id não inteiro', () => {
            const result = atribuirEntregaSchema.safeParse({
                veiculo_placa: 'ABC1D23',
                motorista_id: 1.5,
            });
            expect(result.success).toBe(false);
        });

        test('rejeita motorista_id negativo', () => {
            const result = atribuirEntregaSchema.safeParse({
                veiculo_placa: 'ABC1D23',
                motorista_id: -1,
            });
            expect(result.success).toBe(false);
        });
    });

    describe('atualizarStatusSchema', () => {
        test('aceita status válido', () => {
            for (const s of ['PENDENTE', 'ATRIBUIDA', 'EM_TRANSITO', 'ENTREGUE', 'CANCELADA']) {
                const result = atualizarStatusSchema.safeParse({ status: s });
                expect(result.success).toBe(true);
            }
        });

        test('rejeita status inválido', () => {
            const result = atualizarStatusSchema.safeParse({ status: 'INVALIDO' });
            expect(result.success).toBe(false);
        });
    });
});
