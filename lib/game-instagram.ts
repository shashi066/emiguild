export const GUESS_INSTAGRAM_KEY = 'guess_36_instagram_url';
export const BALLOON_INSTAGRAM_KEY = 'balloon_pump_instagram_url';

// Blank selects the venue profile. Null indicates invalid admin input.
export function normalizeInstagramPost(value: string): string | null {
  const input = value.trim();
  if (!input) return '';
  const match = /^https:\/\/(?:www\.)?instagram\.com\/(reel|p)\/([A-Za-z0-9_-]{1,64})\/?(?:[?#]\S*)?$/i.exec(input);
  return match ? `https://www.instagram.com/${match[1].toLowerCase()}/${match[2]}/` : null;
}

export function gameInstagramLink(value?: string | null): string {
  return normalizeInstagramPost(value ?? '') || 'https://www.instagram.com/theemiguild/';
}
