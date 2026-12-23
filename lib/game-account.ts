import { lifecycleJson } from './lifecycle/http';

// This is a stale-tab check. The signed session is always the source of identity.
export function checkGameAccount(request: Request, userId: string | undefined, readOnly = false) {
  const expected = request.headers.get('X-Expected-User-Id');
  if ((readOnly && expected === null) || (userId && expected === userId)) return null;
  return lifecycleJson({ code: 'ACCOUNT_CHANGED', error: 'Account changed. Reload the game.' }, 409);
}
