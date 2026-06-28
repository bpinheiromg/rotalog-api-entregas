/**
 * Middleware de Validação Centralizada
 *
 * Conforme ADR-0002 R4 (CWE-20):
 * - Schemas zod para cada endpoint
 * - Middleware genérico validar(schema, source)
 * - req.validated contém dados validados
 */

const { z } = require('zod');

const criarEntregaSchema = z.object({
    origem_endereco: z.string().min(1, 'origem_endereco obrigatório'),
    destino_endereco: z.string().min(1, 'destino_endereco obrigatório'),
    peso_kg: z.number().min(0).optional(),
    origem_lat: z.number().min(-90).max(90).optional(),
    origem_lng: z.number().min(-180).max(180).optional(),
    destino_lat: z.number().min(-90).max(90).optional(),
    destino_lng: z.number().min(-180).max(180).optional(),
    observacoes: z.string().max(1000).optional(),
});

const atualizarEntregaSchema = z.object({
    origem_endereco: z.string().min(1).optional(),
    destino_endereco: z.string().min(1).optional(),
    peso_kg: z.number().min(0).optional(),
    observacoes: z.string().max(1000).optional(),
});

const atribuirEntregaSchema = z.object({
    veiculo_placa: z.string()
        .regex(/^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/i, 'Placa deve estar no formato Mercosul (ABC1D23) ou antigo (ABC1234)'),
    motorista_id: z.number().int().positive('motorista_id deve ser inteiro > 0'),
    motorista_nome: z.string().max(100).optional(),
    veiculo_modelo: z.string().max(100).optional(),
});

const atualizarStatusSchema = z.object({
    status: z.enum(['PENDENTE', 'ATRIBUIDA', 'EM_TRANSITO', 'ENTREGUE', 'CANCELADA'], {
        errorMap: function () { return { message: 'Status inválido' }; },
    }),
});

function validar(schema, source) {
    var src = source || 'body';
    return function (req, res, next) {
        var result = schema.safeParse(req[src]);
        if (!result.success) {
            return res.status(400).json({
                error: 'Dados inválidos',
                detalhes: result.error.issues,
            });
        }
        req.validated = result.data;
        next();
    };
}

module.exports = {
    validar,
    criarEntregaSchema,
    atualizarEntregaSchema,
    atribuirEntregaSchema,
    atualizarStatusSchema,
};
