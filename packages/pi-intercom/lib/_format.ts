/**
 * pi-intercom - text formatting
 *
 * The lines the model and the user read. Kept out of the tools and commands so
 * both surfaces describe the same peer and the same failure in one place.
 */

import { shortId } from './_render.ts';
import type { InboxEntryDetails, PeerRecord, PeerSummary, SendResult } from './_types.ts';

/**
 * @param peer a live session
 * @returns `name · cwd · model · idle|busy|stale · short id`
 */
export function peerLine(peer: PeerRecord): string {
  const parts = [peer.name, peer.cwd || 'unknown cwd'];

  if (peer.model) {
    parts.push(peer.model);
  }

  parts.push(peer.stale ? 'stale' : peer.busy === undefined ? 'state unknown' : peer.busy ? 'busy' : 'idle');
  parts.push(shortId(peer.id));

  return parts.join(' · ');
}

/**
 * Describe a lookup failure without dropping the candidates the caller can use.
 *
 * @param result a failed send
 * @param peers the live peer list, used when the failure names no candidates
 * @returns text for the model or the terminal
 */
export function failureText(result: SendResult, peers: PeerRecord[] = []): string {
  const lines = [`intercom could not send: ${result.error ?? 'unknown error'}`];
  const candidates = result.candidates?.length ? result.candidates : peers;

  if (candidates.length > 0) {
    lines.push('', 'Live sessions:');

    for (const peer of candidates) {
      lines.push(`- ${peerLine(peer)}`);
    }
  }

  return lines.join('\n');
}

/**
 * Describe a successful send.
 *
 * @param result the send outcome
 * @returns text for the model or the terminal
 */
export function successText(result: SendResult): string {
  const name = result.peer?.name ?? 'peer';
  const lines = [`Sent to "${name}"${result.peer ? ` (${shortId(result.peer.id)})` : ''}.`];

  if (result.queued) {
    lines.push('The peer is busy, so the command waits for its session to become idle.');
  }

  return lines.join('\n');
}

/**
 * Describe a broadcast: one line per peer, plus a count.
 *
 * @param outcomes one result per peer
 * @returns text for the terminal
 */
export function broadcastText(outcomes: ReadonlyArray<{ peer: PeerRecord; result: SendResult }>): string {
  if (outcomes.length === 0) {
    return 'No other pi session is running.';
  }

  const delivered = outcomes.filter((outcome) => outcome.result.ok).length;
  const lines = [`Broadcast to ${outcomes.length} session(s): ${delivered} delivered.`];

  for (const { peer, result } of outcomes) {
    const state = result.ok ? (result.queued ? 'queued' : 'delivered') : `failed: ${result.error ?? 'unknown'}`;

    lines.push(`- ${peer.name}: ${state}`);
  }

  return lines.join('\n');
}

/**
 * The inbox as text, for the `intercom_inbox` tool.
 *
 * @param inbox the inbox contents
 * @returns one section per surface
 */
export function inboxText(inbox: InboxEntryDetails): string {
  const lines: string[] = [
    `intercom inbox: ${inbox.pending.length} question(s), ${inbox.queued.length} held command(s), ${inbox.outgoing.length} request(s) awaiting an answer`,
  ];

  if (inbox.pending.length === 0 && inbox.queued.length === 0 && inbox.outgoing.length === 0) {
    lines.push('', 'Nothing owed and nothing pending.');

    return lines.join('\n');
  }

  if (inbox.pending.length > 0) {
    lines.push('', 'Questions to answer at settle:');

    for (const item of inbox.pending) {
      lines.push(`- "${item.from.name}" (${item.kind}): ${item.text.split('\n')[0].slice(0, 120)}`);
    }
  }

  if (inbox.queued.length > 0) {
    lines.push('', 'Commands held for an idle session:');

    for (const item of inbox.queued) {
      lines.push(`- "${item.from.name}": ${item.text.split('\n')[0].slice(0, 120)}`);
    }
  }

  if (inbox.outgoing.length > 0) {
    lines.push('', 'Requests this session sent, still unanswered:');

    for (const item of inbox.outgoing) {
      lines.push(`- "${item.to.name}" (${item.kind}): ${item.text.split('\n')[0].slice(0, 120)}`);
    }
  }

  return lines.join('\n');
}

/**
 * The peer list as text.
 *
 * @param peers live sessions, self flagged
 * @returns one line per session
 */
export function peersText(peers: PeerSummary[]): string {
  const others = peers.filter((peer) => !peer.self);

  if (peers.length === 0) {
    return 'No live pi session registered. Start a second pi and it appears here.';
  }

  const lines = [`Live pi sessions (${peers.length}):`];

  for (const peer of peers) {
    lines.push(`- ${peerLine(peer.record)}${peer.self ? ' (this session)' : ''}`);
  }

  lines.push('', `${others.length} other session(s) available. Send with intercom_send.`);

  return lines.join('\n');
}
