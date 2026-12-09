import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { randomUUID } from 'node:crypto';
import { prisma } from '../../lib/prisma';
import { revealMine, collectMine, getMineState, getMineAdmin, MINES_ENABLED_KEY } from '../../lib/guess-36-mines';
import { grantGuessReviewBonus } from '../../lib/guess-36-bonuses';
import { getIstDateKey } from '../../lib/guess-36-clock';
import { generateMineBoard, MINE_RULES, mineTicketExpiry, parseMineBoard, parseMineRevealed } from '../../lib/guess-36-mines-rules';
import { drawGuess36Round, getGuess36Current, redeemGuess36Ticket, getGuess36AdminData } from '../../lib/guess-36';
import { guess36Progress } from '../../lib/lifecycle/games';
import { fingerprint } from '../../lib/november';
import { getCounterPlayTime, getPlayTimeBalance, redeemCounterPlayTime } from '../../lib/play-time';
const url = process.env.DATABASE_URL ?? '';
if (url !== process.env.MINES_TEST_DATABASE_URL || !/mines[-_]test|emiguild_mines_/.test(url)) throw Error('Use an explicit disposable Mines database.');
after(() => prisma.$disconnect());
const now = new Date('2087-04-15T12:00:00+05:30');
const date = '2087-04-15';
const fixed = (max: number) => max - 1;
const later = (seconds: number) => new Date(now.getTime() + seconds * 1000);
async function setting(value: boolean) { await prisma.setting.upsert({ where: { key: MINES_ENABLED_KEY }, create: { key: MINES_ENABLED_KEY, value: String(value) }, update: { value: String(value) } }); }
async function owner() { await setting(true); return prisma.user.create({ data: { name: 'Mines fixture', email: `${randomUUID()}@example.test`, password: 'fixture' } }); }
function token(userId: string, earnedAt = now, expiresAt = mineTicketExpiry(earnedAt)) {
 return prisma.guess36Token.create({ data: { userId, source: 'ADMIN', sourceRefId: randomUUID(), earnedAt, expiresAt } });
}
function start(id: string, index = 0, at = now, requestId = randomUUID(), mode: 'TOKEN' | 'PRACTICE' = 'TOKEN') {
 return revealMine(id, { date: getIstDateKey(at), index, requestId, mode }, at, fixed);
}
async function player() { const user = await owner(); await token(user.id); return user; }
const pick = (id: string, run: {id: string; version: number; date: string}, index: number, at = now) => revealMine(id,{ date: run.date, index, runId: run.id, version: run.version },at,fixed);

