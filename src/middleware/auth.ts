import type { Request, Response, NextFunction } from 'express';
import { Redis } from 'ioredis';
import { config } from '../config/environment.js';
import { rows } from '../infrastructure/database.js';
import { hash } from '../security/cryptography.js';
export const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 2 });
export type Actor = {
  id: number;
  org_id: number;
  role: 'Clerk' | 'Approver' | 'Admin';
  name: string;
  email: string;
  timezone: string;
  key_id?: number;
  scope?: string;
};
declare global {
  namespace Express {
    interface Request {
      actor: Actor;
    }
  }
}
export const actorName = (a: Actor) => (a.key_id ? `key:${a.key_id}` : `user:${a.id}`);
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export const requireRole =
  (...roles: string[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    if (req.actor.key_id || !roles.includes(req.actor.role))
      throw new HttpError(403, 'Permission denied');
    next();
  };
export async function limit(key: string, max: number, seconds: number) {
  const n = (await redis.eval(
    "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n",
    1,
    key,
    seconds,
  )) as number;
  return n <= max;
}
export async function authenticate(req: Request, res: Response, next: NextFunction) {
  if (req.path.startsWith('/v1/')) {
    const raw = req.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
    if (!raw) throw new HttpError(401, 'API key required');
    const [k] = await rows('SELECT id,org_id,scope FROM api_keys WHERE hash=? AND revoked=0', [
      hash(raw),
    ]);
    if (!k) throw new HttpError(401, 'Invalid API key');
    if (!(await limit(`key:${k.id}`, 120, 60))) {
      res.set('Retry-After', '60');
      throw new HttpError(429, 'API limit: 120 requests per minute');
    }
    if (!['GET', 'HEAD'].includes(req.method) && k.scope !== 'write')
      throw new HttpError(403, 'Read-write API key required');
    req.actor = {
      id: 0,
      org_id: k.org_id,
      key_id: k.id,
      scope: k.scope,
      role: 'Admin',
      name: 'API',
      email: '',
      timezone: 'UTC',
    };
  } else {
    const raw = req.headers.cookie
      ?.split(';')
      .map((v) => v.trim())
      .find((v) => v.startsWith('heron_session='))
      ?.slice(14);
    if (!raw) throw new HttpError(401, 'Sign in required');
    const [u] = await rows(
      'SELECT u.id,u.org_id,u.role,u.name,u.email,u.timezone FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires_at>UTC_TIMESTAMP() AND u.active=1',
      [hash(raw)],
    );
    if (!u) throw new HttpError(401, 'Session expired');
    req.actor = u;
    if (!(await limit(`user:${u.id}`, 600, 60))) {
      res.set('Retry-After', '60');
      throw new HttpError(429, 'Too many requests. Try again shortly.');
    }
  }
  next();
}
export function csrf(req: Request, _res: Response, next: NextFunction) {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !req.path.startsWith('/v1/')) {
    if (req.get('origin') !== config.APP_ORIGIN || req.get('x-requested-with') !== 'Heron')
      throw new HttpError(403, 'Invalid request origin');
  }
  next();
}
