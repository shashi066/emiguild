const test=require('node:test');const assert=require('node:assert/strict');const {build}=require('esbuild');const Module=require('node:module');const path=require('node:path');const React=require('react');const {renderToStaticMarkup:renderMarkup}=require('react-dom/server');const {SessionProvider}=require('next-auth/react');
function renderToStaticMarkup(node){const session=node.props.initialState?.authenticated?{user:{id:'fixture'},expires:'2099-01-01T00:00:00Z'}:null;return renderMarkup(React.createElement(SessionProvider,{session},node));}
async function client(){const output=await build({entryPoints:['components/Guess36MinesClient.tsx'],bundle:true,platform:'node',format:'cjs',packages:'external',write:false,jsx:'automatic',plugins:[{name:'styles',setup(b){b.onResolve({filter:/\.css$/},()=>({path:'css',namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export default new Proxy({}, {get:(_,key)=>String(key)});',loader:'js'}));}}]});const filename=path.join(process.cwd(),'mines-render.cjs');const mod=new Module(filename,module);mod.filename=filename;mod.paths=module.paths;mod._compile(output.outputFiles[0].text,filename);assert.equal(typeof mod.exports.default,'function','page client boundary must resolve to a default component');assert.equal(mod.exports.Guess36MinesClient,mod.exports.default,'existing named client references must resolve to the same component');return mod.exports.default;}
const rules={version:'mine-run-v1',tiles:36,greens:5,reds:5,durationSeconds:90,rewards:[]};
const base={recoveryKey:'test-key',mode:'MINES',enabled:true,authenticated:true,serverNow:'2026-11-06T06:30:00Z',date:'2026-11-06',nextDayAt:'2026-11-06T18:30:00Z',rules,run:null,rewardTickets:[]};
base.eligibility={tokenCount:0,nextTokenExpiresAt:null,review:{claimed:false,date:base.date,nextResetAt:base.nextDayAt,serverNow:base.serverNow}};

test('collected gaming time creates an individual counter ticket beside the result', async () => {
 const Client = await client();
 const run = {
  id: 'solo-result', date: base.date, status: 'COLLECTED', version: 2, startedAt: base.serverNow,
  expiresAt: '2026-11-06T06:31:30Z', settledAt: base.serverNow, tiles: [{ index: 0, color: 'GREEN' }],
  greens: 1, reward: { type: 'GAMING_TIME', name: '15 minutes gaming', value: 15 }, nextReward: null, ticketId: 'confirmed-ticket',
  ticket: { id: 'confirmed-ticket', status: 'UNUSED', expiresAt: '2026-11-07T18:30:00Z' },
 };
 const render = current => renderToStaticMarkup(React.createElement(Client, { initialState: { ...base, run: current } }));
 const html = render(run);
 assert.match(html, /class="resultValue font-orbitron"><span aria-hidden="true">15<\/span><span class="srOnly">15<\/span><small>MIN<\/small>/);
 assert.match(html, /Added to your Reward Tickets\. Show it to staff to redeem\./);
 assert.match(html, /Ticket printed/);
 assert.match(html, /aria-label="Gaming Time: 15 min"/);
 assert.match(html, /View ticket/);
 assert.doesNotMatch(html, /Extra Play Time|View balance|solo-play-time|Loading balance|class="rewardBox"|FINAL REWARD/);
 const practice = render({ ...run, practice: true, ticketId: null, ticket: undefined });
 assert.match(practice, /Practice rewards appear on this screen only/);
 assert.doesNotMatch(practice, /View balance|class="rewardBox"|FINAL REWARD/);
});
test('Guild Expedition renders 36 accessible tiles and all result states without hidden-board fields',async()=>{const Client=await client();for(const status of [null,'ACTIVE','LOST','COLLECTED','TIMED_OUT','COMPLETED']){const run=status?{id:'fixture',date:base.date,status,version:2,startedAt:base.serverNow,expiresAt:'2026-11-06T06:31:30Z',settledAt:null,tiles:[{index:0,color:'GREEN'}],greens:1,reward:status==='LOST'?null:{type:'GAMING_TIME',name:'15 minutes gaming',value:15},nextReward:null,ticketId:status==='ACTIVE'||status==='LOST'?null:'fixture-ticket'}:null;const html=renderToStaticMarkup(React.createElement(Client,{initialState:{...base,run}}));assert.equal((html.match(/aria-label="Tile \d+/g)||[]).length,36);assert.match(html,/Guild Expedition/);assert.doesNotMatch(html,/mineBoard|mineRules|mineRate/);if(status==='LOST')assert.doesNotMatch(html,/View reward/);if(status==='ACTIVE')assert.match(html,/Collect 15 min/);}});
test('signed-out, paused, zero balance and retry states remain usable',async()=>{const Client=await client();for(const [patch,text]of [[{authenticated:false},'Sign in to play'],[{enabled:false},'New runs are paused'],[{},'Get a token to play']]){const html=renderToStaticMarkup(React.createElement(Client,{initialState:{...base,...patch}}));assert.ok(html.includes(text));assert.doesNotMatch(html,/free daily run|return tomorrow/i);if(patch.authenticated===false){assert.equal((html.match(/aria-label="Tile \d+/g)||[]).length,0);assert.doesNotMatch(html,/36 hidden tiles|CURRENT REWARD|Reward Tickets|plays? left/);}}assert.match(renderToStaticMarkup(React.createElement(Client,{initialError:'Offline'})),/Retry/);});

test('new attempts are token-only, including after a historical practice result', async () => {
 const Client = await client();
 const run = {
  id: 'test-run', date: base.date, status: 'LOST', version: 2, startedAt: base.serverNow,
  expiresAt: '2026-11-06T06:31:30Z', settledAt: base.serverNow, tiles: [{ index: 0, color: 'RED' }], greens: 0,
  reward: null, nextReward: null, ticketId: null, practice: true,
 };
 const render = (current, balance = base.eligibility, destination) => renderToStaticMarkup(React.createElement(Client, { destination, initialState: { ...base, eligibility: balance, run: current } }));
 const readyBalance = { ...base.eligibility, tokenCount: 2, nextTokenExpiresAt: base.nextDayAt };
 const tokenCount = number => new RegExp(`role="status" aria-label="Guess 36 token balance"[^>]*>.*<strong>${number}</strong>`);
 const depleted = render(null);
 const single = render(null, { ...readyBalance, tokenCount: 1 });
 const ready = render(null, readyBalance);
 const finished = render(run, readyBalance);
 assert.match(depleted, /Get a token to play/);
 assert.match(depleted, tokenCount(0));
 assert.match(depleted, /Visit our Instagram/);
 assert.ok(depleted.includes('href="https://www.instagram.com/theemiguild/"'));
 const promo = render(null, base.eligibility, 'https://www.instagram.com/reel/abc_123/?igsh=test');
 assert.match(promo, /Watch Instagram Reel/);
 assert.ok(promo.includes('href="https://www.instagram.com/reel/abc_123/"'));
 assert.match(render(null, base.eligibility, 'https://www.instagram.com/p/abc/'), /View Instagram post/);
 assert.doesNotMatch(promo + depleted, /g\.page|Leave a review/);
 assert.doesNotMatch(depleted, /Play with 1 token|Next expiry/);
 assert.match(single, tokenCount(1));
 assert.equal((single.match(/Play with 1 token/g) ?? []).length, 1);
 assert.equal((ready.match(/Play with 1 token/g) ?? []).length, 1);
 assert.match(ready, tokenCount(2));
 assert.match(ready, /Next expiry <time datetime="2026-11-06T18:30:00Z"[^>]*>[^<]* IST<\/time>/i);
 assert.match(finished, /Play again with 1 token/);
 for (const page of [depleted, single, ready, finished, render(run)]) {
  assert.doesNotMatch(page, /Practice run|Practice again|Switch to practice|Unlimited retries|plays? left/);
 }
});

test('the counter shows hidden color totals on fresh, active and finished boards', async () => {
 const Client = await client();
 const board = [
  ...Array(5).fill('RED'), ...Array(5).fill('GREEN'), ...Array(26).fill('YELLOW'),
 ].map((color, index) => ({ index, color }));
 const run = {
  id: 'fixture', date: base.date, status: 'ACTIVE', version: 2, startedAt: base.serverNow,
  expiresAt: '2026-11-06T06:31:30Z', settledAt: null, tiles: [board[5], board[10]], greens: 1,
  reward: null, nextReward: null, ticketId: null,
 };
 for (const [current, expected] of [
  [null, [5, 5, 26]],
  [run, [5, 4, 25]],
  [{ ...run, status: 'LOST', tiles: [...run.tiles, board[0]] }, [4, 4, 25]],
  [{ ...run, status: 'LOST', tiles: board }, [0, 0, 0]],
 ]) {
  const html = renderToStaticMarkup(React.createElement(Client, { initialState: { ...base, run: current } }));
  const counter = html.match(/aria-label="Remaining tiles">(.+?)<\/div>/)?.[1];
  assert.ok(counter);
  const counts = [...counter.matchAll(/(Red|Green|Yellow) <strong[^>]*><span[^>]*><span class="remainingDigit">(\d+)<\/span>/g)];
  assert.deepEqual(counts.map(([, color, count]) => `${color} ${count}`),
   ['Red', 'Green', 'Yellow'].map((color, index) => `${color} ${expected[index]}`));
  assert.doesNotMatch(counter, /%|odds|streak|data-count-roll/i);
 }
});

test('revealed tiles pair an icon with a text word, and shared reward tickets replace player history',async()=>{
 const Client=await client();const run={id:'fixture',date:base.date,status:'COLLECTED',version:2,startedAt:base.serverNow,expiresAt:'2026-11-06T06:31:30Z',settledAt:base.serverNow,tiles:[{index:0,color:'GREEN'},{index:10,color:'YELLOW'}],greens:1,reward:{type:'GAMING_TIME',name:'15 minutes gaming',value:15},nextReward:null,ticketId:'ticket',ticket:{id:'ticket',status:'UNUSED',expiresAt:'2026-11-07T18:30:00Z'}};
 const html=renderToStaticMarkup(React.createElement(Client,{initialState:{...base,run,rewardTickets:[{id:'ticket',expiresAt:run.ticket.expiresAt,reward:run.reward}]}}));
 assert.doesNotMatch(html,/lucide-gem|lucide-skull|lucide-shield-check|lucide-arrow-right|Recent runs|Legacy draw|--:--/);
 assert.match(html,/aria-label="Tile 1: loot"/);assert.match(html,/lucide-gamepad2[^>]*>[\s\S]*?<small>Loot<\/small>/);assert.match(html,/lucide-flag[^>]*>[\s\S]*?<small>Clear<\/small>/);assert.doesNotMatch(html,/<span class="front"[^>]*>\d/);
 assert.match(html,/Reward Tickets/);assert.match(html,/gaming/);assert.match(html,/Clear/);assert.match(html,/11:59 pm IST/i);assert.equal((html.match(/aria-label="Gaming Time: 15 min"/g)||[]).length,1);
 assert.match(html,/Bronze/);assert.doesNotMatch(html,/class="rewardBox"|role="timer"/);
 const bronze={...run,greens:5,status:'COMPLETED',reward:{type:'PASS',name:'Bronze Pass (10 Hours)'},ticketId:'bronze',ticket:{...run.ticket,id:'bronze'}};
 const pass=renderToStaticMarkup(React.createElement(Client,{initialState:{...base,run:bronze}}));assert.match(pass,/aria-label="Bronze Pass: 10 hours"/);
 for(const [status,expiry,text]of [['REDEEMED',run.ticket.expiresAt,'already redeemed'],['UNUSED','2026-11-05T18:30:00Z','deadline has passed']]){
  const output=renderToStaticMarkup(React.createElement(Client,{initialState:{...base,run:{...run,ticket:{...run.ticket,status,expiresAt:expiry}}}}));assert.ok(output.includes(text));assert.doesNotMatch(output,/aria-label="Gaming Time:/);
 }
});
