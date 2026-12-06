/**
 * pi-intercom - settings
 *
 * A single small JSON file in the intercom root. It holds only whether the user
 * accepts inbound envelopes by default. The advertised name lives with the
 * session, through `/name`, or in `PI_INTERCOM_NAME`: a name in this file would
 * be inherited by every session on the machine.
 *
 * Loading never throws: a missing, unreadable or malformed file falls back to
 * the defaults, because a broken preference must not stop a session.
 */

import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { chmodSync } from 'node:fs';
import { ENV_ACCEPT, ENV_AUTOREPLY, ENV_NAME, MAX_NAME_CHARS } from './_constants.ts';
import { ensureDir, FILE_MODE } from './_registry.ts';
import { settingsFile } from './_paths.ts';
import { sanitizeLabel } from './_protocol.ts';
import type { Settings } from './_types.ts';

/**
 * Read persisted settings.
 *
 * @param root intercom root
 * @returns settings, empty when nothing is stored
 */
export function loadSettings(root: string): Settings {
  const file = settingsFile(root);

  if (!existsSync(file)) {
    return {};
  }

  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));

    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {};
    }

    const candidate = parsed as Record<string, unknown>;
    const settings: Settings = {};

    if (typeof candidate.accept === 'boolean') {
      settings.accept = candidate.accept;
    }

    if (typeof candidate.autoreply === 'boolean') {
      settings.autoreply = candidate.autoreply;
    }

    return settings;
  } catch {
    return {};
  }
}

/**
 * Persist settings atomically.
 *
 * @param root intercom root
 * @param settings the complete settings to store
 */
export function saveSettings(root: string, settings: Settings): void {
  ensureDir(root);

  const target = settingsFile(root);
  const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
  const payload: Settings = {};

  if (typeof settings.accept === 'boolean') {
    payload.accept = settings.accept;
  }

  if (typeof settings.autoreply === 'boolean') {
    payload.autoreply = settings.autoreply;
  }

  try {
    writeFileSync(temporary, `${JSON.stringify(payload, null, 2)}\n`, { mode: FILE_MODE });

    try {
      chmodSync(temporary, FILE_MODE);
    } catch {
      // Windows: ACLs inherit, and chmod on a file is a no-op there.
    }

    renameSync(temporary, target);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

/**
 * Read the name the environment pins, if it pins one.
 *
 * @param env process environment
 * @returns the name, or undefined
 */
export function envName(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const name = sanitizeLabel(env[ENV_NAME], MAX_NAME_CHARS);

  return name || undefined;
}

/**
 * Read the auto-answer preference the environment pins, if it pins one.
 *
 * Auto-answering sends this session's last assistant text to a peer without a
 * keystroke, so a user must be able to turn it off without a per-message
 * decision.
 *
 * @param env process environment
 * @returns the preference, or undefined
 */
export function envAutoreply(env: NodeJS.ProcessEnv = process.env): boolean | undefined {
  const value = env[ENV_AUTOREPLY]?.trim().toLowerCase();

  if (value === '0' || value === 'false' || value === 'off' || value === 'no') {
    return false;
  }

  if (value === '1' || value === 'true' || value === 'on' || value === 'yes') {
    return true;
  }

  return undefined;
}

/**
 * Read the acceptance value the environment pins, if it pins one.
 *
 * @param env process environment
 * @returns true/false when `PI_INTERCOM_ACCEPT` says so, undefined otherwise
 */
export function envAccept(env: NodeJS.ProcessEnv = process.env): boolean | undefined {
  const accept = env[ENV_ACCEPT]?.trim().toLowerCase();

  if (accept === '0' || accept === 'false' || accept === 'off' || accept === 'no') {
    return false;
  }

  if (accept === '1' || accept === 'true' || accept === 'on' || accept === 'yes') {
    return true;
  }

  return undefined;
}

/**
 * Resolve the effective settings: the persisted acceptance default, overridden
 * by `PI_INTERCOM_ACCEPT`. A script pins acceptance for a whole session.
 *
 * @param settings persisted settings
 * @param env process environment
 * @returns the effective settings
 */
export function resolveSettings(settings: Settings, env: NodeJS.ProcessEnv = process.env): Settings {
  const resolved: Settings = { ...settings };
  const accept = envAccept(env);

  if (accept !== undefined) {
    resolved.accept = accept;
  }

  const autoreply = envAutoreply(env);

  if (autoreply !== undefined) {
    resolved.autoreply = autoreply;
  }

  return resolved;
}
