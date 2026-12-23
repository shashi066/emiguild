import { checkGameAccount } from '@/lib/game-account';
import { getMineEligibility } from '@/lib/guess-36-bonuses';
import { z } from 'zod';
import { auth } from '@/auth';
import { revealMine } from '@/lib/guess-36-mines';
import { lifecycleJson } from '@/lib/lifecycle/http';
import { requireOrigin, rewardFailure } from '@/lib/november';
import type { MineActionResponse } from '@/lib/guess-36-mines-rules';
const schema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), index: z.number().int().min(0).max(35),
  runId: z.string().min(1).max(100).optional(), version: z.number().int().min(0).optional(),
  requestId: z.string().regex(/^[a-zA-Z0-9_-]{16,80}$/).optional(), mode: z.enum(['TOKEN', 'PRACTICE']).optional(),
}).strict().refine(value => !value.runId || (value.version !== undefined && !value.mode && !value.requestId));
export async function POST(request: Request) {
 const session = await auth();
 if (!session?.user?.id) return lifecycleJson({ error: 'Sign in to play.' }, 401);
 const changed = checkGameAccount(request, session.user.id);
 if (changed) return changed;
 try {
   requireOrigin(request);
   const input = schema.parse(await request.json());
   const run = await revealMine(session.user.id, input);
   // A first reveal can spend a token. A terminal reveal prepares the next run.
   const now = new Date();
   const eligibility = !input.runId || run.status !== 'ACTIVE' ? await getMineEligibility(session.user.id, now) : undefined;
   return lifecycleJson({ run, serverNow: now.toISOString(), ...(eligibility && { eligibility }) } satisfies MineActionResponse);
 }
 catch (error) { return rewardFailure(error); }
}
