import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import theme from '@/components/pass-theme.module.css';
import { CAFE_WHATSAPP_HREF } from '@/lib/cafe-contact';
import styles from '../passes.module.css';

export const metadata: Metadata = { title: 'Pass purchase and refund terms' };

export default function PassTermsPage() {
  return <div className={`${theme.theme} ${styles.page}`}>
    <div className="container">
      <header className={styles.pageHeader}>
        <Link href="/passes" className={styles.backHome}><ArrowLeft size={18} aria-hidden="true" /> Back to passes</Link>
        <h1>Pass purchase and refund terms</h1>
      </header>
      <article className={styles.terms}>
        <h2>Payment and delivery</h2>
        <p>EmiGuild pass purchases are one-time payments in Indian rupees through Razorpay. The checkout shows the price and validity before you pay. Your pass appears in <Link href="/my-bookings?tab=pass">My Passes</Link> after payment is confirmed.</p>
        <h2>Using a pass</h2>
        <p>Hour passes cover the hours listed at checkout for sessions booked Monday to Friday, including public holidays, on the specified station type. PS5 hour passes cover station time. Extra controllers cost extra. Unused hours expire at the end of the pass period.</p>
        <p>Guild memberships discount eligible PS5 bookings. The membership you hold determines whether solo or squad bookings qualify. Sessions are paid separately. Use one benefit per booking.</p>
        <h2>Payment issues and refunds</h2>
        <p>Duplicate charges are always refunded. Other refund requests are reviewed case by case by café staff. For a duplicate charge, a missing pass or a refund request, <a href={CAFE_WHATSAPP_HREF}>message the café</a> with the purchase reference from Pass purchases. Check the purchase status before paying again. A full refund cancels any active pass issued for that purchase.</p>
        <h2>Prices and the daily deal</h2>
        <p>Prices can change daily. Each day one pass may be offered at a discount until midnight IST, and checkout charges the price shown when you pay. Earlier purchases are not adjusted when a price changes.</p>
        <p>When offered on the Passes page, the 10% renewal discount applies to the everyday price when you buy the same or a bigger hour pass within 7 days of a paid pass ending, or when it has 3 hours or fewer left. Each pass earns one renewal price. Only one discount applies to a purchase: the daily deal or the renewal price, whichever is cheaper.</p>
      </article>
    </div>
  </div>;
}
