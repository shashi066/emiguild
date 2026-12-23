import { auth } from '@/auth';
import { getCustomerFeatureVisibility } from '@/lib/customer-feature-visibility-server';
import { lifecycleJson } from '@/lib/lifecycle/http';
import { prisma } from '@/lib/prisma';

export async function canReadTournaments() {
  if ((await getCustomerFeatureVisibility()).tournaments) return true;
  const session = await auth();
  if (session?.user?.role !== 'ADMIN' || !session.user.id) return false;

  // The admin tools share the list, detail, players and matches APIs.
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  return user?.role === 'ADMIN';
}

export function tournamentHiddenResponse(status = 404) {
  return lifecycleJson({ error: 'Tournaments are temporarily unavailable.', code: 'FEATURE_HIDDEN' }, status);
}
