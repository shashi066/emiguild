import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/auth';
import { encryptPhone } from '@/lib/crypto';
import { caseInsensitiveContains } from '@/lib/prisma-search';

export async function GET(request: Request) {
  const session = await auth();
  if (session?.user?.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const query = new URL(request.url).searchParams.get('q')?.trim().slice(0, 80);
  if (query !== undefined && query.length < 2) return NextResponse.json({ users: [] });

  try {
    const contains = query ? caseInsensitiveContains(query) : null;
    const users = await prisma.user.findMany({
      where: {
        role: 'USER',
        ...(contains && { OR: [{ name: contains }, { email: contains }, { phone: { contains: query } }] }),
      },
      select: { id: true, name: true, email: true, phone: true },
      orderBy: { name: 'asc' },
      ...(contains && { take: 8 }),
    });
    const encryptedUsers = users.map((user) => ({
      ...user,
      phone: encryptPhone(user.phone),
    }));
    return NextResponse.json({ users: encryptedUsers }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (err) {
    console.error('[/api/admin/passes/users] DB error:', err);
    if (query !== undefined) return NextResponse.json({ error: 'Could not search customers.' }, { status: 503 });
    return NextResponse.json({ users: [] });
  }
}
