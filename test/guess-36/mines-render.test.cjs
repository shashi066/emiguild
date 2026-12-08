const test=require('node:test');const assert=require('node:assert/strict');const {build}=require('esbuild');const Module=require('node:module');const path=require('node:path');const React=require('react');const {renderToStaticMarkup:renderMarkup}=require('react-dom/server');const {SessionProvider}=require('next-auth/react');
function renderToStaticMarkup(node){const session=node.props.initialState?.authenticated?{user:{id:'fixture'},expires:'2099-01-01T00:00:00Z'}:null;return renderMarkup(React.createElement(SessionProvider,{session},node));}
async function client(){const output=await build({entryPoints:['components/Guess36MinesClient.tsx'],bundle:true,platform:'node',format:'cjs',packages:'external',write:false,jsx:'automatic',plugins:[{name:'styles',setup(b){b.onResolve({filter:/\.css$/},()=>({path:'css',namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export default new Proxy({}, {get:(_,key)=>String(key)});',loader:'js'}));}}]});const filename=path.join(process.cwd(),'mines-render.cjs');const mod=new Module(filename,module);mod.filename=filename;mod.paths=module.paths;mod._compile(output.outputFiles[0].text,filename);assert.equal(typeof mod.exports.default,'function','page client boundary must resolve to a default component');assert.equal(mod.exports.Guess36MinesClient,mod.exports.default,'existing named client references must resolve to the same component');return mod.exports.default;}
const rules={version:'mine-run-v1',tiles:36,greens:5,reds:5,durationSeconds:90,rewards:[]};
const base={mode:'MINES',enabled:true,authenticated:true,serverNow:'2026-11-06T06:30:00Z',date:'2026-11-06',nextDayAt:'2026-11-06T18:30:00Z',legacyUsedToday:false,rules,run:null,rewardTickets:[]};
test('Guild Expedition renders 36 accessible tiles and all result states without hidden-board fields',async()=>{const Client=await client();for(const status of [null,'ACTIVE','LOST','COLLECTED','TIMED_OUT','COMPLETED']){const run=status?{id:'fixture',date:base.date,status,version:2,startedAt:base.serverNow,expiresAt:'2026-11-06T06:31:30Z',settledAt:null,tiles:[{index:0,color:'GREEN'}],greens:1,reward:status==='LOST'?null:{type:'GAMING_TIME',name:'15 minutes gaming',value:15},nextReward:null,ticketId:status==='ACTIVE'||status==='LOST'?null:'fixture-ticket'}:null;const html=renderToStaticMarkup(React.createElement(Client,{initialState:{...base,run}}));assert.equal((html.match(/aria-label="Tile \d+/g)||[]).length,36);assert.match(html,/Guild Expedition/);assert.doesNotMatch(html,/mineBoard|mineRules|mineRate/);if(status==='LOST')assert.doesNotMatch(html,/View reward/);if(status==='ACTIVE')assert.match(html,/Collect 15 min/);}});
test('signed-out, pause, used-day and retry states remain usable',async()=>{const Client=await client();for(const [patch,text]of [[{authenticated:false},'Sign in to play'],[{enabled:false},'New runs are paused'],[{legacyUsedToday:true},'already played']]){const html=renderToStaticMarkup(React.createElement(Client,{initialState:{...base,...patch}}));assert.ok(html.includes(text));if(patch.authenticated===false){assert.equal((html.match(/aria-label="Tile \d+/g)||[]).length,0);assert.doesNotMatch(html,/36 hidden tiles|CURRENT REWARD|Reward Tickets/);}}assert.match(renderToStaticMarkup(React.createElement(Client,{initialError:'Offline'})),/Retry/);});

test('local test mode displays a new test run after a loss when daily and bonus runs are unavailable', async () => {
 const Client = await client();
 const eligibility = {
  unlimitedRetries: true, freeAvailable: false, bonuses: [],
  review: { claimed: true, date: base.date, nextResetAt: base.nextDayAt, serverNow: base.serverNow },
 };
 const run = {
  id: 'test-run', date: base.date, status: 'LOST', version: 2, startedAt: base.serverNow,
  expiresAt: '2026-11-06T06:31:30Z', settledAt: base.serverNow, tiles: [{ index: 0, color: 'RED' }], greens: 0,
  reward: null, nextReward: null, ticketId: null,
 };
 const render = current => renderToStaticMarkup(React.createElement(Client, { initialState: { ...base, eligibility, run: current } }));
 assert.match(render(null), /Play test run/);
 assert.match(render(run), /Play again · test run/);
 assert.match(render(run), /Testing mode · Unlimited retries/);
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
 assert.match(html,/Bronze/);assert.match(html,/FINAL REWARD/);assert.doesNotMatch(html,/TIME LEFT/);
 const bronze={...run,greens:5,status:'COMPLETED',reward:{type:'PASS',name:'Bronze Pass (10 Hours)'},ticketId:'bronze',ticket:{...run.ticket,id:'bronze'}};
 const pass=renderToStaticMarkup(React.createElement(Client,{initialState:{...base,run:bronze}}));assert.match(pass,/aria-label="Bronze Pass: 10 hours"/);
 for(const [status,expiry,text]of [['REDEEMED',run.ticket.expiresAt,'already redeemed'],['UNUSED','2026-11-05T18:30:00Z','deadline has passed']]){
  const output=renderToStaticMarkup(React.createElement(Client,{initialState:{...base,run:{...run,ticket:{...run.ticket,status,expiresAt:expiry}}}}));assert.ok(output.includes(text));assert.doesNotMatch(output,/aria-label="Gaming Time:/);
 }
});
