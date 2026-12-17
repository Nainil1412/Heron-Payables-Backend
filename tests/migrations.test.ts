import { describe, it, expect } from 'vitest';
import { migrate } from '../src/migrate.js';
function database(
  options: { partial?: boolean; incompatible?: boolean; locked?: boolean; fail?: boolean } = {},
) {
  const ledger = new Map<string, string>();
  const statements: string[] = [];
  const db = {
    query: async (sql: string, args: any[] = []) => {
      statements.push(sql);
      if (sql.includes('GET_LOCK')) return [[{ acquired: options.locked ? 0 : 1 }]];
      if (sql.startsWith('SELECT checksum'))
        return [[...(ledger.has(args[0]) ? [{ checksum: ledger.get(args[0]) }] : [])]];
      if (sql.includes('information_schema.columns'))
        return [
          options.partial
            ? [
                {
                  DATA_TYPE: options.incompatible ? 'int' : 'varchar',
                  CHARACTER_MAXIMUM_LENGTH: 64,
                  IS_NULLABLE: 'YES',
                },
              ]
            : [],
        ];
      if (sql.startsWith('INSERT INTO schema_migrations')) ledger.set(args[0], args[1]);
      if (options.fail && sql.startsWith('ALTER TABLE')) throw new Error('DDL failed');
      return [[]];
    },
  };
  return { db: db as any, ledger, statements };
}
describe('versioned migrations', () => {
  it('applies baseline and claim upgrade once and verifies checksums on later runs', async () => {
    const s = database();
    await migrate(s.db);
    expect(s.ledger.size).toBe(2);
    const count = s.statements.filter((q) => q.startsWith('ALTER TABLE')).length;
    await migrate(s.db);
    expect(s.statements.filter((q) => q.startsWith('ALTER TABLE'))).toHaveLength(count);
    expect(s.statements.at(-1)).toContain('RELEASE_LOCK');
  });
  it('refuses edits to already-applied migrations', async () => {
    const s = database();
    await migrate(s.db);
    s.ledger.set('001-initial.sql', 'changed');
    await expect(migrate(s.db)).rejects.toThrow('checksum changed');
    expect(s.statements.at(-1)).toContain('RELEASE_LOCK');
  });
  it('recovers an already-applied compatible column after interrupted DDL', async () => {
    const s = database({ partial: true });
    await migrate(s.db);
    expect(s.ledger.size).toBe(2);
    expect(s.statements.some((q) => q.startsWith('ALTER TABLE'))).toBe(false);
  });
  it('rejects an incompatible pre-existing column', async () => {
    const s = database({ partial: true, incompatible: true });
    await expect(migrate(s.db)).rejects.toThrow('incompatible');
    expect(s.ledger.has('002-worker-claim-token.sql')).toBe(false);
  });
  it('does not proceed without the database migration lock', async () => {
    const s = database({ locked: true });
    await expect(migrate(s.db)).rejects.toThrow('migration lock');
    expect(s.ledger.size).toBe(0);
  });
  it('does not record a failed DDL step and always releases ownership', async () => {
    const s = database({ fail: true });
    await expect(migrate(s.db)).rejects.toThrow('DDL failed');
    expect(s.ledger.has('002-worker-claim-token.sql')).toBe(false);
    expect(s.statements.at(-1)).toContain('RELEASE_LOCK');
  });
});