test('board distribution, validated 36-bit-safe serialization, and following-day IST expiry', () => {
 for(let sample=0;sample<50;sample++) { const b=generateMineBoard(max=>Math.floor(Math.random()*max)); assert.equal(b.filter(c=>c==='GREEN').length,5);assert.equal(b.filter(c=>c==='RED').length,5);assert.equal(b.filter(c=>c==='YELLOW').length,26);assert.deepEqual(parseMineBoard(JSON.stringify(b)),b); }
 assert.deepEqual(parseMineRevealed('[0,31,32,35]'),[0,31,32,35]);
 assert.throws(()=>parseMineRevealed('[1,1]'));assert.throws(()=>parseMineBoard('[]'));assert.throws(()=>generateMineBoard(()=>100));
 assert.equal(mineTicketExpiry(new Date('2026-12-31T23:59:59+05:30')).toISOString(),'2027-01-01T18:30:00.000Z');
 assert.equal(MINE_RULES.rewards[4].name,'Bronze Pass (10 Hours)');
});
test('first reveal spends a token once, and continuation keeps the board private',async()=>{
 const u=await owner();const paid = await token(u.id); const requestId = randomUUID();
 assert.equal((await getMineState(u.id, now)).eligibility.tokenCount, 1);
 const run=await start(u.id,35,now,requestId);assert.equal(run.status,'ACTIVE');assert.equal(run.greens,0);assert.deepEqual(run.tiles,[{index:35,color:'YELLOW'}]);
 const spent = await prisma.guess36Token.findUniqueOrThrow({ where: { id: paid.id } });
 assert.equal(spent.spentRunId, run.id);
 assert.equal(spent.usedAt?.getTime(), now.getTime());
 assert.equal((await getMineState(u.id, now)).eligibility.tokenCount, 0);
 const stored=await prisma.guess36Entry.findUniqueOrThrow({where:{id:run.id}});
 const next=await pick(u.id,run,0);assert.equal(next.greens,1);assert.equal(next.reward?.value,15);
 assert.equal((await prisma.guess36Entry.findUniqueOrThrow({where:{id:run.id}})).mineBoard,stored.mineBoard);
 const replay=await start(u.id,35,now,requestId);assert.equal(replay.tiles.length,2,'first-request retry cannot pick another tile');
 await assert.rejects(() => start(u.id, 1, now, requestId), /different action/);
 const state=await getMineState(u.id,now);assert.equal(state.run?.id,run.id);assert.equal(state.run?.tiles.length,2);assert.equal('history' in state,false);assert.equal('legacyHistory' in state,false);
 assert.doesNotMatch(JSON.stringify(state),/mineBoard|mineRules|mineRate|userId|password|code/);
 await assert.rejects(()=>getMineState(u.id,now,run.id),/Finish the run/);
});
test('an in-flight pre-token FREE run and its saved first-pick receipt still settle', async () => {
 const u = await owner();
 const round = await prisma.guess36Round.upsert({ where: { roundDate: date }, create: { roundDate: date }, update: {} });
 const existing = await prisma.guess36Entry.create({ data: {
  userId: u.id, roundId: round.id, gameMode: 'MINES', selectionType: null, attemptKey: 'FREE',
  mineBoard: JSON.stringify(generateMineBoard(fixed)), mineRevealed: '[0]', mineStatus: 'ACTIVE',
  mineStartedAt: now, mineExpiresAt: later(90), mineVersion: 1, mineRules: JSON.stringify(MINE_RULES),
 } });
 const requestId = randomUUID();
 await prisma.rewardReceipt.create({ data: {
  actorId: u.id, operation: 'GUESS36_START', requestId, fingerprint: fingerprint({ date, index: 0 }),
  response: JSON.stringify({ runId: existing.id }),
 } });
 const replay = await revealMine(u.id, { date, index: 0, requestId }, now, fixed);
 assert.equal(replay.id, existing.id);
 assert.equal((await getMineState(u.id, now, undefined, undefined, requestId)).run?.id, existing.id);
 assert.equal((await collectMine(u.id, { runId: replay.id, version: replay.version }, now)).playTimeCredit?.minutes, 15);
 assert.equal((await getMineState(u.id, now)).eligibility.tokenCount, 0);
 await assert.rejects(() => start(u.id, 0), { code: 'NO_TOKEN' });
});
test('each reward replaces the previous reward; retries recover minutes or a Bronze ticket once',async()=>{
 for(let target=1;target<=5;target++) {
  const u=await player();let run=await start(u.id);
  for(let i=1;i<target;i++)run=await pick(u.id,run,i);
  assert.equal(run.greens,target);assert.equal(run.reward?.name,MINE_RULES.rewards[target-1].name);
  if(target<5)run=await collectMine(u.id,{runId:run.id,version:run.version},now);
  assert.equal(run.status,target===5?'COMPLETED':'COLLECTED');
  const again=await collectMine(u.id,{runId:run.id,version:0},later(1));
  const source={source:'GUESS_36',sourceRefId:run.id};
  if(target===5){
   assert.equal(run.playTimeCredit,undefined);assert.ok(run.ticketId);assert.equal(again.ticketId,run.ticketId);
   assert.equal(await prisma.armoryTicket.count({where:source}),1);
   assert.equal(await prisma.playTimeCredit.count({where:source}),0);
   const ticket=await prisma.armoryTicket.findUniqueOrThrow({where:{id:run.ticketId}});
   assert.equal(ticket.expiresAt.toISOString(),mineTicketExpiry(now).toISOString());
   const snap=JSON.parse(ticket.rewardSnapshot);assert.equal(snap.reward.name,run.reward?.name);assert.equal(snap.passType,'BRONZE');
   assert.equal((await redeemGuess36Ticket(ticket.id,now)).status,'REDEEMED');assert.equal((await redeemGuess36Ticket(ticket.id,now)).status,'REDEEMED');
  } else {
   assert.equal(run.ticketId,null);assert.equal(again.ticketId,null);
   assert.ok(run.playTimeCredit);assert.equal(run.playTimeCredit.minutes,run.reward?.value);
   assert.equal(run.playTimeCredit.expiresAt,mineTicketExpiry(now).toISOString());
   assert.deepEqual(again.playTimeCredit,run.playTimeCredit);
   assert.equal(await prisma.playTimeCredit.count({where:source}),1);
   assert.equal(await prisma.armoryTicket.count({where:source}),0);
  }
  const inspect=await getMineState(u.id,now,run.id);assert.equal(inspect.run?.tiles.length,36);
 }
});
test('red loses uncollected progress, including a first-tile trap; no zero-green collection',async()=>{
 const u=await player();let run=await start(u.id,10);await assert.rejects(()=>collectMine(u.id,{runId:run.id,version:run.version},now),/Find a green/);
 run=await pick(u.id,run,0);run=await pick(u.id,run,5);assert.equal(run.status,'LOST');assert.equal(run.reward,null);assert.equal(run.ticketId,null);
 const retry=await pick(u.id,run,1);assert.equal(retry.status,'LOST');assert.equal(retry.tiles.length,3);
 const other=await player();assert.equal((await start(other.id,5)).status,'LOST');
 await assert.rejects(() => start(other.id, 0), { code: 'NO_TOKEN' });
});
test('practice starts stay closed and committed practice runs can finish without awards', async t => {
 const previous = process.env.GUESS36_UNLIMITED_RETRIES;
 t.after(() => {
  if (previous === undefined) delete process.env.GUESS36_UNLIMITED_RETRIES;
  else process.env.GUESS36_UNLIMITED_RETRIES = previous;
 });
 process.env.GUESS36_UNLIMITED_RETRIES = 'true';
 const user = await owner();
 await assert.rejects(() => start(user.id, 5, now, randomUUID(), 'PRACTICE'), { code: 'PRACTICE_UNAVAILABLE' });
 await assert.rejects(() => start(user.id, 5), { code: 'NO_TOKEN' });
 const paid = await token(user.id);
 await assert.rejects(() => start(user.id, 5, now, randomUUID(), 'PRACTICE'), { code: 'PRACTICE_UNAVAILABLE' });
 assert.equal(await prisma.guess36Entry.count({ where: { userId: user.id } }), 0);
 assert.equal(await prisma.rewardReceipt.count({ where: { actorId: user.id } }), 0);
 assert.equal('unlimitedRetries' in (await getMineState(user.id, now)).eligibility, false);

 const round = await prisma.guess36Round.upsert({ where: { roundDate: date }, create: { roundDate: date }, update: {} });
 for (const initialGreens of [1, 4]) {
  const requestId = randomUUID();
  const previousRun = await prisma.guess36Entry.create({ data: {
   userId: user.id, roundId: round.id, gameMode: 'MINES', selectionType: null, attemptKey: `TEST:${requestId}`,
   mineBoard: JSON.stringify(generateMineBoard(fixed)), mineStatus: 'ACTIVE', mineRules: JSON.stringify(MINE_RULES),
   mineRevealed: JSON.stringify(Array.from({ length: initialGreens }, (_, index) => index)),
   mineStartedAt: now, mineExpiresAt: later(90), mineVersion: initialGreens,
  } });
  await prisma.rewardReceipt.create({ data: {
   actorId: user.id, operation: 'GUESS36_START', requestId, fingerprint: fingerprint({ date, index: 0, mode: 'PRACTICE' }),
   response: JSON.stringify({ runId: previousRun.id }),
  } });
  assert.equal((await start(user.id, 0, now, requestId, 'PRACTICE')).id, previousRun.id);
  const recovered = await getMineState(user.id, now, undefined, undefined, requestId);
  assert.equal(recovered.run?.id, previousRun.id);
  assert.equal(recovered.eligibility.tokenCount, 1);
  const result = initialGreens === 1
   ? await collectMine(user.id, { runId: previousRun.id, version: previousRun.mineVersion }, now)
   : await pick(user.id, { id: previousRun.id, date, version: previousRun.mineVersion }, 4);
  assert.equal(result.practice, true);
  assert.equal(result.status, initialGreens === 1 ? 'COLLECTED' : 'COMPLETED');
  assert.ok(result.reward);
  assert.equal(result.ticketId, null);
  assert.equal(result.playTimeCredit, undefined);
 }
 assert.equal(await prisma.armoryTicket.count({ where: { userId: user.id, source: 'GUESS_36' } }), 0);
 assert.equal(await prisma.playTimeCredit.count({ where: { userId: user.id, source: 'GUESS_36' } }), 0);
 assert.equal((await prisma.guess36Token.findUniqueOrThrow({ where: { id: paid.id } })).usedAt, null);
 const real = await start(user.id);
 assert.equal(real.practice, undefined);
 assert.ok((await collectMine(user.id, { runId: real.id, version: real.version }, now)).playTimeCredit);
 assert.equal((await getMineState(user.id, now)).eligibility.tokenCount, 0);
});
test('duplicate and conflicting reveals are serialized; collection races cannot duplicate awards',async()=>{
 const u=await player();let run=await start(u.id);
 const duplicate=await Promise.all([pick(u.id,run,1),pick(u.id,run,1)]);assert.equal(duplicate[0].version,duplicate[1].version);assert.equal(duplicate[0].greens,2);run=duplicate[0];
 const conflict=await Promise.allSettled([pick(u.id,run,2),pick(u.id,run,3)]);assert.equal(conflict.filter(r=>r.status==='fulfilled').length,1);
 run=(await getMineState(u.id,now)).run!;
 await Promise.allSettled([collectMine(u.id,{runId:run.id,version:run.version},now),pick(u.id,run,5)]);
 const final=(await getMineState(u.id,now,undefined,run.id)).run!;assert.ok(['COLLECTED','LOST'].includes(final.status));
 assert.equal((await getMineState(u.id,now)).run,null,'reload drops a finished run');
 const source={sourceRefId:run.id,source:'GUESS_36'};
 assert.equal(await prisma.playTimeCredit.count({where:source}),final.status==='COLLECTED'?1:0);
 assert.equal(await prisma.armoryTicket.count({where:source}),0);
});
test('ownership, stale versions/dates, invalid positions and bounded persistent action limits',async()=>{
 const u=await player();const other=await owner();const run=await start(u.id);
 await assert.rejects(()=>pick(other.id,run,1),/Run not found/);await assert.rejects(()=>collectMine(other.id,{runId:run.id,version:run.version},now),/Run not found/);
 await assert.rejects(()=>getMineState(other.id,now,run.id),/Run not found/);
 await assert.rejects(()=>pick(u.id,{...run,version:999},1),/run changed/);
 await assert.rejects(()=>pick(u.id,run,36),/Choose a tile/);
 await assert.rejects(()=>revealMine(u.id,{date:'2087-04-14',index:0,requestId:randomUUID(),mode:'TOKEN'},now),/new day/);
 await prisma.guess36Entry.update({where:{id:run.id},data:{mineRateAt:now,mineRateCount:90}});
 await assert.rejects(()=>pick(u.id,run,1),/Too many actions/);
 assert.equal((await pick(u.id,run,0,later(61))).greens,1);
});
test('timeout rejects extra reveals and uses original deadline for expiry despite delayed recovery',async()=>{
 const u=await player();const run=await start(u.id);const late=new Date('2087-04-20T12:00:00+05:30');
 const result=await pick(u.id,run,1,late);assert.equal(result.status,'TIMED_OUT');assert.equal(result.greens,1);assert.equal(result.tiles.length,1);
 assert.equal(result.ticketId,null);assert.ok(result.playTimeCredit);
 const credit=await prisma.playTimeCredit.findUniqueOrThrow({where:{id:result.playTimeCredit.id}});
 assert.equal(credit.earnedAt.toISOString(),later(90).toISOString());
 assert.equal(credit.expiresAt.toISOString(),mineTicketExpiry(later(90)).toISOString());
 const no=await player();const empty=await start(no.id,10);assert.equal((await collectMine(no.id,{runId:empty.id,version:empty.version},later(90))).reward,null);
});

