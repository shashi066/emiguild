import { RevenueAccessProvider } from '@/components/admin/RevenueAccess';
import { getAdminRevenuePageAccess } from '@/lib/admin-revenue-page';
import '@/components/admin/revenue-access.css';
import { AdminSidebar } from '@/components/admin/AdminSidebar';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { userId, loginId, access } = await getAdminRevenuePageAccess();

  return (
    <RevenueAccessProvider key={loginId ?? userId} userId={userId} loginId={loginId} initial={access}>
      <div className="admin-layout">
        <AdminSidebar />
        <div className="admin-content">{children}</div>
      </div>
    </RevenueAccessProvider>
  );
}
