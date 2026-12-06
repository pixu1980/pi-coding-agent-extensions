/**
 * pi-intercom - `/intercom` command
 *
 * One command with subcommands, because a handful of separate top-level
 * commands would clutter the slash menu. The peer list is appended as an entry
 * so it lands in the transcript as a card rather than scrolling away in a
 * one-line notification.
 */

import type { AutocompleteItem } from '@earendil-works/pi-tui';
import type { ExtensionAPI, ExtensionCommandContext } from '@earendil-works/pi-coding-agent';
import { INBOX_ENTRY_TYPE, PEERS_ENTRY_TYPE } from './_constants.ts';
import { broadcastText, failureText, peersText, successText } from './_format.ts';
import type { IntercomService } from './_service.ts';
import type { IntercomKind } from './_types.ts';

type CommandOption = Parameters<ExtensionAPI['registerCommand']>[1];

/** Subcommand table, also used for completion and for `/intercom help`. */
export const SUBCOMMANDS: ReadonlyArray<{ name: string; description: string }> = [
  { name: 'peers', description: 'List the live pi sessions (default)' },
  { name: 'send', description: 'Send a message: /intercom send <peer> <text>' },
  { name: 'prompt', description: 'Send a prompt as a user message: /intercom prompt <peer> <text>' },
  { name: 'command', description: 'Run a slash command there: /intercom command <peer> /review' },
  { name: 'ask', description: 'Send a question and get the answer back: /intercom ask <peer> <text>' },
  { name: 'ping', description: 'Prove the wire works: /intercom ping <peer>' },
  { name: 'name', description: 'Show or set the session name (same as /name): /intercom name <name>' },
  { name: 'accept', description: 'Show or set whether inbound messages are accepted: /intercom accept on|off' },
  {
    name: 'commands',
    description: 'Show or set what a peer may run here: /intercom commands all|safe|off',
  },
  {
    name: 'autoreply',
    description: 'Show or set whether questions are answered automatically: /intercom autoreply on|off',
  },
  { name: 'inbox', description: 'Show the questions this session owes and the commands it holds' },
  { name: 'requests', description: 'List the questions this session asked and has not heard back about' },
  { name: 'broadcast', description: 'Send the same message to every live session: /intercom broadcast <text>' },
  { name: 'status', description: 'Show this session endpoint, name and counters' },
  { name: 'help', description: 'Show this list' },
];

/** Parsed command line. */
export interface ParsedArgs {
  sub: string;
  tokens: string[];
  rest: string;
}

/**
 * Split a command line without a shell tokenizer: the first word is the
 * subcommand and the remainder is free text, which is what a message needs.
 *
 * @param raw the argument string pi passes to the handler
 * @returns subcommand, remaining tokens, and the raw remainder
 */
export function parseArgs(raw: string): ParsedArgs {
  const trimmed = raw.trim();

  if (!trimmed) {
    return { sub: 'peers', tokens: [], rest: '' };
  }

  const [sub = '', ...tokens] = trimmed.split(/\s+/);

  return { sub: sub.toLowerCase(), tokens, rest: tokens.join(' ') };
}

const KIND_BY_SUBCOMMAND: Record<string, IntercomKind> = {
  send: 'message',
  prompt: 'prompt',
  command: 'command',
};

function usageText(): string {
  return ['/intercom', ...SUBCOMMANDS.map((entry) => `  ${entry.name.padEnd(8)} ${entry.description}`)].join('\n');
}

function notify(ctx: ExtensionCommandContext, message: string, type: 'info' | 'warning' | 'error'): void {
  ctx.ui.notify(message, type);
}

/**
 * Register `/intercom`.
 *
 * @param pi the extension API
 * @param service the session service
 */
