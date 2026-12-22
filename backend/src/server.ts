import 'dotenv/config';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { createApp } from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { prisma } from './config/prisma';
import { initSockets } from './sockets';
import { startSlaWorker, stopSlaWorker } from './workers/sla.worker';
import { startEmailWorker, stopEmailWorker } from './workers/email.worker';
import { getRealtimeServer } from './utils/realtime';

async function main() {
  fs.mkdirSync(path.resolve(env.UPLOAD_DIR), { recursive: true });

  const app = createApp();
  const httpServer = http.createServer(app);
  const io = initSockets(httpServer);

  const host = process.env.HOST ?? '127.0.0.1';
  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(env.PORT, host, () => resolve());
  });

  startSlaWorker(env.SLA_WORKER_INTERVAL_MS);
  startEmailWorker(env.EMAIL_WORKER_INTERVAL_MS);
  logger.info(
    { port: env.PORT, host, env: env.NODE_ENV, version: env.APP_VERSION, uploadDir: path.resolve(env.UPLOAD_DIR) },
    'IncidentX API started',
  );

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Graceful shutdown started');
    stopSlaWorker();
    stopEmailWorker();
    const forceExit = setTimeout(() => {
      logger.warn('Graceful shutdown timed out; forcing exit');
      process.exit(1);
    }, 10_000);
    forceExit.unref();

    await new Promise<void>((resolve) => {
      io.close(() => resolve());
      httpServer.close(() => resolve());
      httpServer.closeIdleConnections?.();
    });
    await prisma.$disconnect().catch(() => undefined);
    logger.info('Graceful shutdown complete');
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    logger.error({ err: reason }, 'Unhandled promise rejection');
  });
  process.on('uncaughtException', (error) => {
    logger.fatal({ err: error }, 'Uncaught exception');
    void shutdown('uncaughtException');
  });

  void getRealtimeServer();
}

main().catch(async (error) => {
  logger.fatal({ err: error }, 'Failed to start IncidentX API');
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
