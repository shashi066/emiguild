import { NextResponse } from 'next/server';
import { z } from 'zod';
import { isSameOrigin } from '@/lib/lifecycle/http';
import { checkGameAccount } from '@/lib/game-account';
import { auth } from '@/auth';
import { DIFFICULTIES } from '@/lib/ascension-settings';
import { forgeArtifact, friendlyArmoryError, serializeArmoryActionResult } from '@/lib/armory';

const actionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('draw'),
    expectFree: z.boolean().optional(),
    difficulty: z.enum(DIFFICULTIES).optional(),
    requestId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).optional(),
    forgeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }).strict(),
  z.object({ action: z.literal('keep'), roundId: z.string().uuid() }).strict(),
  z.object({ action: z.literal('strike'), roundId: z.string().uuid() }).strict(),
]);

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const changed = checkGameAccount(request, session.user.id);
  if (changed) return changed;
  if (!isSameOrigin(request)) return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });
  try {
    const text = await request.text();
    const input = actionSchema.safeParse(text ? JSON.parse(text) : { action: 'draw' });
    if (!input.success) return NextResponse.json({ error: 'Invalid Forge action.' }, { status: 400 });
    const result = await forgeArtifact(session.user.id, input.data);
    return NextResponse.json(serializeArmoryActionResult(result));
  } catch (error) {
    if (error instanceof SyntaxError) return NextResponse.json({ error: 'Invalid Forge action.' }, { status: 400 });
    const friendly = friendlyArmoryError(error);
    return NextResponse.json({ error: friendly.error, code: friendly.code }, { status: friendly.status });
  }
}