test('wallet, counter quote, and direct counter redemption settle due runs without opening Guess 36', async () => {
 const walletOwner = await player();
 const walletRun = await start(walletOwner.id);
 assert.equal((await getPlayTimeBalance(walletOwner.id, later(89))).minutes, 0);
 const balances = await Promise.all([getPlayTimeBalance(walletOwner.id, later(91)), getPlayTimeBalance(walletOwner.id, later(91))]);
 assert.deepEqual(balances.map(balance => balance.minutes), [15, 15]);
 const walletCredit = await prisma.playTimeCredit.findUniqueOrThrow({ where: { source_sourceRefId: { source: 'GUESS_36', sourceRefId: walletRun.id } } });
 assert.equal(walletCredit.earnedAt.toISOString(), later(90).toISOString());
 assert.equal(walletCredit.expiresAt.toISOString(), mineTicketExpiry(later(90)).toISOString());

 const station = await prisma.station.create({ data: { name: 'Solo PS5', description: 'Fixture', specs: 'PS5', hourlyRate: 150 } });
 const admin = await prisma.user.create({ data: { name: 'Counter Staff', email: `${randomUUID()}@example.test`, password: 'fixture', role: 'ADMIN' } });
 const booking = (userId: string) => prisma.booking.create({ data: {
   userId, stationId: station.id, date, startTime: '12:00', endTime: '13:00', duration: 1, totalPrice: 150, status: 'CHECKED_IN',
 } });

 const quotedOwner = await player();
 await start(quotedOwner.id);
 const quotedBooking = await booking(quotedOwner.id);
 assert.equal((await getCounterPlayTime(quotedBooking.id, later(91))).maxMinutes, 15);

 const redeemingOwner = await player();
 const redeemingRun = await start(redeemingOwner.id);
 const redeemingBooking = await booking(redeemingOwner.id);
 await assert.rejects(redeemCounterPlayTime(admin.id, redeemingBooking.id, 20, () => later(91)), { code: 'PLAY_TIME_BALANCE' });
 assert.equal(await prisma.playTimeCredit.count({ where: { source: 'GUESS_36', sourceRefId: redeemingRun.id } }), 0, 'a rejected redemption rolls back timeout settlement');
 const redeemed = await redeemCounterPlayTime(admin.id, redeemingBooking.id, 15, () => later(91));
 assert.equal(redeemed.usedMinutes, 15);
 assert.equal(redeemed.minutes, 0);
 assert.deepEqual(await redeemCounterPlayTime(admin.id, redeemingBooking.id, 15, () => later(91)), redeemed);
 assert.equal(await prisma.playTimeCredit.count({ where: { source: 'GUESS_36', sourceRefId: redeemingRun.id } }), 1);
});

