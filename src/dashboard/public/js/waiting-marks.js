// Marks that the server has not confirmed yet. They stay in this browser until
// it has: a restarting server answers with 502 or 503, and too many marks at
// once are refused with 429. Neither means "no".

export function isTemporaryStatus(status) {
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

/**
 * Sends every code, a few at a time, and returns the ones that must wait.
 * `send` returns `{ ok, status }`, or throws when there is no connection.
 */
export async function sendWaiting(codes, send, { atOnce = 4 } = {}) {
  const left = [...codes];
  const waiting = [];
  let answered = true;
  while (left.length > 0 && answered) {
    const group = left.splice(0, atOnce);
    const results = await Promise.all(group.map(async (code) => {
      try {
        const res = await send(code);
        return { code, status: res.ok ? 200 : res.status };
      } catch {
        return { code, status: 0 };
      }
    }));
    for (const { code, status } of results) {
      if (!isTemporaryStatus(status)) continue;
      waiting.push(code);
      // 500 is about this one code. The others say that the server cannot
      // answer now, so the rest waits without being tried.
      if (status !== 500) answered = false;
    }
  }
  return [...waiting, ...left];
}
