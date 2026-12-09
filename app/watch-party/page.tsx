import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { auth } from '@/auth';
import CustomerFeatureUnavailable from '@/components/CustomerFeatureUnavailable';
import { WatchPartyClient } from '@/components/WatchPartyClient';
import { getCustomerFeatureVisibility } from '@/lib/customer-feature-visibility-server';
import { getWatchPartyList } from '@/lib/watch-party';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'EmiGuild Watch Parties',
  description: 'Live watch parties and event Fan Picks at EmiGuild.',
};

export default async function WatchPartyPage() {
  const visibility = await getCustomerFeatureVisibility();
  if (!visibility.watchParty) return <CustomerFeatureUnavailable title="Watch Party" />;
  const session = await auth();
  const initialState = await getWatchPartyList(session?.user?.id);

  return (
    <div className="page-wrapper">
      <div className="container">
        <Link href="/" className="btn btn-ghost btn-sm" style={{ marginBottom: 'var(--space-lg)' }}>
          <ArrowLeft size={16} />
          Back to Home
        </Link>
        <WatchPartyClient
          initialState={JSON.parse(JSON.stringify(initialState))}
          signedIn={Boolean(session?.user?.id)}
          showEmicRewards={visibility.emicRewards}
        />
      </div>
    </div>
  );
}
