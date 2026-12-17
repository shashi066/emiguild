export type DailyRewardKind = 'spin' | 'forge';
export type DailyRewardData = Record<string, any>;
export class DailyRewardError extends Error {
  constructor(message: string, public uncertain = false) { super(message); }
}
const flights = new Map<string, Promise<DailyRewardData>>();
async function request(url: string, init: RequestInit, fetcher: typeof fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetcher(url, { ...init, signal: controller.signal });
    const data = await response.json();
    return { response, data };
  } finally { clearTimeout(timer); }
}
const paths = { spin: '/api/daily-spin', forge: '/api/armory' };
export async function readDailyReward(kind: DailyRewardKind, fetcher: typeof fetch = fetch) {
  const { response, data } = await request(paths[kind], { cache: 'no-store' }, fetcher);
  if (!response.ok) throw new DailyRewardError(data.error || 'Unable to load your game. Please try again.');
  return data as DailyRewardData;
}
function existing(kind: DailyRewardKind, state: DailyRewardData) {
  return kind === 'spin' ? state.spin?.lootItem : state.forge?.todayClaim?.artifact;
}
function period(kind: DailyRewardKind, state: DailyRewardData) {
  return kind === 'spin' ? state.nextReset : state.forge?.nextResetAt;
}
function normalized(kind: DailyRewardKind, reward: any, state: DailyRewardData) {
  return kind === 'spin' ? { reward, streak: state.streak, legendary: state.legendary, streakReward: Boolean(state.spin?.streakReward) } : { selected: reward, state };
}
async function runSpin(ownerId: string, options: {
  prepared?: (state: DailyRewardData) => void; fetcher?: typeof fetch;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}): Promise<DailyRewardData> {
  const fetcher = options.fetcher ?? fetch;
  const storage = options.storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  const key = `emiguild:spin-request:${ownerId}`;
  const raw = storage?.getItem(key);
  const state = await readDailyReward('spin', fetcher);
  options.prepared?.(state);
  let pending: { requestId: string; spinDate: string };
  if (raw) {
    try { pending = JSON.parse(raw); if (!pending.requestId || !pending.spinDate) throw new Error(); }
    catch { throw new DailyRewardError('Saved spin request could not be read. Check your history before clearing it.', true); }
    let recovered;
    try { recovered = await request(`/api/daily-spin/receipts/${encodeURIComponent(pending.requestId)}`, { cache: 'no-store' }, fetcher); }
    catch { throw new DailyRewardError('Could not check the saved spin result. Try again.', true); }
    if (recovered.response.ok && recovered.data.reward?.id) { storage?.removeItem(key); return recovered.data; }
    if (recovered.response.status !== 404) throw new DailyRewardError('Could not check the saved spin result. Try again.', true);
  } else {
    if (!state.enabled || !state.canSpin) throw new DailyRewardError('Your daily spin is unavailable or already used.');
    if (!state.lootItems?.length) throw new DailyRewardError('No spin rewards are configured yet.');
    pending = { requestId: crypto.randomUUID(), spinDate: state.spinDate };
    if (!storage) throw new DailyRewardError('Browser storage is required to recover your spin.');
    try { storage.setItem(key, JSON.stringify(pending)); }
    catch { throw new DailyRewardError('Enable browser storage before spinning so your result can be recovered.'); }
  }
  try {
    const { response, data } = await request('/api/daily-spin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pending) }, fetcher);
    if (!response.ok) {
      if (response.status < 500) storage?.removeItem(key);
      throw new DailyRewardError(data.error || 'Could not confirm the spin.', response.status >= 500 || response.status === 409);
    }
    if (!data.reward?.id) throw new Error('Missing committed reward');
    storage?.removeItem(key); return data;
  } catch (error) {
    if (error instanceof DailyRewardError && !storage?.getItem(key)) throw error;
    try {
      const recovered = await request(`/api/daily-spin/receipts/${encodeURIComponent(pending.requestId)}`, { cache: 'no-store' }, fetcher);
      if (recovered.response.ok && recovered.data.reward?.id) { storage?.removeItem(key); return recovered.data; }
    } catch { /* Retain original request for explicit recovery/retry. */ }
    throw error instanceof DailyRewardError ? error : new DailyRewardError('Could not confirm your spin. Check result before spinning again.', true);
  }
}

// A submitted request may complete after its browser connection is lost. Remember it
// across modal/page remounts and reconcile with GET; never automatically repeat POST.
async function runDailyReward(kind: DailyRewardKind, ownerId: string, options: {
  prepared?: (state: DailyRewardData) => void;
  fetcher?: typeof fetch;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
} = {}): Promise<DailyRewardData> {
  if (kind === 'spin') return runSpin(ownerId, options);
  const fetcher = options.fetcher ?? fetch;
  const storage = options.storage ?? (typeof window !== 'undefined' ? window.sessionStorage : undefined);
  const key = `emiguild:pending:${ownerId}:${kind}`;
  const state = await readDailyReward(kind, fetcher);
  const reset = String(period(kind, state) ?? 'unknown');
  const pending = storage?.getItem(key);
  const prefix = reset + '|';
  if (pending && pending !== reset && !pending.startsWith(prefix)) storage?.removeItem(key);
  if (pending && (pending === reset || pending.startsWith(prefix))) {
    const reward = existing(kind, state);
    if (reward && (!state.forge.lastRequestId || pending === prefix + state.forge.lastRequestId)) {
      options.prepared?.(state);
      storage?.removeItem(key);
      return normalized(kind, reward, state);
    }
    throw new DailyRewardError('Check your last draw in Artifacts before trying again.', true);
  }
  if (state.forge?.ascensionEnabled || state.forge?.thunderEnabled) {
    throw new DailyRewardError('Open Artifacts to choose your draw.');
  }
  const available = state.forge?.canForge;
  if (!available) throw new DailyRewardError('Check your Forge Token balance in Artifacts.');
  options.prepared?.(state);
  const requestId = crypto.randomUUID();
  storage?.setItem(key, prefix + requestId);
  try {
    const { response, data } = await request('/api/armory/forge', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'draw', requestId, forgeDate: state.today }),
    }, fetcher);
    if (!response.ok) {
      if (response.status < 500) {
        storage?.removeItem(key);
        throw new DailyRewardError(data.error || 'This action is unavailable.');
      }
      throw new Error('Server response could not confirm the result.');
    }
    if (!data.selected?.id) throw new Error('Missing result');
    storage?.removeItem(key);
    return data;
  } catch (cause) {
    if (cause instanceof DailyRewardError) throw cause;
    try {
      const fresh = await readDailyReward(kind, fetcher);
      const reward = existing(kind, fresh);
      if (String(period(kind, fresh) ?? 'unknown') === reset && reward && (!fresh.forge.lastRequestId || fresh.forge.lastRequestId === requestId)) {
        storage?.removeItem(key);
        return normalized(kind, reward, fresh);
      }
    } catch { /* Keep the pending marker until a status check can confirm it. */ }
    throw new DailyRewardError('We could not confirm the result. Your request may have succeeded. Check status; do not submit it again.', true);
  }
}