export function registerIntercomCommand(pi: ExtensionAPI, service: IntercomService): void {
  const options: CommandOption = {
    description:
      'Talk to another live pi session: peers, ping, send, prompt, command, ask, inbox, name, accept, status',
    getArgumentCompletions: (prefix: string): AutocompleteItem[] | null => {
      const parts = prefix.split(/\s+/);

      if (parts.length <= 1) {
        const fragment = (parts[0] ?? '').toLowerCase();
        const items = SUBCOMMANDS.filter((entry) => entry.name.startsWith(fragment)).map((entry) => ({
          value: entry.name,
          label: entry.name,
          description: entry.description,
        }));

        return items.length > 0 ? items : null;
      }

      const fragment = (parts[1] ?? '').toLowerCase();
      const items = service
        .peers()
        .filter((peer) => !peer.self)
        .filter((peer) => peer.record.name.toLowerCase().includes(fragment))
        .map((peer) => ({
          value: peer.record.name,
          label: peer.record.name,
          description: `${peer.record.cwd} · ${peer.record.id.slice(0, 8)}`,
        }));

      return items.length > 0 ? items : null;
    },
    handler: async (rawArgs: string, ctx: ExtensionCommandContext) => {
      const { sub, tokens } = parseArgs(rawArgs);

      switch (sub) {
        case 'help': {
          notify(ctx, usageText(), 'info');

          return;
        }
        case 'peers': {
          const peers = service.peers();

          pi.appendEntry(PEERS_ENTRY_TYPE, { peers, at: Date.now() });
          notify(ctx, peersText(peers), 'info');

          return;
        }
        case 'commands': {
          const value = (tokens[0] ?? '').toLowerCase();

          if (!value) {
            notify(ctx, `intercom remote commands: ${service.commandPolicy}`, 'info');

            return;
          }

          if (!['all', 'safe', 'off'].includes(value)) {
            notify(ctx, 'usage: /intercom commands all|safe|off', 'error');

            return;
          }

          const result = service.setCommandPolicy(value as 'all' | 'safe' | 'off');

          notify(
            ctx,
            result.ok ? `intercom remote commands: ${service.commandPolicy}` : (result.reason ?? 'intercom is pinned'),
            result.ok ? 'info' : 'error'
          );

          return;
        }
        case 'autoreply': {
          const value = (tokens[0] ?? '').toLowerCase();

          if (!value) {
            notify(ctx, `intercom answers questions automatically: ${service.autoreply ? 'yes' : 'no'}`, 'info');

            return;
          }

          if (!['on', 'true', 'yes', '1'].includes(value) && !['off', 'false', 'no', '0'].includes(value)) {
            notify(ctx, 'usage: /intercom autoreply on|off', 'error');

            return;
          }

          const wanted = ['on', 'true', 'yes', '1'].includes(value);
          const result = service.setAutoreply(wanted);

          notify(
            ctx,
            result.ok
              ? `intercom answers questions automatically: ${service.autoreply ? 'yes' : 'no'}`
              : (result.reason ?? 'intercom is pinned'),
            result.ok ? 'info' : 'error'
          );

          return;
        }
        case 'requests': {
          const inbox = service.inbox();
          const lines = inbox.outgoing.map(
            (item) =>
              `- "${item.to.name}" (${item.kind}, ${Math.max(0, Math.round((inbox.at - item.sentAt) / 60_000))}m): ${item.text}`
          );

          notify(
            ctx,
            lines.length > 0 ? ['Unanswered requests:', ...lines].join('\n') : 'No request is waiting for an answer.',
            'info'
          );

          return;
        }
        case 'broadcast': {
          const text = tokens.join(' ').trim();

          if (!text) {
            notify(ctx, 'usage: /intercom broadcast <text>', 'error');

            return;
          }

          const outcomes = await service.broadcast(text);

          notify(ctx, broadcastText(outcomes), outcomes.some((outcome) => !outcome.result.ok) ? 'warning' : 'info');

          return;
        }
        case 'inbox': {
          const inbox = service.inbox();

          pi.appendEntry(INBOX_ENTRY_TYPE, inbox);
          notify(ctx, `intercom inbox: ${inbox.pending.length} question(s), ${inbox.queued.length} queued`, 'info');

          return;
        }
        case 'status': {
          notify(ctx, service.statusLines().join('\n'), 'info');

          return;
        }
        case 'name': {
          const name = tokens.join(' ').trim();

          if (!name) {
            notify(ctx, `intercom name: ${service.identity?.name ?? 'unset'}`, 'info');

            return;
          }

          const result = service.setName(name);

          if (!result.ok) {
            notify(ctx, result.reason ?? 'intercom could not set the name', 'error');

            return;
          }

          notify(ctx, `intercom name: ${service.identity?.name ?? name}`, 'info');

          return;
        }
        case 'accept': {
          const value = (tokens[0] ?? '').toLowerCase();

          if (!value) {
            notify(ctx, `intercom accepts messages: ${service.settings.accept === false ? 'no' : 'yes'}`, 'info');

            return;
          }

          if (['on', 'true', 'yes', '1'].includes(value)) {
            const result = service.setAccept(true);

            notify(
              ctx,
              result.ok ? 'intercom accepts messages' : (result.reason ?? 'intercom is pinned'),
              result.ok ? 'info' : 'error'
            );

            return;
          }

          if (['off', 'false', 'no', '0'].includes(value)) {
            const result = service.setAccept(false);

            notify(
              ctx,
              result.ok
                ? 'intercom refuses messages until /intercom accept on'
                : (result.reason ?? 'intercom is pinned'),
              result.ok ? 'warning' : 'error'
            );

            return;
          }

          notify(ctx, 'usage: /intercom accept on|off', 'error');

          return;
        }
        case 'ping': {
          const to = tokens[0];

          if (!to) {
            notify(ctx, 'usage: /intercom ping <peer>', 'error');

            return;
          }

          const result = await service.probe(to);

          if (!result.ok) {
            notify(ctx, failureText(result), 'error');

            return;
          }

          const state = result.busy === undefined ? 'state unknown' : result.busy ? 'busy' : 'idle';

          notify(
            ctx,
            `intercom: "${result.peerName ?? to}" answered in ${result.latencyMs ?? 0} ms · ${state}${result.model ? ` · ${result.model}` : ''}`,
            'info'
          );

          return;
        }
        case 'send':
        case 'prompt':
        case 'command':
        case 'ask': {
          const [to, ...words] = tokens;
          const text = words.join(' ').trim();

          if (!to || !text) {
            notify(ctx, `usage: /intercom ${sub} <peer> <text>`, 'error');

            return;
          }

          const result = await service.send({
            to,
            text,
            ...(KIND_BY_SUBCOMMAND[sub] ? { kind: KIND_BY_SUBCOMMAND[sub] } : {}),
            ...(sub === 'ask' ? { replyRequested: true } : {}),
          });

          if (!result.ok) {
            notify(ctx, failureText(result), 'error');

            return;
          }

          notify(
            ctx,
            successText(result) + (sub === 'ask' ? ' The answer arrives as a message when the peer settles.' : ''),
            'info'
          );

          return;
        }
        default: {
          notify(ctx, `unknown subcommand "${sub}"\n\n${usageText()}`, 'error');
        }
      }
    },
  };

  pi.registerCommand('intercom', options);
}
