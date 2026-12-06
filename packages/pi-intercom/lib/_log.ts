/**
 * pi-intercom - diagnostics
 *
 * Nothing here writes to stdout: stdout belongs to pi's own protocol, and an
 * extension that prints there corrupts a JSON or RPC stream. Diagnostics go to
 * stderr, only when `PI_INTERCOM_DEBUG` asks for them.
 */

import { ENV_DEBUG } from './_constants.ts';

/** Where a debug line goes. Injectable so a test never touches the terminal. */
export interface LogSink {
  write: (chunk: string) => unknown;
}

/**
 * Whether debugging was requested.
 *
 * @param env process environment
 * @returns true for the documented spellings
 */
export function debugEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env[ENV_DEBUG]?.trim().toLowerCase();

  return value === '1' || value === 'true' || value === 'on' || value === 'yes';
}

/**
 * Build the logger the service uses.
 *
 * A disabled logger is a no-op, not a missing function: every call site stays
 * unchanged, and a sink that fails can never take down a delivery.
 *
 * @param env process environment
 * @param sink destination, stderr by default
 * @returns a logging function
 */
export function createLogger(
  env: NodeJS.ProcessEnv = process.env,
  sink: LogSink = process.stderr
): (message: string) => void {
  if (!debugEnabled(env)) {
    return () => {};
  }

  return (message: string) => {
    try {
      sink.write(`[pi-intercom] ${message}\n`);
    } catch {
      // A broken stderr must never break a message that was already accepted.
    }
  };
}
