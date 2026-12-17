import { acquireConnection, renewConnection, lifecycle, writeEvent } from './live/connections.js';
import express from 'express';
import { DomainError } from './domain/invoice.js';
import helmet from 'helmet';
import { z, ZodError } from 'zod';
import { config } from './config/environment.js';
import { pool, rows, run, tx, audit } from './infrastructure/database.js';
import { authenticate, csrf, limit, redis, HttpError, actorName } from './middleware/auth.js';
import { hash, token, passwordVerify, passwordHash } from './security/cryptography.js';
import { invoiceRouter, paySchema } from './routes/invoices.js';
import { invoice, act, list } from './services/invoices.service.js';
import { management } from './routes/admin.js';
import { s3 } from './infrastructure/object-storage.js';
import { HeadBucketCommand } from '@aws-sdk/client-s3';
import { readFile } from 'node:fs/promises';
import pino from 'pino';
export const log = pino({
  redact: ['req.headers.authorization', 'req.headers.cookie', 'password', 'iban', 'key', 'secret'],
});
export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'self'"],
        frameSrc: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: config.COOKIE_SECURE === 'true' ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
  }),
);
app.use(express.json({ limit: '64kb' }));
app.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.get('/health/live', (_req, res) => res.json({ status: 'alive' }));
app.get('/health/ready', async (_req, res) => {
  try {
    await Promise.all([
      pool.query('SELECT 1'),
      redis.ping(),
      s3.send(new HeadBucketCommand({ Bucket: config.S3_BUCKET })),
    ]);
    res.json({ status: 'ready' });
  } catch {
    res.status(503).json({ status: 'not ready' });
  }
});
app.get('/api/openapi.json', async (_req, res) =>
  res
    .type('json')
    .send(await readFile(new URL('../docs/openapi.json', import.meta.url), 'utf8')),
);
app.use('/api', csrf);
const dummyHash = passwordHash('constant-time-invalid-user-password');
app.post('/api/auth/login', async (req, res) => {
  const b = z
    .object({ email: z.email().max(190).toLowerCase(), password: z.string().min(1).max(128) })
    .parse(req.body);
  const ip = req.ip ?? 'unknown';
  if (
    !(await limit('login:ip:' + hash(ip), 30, 900)) ||
    !(await limit('login:email:' + hash(b.email), 10, 900))
  ) {
    res.set('Retry-After', '900');
    throw new HttpError(429, 'Too many login attempts. Try again later.');
  }
  const [u] = await rows('SELECT * FROM users WHERE email=?', [b.email]);
  const valid = passwordVerify(b.password, u?.password ?? dummyHash);
  // Always verify a real or dummy hash before returning a field-specific failure.
  if (!u || !u.active) {
    res.status(401).json({ error: 'Email is invalid.', field: 'email' });
    return;
  }
  if (!valid) {
    res.status(401).json({ error: 'Password is invalid.', field: 'password' });
    return;
  }
  const raw = token();
  await run(
    'INSERT INTO sessions(token,user_id,expires_at) VALUES (?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 12 HOUR))',
    [hash(raw), u.id],
  );
  res.cookie('heron_session', raw, {
    httpOnly: true,
    secure: config.COOKIE_SECURE === 'true',
    sameSite: 'strict',
    maxAge: 43200000,
    path: '/api',
  });
  res.json({ ok: true });
});
app.use('/api', authenticate);
app.get('/api/me', (req, res) => res.json(req.actor));
app.post('/api/auth/logout', async (req, res) => {
  const raw = req.headers.cookie
    ?.split(';')
    .map((v) => v.trim())
    .find((v) => v.startsWith('heron_session='))
    ?.slice(14);
  if (raw) await run('DELETE FROM sessions WHERE token=?', [hash(raw)]);
  res.clearCookie('heron_session', {
    path: '/api',
    httpOnly: true,
    sameSite: 'strict',
    secure: config.COOKIE_SECURE === 'true',
  });
  res.json({ ok: true });
});
app.patch('/api/me', async (req, res) => {
  const b = z.object({ timezone: z.string().max(80) }).parse(req.body);
  const { DateTime } = await import('luxon');
  if (!DateTime.now().setZone(b.timezone).isValid) throw new HttpError(400, 'Invalid timezone');
  await run('UPDATE users SET timezone=? WHERE id=?', [b.timezone, req.actor.id]);
  res.json({ ok: true });
});
app.get('/api/events', async (req, res) => {
  if (!(await limit(`events:${req.actor.id}`, 60, 60)))
    throw new HttpError(429, 'Too many live connections');
  const selected = req.query.invoice_id
    ? z.coerce.number().int().positive().parse(req.query.invoice_id)
    : null;
  if (selected) await invoice(req.actor, selected);
  const connection = token().slice(0, 16),
    key = `live-connections:${req.actor.org_id}:${req.actor.id}`;
  const life = lifecycle();
  const close = () => {
    life.close();
    if (!res.destroyed && !res.writableEnded) res.end();
  };
  res.once('close', close);
  res.once('error', close);
  req.once('aborted', close);
  life.add(() => {
    res.off('close', close);
    res.off('error', close);
    req.off('aborted', close);
  });
  try {
    const accepted = await acquireConnection(redis, key, connection);
    if (!accepted) {
      if (life.closed) return;
      res.set('Retry-After', '15');
      throw new HttpError(429, 'Too many simultaneous live connections');
    }
    life.add(() => {
      redis.zrem(key, connection).catch(() => {});
    });
    if (life.closed) return;
    const sub = redis.duplicate();
    life.add(() => sub.disconnect());
    sub.on('error', close);
    const presenceKey = selected ? `presence:${req.actor.org_id}:${selected}` : null;
    const member = `${req.actor.id}:${connection}:${req.actor.name}`;
    if (presenceKey)
      life.add(() => {
        redis.zrem(presenceKey, member).catch(() => {});
      });
    const send = (event: string, data: unknown) => {
      if (life.closed) return false;
      const ok = writeEvent(res, event, data);
      if (!ok) close();
      return ok;
    };
    const presence = async () => {
      if (!presenceKey || life.closed) return;
      await redis.zadd(presenceKey, Date.now(), member);
      await redis.expire(presenceKey, 60);
      await redis.zremrangebyscore(presenceKey, 0, Date.now() - 45000);
      const names = (await redis.zrange(presenceKey, 0, -1)).map((s) =>
        s.split(':').slice(2).join(':'),
      );
      if (life.closed) {
        await redis.zrem(presenceKey, member);
        return;
      }
      send('presence', [...new Set(names)]);
    };
    let pending = 0;
    sub.on('message', (_channel, data) => {
      if (life.closed) return;
      if (++pending > 32) {
        pending--;
        close();
        return;
      }
      void (async () => {
        try {
          if (Buffer.byteLength(data) > 65536) {
            close();
            return;
          }
          const event = JSON.parse(data);
          if (req.actor.role === 'Approver') {
            try {
              await invoice(req.actor, event.invoice_id);
            } catch {
              return;
            }
          }
          if (!life.closed) send('change', event);
        } catch {
          log.warn('Event delivery failed');
        } finally {
          pending--;
        }
      })();
    });
    await sub.subscribe(`org:${req.actor.org_id}`);
    if (life.closed) return;
    res.set({
      'Content-Type': 'text/event-stream',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    send('connected', {});
    await presence();
    if (life.closed) return;
    let ticking = false;
    const tick = async () => {
      if (life.closed || ticking) return;
      ticking = true;
      try {
        const raw = req.headers.cookie
          ?.split(';')
          .map((v) => v.trim())
          .find((v) => v.startsWith('heron_session='))
          ?.slice(14);
        const valid =
          raw &&
          (await rows(
            'SELECT 1 FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires_at>UTC_TIMESTAMP() AND u.id=? AND u.org_id=? AND u.role=? AND u.active=1',
            [hash(raw), req.actor.id, req.actor.org_id, req.actor.role],
          ));
        if (!valid || !valid.length || !(await renewConnection(redis, key, connection))) {
          close();
          return;
        }
        if (!life.closed) {
          send('heartbeat', {});
          await presence();
        }
      } catch {
        close();
      } finally {
        ticking = false;
      }
    };
    const timer = setInterval(() => {
      void tick();
    }, 15000);
    timer.unref();
    life.add(() => clearInterval(timer));
  } catch (error) {
    life.close();
    if (res.headersSent) {
      res.destroy();
      return;
    }
    if (res.destroyed) return;
    throw error;
  }
});
app.use('/api/invoices', invoiceRouter);
app.use('/api/manage', management);
// Public API deliberately exposes only the routes in the contract.
app.get('/api/v1/invoices', async (req, res) => res.json(await list(req.actor, req.query, true)));
app.post('/api/v1/invoices', async (req, res, next) => {
  req.url = '/';
  invoiceRouter(req, res, next);
});
app.get('/api/v1/invoices/:id', async (req, res) =>
  res.json(await invoice(req.actor, z.coerce.number().int().positive().parse(req.params.id))),
);
app.post('/api/v1/invoices/:id/payment', async (req, res) => {
  const b = paySchema.parse(req.body);
  res.json(
    await act(req.actor, z.coerce.number().int().positive().parse(req.params.id), {
      action: 'pay',
      version: b.version,
      reference: b.payment_reference,
    }),
  );
});
app.use((_req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (res.headersSent) {
    res.end();
    return;
  }
  if (err instanceof ZodError) {
    res
      .status(400)
      .json({ error: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
    return;
  }
  if (err.code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({ error: 'PDF must be at most 10 MB' });
    return;
  }
  if (err.name === 'MulterError') {
    res.status(400).json({
      error: 'Upload one PDF file in the file field, with at most two small metadata fields',
    });
    return;
  }
  if (err.type === 'entity.too.large') {
    res.status(413).json({ error: 'Request body is too large' });
    return;
  }
  if (err.code === 'ER_DUP_ENTRY') {
    res.status(409).json({ error: 'This record or external reference already exists' });
    return;
  }
  if (err instanceof DomainError) {
    res.status(400).json({ error: err.message });
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  if (err.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Invalid JSON' });
    return;
  }
  log.error({ err: { message: err.message, code: err.code } }, 'Request failed');
  res.status(500).json({ error: 'An unexpected error occurred' });
});
