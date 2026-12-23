import { z } from 'zod';
import { auth } from '@/auth';
import { isSameOrigin, lifecycleJson } from '@/lib/lifecycle/http';
import { revenueAccessAction } from '@/lib/revenue-access';

const actions = z.enum(['request', 'verify', 'activity', 'lock', 'status']);
const verify = z.object({ code: z.string().regex(/^\d{6}$/) }).strict();
const activity = z.object({ idleForMs: z.number().int().min(0).max(180000).optional() }).strict();
const empty = z.object({}).strict();

export async function POST(request: Request, { params }: { params: Promise<{ action: string }> }) {
  if (!isSameOrigin(request)) return lifecycleJson({ unlocked: false, error: 'Forbidden.' }, 403);
  const action = actions.safeParse((await params).action);
  if (!action.success) return lifecycleJson({ unlocked: false, error: 'Unknown action.' }, 404);
  try {
    const session = await auth();
    if (session?.user?.role !== 'ADMIN') return lifecycleJson({ unlocked: false, error: 'Forbidden.' }, 403);
    const body = await request.json().catch(() => null);
    const input = action.data === 'verify' ? verify.safeParse(body) : action.data === 'activity' ? activity.safeParse(body) : empty.safeParse(body);
    if (!input.success) return lifecycleJson({ unlocked: false, error: 'Invalid request.' }, 400);
    const result = await revenueAccessAction(session, action.data, action.data === 'verify' ? body.code : undefined, action.data === 'activity' ? body.idleForMs : undefined);
    return lifecycleJson({ ...result.body, serverNow: Date.now() }, result.status);
  } catch {
    return lifecycleJson({ unlocked: false, error: 'Revenue access is unavailable.' }, 503);
  }
}
