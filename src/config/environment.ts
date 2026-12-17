import { z } from 'zod';
const env = z
  .object({
    NODE_ENV: z.string().default('development'),
    PORT: z.coerce.number().default(3000),
    DATABASE_URL: z.string().default('mysql://heron:heron_local@localhost:3306/heron'),
    REDIS_URL: z.string().default('redis://localhost:6379'),
    S3_ENDPOINT: z.url().optional(),
    S3_FORCE_PATH_STYLE: z.enum(['true', 'false']).default('false'),
    S3_REGION: z.string().default('us-east-1'),
    S3_BUCKET: z.string().default('heron'),
    AWS_ACCESS_KEY_ID: z.string().optional(),
    AWS_SECRET_ACCESS_KEY: z.string().optional(),
    APP_ORIGIN: z.string().default('http://localhost:8088'),
    SMTP_HOST: z.string().default('localhost'),
    SMTP_PORT: z.coerce.number().default(1025),
    ENCRYPTION_KEY: z
      .string()
      .regex(/^[a-fA-F0-9]{64}$/)
      .default('53f9a061c38fc834ec3d44b526515fa166831672401e2b19f85b18b82598fe66'),
    CURSOR_SECRET: z.string().min(32).default('local-development-cursor-secret-change-me'),
    COOKIE_SECURE: z.enum(['true', 'false']).default('false'),
    WEBHOOK_ALLOW_HTTP: z.enum(['true', 'false']).default('false'),
  })
  .parse(process.env);
if (
  env.NODE_ENV === 'production' &&
  (env.ENCRYPTION_KEY.startsWith('53f9a0') ||
    env.CURSOR_SECRET.startsWith('local-development') ||
    env.COOKIE_SECURE !== 'true')
)
  throw new Error('Production requires unique secrets and secure cookies');
if (Boolean(env.AWS_ACCESS_KEY_ID) !== Boolean(env.AWS_SECRET_ACCESS_KEY))
  throw new Error('Supply both AWS credential fields or neither to use the AWS provider chain');
export const config = env;
