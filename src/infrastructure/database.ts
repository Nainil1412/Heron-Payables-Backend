import mysql, { type PoolConnection, type RowDataPacket } from 'mysql2/promise';
import { config } from '../config/environment.js';
export const pool = mysql.createPool({
  uri: config.DATABASE_URL,
  connectionLimit: 15,
  timezone: 'Z',
  dateStrings: true,
  supportBigNumbers: true,
  bigNumberStrings: false,
  multipleStatements: false,
});
export type DB = typeof pool | PoolConnection;
export async function rows<T = any>(sql: string, args: any[] = [], db: DB = pool): Promise<T[]> {
  const [r] = await db.query<RowDataPacket[]>(sql, args);
  return r as T[];
}
export async function run(sql: string, args: any[] = [], db: DB = pool) {
  const [r] = await db.execute<mysql.ResultSetHeader>(sql, args);
  return r;
}
export async function tx<T>(fn: (c: PoolConnection) => Promise<T>) {
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    const r = await fn(c);
    await c.commit();
    return r;
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}
export function json<T = any>(v: any): T {
  return typeof v === 'string' ? JSON.parse(v) : v;
}
export async function audit(
  db: DB | undefined,
  org: number,
  actor: string,
  type: string,
  id: number,
  action: string,
  data: unknown = {},
) {
  await run(
    'INSERT INTO audit (org_id,actor,entity_type,entity_id,action,data) VALUES (?,?,?,?,?,?)',
    [org, actor, type, id, action, JSON.stringify(data)],
    db,
  );
}
export async function job(db: DB, org: number, kind: string, payload: unknown) {
  await run(
    'INSERT INTO jobs (org_id,kind,payload) VALUES (?,?,?)',
    [org, kind, JSON.stringify(payload)],
    db,
  );
}
