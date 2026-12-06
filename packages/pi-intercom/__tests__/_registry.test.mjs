/**
 * pi-intercom - registry tests
 *
 * A record outlives the process that wrote it, so pruning is the only thing
 * keeping dead peers out of the address book.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  ensureDir,
  isProcessAlive,
  listPeerRecords,
  readPeerRecord,
  removePeerRecord,
  updatePeerRecord,
  validatePeerRecord,
  writePeerRecord,
} from '../lib/_registry.ts';
import { peerFile, peersDir } from '../lib/_paths.ts';
import { tempEnv } from './_fixtures.mjs';

function makeRecord(sessionId, overrides = {}) {
  return {
    protocol: 1,
    id: sessionId,
    sessionId,
    name: `name-${sessionId}`,
    cwd: `/tmp/${sessionId}`,
    pid: process.pid,
    socketPath: `/tmp/${sessionId}.sock`,
    startedAt: 1000,
    updatedAt: 2000,
    ...overrides,
  };
}

test('writePeerRecord stores an owner-only file that round-trips', (t) => {
  const { root } = tempEnv(t);
  const record = makeRecord('session-a');

  writePeerRecord(root, record);

  assert.deepEqual(readPeerRecord(root, 'session-a'), record);

  if (process.platform !== 'win32') {
    assert.equal(statSync(peersDir(root)).mode & 0o777, 0o700);
    assert.equal(statSync(peerFile(root, 'session-a')).mode & 0o777, 0o600);
  }
});

test('listPeerRecords prunes a record whose process is gone', (t) => {
  const { root } = tempEnv(t);

  writePeerRecord(root, makeRecord('dead', { pid: 4242 }));
  writePeerRecord(root, makeRecord('live', { pid: 4343 }));

  const records = listPeerRecords(root, { isAlive: (pid) => pid === 4343 });

  assert.deepEqual(
    records.map((record) => record.id),
    ['live']
  );
  assert.equal(existsSync(peerFile(root, 'dead')), false);
});

test('listPeerRecords prunes malformed debris instead of throwing', (t) => {
  const { root } = tempEnv(t);

  writePeerRecord(root, makeRecord('live'));
  writeFileSync(`${peersDir(root)}/garbage.json`, '{not json');

  const records = listPeerRecords(root, { isAlive: () => true });

  assert.deepEqual(
    records.map((record) => record.id),
    ['live']
  );
  assert.equal(existsSync(`${peersDir(root)}/garbage.json`), false);
});

test('listPeerRecords returns nothing before the first registration', (t) => {
  const { root } = tempEnv(t);

  assert.deepEqual(listPeerRecords(root, { isAlive: () => true }), []);
});

test('listPeerRecords orders the most recently updated first', (t) => {
  const { root } = tempEnv(t);

  writePeerRecord(root, makeRecord('older', { updatedAt: 1000 }));
  writePeerRecord(root, makeRecord('newer', { updatedAt: 5000 }));

  assert.deepEqual(
    listPeerRecords(root, { isAlive: () => true }).map((record) => record.id),
    ['newer', 'older']
  );
});

test('updatePeerRecord patches a field and touches updatedAt', (t) => {
  const { root } = tempEnv(t);

  writePeerRecord(root, makeRecord('session-a'));

  const updated = updatePeerRecord(root, 'session-a', { name: 'renamed' }, { now: () => 9000 });

  assert.equal(updated.name, 'renamed');
  assert.equal(updated.updatedAt, 9000);
  assert.equal(readPeerRecord(root, 'session-a').name, 'renamed');
  assert.equal(updatePeerRecord(root, 'missing', { name: 'x' }), null);
});

test('removePeerRecord is idempotent', (t) => {
  const { root } = tempEnv(t);

  writePeerRecord(root, makeRecord('session-a'));
  removePeerRecord(root, 'session-a');
  removePeerRecord(root, 'session-a');

  assert.equal(isProcessAlive(process.pid), true);
  assert.equal(readPeerRecord(root, 'session-a'), null);
});

test('isProcessAlive refuses an impossible pid and accepts this one', () => {
  assert.equal(isProcessAlive(0), false);
  assert.equal(isProcessAlive(-1), false);
  assert.equal(isProcessAlive(2 ** 30), false);
  assert.equal(isProcessAlive(process.pid), true);
});

test('validatePeerRecord refuses an unusable record', () => {
  assert.equal(validatePeerRecord(null), null);
  assert.equal(validatePeerRecord({}), null);
  assert.equal(validatePeerRecord({ ...makeRecord('a'), pid: 0 }), null);
  assert.equal(validatePeerRecord({ ...makeRecord('a'), socketPath: '' }), null);
  assert.equal(validatePeerRecord({ ...makeRecord('a'), id: '' }), null);
});

test('the record file is replaced atomically, never appended', (t) => {
  const { root } = tempEnv(t);

  writePeerRecord(root, makeRecord('session-a', { name: 'first' }));
  writePeerRecord(root, makeRecord('session-a', { name: 'second' }));

  const raw = readFileSync(peerFile(root, 'session-a'), 'utf8');

  assert.equal(raw.trim().split('\n').length, 1);
  assert.equal(JSON.parse(raw).name, 'second');
});

test('a record carries the presence flag and the model', (t) => {
  const { root } = tempEnv(t);

  writePeerRecord(root, makeRecord('session-a', { busy: true, model: 'model-a' }));

  const record = readPeerRecord(root, 'session-a');

  assert.equal(record.busy, true);
  assert.equal(record.model, 'model-a');
});

test('updatePeerRecord patches presence and model', (t) => {
  const { root } = tempEnv(t);

  writePeerRecord(root, makeRecord('session-a'));

  const busy = updatePeerRecord(root, 'session-a', { busy: true }, { now: () => 10 });
  assert.equal(busy.busy, true);

  const idle = updatePeerRecord(root, 'session-a', { busy: false, model: 'model-b' }, { now: () => 20 });
  assert.equal(idle.busy, false);
  assert.equal(idle.model, 'model-b');
});

test('a record older than the heartbeat window is reported stale', (t) => {
  const { root } = tempEnv(t);

  writePeerRecord(root, makeRecord('hung', { updatedAt: 1_000 }));
  writePeerRecord(root, makeRecord('fresh', { updatedAt: 200_000 }));

  const records = listPeerRecords(root, { isAlive: () => true, now: () => 200_000 });

  assert.equal(records.find((record) => record.id === 'hung').stale, true);
  assert.equal(records.find((record) => record.id === 'fresh').stale, false);
});

test('a symlinked directory is refused instead of followed', (t) => {
  const { base } = tempEnv(t);
  const target = join(base, 'real');
  const link = join(base, 'link');

  mkdirSync(target, { recursive: true });
  symlinkSync(target, link);

  assert.throws(() => ensureDir(link), /symlink/);
});

test('a world-accessible directory is tightened before use', (t) => {
  if (process.platform === 'win32') {
    return;
  }

  const { base } = tempEnv(t);
  const directory = join(base, 'loose');

  mkdirSync(directory, { recursive: true });
  chmodSync(directory, 0o777);

  ensureDir(directory);

  assert.equal(statSync(directory).mode & 0o777, 0o700);
});

test('a file where a directory belongs is refused', (t) => {
  const { base } = tempEnv(t);
  const file = join(base, 'not-a-dir');

  writeFileSync(file, 'x');

  assert.throws(() => ensureDir(file), /not a directory/);
});
