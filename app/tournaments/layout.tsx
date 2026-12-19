import CustomerFeatureUnavailable from '@/components/CustomerFeatureUnavailable';
import { TournamentLoadingBoundary } from '@/components/TournamentLoadingBoundary';
import { getCustomerFeatureVisibility } from '@/lib/customer-feature-visibility-server';
import { TournamentVisibilityBoundary } from './TournamentVisibilityBoundary';

export default async function TournamentsLayout({ children }: { children: React.ReactNode }) {
  if (!(await getCustomerFeatureVisibility()).tournaments) return <CustomerFeatureUnavailable title="Tournaments" />;
  return <TournamentVisibilityBoundary><TournamentLoadingBoundary>{children}</TournamentLoadingBoundary></TournamentVisibilityBoundary>;
}
