import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import { lookup } from 'node:dns/promises';
import ipaddr from 'ipaddr.js';
import { config } from '../config/environment.js';
export const hash = (s: string) => createHash('sha256').update(s).digest('hex');
export const token = () => randomBytes(32).toString('hex');
export function passwordHash(password: string) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(password, salt, 64).toString('hex');
}
export function passwordVerify(password: string, stored: string) {
  const [s, h] = stored.split(':');
  if (!s || !h) return false;
  const b = Buffer.from(h, 'hex');
  return b.length === 64 && timingSafeEqual(scryptSync(password, s, 64), b);
}
export function encrypt(s: string) {
  const iv = randomBytes(12),
    c = createCipheriv('aes-256-gcm', Buffer.from(config.ENCRYPTION_KEY, 'hex'), iv);
  return [
    iv.toString('hex'),
    c.update(s, 'utf8', 'hex') + c.final('hex'),
    c.getAuthTag().toString('hex'),
  ].join(':');
}
export function decrypt(s: string) {
  const [iv, data, tag] = s.split(':');
  const d = createDecipheriv(
    'aes-256-gcm',
    Buffer.from(config.ENCRYPTION_KEY, 'hex'),
    Buffer.from(iv!, 'hex'),
  );
  d.setAuthTag(Buffer.from(tag!, 'hex'));
  return d.update(data!, 'hex', 'utf8') + d.final('utf8');
}
export function sign(s: string, key = config.CURSOR_SECRET) {
  return createHmac('sha256', key).update(s).digest('hex');
}
export function cursorEncode(data: unknown) {
  const s = Buffer.from(JSON.stringify(data)).toString('base64url');
  return s + '.' + sign(s);
}
export function cursorDecode(s: string) {
  const [v, mac] = s.split('.');
  if (!v || !mac || mac.length !== 64 || !timingSafeEqual(Buffer.from(sign(v)), Buffer.from(mac)))
    throw new Error('Invalid cursor');
  return JSON.parse(Buffer.from(v, 'base64url').toString());
}
export function publicAddress(ip: string) {
  try {
    return ipaddr.process(ip).range() === 'unicast';
  } catch {
    return false;
  }
}
export async function webhookTarget(raw: string) {
  const u = new URL(raw);
  if (
    u.username ||
    u.password ||
    u.hash ||
    !['https:', ...(config.WEBHOOK_ALLOW_HTTP === 'true' ? ['http:'] : [])].includes(u.protocol)
  )
    throw new Error('Webhook must be a public HTTPS URL');
  if (u.port && u.port !== '443' && !(config.WEBHOOK_ALLOW_HTTP === 'true' && u.port === '80'))
    throw new Error('Webhook port is not allowed');
  const addresses = await lookup(u.hostname.replace(/^\[|\]$/g, ''), { all: true });
  if (!addresses.length || addresses.some((a) => !publicAddress(a.address)))
    throw new Error('Webhook address must be public');
  return { url: u, address: addresses[0]! };
}

export function pinnedLookup(address: { address: string; family: number }) {
  return (_hostname: string, options: any, callback: any) => {
    if (options?.all) callback(null, [address]);
    else callback(null, address.address, address.family);
  };
}
