/**
 * pi-intercom - remote command policy
 *
 * A `command` envelope is dispatched by pi as if it had been typed: the model
 * does not see a provenance line, and the receiving session runs whatever the
 * command is. Extension commands in the host include session-control surfaces
 * (`sessions`, `projects`, `mcp`, `handoff`) and this extension's own
 * `/intercom`, so a peer could otherwise silence or rename the session it is
 * talking to.
 *
 * The policy is a denylist, not an allowlist: a user's own commands keep
 * working, and `safe` removes the names that control a session instead of
 * carrying a message. Built-in pi commands (`/quit`, `/model`, `/new`) are not
 * dispatchable through `sendUserMessage`, so listing them documents intent
 * rather than blocking something that could run.
 */

import { ENV_COMMANDS } from './_constants.ts';
import { sanitizeLabel } from './_protocol.ts';

/** How much a peer may run on this session. */
export type CommandPolicyMode = 'all' | 'safe' | 'off';

/**
 * Names refused in `safe` mode. Each one changes the session, its resources or
 * its configuration instead of delivering work to the model.
 */
export const SAFE_DENIED_COMMANDS: readonly string[] = [
  // This extension: a peer must not rename, silence or fan out this session.
  'intercom',
  // Session lifecycle and selection.
  'sessions',
  'projects',
  'handoff',
  'handon',
  'reload',
  'reload-runtime',
  'new',
  'resume',
  'fork',
  'clone',
  'tree',
  'import',
  'export',
  'share',
  'bug',
  'quit',
  // Configuration, credentials and resources.
  'mcp',
  'model',
  'models',
  'scoped-models',
  'thinking',
  'settings',
  'trust',
  'login',
  'logout',
  'name',
  'compact',
];

/**
 * Skill commands inject instructions from the user's own disk; `safe` refuses
 * them because a peer can trigger a workflow the user did not ask for.
 */
export const SAFE_DENIED_PREFIXES: readonly string[] = ['skill:'];

/**
 * Read the policy the environment pins.
 *
 * @param env process environment
 * @returns the mode, or undefined when the environment does not pin one
 */
export function envCommandPolicy(env: NodeJS.ProcessEnv = process.env): CommandPolicyMode | undefined {
  const value = env[ENV_COMMANDS]?.trim().toLowerCase();

  if (value === 'all' || value === 'safe' || value === 'off') {
    return value;
  }

  return undefined;
}

/**
 * The command name a line invokes: the first token, without its slash.
 *
 * @param text a slash command, with or without the leading slash
 * @returns a lowercased name, or an empty string
 */
export function commandName(text: string): string {
  const trimmed = text.trim().replace(/^\/+/, '');
  const [name = ''] = trimmed.split(/\s+/);

  return sanitizeLabel(name, 64).toLowerCase();
}

/**
 * Decide whether this session runs a command sent by a peer.
 *
 * @param text the remote slash command
 * @param mode the effective policy
 * @returns whether it is allowed, and why not when it is refused
 */
export function checkRemoteCommand(text: string, mode: CommandPolicyMode): { allowed: boolean; reason?: string } {
  const name = commandName(text);

  if (mode === 'off') {
    return { allowed: false, reason: 'remote commands are disabled (PI_INTERCOM_COMMANDS=off)' };
  }

  if (!name) {
    return { allowed: false, reason: 'the command is empty' };
  }

  if (mode === 'all') {
    return { allowed: true };
  }

  // pi suffixes a duplicate command name in load order, so `/intercom:1` is the
  // same surface as `/intercom`. Matching the bare name alone would let a
  // second copy of an extension bypass the denylist.
  if (SAFE_DENIED_COMMANDS.some((denied) => name === denied || name.startsWith(`${denied}:`))) {
    return { allowed: false, reason: `"${name}" is a session-control command and is refused in safe mode` };
  }

  if (SAFE_DENIED_PREFIXES.some((prefix) => name.startsWith(prefix))) {
    return { allowed: false, reason: `"${name}" injects instructions and is refused in safe mode` };
  }

  return { allowed: true };
}
