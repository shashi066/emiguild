import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, resolve } from 'node:path';

const secretPattern = /^[a-f0-9]{64}$/;

export function getSignalRelayPilotSecret(): string | null {
  if (process.env.NODE_ENV !== 'development' || process.env.SIGNAL_RELAY_LOCAL_PILOT !== '1') return null;

  const url = process.env.DATABASE_URL;
  const secret = process.env.SIGNAL_RELAY_PILOT_SECRET;
  if (!url?.startsWith('file:') || !secret || !secretPattern.test(secret)) return null;

  const databasePath = url.slice('file:'.length);
  if (!isAbsolute(databasePath)) return null;

  const file = resolve(databasePath);
  const directory = dirname(file);
  return basename(file) === 'signal-relay.db'
    && /^emiguild-signal-relay-[a-zA-Z0-9]+$/.test(basename(directory))
    && dirname(directory) === tmpdir()
    ? secret
    : null;
}

function getHostedSignalRelaySecret(): string | null {
  const database = process.env.DATABASE_URL;
  const secret = process.env.SIGNAL_RELAY_SECRET;
  if (process.env.NODE_ENV !== 'production' || !database || !secret || !secretPattern.test(secret)) return null;

  try {
    const { protocol, hostname } = new URL(database);
    return hostname && (protocol === 'postgresql:' || protocol === 'postgres:') ? secret : null;
  } catch {
    return null;
  }
}

export function getSignalRelaySecret(): string | null {
  return getSignalRelayPilotSecret()
    ?? (process.env.SIGNAL_RELAY_ENABLED === '1' ? getHostedSignalRelaySecret() : null);
}

export function isSignalRelayEnabled(): boolean {
  return getSignalRelaySecret() !== null;
}

export function isSignalRelaySettlementEnabled(): boolean {
  // Keep settlement configured until existing rounds have finished issuing their reward tickets.
  return getSignalRelayPilotSecret() !== null || getHostedSignalRelaySecret() !== null;
}

export function isSignalRelayLocalAdminUnlimitedEnabled(): boolean {
  return process.env.SIGNAL_RELAY_ADMIN_UNLIMITED === '1' && getSignalRelayPilotSecret() !== null;
}
