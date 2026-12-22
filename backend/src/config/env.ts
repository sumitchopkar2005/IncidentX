import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const boolFromEnv = z
  .string()
  .optional()
  .transform((value) => value === 'true');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  DATABASE_URL: z
    .string()
    .default('postgresql://incidentx:incidentx_local_password@localhost:55432/incidentx?schema=public'),
  JWT_SECRET: z.string().min(32).default('local-dev-only-change-me-to-at-least-32-characters'),
  JWT_EXPIRES_IN: z.string().default('8h'),
  APP_ORIGIN: z.string().url().default('http://127.0.0.1:3000'),
  CORS_ORIGINS: z.string().default('http://127.0.0.1:3000'),
  COOKIE_SECURE: boolFromEnv,
  UPLOAD_DIR: z.string().default('./uploads'),
  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(10 * 1024 * 1024),
  SMTP_HOST: z.string().default('localhost'),
  SMTP_PORT: z.coerce.number().int().positive().default(1025),
  SMTP_FROM: z.string().default('IncidentX SOC <incidentx@local.test>'),
  SMTP_SECURE: boolFromEnv,
  SLA_WORKER_INTERVAL_MS: z.coerce.number().int().min(1000).default(10000),
  EMAIL_WORKER_INTERVAL_MS: z.coerce.number().int().min(1000).default(5000),
  LOG_LEVEL: z.string().default('info'),
  TRUST_PROXY: boolFromEnv,
  APP_VERSION: z.string().default('1.0.0'),
});

export const env = envSchema.parse(process.env);
export const isProduction = env.NODE_ENV === 'production';
export const appOrigins = env.CORS_ORIGINS.split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
