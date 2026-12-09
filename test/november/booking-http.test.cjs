// Real handlers + isolated database, mocked session and after-response mail scheduling.
// No listener, production account, email, or external payment request is used.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { build } = require('esbuild');
const Module = require('node:module');
const path = require('node:path');
const { PrismaClient } = require('@prisma/client');
const { NextRequest } = require('next/server');
const url=process.env.DATABASE_URL||'';
if(!(url.includes('november-test') || /\/emiguild_november_[a-z0-9_]+(?:\?|$)/.test(url)) || url!==process.env.NOVEMBER_TEST_DATABASE_URL) throw new Error('Use the explicitly named disposable November database.');
const prisma=new PrismaClient();
async function route(entry) {
  const result=await build({entryPoints:[entry],bundle:true,platform:'node',format:'cjs',packages:'external',write:false,plugins:[{name:'safe-handler-fixtures',setup(b){
    b.onResolve({filter:/^@\/auth$/},()=>({path:'session',namespace:'fixture'}));
    b.onResolve({filter:/^next\/server$/},()=>({path:'response',namespace:'fixture'}));
    b.onResolve({filter:/^next\/cache$/},()=>({path:'cache',namespace:'fixture'}));
    b.onResolve({filter:/^@\/lib\/notify$/},()=>({path:'notify',namespace:'fixture'}));
    const fixtures = {
      session: 'export const auth=async()=>globalThis.__bookingFixtureSession;',
      cache: `export * from ${JSON.stringify(require.resolve('next/cache'))};export const revalidateTag=()=>{};export const unstable_cache=(read)=>read;`,
      notify: 'export const notifyAdminNewBooking=async()=>{};export const notifyUserNewBooking=async()=>{};',
      response: `export {NextRequest,NextResponse} from ${JSON.stringify(require.resolve('next/server'))};export const after=()=>{};`,
    };
    b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:fixtures[args.path],loader:'js',resolveDir:process.cwd()}));
  }}]});
  const filename=path.join(process.cwd(),'booking-fixture-route.cjs');const mod=new Module(filename,module);mod.filename=filename;mod.paths=module.paths;mod._compile(result.outputFiles[0].text,filename);return mod.exports;
}
const req=(method,body,origin='http://localhost')=>new NextRequest('http://localhost/api/bookings',{method,headers:{'Content-Type':'application/json',origin},body:JSON.stringify(body)});
test('PSVR2 bookings use the saved promotion and preserve existing totals when it changes', async (t) => {
  const capacityKey = { key: 'venue_capacity' };
  const promotionKey = { key: 'psvr2_promotion' };
  const [previousCapacity, previousPromotion] = await Promise.all([
    prisma.setting.findUnique({ where: capacityKey }),
    prisma.setting.findUnique({ where: promotionKey }),
  ]);
  try {
    const [create, update, walkin, freeze, slots, stations, stationList, settings, assistant] = await Promise.all([
      route('app/api/bookings/route.ts'),
      route('app/api/bookings/[id]/route.ts'),
      route('app/api/admin/walkin/route.ts'),
      route('app/api/admin/freeze/route.ts'),
      route('app/api/slots/route.ts'),
      route('app/api/stations/[id]/route.ts'),
      route('app/api/stations/route.ts'),
      route('app/api/admin/settings/route.ts'),
      route('lib/assistant/quote.ts'),
    ]);
    const suffix = randomUUID();
    const customer = await prisma.user.create({ data: { name: 'VR fixture', email: `vr-${suffix}@example.test`, password: 'test-only' } });
    const admin = await prisma.user.create({ data: { name: 'VR staff fixture', email: `vr-staff-${suffix}@example.test`, password: 'test-only', role: 'ADMIN' } });
    const screen = await prisma.station.create({ data: { name: 'Shared screen fixture', description: 'test', specs: 'test', hourlyRate: 100 } });
    const otherScreen = await prisma.station.create({ data: { name: 'Second shared screen fixture', description: 'test', specs: 'test', hourlyRate: 100 } });
    const regularRates = { trial: 150, standard: 300, extended: 600 };
    const headset = await prisma.station.create({ data: {
      name: 'Headset fixture', description: 'test', specs: 'test', hourlyRate: regularRates.extended, minDuration: 0.25, hasControllers: false,
      bookingProfile: 'PSVR2', psvr2Rates: JSON.stringify(regularRates),
    } });
    await prisma.setting.upsert({ where: capacityKey, create: { ...capacityKey, value: '1' }, update: { value: '1' } });
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-31T18:29:59Z') });
    const date = '2027-01-05';
    const trial = { stationId: headset.id, date, startTime: '14:15', duration: 0.25, expectedPackagePrice: 75 };
    const use = (account, role = 'USER') => { globalThis.__bookingFixtureSession = { user: { id: account.id, role } }; };
    const response = async (request, status) => {
      const result = await request;
      const body = await result.json();
      assert.equal(result.status, status, JSON.stringify(body));
      return body;
    };
    const post = (handler, payload, status) => response(handler.POST(req('POST', payload)), status);
    const getSlots = async (id) => (await response(slots.GET(new NextRequest(`http://localhost/api/slots?stationId=${id}&date=${date}`)), 200)).bookings;
    const setPromotion = (value, status = 200) => response(settings.PUT(req('PUT', [{ ...promotionKey, value: JSON.stringify(value) }])), status);
    const getStations = async () => (await response(stationList.GET(), 200)).stations;

    use(customer);
    await setPromotion({ enabled: true, percent: 50 }, 403);
    use(admin, 'ADMIN');
    await setPromotion({ enabled: true, percent: 50.5 }, 400);
    await setPromotion({ enabled: true, percent: 100 }, 400);
    await setPromotion({ enabled: true, percent: 50 });

    use(customer);
    const publicStations = await getStations();
    assert.equal(publicStations.find(station => station.id === headset.id).psvr2DiscountPercent, 50);
    assert.equal(publicStations.find(station => station.id === screen.id).psvr2DiscountPercent, undefined);
    assert.equal((await post(create, { ...trial, date: '2027-01-31' }, 400)).code, 'DATE_OUT_OF_RANGE');
    const first = (await post(create, trial, 201)).booking;
    assert.equal(first.totalPrice, 75);
    assert.equal(first.endTime, '14:30');
    assert.deepEqual(await getSlots(otherScreen.id), []);
    await post(create, { stationId: screen.id, date, startTime: '14:00', duration: 1 }, 201);
    assert.equal((await post(create, { stationId: otherScreen.id, date, startTime: '14:00', duration: 1 }, 409)).code, 'VENUE_FULL');
    assert.equal((await post(create, trial, 409)).code, 'STATION_CONFLICT');
    assert.equal((await post(create, { ...trial, startTime: '14:30', duration: 0.5, expectedPackagePrice: 150 }, 201)).booking.totalPrice, 150);
    assert.equal((await post(create, { ...trial, startTime: '15:00', duration: 1, expectedPackagePrice: 300 }, 201)).booking.totalPrice, 300);
    assert.equal((await post(create, { ...trial, startTime: '16:00', duration: 0.75 }, 400)).code, 'INVALID_PACKAGE');
    assert.equal((await post(create, { stationId: screen.id, date, startTime: '16:15', duration: 0.25 }, 400)).code, 'INVALID_SLOT_INTERVAL');
    assert.ok((await getSlots(headset.id)).every(slot => slot.status !== 'CAPACITY_BLOCKED'));

    const stationParams = { params: Promise.resolve({ id: headset.id }) };
    const rates = { ...regularRates, trial: 180 };
    await response(stations.PATCH(req('PATCH', { psvr2Rates: rates }), stationParams), 403);
    use(admin, 'ADMIN');
    await response(stations.PATCH(req('PATCH', { psvr2Rates: { ...rates, trial: 0 } }), stationParams), 400);
    const rateUpdate = await response(stations.PATCH(req('PATCH', { psvr2Rates: rates }), stationParams), 200);
    assert.deepEqual(JSON.parse(rateUpdate.station.psvr2Rates), rates);
    use(customer);
    assert.equal((await post(create, { ...trial, startTime: '16:00' }, 409)).code, 'PRICE_CHANGED');
    assert.equal((await post(create, { ...trial, startTime: '16:00', expectedPackagePrice: 90 }, 201)).booking.totalPrice, 90);

    use(admin, 'ADMIN');
    const frozen = (await post(freeze, { ...trial, startTime: '16:15' }, 201)).frozen;
    assert.equal(frozen.endTime, '16:30');
    assert.ok((await getSlots(headset.id)).some(slot => slot.startTime === '16:15' && slot.status === 'BLOCKED'));
    assert.ok((await getSlots(otherScreen.id)).every(slot => slot.startTime !== '16:15'));
    const walkinBooking = (await post(walkin, { ...trial, customerName: 'VR walk-in fixture', startTime: '14:00', expectedPackagePrice: 90 }, 201)).booking;
    assert.equal(walkinBooking.totalPrice, 90);
    await response(stations.PATCH(req('PATCH', { psvr2Rates: regularRates }), stationParams), 200);

    t.mock.timers.setTime(Date.parse('2026-12-31T18:30:00Z'));
    use(customer);
    const afterMidnight = (await post(create, { ...trial, startTime: '17:00' }, 201)).booking;
    assert.equal(afterMidnight.totalPrice, 75);
    const quoteDraft = { stationId: headset.id, date, startTime: '17:15', duration: 0.25, extraControllers: 0,
      benefitMode: 'STANDARD', notes: null, hourPassId: null, appliedBenefitType: null };
    assert.equal((await assistant.quoteBooking(customer.id, quoteDraft)).totalPrice, 75);

    use(admin, 'ADMIN');
    await setPromotion({ enabled: false, percent: 50 });
    use(customer);
    assert.equal((await getStations()).find(station => station.id === headset.id).psvr2DiscountPercent, 0);
    assert.equal((await assistant.quoteBooking(customer.id, quoteDraft)).totalPrice, 150);
    assert.equal((await post(create, { ...trial, startTime: '17:15' }, 409)).code, 'PRICE_CHANGED');
    assert.equal((await post(create, { ...trial, startTime: '17:15', expectedPackagePrice: 150 }, 201)).booking.totalPrice, 150);
    assert.equal((await post(create, { ...trial, startTime: '17:30', duration: 0.5, expectedPackagePrice: 300 }, 201)).booking.totalPrice, 300);
    assert.equal((await post(create, { ...trial, startTime: '18:00', duration: 1, expectedPackagePrice: 600 }, 201)).booking.totalPrice, 600);

    use(admin, 'ADMIN');
    const moved = (await response(update.PUT(req('PUT', {
      ...trial, startTime: '16:30', requestId: randomUUID(), expectedUpdatedAt: first.updatedAt, benefitMode: 'STANDARD',
    }), { params: Promise.resolve({ id: first.id }) }), 200)).booking;
    assert.equal(moved.totalPrice, 75);
    assert.equal(moved.endTime, '16:45');

    await setPromotion({ enabled: true, percent: 25 });
    const newWalkin = { ...trial, customerName: 'VR walk-in fixture', startTime: '16:45' };
    assert.equal((await post(walkin, newWalkin, 409)).code, 'PRICE_CHANGED');
    assert.equal((await post(walkin, { ...newWalkin, expectedPackagePrice: 112 }, 201)).booking.totalPrice, 112);
    const editDraft = { ...trial, startTime: '19:00', duration: 0.5, requestId: randomUUID(),
      expectedUpdatedAt: afterMidnight.updatedAt, benefitMode: 'STANDARD' };
    const editParams = { params: Promise.resolve({ id: afterMidnight.id }) };
    const submitEdit = (expectedPackagePrice, status) => response(update.PUT(req('PUT', { ...editDraft, expectedPackagePrice }), editParams), status);
    assert.equal((await submitEdit(150, 409)).code, 'PRICE_CHANGED');
    assert.equal((await submitEdit(225, 200)).booking.totalPrice, 225);

    await prisma.booking.update({ where: { id: first.id }, data: { paymentStatus: 'PAID' } });
    const legacyMove = await response(update.PUT(req('PUT', {
      stationId: screen.id, date, startTime: '19:00', duration: 1,
    }), { params: Promise.resolve({ id: first.id }) }), 409);
    assert.equal(legacyMove.code, 'PAID_PRICE_CHANGE');
    const retained = await prisma.booking.findUniqueOrThrow({ where: { id: first.id } });
    assert.equal(retained.stationId, headset.id);
    assert.equal(retained.totalPrice, 75);
  } finally {
    delete globalThis.__bookingFixtureSession;
    if (previousCapacity) await prisma.setting.update({ where: capacityKey, data: { value: previousCapacity.value } });
    else await prisma.setting.deleteMany({ where: capacityKey });
    if (previousPromotion) await prisma.setting.update({ where: promotionKey, data: { value: previousPromotion.value } });
    else await prisma.setting.deleteMany({ where: promotionKey });
    await prisma.$disconnect();
    if (globalThis.prisma) await globalThis.prisma.$disconnect();
  }
});

