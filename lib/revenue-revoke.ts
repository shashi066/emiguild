import { prisma } from './prisma';

export async function revenueSessionKey(userId: string, sessionId: string) {
  const bytes = new TextEncoder().encode(JSON.stringify(['revenue-session-v1', userId, sessionId]));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
}

export async function revokeRevenueAccess(userId: string, sessionId: string) {
  if (!userId || !sessionId) return;
  const sessionKey = await revenueSessionKey(userId, sessionId);
  await prisma.revenueAccess.deleteMany({ where: { sessionKey, userId } });
}
