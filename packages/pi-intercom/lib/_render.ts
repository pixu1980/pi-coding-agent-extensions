/**
 * pi-intercom - renderers
 *
 * Two surfaces in the transcript: an inbound envelope, headed with who sent it,
 * and the peer list card `/intercom` appends. Both are plain text lines built
 * from theme tokens, so they follow the active theme and survive a narrow
 * terminal without any layout of their own.
 *
 * The body of a collapsed message stops after a few lines: a peer can send
 * thousands of them, and the transcript should stay navigable.
 */

import type { EntryRenderer, MessageRenderer, Theme } from '@earendil-works/pi-coding-agent';
import { Container, stripTerminalSequences, Text } from '@earendil-works/pi-tui';
import { COLLAPSED_BODY_LINES } from './_constants.ts';
import { sanitizeLabel } from './_protocol.ts';
import type {
  CommandAuditDetails,
  InboxEntryDetails,
  InboxItem,
  MessageDetails,
  PeersEntryDetails,
  SentEntryDetails,
} from './_types.ts';

const KIND_LABELS: Record<string, string> = {
  message: 'Message',
  prompt: 'Prompt',
  command: 'Command',
  reply: 'Reply',
};

/** Content of a custom message, taken from the renderer's own signature. */
type MessageContent = Parameters<MessageRenderer<MessageDetails>>[0]['content'];

/** The custom entry handed to the peer-list renderer. */
type PeersEntry = Parameters<EntryRenderer<PeersEntryDetails>>[0];

/** The custom entry handed to the outbound renderer. */
type SentEntry = Parameters<EntryRenderer<SentEntryDetails>>[0];

/** The custom entry handed to the inbox renderer. */
type InboxEntry = Parameters<EntryRenderer<InboxEntryDetails>>[0];

/** The custom entry handed to the command audit renderer. */
type CommandEntry = Parameters<EntryRenderer<CommandAuditDetails>>[0];

/**
 * Flatten message content for display: text blocks are kept, images are named.
 *
 * @param content a custom message content value
 * @returns display text
 */
export function contentText(content: MessageContent): string {
  if (typeof content === 'string') {
    return stripTerminalSequences(content).trim();
  }

  const parts: string[] = [];

  for (const block of content) {
    if (block.type === 'text') {
      parts.push(block.text);
    } else if (block.type === 'image') {
      parts.push(`[image ${block.mimeType}]`);
    }
  }

  return stripTerminalSequences(parts.join('\n')).trim();
}

/**
 * @param createdAt Unix milliseconds
 * @returns `HH:MM` in UTC, stable across machines
 */
export function clockTime(createdAt: number): string {
  return new Date(createdAt).toISOString().slice(11, 16);
}

/**
 * @param id a session id
 * @returns its first eight characters, or the whole id when shorter
 */
export function shortId(id: string): string {
  return id.slice(0, 8);
}

/**
 * The header line of an inbound envelope.
 *
 * @param details message details
 * @param theme active theme
 * @returns a single styled line
 */
export function envelopeHeader(details: MessageDetails | undefined, theme: Theme): string {
  const kind = KIND_LABELS[details?.kind ?? 'message'] ?? 'Message';
  const name = sanitizeLabel(details?.from.name, 64) || 'peer';
  const id = details ? shortId(details.from.id) : 'unknown';
  const time = details ? clockTime(details.createdAt) : '';

  return `${theme.fg('accent', `◆ ${kind} from "${name}"`)}${theme.fg('muted', ` · ${id} · ${time}`)}`;
}

/**
 * Render an inbound envelope as a custom message.
 *
 * @returns a pi message renderer
 */
export function createIntercomMessageRenderer(): MessageRenderer<MessageDetails> {
  return (message, options, theme) => {
    const container = new Container();
    const body = contentText(message.content);
    const lines = body.split('\n');
    const shown = options.expanded ? lines : lines.slice(0, COLLAPSED_BODY_LINES);
    const hidden = lines.length - shown.length;

    container.addChild(new Text(envelopeHeader(message.details, theme), 0, 0));

    if (body) {
      const suffix = hidden > 0 ? `\n${theme.fg('dim', `… ${hidden} more line(s) · expand to read`)}` : '';

      container.addChild(new Text(`${shown.join('\n')}${suffix}`, 0, 0));
    }

    return container;
  };
}

/**
 * Render the peer list card.
 *
 * @returns a pi entry renderer
 */
export function createPeersEntryRenderer(): EntryRenderer<PeersEntryDetails> {
  return (entry: PeersEntry, _options, theme) => {
    const container = new Container();
    const peers = entry.data?.peers ?? [];
    const others = peers.filter((peer) => !peer.self).length;

    container.addChild(
      new Text(
        `${theme.fg('accent', '◆ intercom peers')}${theme.fg('muted', ` · ${others} other session(s) · ${peers.length} live`)}`,
        0,
        0
      )
    );

    if (peers.length === 0) {
      container.addChild(new Text(theme.fg('dim', 'No live pi session registered.'), 0, 0));

      return container;
    }

    for (const peer of peers) {
      const marker = peer.self ? theme.fg('success', '●') : theme.fg('muted', '○');
      const name = theme.fg(peer.self ? 'success' : 'text', peer.record.name);
      const suffix = peer.self ? theme.fg('dim', ' (this session)') : '';
      const presence = peer.record.stale
        ? theme.fg('error', ' · stale')
        : peer.record.busy === undefined
          ? theme.fg('dim', ' · state unknown')
          : peer.record.busy
            ? theme.fg('warning', ' · busy')
            : theme.fg('muted', ' · idle');
      const meta = theme.fg(
        'muted',
        `${peer.record.cwd || 'unknown cwd'} · ${shortId(peer.record.id)}${peer.record.model ? ` · ${peer.record.model}` : ''}`
      );

      container.addChild(new Text(`${marker} ${name}${suffix} · ${meta}${presence}`, 0, 0));
    }

    return container;
  };
}