test('an owned membership still discounts bookings while its plan is hidden', async t => {
  const key = 'guild_membership_plans';
  const saved = await prisma.setting.findUnique({ where: { key } });
  try {
    const [bookings, history, assistant] = await Promise.all([
      route('app/api/bookings/route.ts'),
      route('app/api/user/pass/route.ts'),
      route('lib/assistant/quote.ts'),
    ]);
    const value = JSON.stringify({ GUILD_HERO: { isActive: false }, GUILD_MASTER: { isActive: false } });
    await prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-08T05:30:00Z') });
    const owner = await prisma.user.create({ data: {
      name: 'Membership owner', email: `${randomUUID()}@example.test`, password: 'fixture',
      passes: { create: { passType: 'GUILD_HERO', totalHours: 0, price: 499, status: 'ACTIVE',
        purchasedAt: new Date('2026-12-01T00:00:00Z'), expiresAt: new Date('2026-12-31T00:00:00Z') } },
    } });
    const station = await prisma.station.create({ data: { name: 'Membership PS5', description: 'test', specs: 'test', hourlyRate: 160 } });
    globalThis.__bookingFixtureSession = { user: { id: owner.id, role: 'USER' } };
    const owned = await history.GET(new NextRequest('http://localhost/api/user/pass?history=1'));
    assert.equal(owned.status, 200);
    const [pass] = (await owned.json()).passes;
    assert.equal(pass.passType, 'GUILD_HERO');
    assert.equal(pass.status, 'ACTIVE');
    assert.equal(pass.canRenewMembership, false);
    // A weekend booking exercises a Guild benefit without the weekday hour-pass rule.
    const draft = { stationId: station.id, date: '2026-12-12', startTime: '14:00', duration: 1, extraControllers: 0,
      benefitMode: 'GUILD', appliedBenefitType: 'GUILD_HERO' };
    const quote = await assistant.quoteBooking(owner.id, draft);
    assert.equal(quote.totalPrice, 80);
    const response = await bookings.POST(req('POST', draft));
    assert.equal(response.status, 201, await response.clone().text());
    const { booking } = await response.json();
    assert.equal(booking.totalPrice, 80);
    assert.equal(booking.appliedBenefitType, 'GUILD_HERO');
    await prisma.setting.update({ where: { key }, data: { value: JSON.stringify({ GUILD_HERO: { isActive: true } }) } });
    const visible = await history.GET(new NextRequest('http://localhost/api/user/pass?history=1'));
    assert.equal((await visible.json()).passes[0].canRenewMembership, true);
  } finally {
    delete globalThis.__bookingFixtureSession;
    if (saved) await prisma.setting.update({ where: { key }, data: { value: saved.value } });
    else await prisma.setting.deleteMany({ where: { key } });
    await prisma.$disconnect();
    if (globalThis.prisma) await globalThis.prisma.$disconnect();
  }
});