test('pause blocks new starts, preserves active rules, and state access recovers timeout',async()=>{
 const u=await player();const run=await start(u.id);const other=await player();await setting(false);
 await assert.rejects(()=>start(other.id),/paused/);assert.equal((await pick(u.id,run,1)).greens,2);
 const state=await getMineState(u.id,later(91));assert.equal(state.run?.status,'TIMED_OUT');assert.equal(state.run?.reward?.value,30);
 assert.equal((await getMineState(u.id,later(92))).run,null,'timeout result is shown once, then a reload starts fresh');
 const replay=await getMineState(u.id,later(92),undefined,state.run!.id);
 assert.ok(state.run?.playTimeCredit);assert.deepEqual(replay.run?.playTimeCredit,state.run.playTimeCredit);
});
test('cross-midnight runs keep deadline and resolve before the next day begins',async()=>{
 const u=await owner();const before=new Date('2087-04-16T23:59:40+05:30');
 await token(u.id, before);
 const run=await start(u.id,0,before);
 const after=new Date('2087-04-17T00:00:10+05:30');assert.equal((await getMineState(u.id,after)).run?.id,run.id);
 const first=await start(u.id,1,after);assert.equal(first.id,run.id);assert.equal(first.tiles.length,1);
 await collectMine(u.id,{runId:run.id,version:run.version},after);
 await assert.rejects(() => start(u.id,0,after), { code: 'NO_TOKEN' });
 await token(u.id,after);
 const next=await start(u.id,0,after);assert.notEqual(next.id,run.id);
});

