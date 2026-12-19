'use client';

import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { RevenueToggle } from './RevenueAccess';

export function DashboardHeaderActions() {
  return (
    <div className="revenue-actions">
      <RevenueToggle />
      <Link href="/admin/bookings" className="btn btn-primary" id="admin-view-all-btn" style={{ height: 42, display: 'inline-flex', alignItems: 'center' }}>
        View All Bookings
        <ChevronRight size={16} />
      </Link>
    </div>
  );
}
