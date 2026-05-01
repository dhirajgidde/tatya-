import { describe, it, expect, beforeEach } from "vitest";
import { RateLimiter } from "../src/rate-limit.js";

describe("RateLimiter", () => {
  let limiter: RateLimiter;

  beforeEach(() => {
    limiter = new RateLimiter({ requestsPerMinute: 60, burst: 3 });
  });

  it("allows requests within burst limit", () => {
    expect(limiter.check("client1").allowed).toBe(true);
    expect(limiter.check("client1").allowed).toBe(true);
    expect(limiter.check("client1").allowed).toBe(true);
  });

  it("blocks requests after burst is exhausted", () => {
    limiter.check("client1");
    limiter.check("client1");
    limiter.check("client1");
    const result = limiter.check("client1");
    expect(result.allowed).toBe(false);
    expect(result.retryAfterMs).toBeGreaterThan(0);
  });

  it("isolates rate limits per client", () => {
    // Exhaust client1's burst
    limiter.check("client1");
    limiter.check("client1");
    limiter.check("client1");
    expect(limiter.check("client1").allowed).toBe(false);

    // client2 should still have tokens
    expect(limiter.check("client2").allowed).toBe(true);
  });

  it("refills tokens over time", async () => {
    // Exhaust burst
    limiter.check("client1");
    limiter.check("client1");
    limiter.check("client1");
    expect(limiter.check("client1").allowed).toBe(false);

    // Wait for 1 token to refill (60 rpm = 1/sec)
    await new Promise((r) => setTimeout(r, 1100));

    expect(limiter.check("client1").allowed).toBe(true);
  });

  it("reset clears a specific client's bucket", () => {
    limiter.check("client1");
    limiter.check("client1");
    limiter.check("client1");
    expect(limiter.check("client1").allowed).toBe(false);

    limiter.reset("client1");
    expect(limiter.check("client1").allowed).toBe(true);
  });

  it("resetAll clears all buckets", () => {
    limiter.check("client1");
    limiter.check("client1");
    limiter.check("client1");
    limiter.check("client2");
    limiter.check("client2");
    limiter.check("client2");

    limiter.resetAll();

    expect(limiter.check("client1").allowed).toBe(true);
    expect(limiter.check("client2").allowed).toBe(true);
  });

  it("returns retryAfterMs when rate limited", () => {
    const fastLimiter = new RateLimiter({ requestsPerMinute: 6, burst: 1 });
    fastLimiter.check("client1");
    const result = fastLimiter.check("client1");

    expect(result.allowed).toBe(false);
    expect(result.retryAfterMs).toBeGreaterThan(0);
    expect(result.retryAfterMs).toBeLessThanOrEqual(10_000);
  });
});
