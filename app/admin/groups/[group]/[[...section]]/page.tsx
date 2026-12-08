import { notFound } from 'next/navigation';
import AdminPage from '../../../page';

export default function GroupPage({ params }: { params: { group: string; section?: string[] } }) {
  const { group, section = [] } = params;
  if (!['a', 'b'].includes(group) || section.length > 1 || (section.length === 1 && !['users', 'ledger'].includes(section[0]))) notFound();
  return <AdminPage />;
}
