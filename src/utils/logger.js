/**
 * Logger Estruturado - Winston
 *
 * Conforme ADR-0002:
 * - Logging estruturado (JSON em produção)
 * - Níveis: error, warn, info, debug
 * - Zero console.log em produção
 */

const winston = require('winston');

const isProduction = process.env.NODE_ENV === 'production';

const logger = winston.createLogger({
    level: process.env.LOG_LEVEL || (isProduction ? 'info' : 'debug'),
    format: winston.format.combine(
        winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss.SSS' }),
        winston.format.errors({ stack: true }),
        isProduction
            ? winston.format.json()
            : winston.format.combine(
                winston.format.colorize(),
                winston.format.printf(({ timestamp, level, message, ...meta }) => {
                    const metaStr = Object.keys(meta).length ? ' ' + JSON.stringify(meta) : '';
                    return `${timestamp} [${level}]: ${message}${metaStr}`;
                })
            )
    ),
    defaultMeta: { service: 'api-entregas' },
    transports: [
        new winston.transports.Console({
            stderrLevels: ['error', 'warn'],
        }),
    ],
});

module.exports = logger;
