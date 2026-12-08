import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/auth';
import { invalidateAssistantKnowledge } from '@/lib/assistant/knowledge-cache';
import { invalidateStationRates } from '@/lib/public-catalog-cache';
import { PSVR2_PROFILE, psvr2RatesSchema } from '@/lib/station-booking';

export async function GET() {
  const session = await auth();
  const isAdmin = session?.user?.role === 'ADMIN';
  
  // Admin gets all stations, public users only get active ones
  const stations = await prisma.station.findMany({
    where: isAdmin ? {} : { isActive: true },
    select: {
      id: true,
      name: true,
      description: true,
      specs: true,
      hourlyRate: true,
      minDuration: true,
      hasControllers: true,
      bookingProfile: true,
      psvr2Rates: true,
      imageUrl: true,
      isActive: true,
      position: true,
      createdAt: true,
      updatedAt: true,
    },
    orderBy: { position: 'asc' },
  });
  return NextResponse.json({ stations });
}

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session || session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }

  const body = await req.json();
  const { name, description, specs, hourlyRate, position, minDuration, hasControllers, bookingProfile } = body;
  const psvr2 = bookingProfile === PSVR2_PROFILE;
  const rates = psvr2 ? psvr2RatesSchema.safeParse(body.psvr2Rates) : null;

  if (!name || !description || !specs || (!psvr2 && !hourlyRate)) {
    return NextResponse.json({ error: 'All fields are required' }, { status: 400 });
  }
  if (rates && !rates.success) {
    return NextResponse.json({ error: 'Enter a positive whole-rupee price for each PSVR2 package.' }, { status: 400 });
  }

  const station = await prisma.station.create({
    data: {
      name, description, specs,
      ...(rates?.success ? {
        bookingProfile: PSVR2_PROFILE,
        psvr2Rates: JSON.stringify(rates.data),
        hourlyRate: rates.data.extended,
        minDuration: 0.25,
        hasControllers: false,
      } : {
        hourlyRate: parseFloat(hourlyRate),
        minDuration: minDuration != null ? parseFloat(minDuration) : 1,
        hasControllers: hasControllers != null ? Boolean(hasControllers) : true,
      }),
      position:       position ?? 0,
    },
  });

  invalidateAssistantKnowledge();
  invalidateStationRates();
  return NextResponse.json({ station }, { status: 201 });
}
