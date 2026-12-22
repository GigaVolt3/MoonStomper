import zlib from 'node:zlib';

const COMPRESSIBLE_TYPES = /^(?:text\/|application\/(?:json|javascript|x-javascript|xml)|image\/svg\+xml)/i;











export function createCompression() {
  return function compressionMw(req, res, next) {
    const accept = String(req.headers['accept-encoding'] || '');
    const useBr = accept.includes('br');
    const useGzip = !useBr && (accept.includes('gzip') || accept.includes('x-gzip'));
    if (!useBr && !useGzip) return next();

    const originalWrite = res.write;
    const originalEnd = res.end;
    let codec = null;
    let active = false;

    const activate = () => {
      if (active) return true;
      if (res.headersSent) return false;
      if (res.statusCode === 204 || res.statusCode === 304) return false;
      const cc = String(res.getHeader('cache-control') || '');
      if (cc.includes('no-transform')) return false;
      if (res.getHeader('content-encoding')) return false;
      if (!COMPRESSIBLE_TYPES.test(String(res.getHeader('content-type') || ''))) return false;
      try {
        codec = useBr
          ? zlib.createBrotliCompress({ params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } })
          : zlib.createGzip({ level: 6 });
      } catch { return false; }
      active = true;
      res.removeHeader('content-length');
      res.setHeader('content-encoding', useBr ? 'br' : 'gzip');
      // A slow reader pauses the codec, otherwise it would hold the whole answer in memory.
      codec.on('data', (d) => {
        try {
          if (originalWrite.call(res, d) === false) {
            codec.pause();
            res.once('drain', () => codec.resume());
          }
        } catch {}
      });
      codec.on('drain', () => res.emit('drain'));
      res.on('close', () => { if (!res.writableFinished) codec.destroy(); });
      codec.on('error', (e) => {
        console.warn('[Compression] codec error:', e.message);
        if (!res.writableEnded) res.destroy();
      });
      return true;
    };

    res.write = function (chunk, enc, cb) {
      if (!activate()) return originalWrite.call(this, chunk, enc, cb);
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof enc === 'string' ? enc : 'utf8');
      const done = typeof enc === 'function' ? enc : cb;
      return codec.write(buf, typeof done === 'function' ? () => done() : undefined);
    };

    res.end = function (chunk, enc, cb) {
      if (typeof chunk === 'function') { cb = chunk; chunk = null; enc = null; }
      else if (typeof enc === 'function') { cb = enc; enc = null; }
      if (!activate()) return originalEnd.call(this, chunk, enc, cb);
      if (chunk != null) codec.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, enc || 'utf8'));
      codec.end();
      codec.on('end', () => { originalEnd.call(res); if (typeof cb === 'function') cb(); });
      return this;
    };

    next();
  };
}
