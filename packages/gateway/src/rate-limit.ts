export interface RateLimiterConfig {
  requestsPerMinute: number;
  burst: number;
}

interface Bucket {
  tokens: number;
  lastRefill: number;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterMs?: number;
}

export class RateLimiter {
  private buckets = new Map<string, Bucket>();
  private refillRate: number; // tokens per ms

  constructor(private config: RateLimiterConfig) {
    this.refillRate = config.requestsPerMinute / 60_000;
  }

  check(clientKey: string): RateLimitResult {
    const now = Date.now();
    let bucket = this.buckets.get(clientKey);

    if (!bucket) {
      bucket = { tokens: this.config.burst, lastRefill: now };
      this.buckets.set(clientKey, bucket);
    }

    // Refill tokens based on elapsed time
    const elapsed = now - bucket.lastRefill;
    bucket.tokens = Math.min(
      this.config.burst,
      bucket.tokens + elapsed * this.refillRate,
    );
    bucket.lastRefill = now;

    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return { allowed: true };
    }

    // Calculate retry-after
    const tokensNeeded = 1 - bucket.tokens;
    const retryAfterMs = Math.ceil(tokensNeeded / this.refillRate);
    return { allowed: false, retryAfterMs };
  }

  reset(clientKey: string): void {
    this.buckets.delete(clientKey);
  }

  resetAll(): void {
    this.buckets.clear();
  }
}