test('a café check-in grants both game tokens once and replays safely', async (t) => {
  const [bookings, tower] = await Promise.all([
    route('app/api/bookings/[id]/route.ts'),
    route('app/api/tower/grant-token/route.ts'),
  ]);
  const suffix = randomUUID();
  const createUser = (role) => prisma.user.create({ data: { name: `${role} check-in`, email: `${role}-${suffix}@example.test`, password: 'test-only', role } });
  try {
    const [admin, player, station] = await Promise.all([
      createUser('ADMIN'), createUser('USER'),
      prisma.station.create({ data: { name: 'Check-in fixture', description: 'test', specs: 'test', hourlyRate: 150 } }),
    ]);
    const createBooking = (userId, status = 'CONFIRMED') => prisma.booking.create({ data: {
      userId, status, stationId: station.id, date: '2026-12-08', startTime: '17:00', endTime: '18:00', duration: 1, totalPrice: 150,
    } });
    const [linked, another, unlinked, legacy] = await Promise.all([
      createBooking(player.id), createBooking(player.id), createBooking(null), createBooking(player.id, 'CHECKED_IN'),
    ]);
    const originalCheckIn = new Date('2026-12-08T16:00:00Z');
    await prisma.booking.update({ where: { id: legacy.id }, data: { checkedInAt: originalCheckIn } });
    const checkIn = async (id) => {
      const response = await bookings.PATCH(req('PATCH', { status: 'CHECKED_IN' }), { params: Promise.resolve({ id }) });
      assert.equal(response.status, 200, await response.clone().text());
      return (await response.json()).booking;
    };
    globalThis.__bookingFixtureSession = { user: { id: admin.id, role: 'ADMIN' } };
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-08T17:00:00Z') });

    const attempts = await Promise.all([checkIn(linked.id), checkIn(linked.id)]);
    assert.deepEqual(attempts.map(row => row.guess36TokenGranted).sort(), [false, true]);
    assert.deepEqual(attempts.map(row => row.towerTokenGranted), attempts.map(row => row.guess36TokenGranted));
    assert.ok(attempts.every(row => row.status === 'CHECKED_IN' && row.totalPrice === 150));
    const token = await prisma.guess36Token.findUniqueOrThrow({ where: { sourceRefId: `CHECK_IN:${linked.id}` } });
    assert.equal(token.userId, player.id);
    assert.equal(token.grantedById, admin.id);
    assert.equal(token.expiresAt.toISOString(), '2026-12-09T18:30:00.000Z');
    assert.equal((await checkIn(another.id)).guess36TokenGranted, true);
    const guest = await checkIn(unlinked.id);
    assert.equal(guest.guess36TokenGranted, false);
    assert.equal(guest.towerTokenGranted, false);
    const recovered = await checkIn(legacy.id);
    assert.equal(recovered.guess36TokenGranted, false);
    assert.equal(recovered.towerTokenGranted, true);
    assert.equal((await checkIn(legacy.id)).towerTokenGranted, false);
    const recoveredTower = await prisma.towerToken.findUniqueOrThrow({ where: { checkInId: legacy.id } });
    assert.equal(recoveredTower.earnedAt.toISOString(), originalCheckIn.toISOString());
    assert.equal(await prisma.guess36Token.count({ where: { userId: player.id } }), 2);

    const towerGrant = await tower.POST(req('POST', { checkInId: linked.id }));
    assert.equal(towerGrant.status, 200, await towerGrant.clone().text());
    assert.equal((await towerGrant.json()).created, false);
    const towerToken = await prisma.towerToken.findUniqueOrThrow({ where: { checkInId: linked.id } });
    assert.equal(towerToken.userId, player.id);
    assert.equal(towerToken.grantedById, admin.id);
    assert.equal(towerToken.expiresAt.toISOString(), token.expiresAt.toISOString());
  } finally {
    delete globalThis.__bookingFixtureSession;
    await prisma.$disconnect();
    if (globalThis.prisma) await globalThis.prisma.$disconnect();
  }
});

