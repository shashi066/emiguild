import { ArmoryClient } from '@/components/ArmoryClient';
import { GameAccountGuard } from '@/components/GameAccountGuard';
import { auth } from '@/auth';
import { getArmoryState, serializeArmoryState } from '@/lib/armory';

export const metadata = {
  title: 'Artifacts',
  description: 'Forge artifacts, complete equipment sets, and unlock reward tickets.',
};

export const dynamic = 'force-dynamic';

export default async function ArmoryPage() {
  const userId = (await auth())?.user?.id ?? null;
  let initialState;
  let initialError = '';
  if (userId) {
    try {
      initialState = JSON.parse(JSON.stringify(serializeArmoryState(await getArmoryState(userId))));
    } catch (error) {
      console.error('Artifacts server state failed:', error);
      initialError = 'Artifacts are taking longer than expected. Please refresh once.';
    }
  }
  return <GameAccountGuard userId={userId}>
    <ArmoryClient initialState={initialState} initialError={initialError} />
  </GameAccountGuard>;
}
