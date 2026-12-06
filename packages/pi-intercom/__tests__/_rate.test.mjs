/**
 * pi-intercom - rate limiter tests
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { RateLimiter } from '../lib/_rate.ts';

test('a sender is allowed up to its budget inside the window', () => {
  const limiter = new RateLimiter({ max: 2, windowMs: 1000 });

  assert.equal(limiter.allow('a', 0), true);
  assert.equal(limiter.allow('a', 10), true);
  assert.equal(limiter.allow('a', 20), false);
});

test('the budget resets when the window slides past the oldest hit', () => {
  const limiter = new RateLimiter({ max: 1, windowMs: 1000 });

  assert.equal(limiter.allow('a', 0), true);
  assert.equal(limiter.allow('a', 500), false);
  assert.equal(limiter.allow('a', 1001), true);
});

test('senders are independent', () => {
  const limiter = new RateLimiter({ max: 1, windowMs: 1000 });

  assert.equal(limiter.allow('a', 0), true);
  assert.equal(limiter.allow('b', 0), true);
});

test('memory stays bounded when a sender rotates ids', () => {
  const limiter = new RateLimiter({ max: 1, windowMs: 1000, capacity: 8 });

  for (let index = 0; index < 500; index += 1) {
    limiter.allow(`peer-${index}`, index);
  }

  assert.ok(limiter.size <= 8, `expected at most 8 senders, got ${limiter.size}`);
});

test('expired senders are evicted before live ones', () => {
  const limiter = new RateLimiter({ max: 5, windowMs: 100, capacity: 2 });

  limiter.allow('old', 0);
  limiter.allow('fresh-1', 500);
  limiter.allow('fresh-2', 500);

  assert.equal(limiter.size, 2);
  assert.equal(limiter.allow('fresh-1', 500), true);
});

test('clear forgets every sender', () => {
  const limiter = new RateLimiter({ max: 1, windowMs: 1000 });

  limiter.allow('a', 0);
  limiter.clear();

  assert.equal(limiter.size, 0);
  assert.equal(limiter.allow('a', 1), true);
});
