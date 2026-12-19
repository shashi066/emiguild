import { HappyTicketPanel } from '@/components/HappyTicketPanel';
import CustomerFeatureUnavailable from '@/components/CustomerFeatureUnavailable';
import { getCustomerFeatureVisibility } from '@/lib/customer-feature-visibility-server';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
export const metadata = { title: 'Happy Tickets — EMI Guild', description: 'Claim an available Happy Ticket for one free base PS5 gaming hour.' };
export const dynamic = 'force-dynamic';
export default async function HappyTicketsPage() {
  const { happyTickets } = await getCustomerFeatureVisibility();
  if (!happyTickets) return <CustomerFeatureUnavailable title="Happy Tickets" bookingLink />;

  return <div className="container" style={{ maxWidth: 820, paddingTop: 'var(--space-2xl)', paddingBottom: 'var(--space-2xl)' }}>
    <Link href="/" className="btn btn-ghost btn-sm" style={{ marginBottom: 'var(--space-lg)' }}><ArrowLeft size={16} aria-hidden="true" /> Back to Home</Link>
    <HappyTicketPanel />
  </div>;
}
