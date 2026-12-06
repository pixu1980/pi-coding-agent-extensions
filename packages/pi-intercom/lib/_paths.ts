/**
 * pi-intercom - paths
 *
 * Two locations, for two different reasons. The registry lives in pi's agent
 * directory because it is durable state. The socket lives in a short `/tmp`
 * path because a unix domain socket path is capped near 100 bytes and a user
 * home can exceed that on its own. Every function takes its inputs as arguments
 * so the suite can point the whole extension at a throwaway directory.
 */

import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import { ENV_ROOT, ENV_SOCKET_DIR } from './_constants.ts';

/**
 * A short, stable token for a value, safe in a file name and in a socket name.
 *
 * @param value raw identifier
 * @param length characters to keep
 * @returns lowercase hex token
 */
export function token(value: string, length = 24): string {
  return createHash('sha1').update(value).digest('hex').slice(0, length);
}

/**
 * A per-user key, so two users on one machine never share a socket directory.
 *
 * @param env process environment
 * @param uid the process uid, when the platform has one
 * @returns a short token
 */
export function userKey(env: NodeJS.ProcessEnv = process.env, uid?: number): string {
  const resolved = uid ?? (typeof process.getuid === 'function' ? process.getuid() : undefined);
  const raw = resolved === undefined ? (env.USER ?? env.USERNAME ?? 'user') : String(resolved);

  return token(raw, 8);
}

/**
 * The intercom root: registry, settings, and anything durable.
 *
 * @param env process environment (`PI_INTERCOM_DIR` wins)
 * @param agentDir pi's agent directory, when already resolved
 * @returns absolute directory path
 */
export function intercomRoot(env: NodeJS.ProcessEnv = process.env, agentDir?: string): string {
  const override = env[ENV_ROOT]?.trim();

  if (override) {
    return override;
  }

  return join(agentDir ?? getAgentDir(), 'intercom');
}

/**
 * @param root intercom root
 * @returns directory holding one JSON record per session
 */
export function peersDir(root: string): string {
  return join(root, 'peers');
}

/**
 * @param root intercom root
 * @returns path of the persisted settings file
 */
export function settingsFile(root: string): string {
  return join(root, 'settings.json');
}

/**
 * @param root intercom root
 * @param sessionId pi session id
 * @returns path of that session's registry record
 */
export function peerFile(root: string, sessionId: string): string {
  return join(peersDir(root), `${token(sessionId)}.json`);
}

/**
 * The socket directory: a short temp path, because the socket path has to stay
 * inside the platform's byte limit. Two roots never collide because the root is
 * hashed into the last segment.
 *
 * @param root intercom root
 * @param env process environment (`PI_INTERCOM_SOCKET_DIR` wins)
 * @param uid the process uid, when the platform has one
 * @returns absolute directory path
 */
export function socketDir(root: string, env: NodeJS.ProcessEnv = process.env, uid?: number): string {
  const override = env[ENV_SOCKET_DIR]?.trim();

  if (override) {
    return override;
  }

  return join('/tmp', `pi-intercom-${userKey(env, uid)}`, `r${token(root, 10)}`);
}

/**
 * Address of a session's socket. The name is derived from the session id, so a
 * resumed session replaces its own endpoint instead of adding another one.
 *
 * @param root intercom root
 * @param sessionId pi session id
 * @param env process environment
 * @param uid the process uid, when the platform has one
 * @returns socket path
 */
export function socketPath(
  root: string,
  sessionId: string,
  env: NodeJS.ProcessEnv = process.env,
  uid?: number
): string {
  return join(socketDir(root, env, uid), `s${token(sessionId, 16)}.sock`);
}
