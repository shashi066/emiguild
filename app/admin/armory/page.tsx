import { DEFAULT_ASCENSION } from '@/lib/ascension-settings';
import { AdminArmory } from '@/components/admin/AdminArmory';
import { getArmoryAdminConfig, serializeArmoryAdminConfig } from '@/lib/armory';

export const metadata = { title: 'Artifacts Admin' };

export default async function AdminArmoryPage() {
  try {
    const initialConfig = await getArmoryAdminConfig();
    return <AdminArmory defaults={DEFAULT_ASCENSION} initialConfig={JSON.parse(JSON.stringify(serializeArmoryAdminConfig(initialConfig)))} />;
  } catch (error) {
    console.error('Artifacts admin server config failed:', error);
    return <AdminArmory defaults={DEFAULT_ASCENSION} initialError="Artifacts needs a dev server restart after Prisma generation." />;
  }
}
