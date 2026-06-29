/**
 * Testes da máquina de estados para entregas
 * ADR-0002 R2 (CWE-670)
 */

const { podeTransicionar, transicoesPermitidas, STATUS_VALIDOS, TRANSICOES_VALIDAS } = require('../utils/stateMachine');

describe('stateMachine', () => {
    describe('STATUS_VALIDOS', () => {
        test('contém todos os 5 status', () => {
            expect(STATUS_VALIDOS).toEqual(['PENDENTE', 'ATRIBUIDA', 'EM_TRANSITO', 'ENTREGUE', 'CANCELADA']);
        });
    });

    describe('podeTransicionar', () => {
        test('PENDENTE → ATRIBUIDA é válida', () => {
            expect(podeTransicionar('PENDENTE', 'ATRIBUIDA')).toBe(true);
        });

        test('PENDENTE → CANCELADA é válida', () => {
            expect(podeTransicionar('PENDENTE', 'CANCELADA')).toBe(true);
        });

        test('ATRIBUIDA → EM_TRANSITO é válida', () => {
            expect(podeTransicionar('ATRIBUIDA', 'EM_TRANSITO')).toBe(true);
        });

        test('ATRIBUIDA → CANCELADA é válida', () => {
            expect(podeTransicionar('ATRIBUIDA', 'CANCELADA')).toBe(true);
        });

        test('EM_TRANSITO → ENTREGUE é válida', () => {
            expect(podeTransicionar('EM_TRANSITO', 'ENTREGUE')).toBe(true);
        });

        test('EM_TRANSITO → CANCELADA é válida', () => {
            expect(podeTransicionar('EM_TRANSITO', 'CANCELADA')).toBe(true);
        });

        test('ENTREGUE → qualquer é inválida (terminal)', () => {
            expect(podeTransicionar('ENTREGUE', 'PENDENTE')).toBe(false);
            expect(podeTransicionar('ENTREGUE', 'ATRIBUIDA')).toBe(false);
            expect(podeTransicionar('ENTREGUE', 'CANCELADA')).toBe(false);
        });

        test('CANCELADA → qualquer é inválida (terminal)', () => {
            expect(podeTransicionar('CANCELADA', 'PENDENTE')).toBe(false);
            expect(podeTransicionar('CANCELADA', 'ATRIBUIDA')).toBe(false);
        });

        test('transição para o mesmo estado é inválida', () => {
            expect(podeTransicionar('PENDENTE', 'PENDENTE')).toBe(false);
        });

        test('PENDENTE → EM_TRANSITO é inválida (pula ATRIBUIDA)', () => {
            expect(podeTransicionar('PENDENTE', 'EM_TRANSITO')).toBe(false);
        });

        test('status desconhecido retorna false', () => {
            expect(podeTransicionar('UNKNOWN', 'PENDENTE')).toBe(false);
        });
    });

    describe('transicoesPermitidas', () => {
        test('retorna transições corretas para PENDENTE', () => {
            expect(transicoesPermitidas('PENDENTE')).toEqual(['ATRIBUIDA', 'CANCELADA']);
        });

        test('retorna array vazio para ENTREGUE', () => {
            expect(transicoesPermitidas('ENTREGUE')).toEqual([]);
        });

        test('retorna array vazio para status desconhecido', () => {
            expect(transicoesPermitidas('UNKNOWN')).toEqual([]);
        });
    });

    describe('TRANSICOES_VALIDAS', () => {
        test('tem 5 estados', () => {
            expect(Object.keys(TRANSICOES_VALIDAS)).toHaveLength(5);
        });
    });
});
