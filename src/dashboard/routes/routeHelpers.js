
export function deny(res, status, message) {
  return res.status(status).json({ error: message });
}

export function denyInternal(res, status, message, err) {
  if (err) console.error(`[Route] ${message}:`, err);
  if (process.env.DEBUG_ROUTE_ERRORS === 'true' && err) {
    return res.status(status).json({ error: message, detail: String(err.message || err) });
  }
  return res.status(status).json({ error: message });
}
