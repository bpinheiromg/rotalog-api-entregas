/**
 * Máquina de estados para transições de status de entregas
 *
 * Conforme ADR-0002 R2 (CWE-670):
 * - Define transições válidas entre estados
 * - Estados terminais: ENTREGUE, CANCELADA
 * - Previne transições inválidas (ex: ENTREGUE → PENDENTE)
 */

const TRANSICOES_VALIDAS = {
    PENDENTE:    ['ATRIBUIDA', 'CANCELADA'],
    ATRIBUIDA:   ['EM_TRANSITO', 'CANCELADA'],
    EM_TRANSITO: ['ENTREGUE', 'CANCELADA'],
    ENTREGUE:    [],
    CANCELADA:   [],
};

function podeTransicionar(de, para) {
    if (!TRANSICOES_VALIDAS[de]) {
        return false;
    }
    return TRANSICOES_VALIDAS[de].includes(para);
}

function transicoesPermitidas(de) {
    return TRANSICOES_VALIDAS[de] || [];
}

const STATUS_VALIDOS = Object.keys(TRANSICOES_VALIDAS);

module.exports = { podeTransicionar, transicoesPermitidas, STATUS_VALIDOS, TRANSICOES_VALIDAS };
