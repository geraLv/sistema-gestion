import rateLimit from 'express-rate-limit';

const isDevelopment = process.env.NODE_ENV !== 'production';
const skipPreflight = (req: { method?: string }) => req.method === 'OPTIONS';

/**
 * Global rate limiter
 * Desarrollo: 2000 req/15min | Producción: 1000 req/15min
 */
export const globalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutos
    max: isDevelopment ? 2000 : 1000,
    skip: skipPreflight,
    message: {
        success: false,
        error: 'Demasiadas solicitudes desde esta IP. Por favor, intenta de nuevo más tarde.'
    },
    standardHeaders: true,
    legacyHeaders: false,
});

/**
 * Auth rate limiter - protección contra fuerza bruta
 * Desarrollo: 50 intentos/15min | Producción: 20 intentos/15min
 */
export const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutos
    max: isDevelopment ? 50 : 20,
    skip: skipPreflight,
    skipSuccessfulRequests: true,
    message: {
        success: false,
        error: 'Demasiados intentos de inicio de sesión. Por favor, espera 15 minutos antes de volver a intentar.'
    },
    standardHeaders: true,
    legacyHeaders: false,
});

/**
 * API rate limiter
 * Desarrollo: 200 req/min | Producción: 90 req/min
 */
export const apiLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minuto
    max: isDevelopment ? 200 : 90,  // 90/min en prod (permite ~3 usuarios activos con 30 req cada uno)
    skip: skipPreflight,
    message: {
        success: false,
        error: 'Límite de solicitudes por minuto excedido. Por favor, reduce la frecuencia de tus peticiones.'
    },
    standardHeaders: true,
    legacyHeaders: false,
});

/**
 * Strict limiter para operaciones sensibles (admin, delete, etc)
 * Desarrollo: 50 req/5min | Producción: 10 req/5min
 */
export const strictLimiter = rateLimit({
    windowMs: 5 * 60 * 1000, // 5 minutos
    max: isDevelopment ? 50 : 10,
    skip: skipPreflight,
    message: {
        success: false,
        error: 'Límite de operaciones sensibles excedido. Espera 5 minutos.'
    },
    standardHeaders: true,
    legacyHeaders: false,
});

/**
 * Portal limiter - endpoints públicos de consulta de clientes
 * Desarrollo: 50 req/min | Producción: 10 req/min
 */
export const portalLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minuto
    max: isDevelopment ? 50 : 10,
    skip: skipPreflight,
    message: {
        success: false,
        error: 'Demasiadas consultas. Por favor, espera un momento antes de intentar nuevamente.'
    },
    standardHeaders: true,
    legacyHeaders: false,
});