export function executeDailyReward(kind: DailyRewardKind, ownerId: string, options: Parameters<typeof runDailyReward>[2] = {}) {
  if (!ownerId) return Promise.reject(new DailyRewardError('Please sign in again.'));
  const key = `${ownerId}:${kind}`;
  const current = flights.get(key);
  if (current) return current;
  const operation = runDailyReward(kind, ownerId, options).finally(() => flights.delete(key));
  flights.set(key, operation);
  return operation;
}

export function animateDailySpin<T extends { reward: { id: string } }>(
  items: { id: string }[], operation: Promise<T>, highlight: (index: number | null) => void,
  signal: AbortSignal, reducedMotion = false,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let steps = 0;
    let result: T | undefined;
    let done = false;
    let finishing = false;
    const stop = () => { clearTimeout(timer); timer = undefined; signal.removeEventListener('abort', abort); };
    const abort = () => { if (done) return; done = true; stop(); reject(new Error('Animation closed')); };
    const finishIfReady = () => {
      if (done || finishing) return true;
      if (!result || (!reducedMotion && steps < 28)) return false;
      finishing = true;
      clearTimeout(timer);
      const committed = result;
      const winner = items.findIndex(item => item.id === committed.reward.id);
      highlight(winner < 0 ? null : winner);
      if (!done) timer = setTimeout(() => { done = true; stop(); resolve(committed); }, reducedMotion ? 0 : 600);
      return true;
    };
    const tick = () => {
      if (done || finishing) return;
      steps++;
      if (finishIfReady()) return;
      if (!reducedMotion && items.length) highlight(Math.floor(Math.random() * items.length));
      if (!done) timer = setTimeout(tick, reducedMotion ? 100 : steps < 20 ? 60 : Math.min(760, 120 + (steps - 20) * 80));
    };
    // A late response can land immediately once the original sequence has run.
    operation.then(value => { if (!done) { result = value; finishIfReady(); } }, error => { if (!done) { done = true; stop(); reject(error); } });
    if (signal.aborted) { abort(); return; }
    signal.addEventListener('abort', abort, { once: true });
    timer = setTimeout(tick, reducedMotion ? 0 : 60);
  });
}

export function waitForRewardReveal(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); reject(new Error('Animation closed')); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
}
