import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { craftArmoryArtifact, reforgeArmoryArtifact, friendlyArmoryError, serializeArmoryActionResult } from '@/lib/armory';
import { isSameOrigin } from '@/lib/lifecycle/http';
import { z } from 'zod';

const input = z.union([
  z.object({ artifactId: z.string().min(1), action: z.literal('craft').optional() }).strict(),
  z.object({ artifactId: z.string().min(1), action: z.literal('reforge'), requestId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/) }).strict(),
]);

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    if (!isSameOrigin(req)) return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });
    const parsed = input.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Invalid crafting action.' }, { status: 400 });
    const body = parsed.data;
    const result = body.action === 'reforge'
      ? await reforgeArmoryArtifact(session.user.id, body.artifactId, body.requestId)
      : await craftArmoryArtifact(session.user.id, body.artifactId);
    return NextResponse.json(serializeArmoryActionResult(result));
  } catch (error) {
    const friendly = friendlyArmoryError(error);
    return NextResponse.json({ error: friendly.error }, { status: friendly.status });
  }
}
