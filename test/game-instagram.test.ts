import assert from 'node:assert/strict';
import test from 'node:test';
import { gameInstagramLink, normalizeInstagramPost } from '../lib/game-instagram';

test('featured links strip tracking and keep the case-sensitive media id', () => {
  for (const path of ['reel', 'p']) {
    const link = 'https://instagram.com/' + path + '/ABC_12-z/?igsh=tracking';
    assert.equal(gameInstagramLink(link), 'https://www.instagram.com/' + path + '/ABC_12-z/');
  }
});

test('blank resets to the profile and malformed links cannot redirect elsewhere', () => {
  assert.equal(normalizeInstagramPost('   '), '');
  assert.equal(gameInstagramLink(), 'https://www.instagram.com/theemiguild/');
  for (const url of ['http://instagram.com/p/abc', 'https://instagram.com.example.org/p/abc',
    'https://instagram.com@evil.com/p/abc', 'https://instagram.com/reel/', 'javascript:alert(1)']) {
    assert.equal(normalizeInstagramPost(url), null);
    assert.equal(gameInstagramLink(url), gameInstagramLink());
  }
});
