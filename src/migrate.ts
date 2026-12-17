import { readdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { pool } from './infrastructure/database.js';
import type { PoolConnection } from 'mysql2/promise';

export async function migrate(
  connection: Pick<PoolConnection, 'query'>,
  directory = new URL('../migrations/', import.meta.url),
) {
  const [lock]: any = await connection.query(
    "SELECT GET_LOCK('heron-schema-migrations',60) acquired",
  );
  if (lock[0]?.acquired !== 1) throw new Error('Could not acquire schema migration lock');
  try {
    await connection.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (version VARCHAR(100) PRIMARY KEY,checksum CHAR(64) NOT NULL,applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)',
    );
    const files = (await readdir(directory))
      .filter((f) => /^\d{3}-[a-z0-9-]+\.sql$/.test(f))
      .sort();
    for (const file of files) {
      const sql = await readFile(new URL(file, directory), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const [existing]: any = await connection.query(
        'SELECT checksum FROM schema_migrations WHERE version=?',
        [file],
      );
      if (existing.length) {
        if (existing[0].checksum !== checksum)
          throw new Error(`Applied migration checksum changed: ${file}`);
        continue;
      }
      let alreadyApplied = false;
      if (file === '002-worker-claim-token.sql') {
        const [columns]: any = await connection.query(
          "SELECT DATA_TYPE,CHARACTER_MAXIMUM_LENGTH,IS_NULLABLE FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='jobs' AND column_name='claim_token'",
        );
        if (columns.length) {
          const col = columns[0];
          if (
            col.DATA_TYPE !== 'varchar' ||
            Number(col.CHARACTER_MAXIMUM_LENGTH) !== 64 ||
            col.IS_NULLABLE !== 'YES'
          )
            throw new Error('Existing claim_token column has an incompatible definition');
          alreadyApplied = true;
        }
      }
      if (!alreadyApplied)
        for (const statement of sql
          .split(';')
          .map((s) => s.trim())
          .filter(Boolean))
          await connection.query(statement);
      await connection.query('INSERT INTO schema_migrations(version,checksum) VALUES (?,?)', [
        file,
        checksum,
      ]);
    }
  } finally {
    await connection.query("SELECT RELEASE_LOCK('heron-schema-migrations')");
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const connection = await pool.getConnection();
  try {
    await migrate(connection);
    console.log('Schema migrations applied');
  } finally {
    connection.release();
    await pool.end();
  }
}
