import { createHmac } from 'node:crypto';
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

function hasGameDatabase(): boolean {
  const database = process.env.DATABASE_URL;
  if (!database) return false;
  if (process.env.NODE_ENV === 'development') return database.startsWith('file:');
  if (process.env.NODE_ENV !== 'production') return false;
  try {
    const { protocol, hostname } = new URL(database);
    return !!hostname && (protocol === 'postgresql:' || protocol === 'postgres:');
  } catch {
    return false;
  }
}

export function getSignalRelaySecret(): string | null {
  const pilot = getSignalRelayPilotSecret();
  if (pilot) return pilot;
  const key = process.env.AUTH_SECRET;
  if (!key?.trim() || !hasGameDatabase()) return null;
  // Separate round generation from session signing, stable across serverless instances.
  return createHmac('sha256', key).update('emiguild/balloon-pump/round-key/v1').digest('hex');
}

export function isSignalRelayEnabled(): boolean {
  return getSignalRelayPilotSecret() !== null || (!!process.env.AUTH_SECRET?.trim() && hasGameDatabase());
}

export function isSignalRelaySettlementEnabled(): boolean {
  // Existing rounds settle from their persisted state without generating a new seed.
  return hasGameDatabase();
}

export function isSignalRelayLocalAdminUnlimitedEnabled(): boolean {
  return process.env.SIGNAL_RELAY_ADMIN_UNLIMITED === '1' && getSignalRelayPilotSecret() !== null;
}
