import { isBalloonPumpListed } from '@/lib/balloon-pump-server';
import { auth } from '@/auth';
import { redirect } from 'next/navigation';
import { VaultClient } from '@/components/lifecycle/VaultClient';
export const metadata = { title: 'My Rewards' };
export default async function VaultPage() {
  const session = await auth();
  if (!session?.user?.id) redirect('/login?callbackUrl=/vault');
  return <VaultClient balloon={await isBalloonPumpListed()} />;
}
