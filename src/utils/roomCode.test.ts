import test from 'node:test';
import assert from 'node:assert/strict';
import { generateRoomCode, isValidRoomCode, sanitizeRoomCode } from './roomCode';

test('generateRoomCode returns 4 uppercase letters', () => {
  const code = generateRoomCode();
  assert.equal(code.length, 4);
  assert.equal(isValidRoomCode(code), true);
});

test('sanitizeRoomCode strips non-letters, uppercases, and limits to 4 chars', () => {
  assert.equal(sanitizeRoomCode('ab-12cd3'), 'ABCD');
  assert.equal(sanitizeRoomCode('xy'), 'XY');
  assert.equal(sanitizeRoomCode('999!'), '');
});

test('isValidRoomCode validates 4 uppercase A-Z characters', () => {
  assert.equal(isValidRoomCode('ABCD'), true);
  assert.equal(isValidRoomCode('ABC'), false);
  assert.equal(isValidRoomCode('AB1D'), false);
  assert.equal(isValidRoomCode('abcd'), false);
});
