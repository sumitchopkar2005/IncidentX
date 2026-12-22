import express, { type Express } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { rateLimit } from 'express-rate-limit';
import { appOrigins, env, isProduction } from './config/env';
import { assignRequestId, requestLogger } from './middleware/request-context';
import { csrfProtection } from './middleware/csrf';
import { errorHandler, notFoundHandler } from './middleware/error';
import { AppError } from './utils/errors';
import { router as authRouter } from './modules/auth/auth.routes';
import { router as usersRouter } from './modules/users/users.routes';
import { clientsRouter, systemsRouter } from './modules/clients/clients.routes';
import { router as incidentsRouter } from './modules/incidents/incidents.routes';
import { router as webhooksRouter } from './modules/webhooks/webhooks.routes';
import { router as slaRouter } from './modules/sla/sla.routes';
import { router as notificationsRouter } from './modules/notifications/notifications.routes';
import { router as reportsRouter } from './modules/reports/reports.routes';
import { router as analyticsRouter } from './modules/analytics/analytics.routes';
import { router as healthRouter } from './modules/health/health.routes';

export function createApp(): Express {
  const app = express();
  app.disable('x-powered-by');
  if (env.TRUST_PROXY) app.set('trust proxy', 1);

  app.use(assignRequestId);
  app.use(requestLogger);
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      strictTransportSecurity: isProduction && env.COOKIE_SECURE ? undefined : false,
    }),
  );
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || appOrigins.includes(origin)) return callback(null, true);
        return callback(new AppError(403, 'CORS_REJECTED', 'Origin is not allowed'));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'X-Request-Id', 'Authorization'],
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));
  app.use(cookieParser());

  // Public health probes and the bearer-authenticated webhook intake do not need CSRF.
  app.use('/api/health', healthRouter);
  app.use('/api', csrfProtection);

  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 3000,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: (req) => req.path.startsWith('/health'),
    handler: (_req, res) => {
      res.status(429).json({
        success: false,
        error: { code: 'RATE_LIMITED', message: 'Too many API requests. Try again later.' },
      });
    },
  });
  app.use('/api', apiLimiter);

  app.use('/api/auth', authRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/clients', clientsRouter);
  app.use('/api/systems', systemsRouter);
  app.use('/api/incidents', incidentsRouter);
  app.use('/api/webhooks', webhooksRouter);
  app.use('/api/sla-policies', slaRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/analytics', analyticsRouter);

  app.get('/', (_req, res) => {
    res.json({ service: 'IncidentX API', version: env.APP_VERSION, health: '/api/health/live' });
  });

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
