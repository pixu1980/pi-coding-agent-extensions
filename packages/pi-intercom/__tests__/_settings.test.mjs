/**
 * pi-intercom - settings tests
 *
 * Preferences are small but load-bearing: a malformed file must not stop a
 * session, and an environment pin must not be silently overridden.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';

import { settingsFile } from '../lib/_paths.ts';
import { envAccept, envAutoreply, envName, loadSettings, resolveSettings, saveSettings } from '../lib/_settings.ts';
import { tempEnv } from './_fixtures.mjs';

test('loadSettings returns nothing before the first save', (t) => {
  const { root } = tempEnv(t);

  assert.deepEqual(loadSettings(root), {});
});

test('saveSettings round-trips the acceptance flag', (t) => {
  const { root } = tempEnv(t);

  saveSettings(root, { accept: false });

  assert.deepEqual(loadSettings(root), { accept: false });
  assert.equal(existsSync(settingsFile(root)), true);
});

test('saveSettings overwrites atomically instead of appending', (t) => {
  const { root } = tempEnv(t);

  saveSettings(root, { accept: true });
  saveSettings(root, { accept: false });

  assert.deepEqual(loadSettings(root), { accept: false });
});

test('a malformed or hostile settings file falls back to defaults', (t) => {
  const { root } = tempEnv(t);

  saveSettings(root, { accept: true });
  writeFileSync(settingsFile(root), '{not json');
  assert.deepEqual(loadSettings(root), {});

  writeFileSync(settingsFile(root), '[]');
  assert.deepEqual(loadSettings(root), {});

  writeFileSync(settingsFile(root), '{"accept":"yes"}');
  assert.deepEqual(loadSettings(root), {});
});

test('envAccept reads the documented spellings and ignores the rest', () => {
  for (const value of ['off', 'OFF', '0', 'false', 'no']) {
    assert.equal(envAccept({ PI_INTERCOM_ACCEPT: value }), false, value);
  }

  for (const value of ['on', '1', 'true', 'yes']) {
    assert.equal(envAccept({ PI_INTERCOM_ACCEPT: value }), true, value);
  }

  assert.equal(envAccept({}), undefined);
  assert.equal(envAccept({ PI_INTERCOM_ACCEPT: 'maybe' }), undefined);
});

test('resolveSettings applies the acceptance pin and nothing else', () => {
  assert.deepEqual(resolveSettings({ accept: true }, { PI_INTERCOM_ACCEPT: 'off' }), { accept: false });
  assert.deepEqual(resolveSettings({ accept: false }, {}), { accept: false });
  assert.deepEqual(resolveSettings({}, {}), {});
});

test('envName reads the name pin and refuses a blank one', () => {
  assert.equal(envName({ PI_INTERCOM_NAME: 'alpha' }), 'alpha');
  assert.equal(envName({ PI_INTERCOM_NAME: '  alpha  ' }), 'alpha');
  assert.equal(envName({ PI_INTERCOM_NAME: '   ' }), undefined);
  assert.equal(envName({}), undefined);
});

test('a legacy name in the settings file is ignored: the name belongs to a session', (t) => {
  const { root } = tempEnv(t);

  saveSettings(root, { accept: true });
  writeFileSync(settingsFile(root), JSON.stringify({ name: 'shared', accept: true }));

  assert.deepEqual(loadSettings(root), { accept: true });
});

test('saveSettings never persists a name', (t) => {
  const { root } = tempEnv(t);

  saveSettings(root, { name: 'api', accept: true });

  assert.equal(JSON.parse(readFileSync(settingsFile(root), 'utf8')).name, undefined);
});

test('the auto-answer preference round-trips and can be pinned', () => {
  const { root } = tempEnv({ after: () => {} });

  saveSettings(root, { autoreply: false });
  assert.deepEqual(loadSettings(root), { autoreply: false });

  assert.equal(envAutoreply({ PI_INTERCOM_AUTOREPLY: 'off' }), false);
  assert.equal(envAutoreply({ PI_INTERCOM_AUTOREPLY: 'on' }), true);
  assert.equal(envAutoreply({}), undefined);
  assert.deepEqual(resolveSettings({ autoreply: true }, { PI_INTERCOM_AUTOREPLY: 'off' }), { autoreply: false });
});

test('the settings file is owner-only', (t) => {
  if (process.platform === 'win32') {
    return;
  }

  const { root } = tempEnv(t);

  saveSettings(root, { accept: true });

  assert.equal(statSync(settingsFile(root)).mode & 0o777, 0o600);
});