test('Happy Ticket booking handlers atomically price, replay, revalidate, restore and protect history',async()=>{
  try{
    const create=await route('app/api/bookings/route.ts');const update=await route('app/api/bookings/[id]/route.ts');const lookup=await route('app/api/admin/happy-tickets/customer/route.ts');const receipts=await route('app/api/rewards/receipts/[operation]/[requestId]/route.ts');
    const id=randomUUID();const owner=await prisma.user.create({data:{name:'Handler fixture',email:`handler-${id}@example.test`,password:'test-only'}});
    const admin=await prisma.user.create({data:{name:'Handler admin',email:`handler-admin-${id}@example.test`,password:'test-only',role:'ADMIN'}});
    const station=await prisma.station.create({data:{name:'Handler PS5',description:'test',specs:'test',hourlyRate:150}});
    const today=new Date();const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(today.getTime()+86400000));
    const expiresAt=new Date(`${date}T23:59:59.999+05:30`);
    const ticket=await prisma.happyTicket.create({data:{userId:owner.id,expiresAt,rulesSnapshot:JSON.stringify({stationIds:[station.id],days:[0,1,2,3,4,5,6],startTime:'16:00',endTime:'23:00'})}});
    for(const [key,value] of Object.entries({venue_capacity:'100',controller_price:'25',show_happy_tickets:'false'}))await prisma.setting.upsert({where:{key},create:{key,value},update:{value}});
    const payload={stationId:station.id,date,startTime:'16:00',duration:2,extraControllers:1,notes:'',benefitMode:'HAPPY_TICKET',happyTicketId:ticket.id,requestId:randomUUID()};
    globalThis.__bookingFixtureSession=null;assert.equal((await create.POST(req('POST',payload))).status,401);
    globalThis.__bookingFixtureSession={user:{id:owner.id,role:'USER'}};
    const response=await create.POST(req('POST',payload));assert.equal(response.status,201,await response.clone().text());const booking=(await response.json()).booking;
    assert.equal(booking.totalPrice,200);assert.equal(booking.happyDiscount,150);assert.equal(booking.controllerCharge,50);
    const replay=await create.POST(req('POST',payload));assert.equal((await replay.json()).booking.id,booking.id);
    assert.equal((await create.POST(req('POST',{...payload,duration:3}))).status,409);
    const params={params:Promise.resolve({id:booking.id})};
    globalThis.__bookingFixtureSession={user:{id:admin.id,role:'ADMIN'}};
    const editInput={...payload,startTime:'17:00',requestId:randomUUID(),expectedUpdatedAt:booking.updatedAt};
    const edited=await update.PUT(req('PUT',editInput),params);assert.equal(edited.status,200,await edited.clone().text());assert.equal((await edited.json()).booking.totalPrice,200);
    const adminBooking=await update.GET(new NextRequest('http://localhost/api/bookings/'+booking.id),params);assert.equal((await adminBooking.json()).booking.happyRedemptions[0].status,'APPLIED');
    const receiptResponse=await receipts.GET(new Request('http://localhost'),{params:Promise.resolve({operation:'ADMIN_BOOKING_EDIT',requestId:editInput.requestId})});assert.equal(receiptResponse.status,200);assert.equal((await receiptResponse.json()).booking.id,booking.id);
    assert.equal((await lookup.GET(new Request('http://localhost/api/admin/happy-tickets/customer?userId='+owner.id))).status,200);
    const invalid=await update.PUT(req('PUT',{...payload,duration:.5,requestId:randomUUID(),expectedUpdatedAt:booking.updatedAt}),params);assert.ok([400,409].includes(invalid.status));
    for (const method of ['PATCH','PUT','DELETE']) {
      const body=method==='PATCH'?{status:'CANCELLED'}:editInput;
      assert.equal((await update[method](req(method,body,'https://evil.example'),params)).status,403);
    }
    assert.equal((await prisma.happyTicket.findUniqueOrThrow({where:{id:ticket.id}})).status,'REDEEMED');
    await prisma.user.update({where:{id:admin.id},data:{role:'USER'}});
    assert.equal((await update.PUT(req('PUT',payload),params)).status,403);
    assert.equal((await update.PATCH(req('PATCH',{status:'CANCELLED'}),params)).status,403);
    assert.equal((await update.PATCH(req('PATCH',{status:'CHECKED_IN'}),params)).status,403);
    assert.equal((await update.DELETE(req('DELETE',{}),params)).status,403);
    assert.equal((await prisma.happyTicket.findUniqueOrThrow({where:{id:ticket.id}})).status,'REDEEMED');
    assert.equal(await prisma.happyRedemption.count({where:{bookingId:booking.id,status:'RESTORED'}}),0);

    assert.equal((await lookup.GET(new Request('http://localhost/api/admin/happy-tickets/customer?userId='+owner.id))).status,403);
    assert.equal((await receipts.GET(new Request('http://localhost'),{params:Promise.resolve({operation:'ADMIN_BOOKING_EDIT',requestId:editInput.requestId})})).status,403);
    globalThis.__bookingFixtureSession={user:{id:owner.id,role:'USER'}};
    assert.equal((await update.PATCH(req('PATCH',{status:'CANCELLED'},'https://evil.example'),params)).status,403);
    const cancelled=await update.PATCH(req('PATCH',{status:'CANCELLED'}),params);assert.equal(cancelled.status,200,await cancelled.clone().text());
    assert.equal((await prisma.happyTicket.findUniqueOrThrow({where:{id:ticket.id}})).status,'CLAIMED');
    assert.equal((await update.PATCH(req('PATCH',{status:'CANCELLED'}),params)).status,200);
    await prisma.user.update({where:{id:admin.id},data:{role:'ADMIN'}});globalThis.__bookingFixtureSession={user:{id:admin.id,role:'ADMIN'}};
    assert.equal((await update.DELETE(req('DELETE',{}),params)).status,409);
    assert.equal(await prisma.happyRedemption.count({where:{ticketId:ticket.id}}),1);
  }finally{delete globalThis.__bookingFixtureSession;await prisma.$disconnect();if(globalThis.prisma)await globalThis.prisma.$disconnect();}
});


