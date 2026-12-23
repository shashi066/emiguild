'use client';
import Image from 'next/image';
import { useEffect, useState } from 'react';
import { ForgeCards, forgeRevealMs } from './ForgeCards';
import { rarityTheme, slotLabel, artifactImagePath, ArtifactSigil } from './armory-visuals';
import './forge-reveal.css';
export function ForgeReveal({ cards, artifact, saving, onEquip, onKeep, embedded = false }: { cards?: readonly string[]; artifact: any; saving: boolean; onEquip?: () => void; onKeep?: () => void; embedded?: boolean }) {
  const theme = rarityTheme(artifact?.set?.rarity);
  const [revealReady, setRevealReady] = useState(false);
  const artifactId = artifact?.id;

  useEffect(() => {
    if (!artifactId) {
      setRevealReady(false);
      return;
    }
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!cards || reduceMotion) {
      setRevealReady(true);
      return;
    }
    const id = window.setTimeout(() => setRevealReady(true), forgeRevealMs);
    return () => window.clearTimeout(id);
  }, [artifactId, cards]);

  return (
    <div className={`forge-reveal-layer ${revealReady ? 'reveal-ready' : ''} ${embedded ? 'forge-embedded' : ''}`} role={embedded ? undefined : 'dialog'} aria-modal={embedded ? undefined : true} aria-label={embedded ? undefined : revealReady ? 'Artifact acquired' : 'Artifact Forge'} style={{ ['--reveal-color' as any]: theme.color, ['--reveal-soft' as any]: theme.soft }}>
      <section className="forge-reveal-scene">
        {(cards || !artifact) && <ForgeCards cards={cards} />}
        <div className="reveal-rarity" aria-live="polite">
          {revealReady ? (cards ? `Lowest rarity - ${theme.label}` : `${theme.label} Artifact`) : 'Artifact Forge'}
        </div>
        {revealReady && artifact && (
          <div className="reveal-art-wrap">
            <div className="reveal-lines" />
            <ArtifactArtwork artifact={artifact} />
          </div>
        )}
        {revealReady && artifact && (
          <>
            <div className="reveal-copy">
              <h2 className="font-orbitron">{artifact.name}</h2>
              <p>{artifact.set?.name} Set</p>
              <small>{slotLabel(artifact.slotType)}</small>
              <strong>Added to your inventory</strong>
            </div>
            {!embedded && <div className="reveal-actions">
              <button className="armory-primary" type="button" disabled={saving} onClick={onEquip}>Equip Now</button>
              <button className="armory-secondary" type="button" disabled={saving} onClick={onKeep}>Keep in Inventory</button>
            </div>}
          </>
        )}
      </section>
    </div>
  );
}

function ArtifactArtwork({ artifact }: { artifact: any }) {
  const [imageFailed, setImageFailed] = useState(false);
  const path = artifactImagePath(artifact);

  return (
    <div className="reveal-art">
      {path && !imageFailed ? (
        <Image unoptimized src={path} alt="" width={320} height={320} loading="eager" decoding="async" onError={() => setImageFailed(true)} />
      ) : (
        <ArtifactSigil artifact={artifact} size="lg" />
      )}
    </div>
  );
}
