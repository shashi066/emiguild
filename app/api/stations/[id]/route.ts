import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/auth';
import { invalidateAssistantKnowledge } from '@/lib/assistant/knowledge-cache';
import { invalidateStationRates } from '@/lib/public-catalog-cache';
import { isPsvr2Station, psvr2RatesSchema } from '@/lib/station-booking';

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session || session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }
  const { id } = await params;

  try {
    const body = await req.json();
    const current = await prisma.station.findUnique({ where: { id }, select: { bookingProfile: true } });
    if (!current) return NextResponse.json({ error: 'Station not found' }, { status: 404 });
    const psvr2 = isPsvr2Station(current);
    const rates = psvr2 && body.psvr2Rates !== undefined ? psvr2RatesSchema.safeParse(body.psvr2Rates) : null;
    if (rates && !rates.success) {
      return NextResponse.json({ error: 'Enter a positive whole-rupee price for each PSVR2 package.' }, { status: 400 });
    }
    const station = await prisma.station.update({
      where: { id },
      data: {
        ...(body.name        != null && body.name        !== '' && { name: body.name }),
        ...(body.description != null && body.description !== '' && { description: body.description }),
        ...(body.specs       != null && body.specs       !== '' && { specs: body.specs }),
        ...(!psvr2 && body.hourlyRate  != null && { hourlyRate:  parseFloat(String(body.hourlyRate)) }),
        ...(!psvr2 && body.minDuration != null && { minDuration: parseFloat(String(body.minDuration)) }),
        ...(body.position    != null && { position:    parseInt(String(body.position), 10) }),
        ...(!psvr2 && body.hasControllers != null && { hasControllers: Boolean(body.hasControllers) }),
        ...(rates?.success && { psvr2Rates: JSON.stringify(rates.data), hourlyRate: rates.data.extended }),
        ...(body.isActive    != null && { isActive: body.isActive }),
      },
    });

    invalidateAssistantKnowledge();
    invalidateStationRates();
    return NextResponse.json({ station });
  } catch (err) {
    console.error('[PATCH /api/stations/:id]', err);
    return NextResponse.json({ error: 'Failed to update station', detail: String(err) }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session || session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }
  const { id } = await params;

  await prisma.station.update({ where: { id }, data: { isActive: false } });
  invalidateAssistantKnowledge();
  invalidateStationRates();
  return NextResponse.json({ success: true });
}