test('Happy claim/reset handlers preserve recovery and expose compact admin refill history',async()=>{
  try{
    const claim=await route('app/api/happy-tickets/claim/route.ts');
    const reset=await route('app/api/happy-tickets/reset/route.ts');
    const state=await route('app/api/happy-tickets/route.ts');
    const publicPool=await route('app/api/happy-tickets/pool/route.ts');
    const manage=await route('app/api/admin/happy-tickets/route.ts');
    const receipts=await route('app/api/rewards/receipts/[operation]/[requestId]/route.ts');
    // Service tests use an injected future November clock; handlers use real time.
    // Remove only those disposable future refill fixtures before checking the latest real refill.
    await prisma.rewardAudit.deleteMany({where:{action:{in:['POOL_FORCE','POOL_ACTIVATE']},createdAt:{gt:new Date()}}});
    const suffix=randomUUID();
    const owner=await prisma.user.create({data:{name:'Ticket handler',email:'ticket-'+suffix+'@example.test',password:'fixture'}});
    const admin=await prisma.user.create({data:{name:'Ticket admin',email:'ticket-admin-'+suffix+'@example.test',password:'fixture',role:'ADMIN'}});
    const station=await prisma.station.create({data:{name:'Ticket handler PS5',description:'fixture',specs:'fixture',hourlyRate:150}});
    const config=JSON.stringify({stationIds:[station.id],days:[0,1,2,3,4,5,6],startTime:'00:00',endTime:'23:30'});
    await prisma.setting.upsert({where:{key:'happy_ticket_config'},create:{key:'happy_ticket_config',value:JSON.stringify({version:0,config:JSON.parse(config)})},update:{value:JSON.stringify({version:0,config:JSON.parse(config)})}});
    for(const key of ['happy_tickets_enabled','guild_resets_enabled'])await prisma.setting.upsert({where:{key},create:{key,value:'true'},update:{value:'true'}});
    const visibilityKey = 'show_happy_tickets';
    await prisma.setting.deleteMany({where:{key:visibilityKey}});
    globalThis.__bookingFixtureSession=null;
    assert.equal((await claim.POST(req('POST',{requestId:randomUUID()}))).status,401);
    const hiddenState=await state.GET();
    assert.equal(hiddenState.status,404);
    assert.deepEqual(await hiddenState.json(),{error:'Happy Tickets are temporarily unavailable.',code:'HAPPY_TICKETS_HIDDEN'});
    assert.equal((await publicPool.GET()).status,404);
    globalThis.__bookingFixtureSession={user:{id:owner.id,role:'USER'}};
    const hiddenClaim=await claim.POST(req('POST',{requestId:randomUUID()}));
    assert.equal(hiddenClaim.status,403);
    assert.equal((await hiddenClaim.json()).code,'CLAIMS_PAUSED');
    assert.equal((await prisma.user.findUniqueOrThrow({where:{id:owner.id}})).happyRateCount,0);
    await prisma.setting.create({data:{key:visibilityKey,value:'true'}});
    assert.equal((await publicPool.GET()).status,200);
    globalThis.__bookingFixtureSession=null;
    const publicData=await (await state.GET()).json();assert.equal(publicData.wallet,null);assert.equal(publicData.pool.available,0);assert.equal(publicData.pool.banked.count,0);
    assert.equal(publicData.pool.enabled,true);
    globalThis.__bookingFixtureSession={user:{id:owner.id,role:'USER'}};
    assert.equal((await claim.POST(req('POST',{requestId:randomUUID()},'https://evil.example'))).status,403);
    const claimId=randomUUID();const claimed=await claim.POST(req('POST',{requestId:claimId}));
    assert.equal(claimed.status,200,await claimed.clone().text());const claimedData=await claimed.json();
    assert.equal((await (await claim.POST(req('POST',{requestId:claimId}))).json()).ticket.id,claimedData.ticket.id);
    assert.equal(await prisma.rewardAudit.count({where:{actorId:owner.id}}),0);
    const wallet=await (await state.GET()).json();assert.equal(wallet.wallet.tickets.length,1);assert.ok(wallet.wallet.nextClaimAt);assert.equal(wallet.pool.available,4);assert.equal((await prisma.user.findUniqueOrThrow({where:{id:admin.id}})).happyAvailable,5);
    assert.equal((await manage.GET(new Request('http://localhost/api/admin/happy-tickets'))).status,403);
    await prisma.setting.update({where:{key:visibilityKey},data:{value:'false'}});
    globalThis.__bookingFixtureSession={user:{id:admin.id,role:'ADMIN'}};
    const bankResponse=await manage.POST(req('POST',{kind:'RESET',input:{requestId:randomUUID(),action:'BANK',reason:'Handler bank fixture',expectedAccounts:await prisma.user.count()}}));
    assert.equal(bankResponse.status,200,await bankResponse.clone().text());const grant=(await bankResponse.json()).result;const bank=await prisma.guildReset.findFirstOrThrow({where:{grantId:grant.grantId,userId:owner.id}});
    const before=await prisma.user.findUniqueOrThrow({where:{id:owner.id}});
    globalThis.__bookingFixtureSession={user:{id:owner.id,role:'USER'}};
    const resetId=randomUUID();const input={requestId:resetId,resetId:bank.id,version:before.happyVersion};
    const hiddenWallet=await (await state.GET()).json();
    assert.equal(hiddenWallet.wallet.tickets[0].id,claimedData.ticket.id);
    assert.equal(hiddenWallet.pool.enabled,false);
    assert.equal(hiddenWallet.pool.banked.enabled,false);
    assert.equal((await (await claim.POST(req('POST',{requestId:claimId}))).json()).ticket.id,claimedData.ticket.id);
    const hiddenReset=await reset.POST(req('POST',input));
    assert.equal(hiddenReset.status,403);
    assert.equal((await hiddenReset.json()).code,'RESETS_PAUSED');
    assert.equal((await prisma.guildReset.findUniqueOrThrow({where:{id:bank.id}})).status,'PENDING');
    await prisma.setting.update({where:{key:visibilityKey},data:{value:'true'}});
    assert.equal((await reset.POST(req('POST',input,'https://evil.example'))).status,403);
    const activated=await reset.POST(req('POST',input));assert.equal(activated.status,200,await activated.clone().text());
    await prisma.setting.update({where:{key:visibilityKey},data:{value:'false'}});
    assert.equal((await (await reset.POST(req('POST',input))).json()).resetId,bank.id);
    assert.equal((await reset.POST(req('POST',{...input,version:before.happyVersion+1}))).status,409);
    const audit=await prisma.rewardAudit.findUniqueOrThrow({where:{resetId:bank.id}});
    assert.equal(audit.actorId,owner.id);assert.equal(audit.action,'POOL_ACTIVATE');
    const after=await (await state.GET()).json();
    assert.equal(after.pool.available,5);assert.deepEqual(Object.keys(after.pool.lastRefill).sort(),['createdAt','id']);assert.equal(after.pool.lastRefill.id,bank.id);
    const receiptParams={params:Promise.resolve({operation:'HAPPY_RESET',requestId:resetId})};
    assert.equal((await receipts.GET(new Request('http://localhost'),receiptParams)).status,200);
    globalThis.__bookingFixtureSession={user:{id:admin.id,role:'ADMIN'}};
    assert.equal((await receipts.GET(new Request('http://localhost'),receiptParams)).status,404);
    const adminData=await (await manage.GET(new Request('http://localhost/api/admin/happy-tickets?section=resets'))).json();
    const detail=await (await manage.GET(new Request('http://localhost/api/admin/happy-tickets?section=members&search='+encodeURIComponent(owner.email)+'&userId='+owner.id))).json();assert.equal(detail.member.user.id,owner.id);assert.equal(detail.member.available,5);assert.ok(detail.tickets.every(t=>t.userId===owner.id));assert.equal(detail.members.length,1);
    const event=adminData.events.find(e=>e.id===audit.id);assert.equal(event.action,'POOL_ACTIVATE');assert.equal(event.referenceId,bank.id);
    await prisma.user.update({where:{id:admin.id},data:{role:'USER'}});
    assert.equal((await manage.GET(new Request('http://localhost/api/admin/happy-tickets'))).status,403);
    await prisma.setting.update({where:{key:visibilityKey},data:{value:'true'}});
  }finally{delete globalThis.__bookingFixtureSession;await prisma.$disconnect();if(globalThis.prisma)await globalThis.prisma.$disconnect();}
});

