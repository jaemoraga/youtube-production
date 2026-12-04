import { redirect } from 'next/navigation';
import CodeLogin from '@/components/CodeLogin.js';
import { ADMIN_DOMAIN, EMAIL_ENABLED } from '@/lib/config.js';
import { getSession } from '@/lib/session.js';
import { safeAdminNext } from '@/lib/next-path.js';

export const dynamic = 'force-dynamic';

export default async function AdminLogin({ searchParams }) {
  // Coming from the Claude connector's approval page: go back there after signing in.
  const next = safeAdminNext((await searchParams)?.next);
  if ((await getSession())?.r === 'admin') redirect(next || '/admin');
  return <CodeLogin as="admin" heading="HTR admin" sub={next ? `Sign in to connect Claude. For @${ADMIN_DOMAIN} team members.` : `For @${ADMIN_DOMAIN} team members.`} next={next} passwordFallback={!EMAIL_ENABLED && !next} />;
}
