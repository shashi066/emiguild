import { CUSTOMER_GAME_REQUEST_MAX_LENGTH } from './game-request';

const NOTES_KEY = 'emiguild:psvr2-booking-notes';
export const PSVR2_DRAFT_PARAM = 'draft';

export function psvr2DraftPath(station: string, packageKey: string, date: string, time: string): string {
  return `/book?${new URLSearchParams({ station, package: packageKey, date, time })}`;
}

export function savePsvr2DraftNotes(path: string, notes: string): string {
  if (!notes.trim()) return path;

  try {
    const id = crypto.randomUUID();
    sessionStorage.setItem(NOTES_KEY, JSON.stringify({ id, path, notes }));
    return `${path}&${PSVR2_DRAFT_PARAM}=${id}`;
  } catch {
    return path;
  }
}

export function readPsvr2DraftNotes(id: string | null, path: string): string | null {
  if (!id) return null;

  try {
    const saved = JSON.parse(sessionStorage.getItem(NOTES_KEY) ?? 'null');
    return saved?.id === id && saved.path === path && typeof saved.notes === 'string'
      ? saved.notes.slice(0, CUSTOMER_GAME_REQUEST_MAX_LENGTH)
      : null;
  } catch {
    return null;
  }
}

export function clearPsvr2DraftNotes(id: string | null): void {
  if (!id) return;

  try {
    const saved = JSON.parse(sessionStorage.getItem(NOTES_KEY) ?? 'null');
    if (saved?.id === id) sessionStorage.removeItem(NOTES_KEY);
  } catch {
    // Booking succeeded even if the browser has disabled storage.
  }
}