test('admin settings protect ticket eligibility and reject the retired Tower switch',async()=>{
  const admin=await prisma.user.create({data:{name:'Settings admin',email:`settings-${randomUUID()}@example.test`,password:'fixture',role:'ADMIN'}});
  globalThis.__bookingFixtureSession={user:{id:admin.id,role:'ADMIN'}};
  const settings=await route('app/api/admin/settings/route.ts');
  const switches=await route('app/api/admin/happy-tickets/route.ts');
  const retiredKey='tower_loss_rewards_enabled';
  await prisma.setting.upsert({where:{key:retiredKey},create:{key:retiredKey,value:'false'},update:{value:'false'}});
  const before=await prisma.setting.findUnique({where:{key:'happy_ticket_config'}});
  const response=await settings.PUT(req('PUT',[{key:'happy_ticket_config',value:'{}'}]));
  assert.equal(response.status,400);
  const listing=await (await settings.GET()).json();
  assert.ok(!listing.settings.some(s=>s.key==='happy_ticket_config'));
  assert.ok(!listing.settings.some(s=>s.key===retiredKey));
  assert.equal((await prisma.setting.findUnique({where:{key:'happy_ticket_config'}}))?.value,before?.value);
  assert.equal((await settings.PUT(req('PUT',[{key:retiredKey,value:'true'}]))).status,400);
  assert.equal((await switches.POST(req('POST',{kind:'FLAG',input:{key:retiredKey,enabled:true}}))).status,400);
  assert.equal((await prisma.setting.findUnique({where:{key:retiredKey}}))?.value,'false');
  await prisma.$disconnect();
});
