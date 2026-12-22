import path from 'path';

process.env.NODE_ENV = 'test';
process.env.PORT = '5000';
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://incidentx:incidentx_local_password@localhost:55432/incidentx_test?schema=public';
process.env.JWT_SECRET = 'test-only-jwt-secret-at-least-32-characters-long';
process.env.JWT_EXPIRES_IN = '2h';
process.env.APP_ORIGIN = 'http://127.0.0.1:3000';
process.env.CORS_ORIGINS = 'http://127.0.0.1:3000';
process.env.COOKIE_SECURE = 'false';
process.env.UPLOAD_DIR = path.resolve(process.cwd(), 'tests', '.tmp-uploads');
process.env.SMTP_HOST = process.env.SMTP_HOST || 'localhost';
process.env.SMTP_PORT = process.env.SMTP_PORT || '1025';
process.env.MAILPIT_API_URL = process.env.MAILPIT_API_URL || 'http://127.0.0.1:8025';
process.env.LOG_LEVEL = 'silent';
process.env.SLA_WORKER_INTERVAL_MS = '60000';
process.env.EMAIL_WORKER_INTERVAL_MS = '60000';
