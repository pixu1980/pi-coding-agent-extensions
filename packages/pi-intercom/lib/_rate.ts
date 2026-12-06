/**
 * pi-intercom - inbound rate limiter
 *
 * A per-sender sliding window. It is a class rather than a map inside the
 * service so the eviction policy is testable: the map is keyed by a
 * peer-supplied id, so it must be bounded even when the sender rotates ids.
 */

/** Tunables, with the production defaults. */
export interface RateLimiterOptions {
  max: number;
  windowMs: number;
  /** Senders remembered at once; older, expired entries are dropped first. */
  capacity?: number;
}

/** Sliding-window limiter with bounded memory. */
export class RateLimiter {
  readonly #max: number;
  readonly #windowMs: number;
  readonly #capacity: number;
  readonly #hits = new Map<string, number[]>();

  constructor(options: RateLimiterOptions) {
    this.#max = options.max;
    this.#windowMs = options.windowMs;
    this.#capacity = options.capacity ?? 256;
  }

  /**
   * Record an attempt and say whether it fits the budget.
   *
   * @param senderId the peer-supplied session id
   * @param now current time
   * @returns false when the sender exhausted its window
   */
  allow(senderId: string, now: number = Date.now()): boolean {
    const recent = (this.#hits.get(senderId) ?? []).filter((at) => now - at < this.#windowMs);

    if (recent.length >= this.#max) {
      this.#hits.set(senderId, recent);
      this.#evict(now);

      return false;
    }

    recent.push(now);
    this.#hits.set(senderId, recent);
    this.#evict(now);

    return true;
  }

  /** @returns how many senders are remembered */
  get size(): number {
    return this.#hits.size;
  }

  /** Drop every sender, used on shutdown. */
  clear(): void {
    this.#hits.clear();
  }

  /**
   * Keep the map inside its capacity: expired senders first, then the oldest
   * insertion order. A sender id is attacker-controlled, so this is the only
   * thing standing between a rotation loop and unbounded memory.
   *
   * @param now current time
   */
  #evict(now: number): void {
    if (this.#hits.size <= this.#capacity) {
      return;
    }

    for (const [id, hits] of this.#hits) {
      const last = hits.at(-1) ?? 0;

      if (now - last >= this.#windowMs) {
        this.#hits.delete(id);
      }
    }

    for (const id of this.#hits.keys()) {
      if (this.#hits.size <= this.#capacity) {
        break;
      }

      this.#hits.delete(id);
    }
  }
}
