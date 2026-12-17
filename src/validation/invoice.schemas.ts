import { z } from 'zod';
export const action = z.object({
  version: z.number().int().positive(),
  action: z.enum(['submit', 'approve', 'reject', 'hold', 'schedule', 'pay', 'reassign']),
  comment: z.string().trim().max(1000).optional(),
  date: z.iso.date().optional(),
  reference: z.string().trim().min(1).max(190).optional(),
  users: z.array(z.number().int().positive()).min(1).max(50).optional(),
});
