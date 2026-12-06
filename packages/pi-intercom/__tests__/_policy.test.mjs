/**
 * pi-intercom - remote command policy tests
 *
 * A `command` envelope runs in the receiving session without passing through
 * the model, so the names this policy refuses are the ones that control a
 * session rather than hand it work.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { checkRemoteCommand, commandName, envCommandPolicy, SAFE_DENIED_COMMANDS } from '../lib/_policy.ts';

test('commandName takes the first token without its slash, lowercased', () => {
  assert.equal(commandName('/review src/index.ts'), 'review');
  assert.equal(commandName('  //Compact  '), 'compact');
  assert.equal(commandName('/skill:rule-adr'), 'skill:rule-adr');
  assert.equal(commandName(''), '');
  assert.equal(commandName('/'), '');
});

test('envCommandPolicy accepts the documented modes only', () => {
  assert.equal(envCommandPolicy({ PI_INTERCOM_COMMANDS: 'all' }), 'all');
  assert.equal(envCommandPolicy({ PI_INTERCOM_COMMANDS: ' SAFE ' }), 'safe');
  assert.equal(envCommandPolicy({ PI_INTERCOM_COMMANDS: 'off' }), 'off');
  assert.equal(envCommandPolicy({ PI_INTERCOM_COMMANDS: 'everything' }), undefined);
  assert.equal(envCommandPolicy({}), undefined);
});

test('mode off refuses every command', () => {
  assert.deepEqual(checkRemoteCommand('/review src', 'off'), {
    allowed: false,
    reason: 'remote commands are disabled (PI_INTERCOM_COMMANDS=off)',
  });
});

test('mode all allows any named command but never an empty one', () => {
  assert.equal(checkRemoteCommand('/review src', 'all').allowed, true);
  assert.equal(checkRemoteCommand('/intercom accept off', 'all').allowed, true);
  assert.equal(checkRemoteCommand('/   ', 'all').allowed, false);
});

test('safe mode refuses session control, configuration and skills', () => {
  for (const name of SAFE_DENIED_COMMANDS) {
    const result = checkRemoteCommand(`/${name}`, 'safe');

    assert.equal(result.allowed, false, `${name} must be refused in safe mode`);
    assert.match(result.reason, /safe mode/);
  }

  assert.equal(checkRemoteCommand('/skill:rule-adr', 'safe').allowed, false);
  assert.equal(checkRemoteCommand('/intercom send web hi', 'safe').allowed, false);
});

test('safe mode allows ordinary work commands, case-insensitively', () => {
  for (const text of ['/review src', '/fix the parse error', '/test', '/ReViEw']) {
    assert.equal(checkRemoteCommand(text, 'safe').allowed, true, text);
  }
});

test('a numbered duplicate cannot bypass the denylist', () => {
  assert.equal(checkRemoteCommand('/intercom:1 accept off', 'safe').allowed, false);
  assert.equal(checkRemoteCommand('/sessions:2', 'safe').allowed, false);
  assert.equal(checkRemoteCommand('/skill:rule-adr:1', 'safe').allowed, false);
});

test('a colon in an ordinary command name is not treated as a suffix of a denied one', () => {
  assert.equal(checkRemoteCommand('/review:1 src', 'safe').allowed, true);
});
