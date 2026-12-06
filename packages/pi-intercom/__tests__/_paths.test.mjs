/**
 * pi-intercom - path tests
 *
 * The socket path is the fragile part: a unix socket address is capped near 100
 * bytes, and a home directory can be longer than that on its own.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  intercomRoot,
  peerFile,
  peersDir,
  settingsFile,
  socketDir,
  socketPath,
  token,
  userKey,
} from '../lib/_paths.ts';

test('intercomRoot honours the override and falls back to the agent directory', () => {
  assert.equal(intercomRoot({ PI_INTERCOM_DIR: '/tmp/custom' }, '/home/u/.pi/agent'), '/tmp/custom');
  assert.equal(intercomRoot({}, '/home/u/.pi/agent'), '/home/u/.pi/agent/intercom');
  assert.equal(intercomRoot({ PI_INTERCOM_DIR: '  ' }, '/agent'), '/agent/intercom');
});

test('registry paths hang off the root', () => {
  assert.equal(peersDir('/root'), '/root/peers');
  assert.equal(settingsFile('/root'), '/root/settings.json');
  assert.equal(peerFile('/root', 'session-a'), `/root/peers/${token('session-a')}.json`);
});

test('token is deterministic, lowercase hex and length-bounded', () => {
  assert.equal(token('abc'), token('abc'));
  assert.notEqual(token('abc'), token('abd'));
  assert.match(token('abc', 10), /^[0-9a-f]{10}$/);
});

test('socketPath stays inside the byte cap for a unix socket', () => {
  const path = socketPath('/home/someone/.pi/agent/intercom', 'session-1234567890', {}, 501);

  assert.ok(Buffer.byteLength(path, 'utf8') <= 100, `${path} is too long for a unix socket`);
  assert.ok(path.startsWith('/tmp/pi-intercom-'));
  assert.match(path, /\.sock$/);
});

test('socketPath is stable per session and distinct across sessions', () => {
  const env = { PI_INTERCOM_SOCKET_DIR: '/tmp/sockets' };
  const first = socketPath('/root', 'session-a', env);
  const again = socketPath('/root', 'session-a', env);
  const other = socketPath('/root', 'session-b', env);

  assert.equal(first, again);
  assert.notEqual(first, other);
  assert.ok(first.startsWith('/tmp/sockets/'));
});

test('socketDir separates users and roots', () => {
  assert.equal(userKey({}, 501), userKey({}, 501));
  assert.notEqual(userKey({}, 501), userKey({}, 502));
  assert.notEqual(socketDir('/root-a', {}, 501), socketDir('/root-b', {}, 501));
});
