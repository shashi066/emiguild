const RETURN_ORIGIN = 'https://emiguild.in';

export function localAuthReturn(value: string | null): string | null {
  if (!value?.startsWith('/') || value.startsWith('//')) return null;

  try {
    const url = new URL(value, RETURN_ORIGIN);
    if (url.origin !== RETURN_ORIGIN || url.pathname.startsWith('//')) return null;
    if (url.pathname === '/signal-relay') url.pathname = '/balloon-pump';
    return url.pathname + url.search + url.hash;
  } catch {
    return null;
  }
}

export function authPageHref(page: '/login' | '/register', callback: string | null): string {
  return callback ? `${page}?${new URLSearchParams({ callbackUrl: callback })}` : page;
}
