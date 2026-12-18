import { isIPv6 } from "node:net";
import type { Clock } from "../clock.js";

/** Addresses remembered at most; beyond this the expired ones go, then the oldest. */
const MAX_TRACKED_ADDRESSES = 10_000;

/**
 * The throttle key of a client address: an IPv6 client counts per /64 network, since one
 * client rotates freely within its /64 (AU-1-20 kept 5 guesses per address). IPv4 and
 * IPv4-mapped addresses count per address.
 */
export function clientKey(address: string): string {
  if (!isIPv6(address)) return address;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/iu.exec(address);
  if (mapped?.[1] !== undefined) return mapped[1];
  const [head = "", tail = ""] = address.split("::");
  const left = head === "" ? [] : head.split(":");
  const right = address.includes("::") ? (tail === "" ? [] : tail.split(":")) : [];
  const groups = [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  return `${groups
    .slice(0, 4)
    .map((group) => group.toLowerCase().replace(/^0+(?=.)/u, ""))
    .join(":")}::/64`;
}

/**
 * Limits failed login attempts per client address to slow down password guessing. Addresses are
 * forgotten once their failures expire, so many one-off addresses cannot grow it without bound.
 */
export class LoginThrottle {
  readonly #failures = new Map<string, number[]>();

  constructor(
    private readonly clock: Clock,
    private readonly maxFailures = 5,
    private readonly windowMs = 15 * 60 * 1000,
    private readonly maxAddresses = MAX_TRACKED_ADDRESSES,
  ) {}

  /** How many addresses are remembered (for tests and diagnostics). */
  get size(): number {
    return this.#failures.size;
  }

  #sweep(): void {
    const cutoff = this.clock.now().getTime() - this.windowMs;
    for (const [key, times] of this.#failures) {
      if (times.every((at) => at <= cutoff)) this.#failures.delete(key);
    }
    // Still full of live entries: the oldest addresses (first inserted) make room.
    for (const key of this.#failures.keys()) {
      if (this.#failures.size < this.maxAddresses) break;
      this.#failures.delete(key);
    }
  }

  #recent(key: string): number[] {
    const cutoff = this.clock.now().getTime() - this.windowMs;
    const recent = (this.#failures.get(key) ?? []).filter((at) => at > cutoff);
    if (recent.length === 0) {
      this.#failures.delete(key);
    } else {
      this.#failures.set(key, recent);
    }
    return recent;
  }

  /** Seconds until another attempt is allowed, or 0 when allowed now. */
  retryAfterSeconds(address: string): number {
    const recent = this.#recent(clientKey(address));
    if (recent.length < this.maxFailures) {
      return 0;
    }
    const oldest = recent[0] ?? this.clock.now().getTime();
    return Math.max(1, Math.ceil((oldest + this.windowMs - this.clock.now().getTime()) / 1000));
  }

  recordFailure(address: string): void {
    const key = clientKey(address);
    const times = [...this.#recent(key), this.clock.now().getTime()];
    if (!this.#failures.has(key) && this.#failures.size >= this.maxAddresses) {
      this.#sweep();
    }
    this.#failures.set(key, times);
  }

  reset(address: string): void {
    this.#failures.delete(clientKey(address));
  }

  /**
   * Counts an attempt before its password is checked, so parallel guesses all count (AU-1-20);
   * `succeeded` takes it back. Returns the outcome handler.
   */
  attempt(address: string): { succeeded(admin: boolean): void } {
    const key = clientKey(address);
    this.recordFailure(key);
    return {
      succeeded: (admin) => {
        // Only the admin password clears the count: a reader login between admin guesses must
        // not reset them.
        if (admin) {
          this.reset(key);
          return;
        }
        const times = this.#failures.get(key);
        times?.pop();
        if (times?.length === 0) this.#failures.delete(key);
      },
    };
  }
}
