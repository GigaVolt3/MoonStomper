export async function pooledMap(items, fn, concurrency = 5) {
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));
  const results = new Array(items.length);
  let idx = 0;
  const workers = new Array(Math.min(limit, items.length)).fill(0).map(async () => {
    while (true) {
      const i = idx++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}


export class Semaphore {
  constructor(max = 1) {
    this.max = Math.max(1, max);
    this.current = 0;
    this.waiters = [];
  }
  async acquire() {
    if (this.current < this.max) { this.current++; return; }
    await new Promise((r) => this.waiters.push(r));
    this.current++;
  }
  release() {
    this.current = Math.max(0, this.current - 1);
    const w = this.waiters.shift();
    if (w) w();
  }
  async run(fn) {
    await this.acquire();
    try { return await fn(); } finally { this.release(); }
  }
}


export function chunkArray(arr, n = 500) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}
