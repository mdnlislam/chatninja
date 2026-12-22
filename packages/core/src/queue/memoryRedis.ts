/**
 * The few Redis commands the request path uses, held in memory, for running without Redis.
 *
 * Counters live in this process: they reset on restart and are not shared between instances,
 * which is why several web processes need the real thing.
 */
interface Entry {
  value: string;
  expiresAt: number | null;
}

/** Expired keys are dropped on access, and all of them once the map grows past this. */
const SWEEP_AT = 10_000;

export class MemoryRedis {
  readonly #entries = new Map<string, Entry>();

  #read(key: string): Entry | undefined {
    const entry = this.#entries.get(key);
    if (entry?.expiresAt != null && entry.expiresAt <= Date.now()) {
      this.#entries.delete(key);
      return undefined;
    }
    return entry;
  }

  #write(key: string, entry: Entry): void {
    this.#entries.set(key, entry);
    if (this.#entries.size > SWEEP_AT)
      for (const name of [...this.#entries.keys()]) this.#read(name);
  }

  #add(key: string, by: number): Promise<number> {
    const entry = this.#read(key);
    const next = Number(entry?.value ?? 0) + by;
    this.#write(key, { value: String(next), expiresAt: entry?.expiresAt ?? null });
    return Promise.resolve(next);
  }

  ping(): Promise<'PONG'> {
    return Promise.resolve('PONG');
  }

  get(key: string): Promise<string | null> {
    return Promise.resolve(this.#read(key)?.value ?? null);
  }

  set(key: string, value: string, mode?: 'EX', seconds?: number): Promise<'OK'> {
    const expiresAt = mode === 'EX' && seconds ? Date.now() + seconds * 1000 : null;
    this.#write(key, { value, expiresAt });
    return Promise.resolve('OK');
  }

  incr(key: string): Promise<number> {
    return this.#add(key, 1);
  }

  decr(key: string): Promise<number> {
    return this.#add(key, -1);
  }

  expire(key: string, seconds: number): Promise<number> {
    const entry = this.#read(key);
    if (!entry) return Promise.resolve(0);
    entry.expiresAt = Date.now() + seconds * 1000;
    return Promise.resolve(1);
  }

  /** Seconds left; -1 without an expiry, -2 when the key does not exist. */
  ttl(key: string): Promise<number> {
    const entry = this.#read(key);
    if (!entry) return Promise.resolve(-2);
    if (entry.expiresAt === null) return Promise.resolve(-1);
    return Promise.resolve(Math.ceil((entry.expiresAt - Date.now()) / 1000));
  }

  quit(): Promise<'OK'> {
    this.#entries.clear();
    return Promise.resolve('OK');
  }
}
