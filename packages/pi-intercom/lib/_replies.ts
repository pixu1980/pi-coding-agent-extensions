/**
 * pi-intercom - replies
 *
 * The receiver side of a question. An envelope that carries `replyRequested`
 * becomes a pending request; when the run settles, the last assistant text is
 * sent back as a `reply` envelope. A reply never requests a reply, so the loop
 * is one round trip long.
 *
 * Expiry and the size cap are what stop a forgotten request from answering a
 * question nobody remembers asking.
 */

import { MAX_PENDING_REPLIES, MAX_REPLY_CHARS, PENDING_REPLY_TTL_MS } from './_constants.ts';
import type { IntercomEnvelope } from './_types.ts';

/** One question waiting for an answer. */
export interface PendingRequest {
  envelope: IntercomEnvelope;
  receivedAt: number;
}

/**
 * Extract the last assistant text from a session branch.
 *
 * Reads only `message` entries whose role is `assistant`, walking backwards,
 * and joins their text blocks. Thinking, tool calls and tool results are not an
 * answer, so they are skipped.
 *
 * @param entries session branch entries
 * @param limit maximum characters returned
 * @returns the text, or undefined when the run produced none
 */
export function lastAssistantText(entries: readonly unknown[], limit: number = MAX_REPLY_CHARS): string | undefined {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];

    if (typeof entry !== 'object' || entry === null) {
      continue;
    }

    const candidate = entry as { type?: unknown; message?: unknown };

    if (candidate.type !== 'message') {
      continue;
    }

    const message = candidate.message as { role?: unknown; content?: unknown } | null | undefined;

    if (message?.role !== 'assistant') {
      continue;
    }

    const text = textFromContent(message.content);

    if (text) {
      return text.length > limit ? `${text.slice(0, limit)}\n[intercom] reply truncated` : text;
    }
  }

  return undefined;
}

function textFromContent(content: unknown): string {
  if (typeof content === 'string') {
    return content.trim();
  }

  if (!Array.isArray(content)) {
    return '';
  }

  const parts: string[] = [];

  for (const block of content) {
    if (typeof block === 'string') {
      parts.push(block);
      continue;
    }

    if (typeof block === 'object' && block !== null) {
      const candidate = block as { type?: unknown; text?: unknown };

      if (candidate.type === 'text' && typeof candidate.text === 'string') {
        parts.push(candidate.text);
      }
    }
  }

  return parts.join('\n').trim();
}

/** Bounded set of questions the session owes an answer. */
export class PendingReplyTracker {
  readonly #requests = new Map<string, PendingRequest>();
  readonly #ttl: number;
  readonly #capacity: number;

  constructor(options: { ttlMs?: number; capacity?: number } = {}) {
    this.#ttl = options.ttlMs ?? PENDING_REPLY_TTL_MS;
    this.#capacity = options.capacity ?? MAX_PENDING_REPLIES;
  }

  /**
   * Remember a question. The oldest is evicted when the set is full: a peer
   * that floods the session gets one answer, not an unbounded debt.
   *
   * @param envelope the inbound request
   * @param now current time
   * @returns true when the request was stored
   */
  add(envelope: IntercomEnvelope, now: number = Date.now()): boolean {
    if (envelope.kind === 'reply' || !envelope.replyRequested) {
      return false;
    }

    if (this.#requests.has(envelope.id)) {
      return false;
    }

    while (this.#requests.size >= this.#capacity) {
      const oldest = this.#requests.keys().next();

      if (oldest.done) {
        break;
      }

      this.#requests.delete(oldest.value);
    }

    this.#requests.set(envelope.id, { envelope, receivedAt: now });

    return true;
  }

  /**
   * Take every unexpired request and clear the set.
   *
   * @param now current time
   * @returns the requests that still deserve an answer
   */
  drain(now: number = Date.now()): PendingRequest[] {
    const due: PendingRequest[] = [];

    for (const request of this.#requests.values()) {
      if (now - request.receivedAt <= this.#ttl) {
        due.push(request);
      }
    }

    this.#requests.clear();

    return due;
  }

  /**
   * Read the outstanding requests without clearing them.
   *
   * @param now current time
   * @returns the requests that are still inside their ttl
   */
  list(now: number = Date.now()): PendingRequest[] {
    return [...this.#requests.values()].filter((request) => now - request.receivedAt <= this.#ttl);
  }

  /** @returns how many questions are outstanding */
  get size(): number {
    return this.#requests.size;
  }

  /** Forget every outstanding question, without answering it. */
  clear(): void {
    this.#requests.clear();
  }
}
