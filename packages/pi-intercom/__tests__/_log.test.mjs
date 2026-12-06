/**
 * pi-intercom - diagnostics tests
 *
 * Debug output must stay off stdout, stay off by default, and never throw.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createLogger, debugEnabled } from '../lib/_log.ts';

function sink() {
  const lines = [];

  return { lines, write: (chunk) => lines.push(chunk) };
}

test('debug is off unless the environment asks for it', () => {
  assert.equal(debugEnabled({}), false);
  assert.equal(debugEnabled({ PI_INTERCOM_DEBUG: '0' }), false);
  assert.equal(debugEnabled({ PI_INTERCOM_DEBUG: 'on' }), true);
  assert.equal(debugEnabled({ PI_INTERCOM_DEBUG: '1' }), true);
});

test('a disabled logger writes nothing', () => {
  const target = sink();
  const log = createLogger({}, target);

  log('hello');

  assert.deepEqual(target.lines, []);
});

test('an enabled logger prefixes every line', () => {
  const target = sink();
  const log = createLogger({ PI_INTERCOM_DEBUG: '1' }, target);

  log('bound /tmp/x.sock');

  assert.deepEqual(target.lines, ['[pi-intercom] bound /tmp/x.sock\n']);
});

test('a broken sink never throws into the caller', () => {
  const log = createLogger(
    { PI_INTERCOM_DEBUG: '1' },
    {
      write() {
        throw new Error('closed');
      },
    }
  );

  assert.doesNotThrow(() => log('anything'));
});
