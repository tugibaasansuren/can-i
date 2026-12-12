export interface WindowLimit {
  limit: number;
  windowMs: number;
}

export interface LimitDecision {
  ok: boolean;
  retryAfter: number;
}

export class SlidingWindow {
  private readonly hits = new Map<string, number[]>();
  private readonly rule: WindowLimit;

  constructor(rule: WindowLimit) {
    this.rule = rule;
  }

  status(key: string, now = Date.now()): LimitDecision {
    const recent = this.prune(key, now);
    if (recent.length < this.rule.limit) return { ok: true, retryAfter: 0 };
    return { ok: false, retryAfter: this.retryAfter(recent, now) };
  }

  attempt(key: string, now = Date.now()): LimitDecision {
    const recent = this.prune(key, now);
    if (recent.length >= this.rule.limit) {
      return { ok: false, retryAfter: this.retryAfter(recent, now) };
    }
    recent.push(now);
    this.hits.set(key, recent);
    this.trim();
    return { ok: true, retryAfter: 0 };
  }

  reset(key: string): void {
    this.hits.delete(key);
  }

  private prune(key: string, now: number): number[] {
    const start = now - this.rule.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((stamp) => stamp > start);
    if (recent.length === 0) this.hits.delete(key);
    else this.hits.set(key, recent);
    return recent;
  }

  private retryAfter(recent: number[], now: number): number {
    const oldest = recent[0] ?? now;
    return Math.max(1, Math.ceil((oldest + this.rule.windowMs - now) / 1000));
  }

  private trim(): void {
    if (this.hits.size <= 4000) return;
    const oldest = this.hits.keys().next().value;
    if (oldest) this.hits.delete(oldest);
  }
}
