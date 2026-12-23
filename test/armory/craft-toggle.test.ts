// node --import tsx --test test/armory/craft-toggle.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const folder = mkdtempSync(join(tmpdir(), 'emiguild-craft-'));
const file = join(folder, 'craft.db');
writeFileSync(file, '', { flag: 'wx' });
const url = 'file:' + file.replaceAll('\\', '/');
Object.assign(process.env, { DATABASE_URL: url, DIRECT_URL: url, NODE_ENV: 'test' });
execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--schema=prisma/schema.prisma', '--skip-generate']);
const { prisma } = require('../../lib/prisma') as typeof import('../../lib/prisma');
const { ensureArmoryDefaults, getArmoryState, craftArmoryArtifact } =
  require('../../lib/armory') as typeof import('../../lib/armory');

const setting = (key: string, value: string) => prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
let boots: string, gloves: string, silver: string;
before(async () => {
  await ensureArmoryDefaults();
  const find = async (rarity: string, slotType: string) =>
    (await prisma.armoryArtifact.findFirstOrThrow({ where: { set: { rarity }, slotType } })).id;
  boots = await find('BRONZE', 'BOOTS');
  gloves = await find('BRONZE', 'GLOVES');
  silver = await find('SILVER', 'BOOTS');
});
after(async () => {
  await prisma.$disconnect();
  rmSync(folder, { recursive: true, force: true });
});

async function player(quantity: number) {
  const { id } = await prisma.user.create({ data: { email: randomUUID() + '@example.test', name: 'Fixture', password: 'unused' } });
  await prisma.armoryInventory.createMany({ data: [boots, gloves, silver].map(artifactId => ({ userId: id, artifactId, quantity })) });
  return id;
}
const copies = async (userId: string, artifactId: string) =>
  (await prisma.armoryInventory.findUniqueOrThrow({ where: { userId_artifactId: { userId, artifactId } } })).quantity;

test('Craft can be paused and resumed without losing inventory', async () => {
  const id = await player(5);
  const initial = await getArmoryState(id);
  assert.equal(initial.craftEnabled, true);
  await setting('armory_craft_enabled', 'false');
  assert.equal((await getArmoryState(id)).craftEnabled, false);
  await assert.rejects(() => craftArmoryArtifact(id, boots), /CRAFT_DISABLED/);
  assert.equal(await copies(id, boots), 5);
  await setting('armory_craft_enabled', 'true');
  await craftArmoryArtifact(id, boots);
  assert.equal(await copies(id, boots), 2);
  assert.equal(await copies(id, silver), 6);
});