test('owned recovery retains an older wallet credit without revealing the board',async()=>{
 const u=await owner();const other=await owner();const before=new Date('2087-06-01T23:59:40+05:30');
 await token(u.id,before);
 const run=await start(u.id,0,before);
 const after=new Date('2087-06-02T00:01:11+05:30');
 const resumed=await getMineState(u.id,after);assert.equal(resumed.run?.id,run.id);assert.equal(resumed.run?.status,'TIMED_OUT');assert.equal(resumed.run?.tiles.length,1);
 const recovered=await getMineState(u.id,after,undefined,run.id);
 assert.ok(resumed.run?.playTimeCredit);assert.deepEqual(recovered.run?.playTimeCredit,resumed.run.playTimeCredit);
 assert.equal(recovered.run?.ticketId,null);assert.equal(recovered.date,'2087-06-02');
 await assert.rejects(()=>getMineState(other.id,after,undefined,run.id),/Run not found/);
 await assert.rejects(()=>getMineState(null,after,undefined,run.id),/Sign in/);
 await assert.rejects(()=>getMineState(u.id,after,run.id,run.id),/Choose recovery/);
 assert.equal((await getMineState(u.id,after)).run,null,'today view is available without consuming an attempt');
 await token(u.id,after);
 const today=await start(u.id,10,after);assert.notEqual(today.id,run.id);
 assert.equal((await getMineState(u.id,after,undefined,run.id)).run?.id,run.id);
 assert.equal((await getMineState(u.id,after)).run?.id,today.id);
});
test('already settled Mines time tickets keep their original redemption',async()=>{
 const u=await player();const run=await start(u.id);
 const reward=MINE_RULES.rewards[0];
 await prisma.guess36Entry.update({where:{id:run.id},data:{
  mineStatus:'COLLECTED',mineSettledAt:now,mineReward:JSON.stringify(reward),
 }});
 const ticket=await prisma.armoryTicket.create({data:{
  userId:u.id,source:'GUESS_36',sourceRefId:run.id,code:`G36-HISTORIC-${randomUUID()}`,
  claimDate:date,claimedAt:now,expiresAt:mineTicketExpiry(now),
  rewardSnapshot:JSON.stringify({mode:'MINES',reward,rewardType:'GAMING_TIME',gamingMinutes:15,description:reward.name}),
 }});
 const recovered=await getMineState(u.id,now,undefined,run.id);
 assert.equal(recovered.run?.ticketId,ticket.id);assert.equal(recovered.run?.playTimeCredit,undefined);
 assert.equal((await redeemGuess36Ticket(ticket.id,now)).status,'REDEEMED');
 const again=await collectMine(u.id,{runId:run.id,version:run.version},now);
 assert.equal(again.ticket?.status,'REDEEMED');
 assert.equal(await prisma.playTimeCredit.count({where:{source:'GUESS_36',sourceRefId:run.id}}),0);
});
test('legacy records stay readable and have no effect on token eligibility',async()=>{
 const u=await owner();const round=await prisma.guess36Round.upsert({where:{roundDate:date},create:{roundDate:date},update:{}});
 await prisma.guess36Entry.create({data:{userId:u.id,roundId:round.id,selectionType:'NUMBER',selectionValue:12}});
 await assert.rejects(()=>start(u.id),{code:'NO_TOKEN'});
 assert.equal((await getMineState(u.id,now)).eligibility.tokenCount,0);
 const legacy=await getGuess36Current({id:u.id,role:'USER'},now,{readOnly:true});assert.equal(legacy.today.entry?.selection.type,'NUMBER');
 await token(u.id);
 assert.equal((await start(u.id,5)).status,'LOST');
 const mines=await player();await start(mines.id);const mineLegacy=await getGuess36Current({id:mines.id,role:'USER'},now,{readOnly:true});assert.equal(mineLegacy.today.entry,null);
 await drawGuess36Round(date,new Date('2087-04-16T12:00:00+05:30'),{randomInt:()=>12});
 assert.equal((await getGuess36AdminData({roundDate:date,now:new Date('2087-04-16T12:00:00+05:30')})).items.every(i=>i.selection.type==='NUMBER'),true);
});
test('admin history never returns boards; Vault uses Guild Expedition facts without adding new panels',async()=>{
 const u=await player();await start(u.id);const admin=await getMineAdmin(1,now);assert.ok(admin.total>0);assert.doesNotMatch(JSON.stringify(admin),/mineBoard|mineRevealed|mineRules/);
 const vault=(await guess36Progress(u.id,now)).game;assert.equal(vault.status,'active');assert.equal(vault.action,'Resume Expedition');assert.match(vault.summary,/1\/5/);
});

test('legacy draw does not publish a fabricated result for a Mines-only round',async()=>{
 const u=await owner();const at=new Date('2087-05-01T12:00:00+05:30');
 await token(u.id,at);
 const run=await start(u.id,0,at);
 const draw=await drawGuess36Round('2087-05-01',new Date('2087-05-02T12:00:00+05:30'),{randomInt:()=>1});
 assert.equal(draw.winningNumber,null);assert.equal(draw.status,'OPEN');
 assert.equal((await prisma.guess36Entry.findUniqueOrThrow({where:{id:run.id}})).mineStatus,'ACTIVE');
});
