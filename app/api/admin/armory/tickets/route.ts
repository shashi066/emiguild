import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { getArmoryConsumedSets, lookupArmoryTicket } from '@/lib/armory';
import { prisma } from '@/lib/prisma';
import { caseInsensitiveContains } from '@/lib/prisma-search';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session || session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const params = new URL(req.url).searchParams;
  const date = params.get('date') ?? '';
  const code = params.get('code') ?? '';

  if (params.has('q')) {
    const query = params.get('q')!.trim();
    if (query.length < 2 || query.length > 120) {
      return NextResponse.json({ error: 'Enter 2–120 characters of the player’s name or email.' }, { status: 400 });
    }
    const match = caseInsensitiveContains(query);
    const cursor = params.get('after');
    if (cursor && !/^[\w-]{1,128}$/.test(cursor)) {
      return NextResponse.json({ error: 'Invalid ticket cursor.' }, { status: 400 });
    }
    const tickets = await prisma.armoryTicket.findMany({
      where: { source: 'SIGNAL_RELAY', user: { OR: [{ email: match }, { name: match }] } },
      select: {
        id: true, source: true, rewardSnapshot: true, status: true,
        claimedAt: true, expiresAt: true, redeemedAt: true,
        user: { select: { name: true, email: true } },
      },
      orderBy: [{ claimedAt: 'desc' }, { id: 'desc' }],
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      take: 21,
    });
    return NextResponse.json({ tickets: tickets.slice(0, 20), hasMore: tickets.length > 20 },
      { headers: { 'Cache-Control': 'private, no-store' } });
  }

  if (date.trim()) {
    const tickets = await getArmoryConsumedSets(date);
    return NextResponse.json({ tickets }, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (!code.trim()) {
    return NextResponse.json({ ticket: null }, { headers: { 'Cache-Control': 'no-store' } });
  }

  const ticket = await lookupArmoryTicket(code);
  return NextResponse.json({ ticket }, { headers: { 'Cache-Control': 'no-store' } });
}
