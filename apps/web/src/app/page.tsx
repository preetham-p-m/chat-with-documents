import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { UserDTO } from '@docchat/shared';
import { WorkspaceClient } from '@/components/WorkspaceClient';

export const dynamic = 'force-dynamic';

const API_INTERNAL_URL = process.env.API_INTERNAL_URL || 'http://localhost:4000';

export default async function HomePage() {
  const cookieStore = await cookies();
  const sid = cookieStore.get('sid')?.value;
  if (!sid) {
    redirect('/login');
  }

  let user: UserDTO | null = null;
  try {
    const res = await fetch(`${API_INTERNAL_URL}/api/auth/me`, {
      headers: { cookie: `sid=${sid}` },
      cache: 'no-store',
    });
    if (res.ok) {
      const data = (await res.json()) as { user: UserDTO };
      user = data.user;
    }
  } catch {
    // Backend may still be booting or unreachable
  }

  if (!user) {
    redirect('/login');
  }

  return <WorkspaceClient user={user} />;
}
