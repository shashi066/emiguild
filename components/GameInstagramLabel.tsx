import { ExternalLink, Instagram } from 'lucide-react';

export function GameInstagramLabel({ href }: { href: string }) {
  const label = href.includes('/reel/') ? 'Watch Instagram Reel'
    : href.includes('/p/') ? 'View Instagram post' : 'Visit our Instagram';
  return <>
    <Instagram size={18} aria-hidden />
    <span>{label}</span>
    <ExternalLink size={14} aria-hidden />
  </>;
}
