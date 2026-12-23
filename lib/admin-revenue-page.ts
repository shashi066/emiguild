import { cache } from 'react';
import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import { getRevenueAccessStatus } from './revenue-access';

// Layout and dashboard share one check for this render only, never across requests.
export const getAdminRevenuePageAccess = cache(async () => {
  const session = await auth();
  if (session?.user.role !== 'ADMIN') redirect('/');
  return { userId: session.user.id, loginId: session.user.revenueSessionId, access: { ...await getRevenueAccessStatus(session), serverNow: Date.now() } };
});