/**
 * Render the outbound card: what this session sent, to whom.
 *
 * @returns a pi entry renderer
 */
export function createSentEntryRenderer(): EntryRenderer<SentEntryDetails> {
  return (entry: SentEntry, options, theme) => {
    const container = new Container();
    const details = entry.data;
    const target = details?.to?.name ?? 'peer';
    const kind = KIND_LABELS[details?.kind ?? 'message'] ?? 'Message';
    const time = details ? clockTime(details.at) : '';
    const queued = details?.queued ? theme.fg('warning', ' · queued') : '';

    container.addChild(
      new Text(
        `${theme.fg('accent', `◆ ${kind} sent to "${target}"`)}${theme.fg('muted', ` · ${time}`)}${queued}`,
        0,
        0
      )
    );

    const lines = stripTerminalSequences(details?.text ?? '').split('\n');
    const shown = options.expanded ? lines : lines.slice(0, COLLAPSED_BODY_LINES);
    const hidden = lines.length - shown.length;

    if (shown.join('').trim()) {
      const suffix = hidden > 0 ? `\n${theme.fg('dim', `… ${hidden} more line(s) · expand to read`)}` : '';

      container.addChild(new Text(`${shown.join('\n')}${suffix}`, 0, 0));
    }

    return container;
  };
}

/**
 * A short, locale-free age for an inbox row.
 *
 * @param at Unix milliseconds, or undefined when unknown
 * @param now current time
 * @returns `now`, `4m`, `2h`, or an empty string
 */
export function age(at: number | undefined, now: number = Date.now()): string {
  if (at === undefined) {
    return '';
  }

  const seconds = Math.max(0, Math.round((now - at) / 1000));

  if (seconds < 60) {
    return 'now';
  }

  if (seconds < 3600) {
    return `${Math.round(seconds / 60)}m`;
  }

  return `${Math.round(seconds / 3600)}h`;
}

function inboxRow(item: InboxItem, theme: Theme, now: number): string {
  const kind = (KIND_LABELS[item.kind] ?? 'Message').toLowerCase();
  const name = sanitizeLabel(item.from.name, 64) || 'peer';
  const when = age(item.receivedAt, now);
  const preview = stripTerminalSequences(item.text.split('\n')[0]).slice(0, 96);

  return `${theme.fg('muted', '·')} ${theme.fg('text', `"${name}"`)} ${theme.fg('muted', `${kind}${when ? ` · ${when}` : ''}`)} — ${preview}`;
}

/**
 * Render the inbox card: what this session still owes, and what it is holding.
 *
 * @returns a pi entry renderer
 */
export function createInboxEntryRenderer(): EntryRenderer<InboxEntryDetails> {
  return (entry: InboxEntry, _options, theme) => {
    const container = new Container();
    const pending = entry.data?.pending ?? [];
    const queued = entry.data?.queued ?? [];
    const outgoing = entry.data?.outgoing ?? [];
    const now = Date.now();

    container.addChild(
      new Text(
        `${theme.fg('accent', '◆ intercom inbox')}${theme.fg('muted', ` · ${pending.length} question(s), ${queued.length} held command(s), ${outgoing.length} awaiting an answer`)}`,
        0,
        0
      )
    );

    if (pending.length === 0 && queued.length === 0 && outgoing.length === 0) {
      container.addChild(new Text(theme.fg('dim', 'Nothing owed: no question waits for an answer.'), 0, 0));

      return container;
    }

    for (const item of pending) {
      container.addChild(new Text(inboxRow(item, theme, now), 0, 0));
    }

    for (const item of queued) {
      container.addChild(new Text(inboxRow(item, theme, now), 0, 0));
    }

    for (const item of outgoing) {
      const preview = stripTerminalSequences(item.text.split('\n')[0]).slice(0, 96);

      container.addChild(
        new Text(
          `${theme.fg('muted', '·')} awaiting "${theme.fg('text', item.to.name)}" ${theme.fg('muted', `${item.kind} · ${age(item.sentAt, now)}`)} — ${preview}`,
          0,
          0
        )
      );
    }

    return container;
  };
}

/**
 * Render the audit entry of a remote command.
 *
 * @returns a pi entry renderer
 */
export function createCommandEntryRenderer(): EntryRenderer<CommandAuditDetails> {
  return (entry: CommandEntry, _options, theme) => {
    const container = new Container();
    const details = entry.data;
    const from = sanitizeLabel(details?.from.name, 64) || 'peer';
    const outcome = details?.outcome ?? 'ran';
    const color = outcome === 'refused' ? 'error' : outcome === 'queued' ? 'warning' : 'accent';
    const label = outcome === 'refused' ? 'Command refused' : outcome === 'queued' ? 'Command queued' : 'Command ran';
    const reason = details?.reason ? theme.fg('muted', ` · ${details.reason}`) : '';

    container.addChild(
      new Text(
        `${theme.fg(color, `◆ ${label} from "${from}"`)}${theme.fg('muted', ` · ${details ? clockTime(details.at) : ''}`)}${reason}`,
        0,
        0
      )
    );
    container.addChild(new Text(theme.fg('text', stripTerminalSequences(details?.command ?? '')), 0, 0));

    return container;
  };
}
