import AdminReferences from '@/components/AdminReferences.js';
import { requirePage } from '@/lib/session.js';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Reference scripts · Hotel Tech Report' };

export default async function ReferencesPage() {
  await requirePage('admin');
  return <AdminReferences />;
}
