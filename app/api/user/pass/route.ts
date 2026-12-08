import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/auth';
import { isGuildMembershipType } from '@/lib/guild-membership';
import { loadCachedGuildMembershipPlans } from '@/lib/public-catalog-cache';

// GET /api/user/pass — get current user's active pass
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ pass: null, passes: [] });
  }

  try {
    const now = new Date();
    const includeHistory = req.nextUrl.searchParams.get('history') === '1';

    // Auto-expire any passes that have passed their expiresAt date
    await prisma.userPass.updateMany({
      where: {
        userId: session.user.id,
        status: 'ACTIVE',
        expiresAt: { lt: now },
      },
      data: { status: 'EXPIRED' },
    });

    const activePasses = await prisma.userPass.findMany({
      where: includeHistory
        ? { userId: session.user.id }
        : {
            userId: session.user.id,
            status: 'ACTIVE',
            expiresAt: { gte: now },
          },
      include: {
        bookings: {
          where: { passHoursDeducted: { gt: 0 } },
          select: {
            id: true, date: true, startTime: true, endTime: true,
            passHoursDeducted: true, status: true,
            station: { select: { name: true } },
          },
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: { purchasedAt: 'desc' },
    });

    const firstPass = activePasses.find((pass) =>
      pass.status === 'ACTIVE' && pass.expiresAt >= now
      && !isGuildMembershipType(pass.passType)
    );
    const pass = firstPass ?? null;

    const plans = includeHistory && activePasses.some(owned => isGuildMembershipType(owned.passType))
      ? await loadCachedGuildMembershipPlans()
      : [];
    const passes = includeHistory
      ? activePasses.map(owned => ({
        ...owned,
        canRenewMembership: plans.some(plan => plan.type === owned.passType && plan.isActive),
      }))
      : activePasses;
    return NextResponse.json({ pass, passes });
  } catch (err) {
    console.error('[/api/user/pass] DB error:', err);
    return NextResponse.json({ pass: null, passes: [] });
  }
}
