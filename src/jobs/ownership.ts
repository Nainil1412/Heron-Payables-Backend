export class LeaseLostError extends Error {
  constructor() {
    super('Job claim is no longer owned by this worker');
  }
}
export type Claim = { id: number; claim_token: string };
export type Execute = (sql: string, args: any[], db?: any) => Promise<{ affectedRows: number }>;
export async function updateOwned(
  execute: Execute,
  claim: Claim,
  assignment: string,
  args: any[] = [],
  db?: any,
) {
  const result = await execute(
    `UPDATE jobs SET ${assignment} WHERE id=? AND status='running' AND claim_token=?`,
    [...args, claim.id, claim.claim_token],
    db,
  );
  return result.affectedRows === 1;
}
export function assertNotAborted(signal: AbortSignal) {
  if (signal.aborted) throw signal.reason ?? new LeaseLostError();
}
