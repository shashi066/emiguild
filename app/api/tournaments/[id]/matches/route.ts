import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { lifecycleJson } from '@/lib/lifecycle/http';
import { canReadTournaments, tournamentHiddenResponse } from '@/lib/tournament-visibility';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!await canReadTournaments()) return tournamentHiddenResponse();
  const { id } = await params;
  
  const matches = await prisma.tournamentMatch.findMany({
    where: { tournamentId: id },
    include: {
      player1: true,
      player2: true,
      winner: true,
    },
    orderBy: [{ round: 'asc' }, { matchIndex: 'asc' }],
  });
  
  return lifecycleJson({ matches });
}
