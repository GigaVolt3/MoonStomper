// Shared route response helpers.
//
// Raw err.message must never reach a client: exception text can quote file
// paths, SQL, hostnames or stack fragments. deny() answers with a deliberate,
// safe message; denyInternal() always sends the generic message (logging the
// real error server-side) and only appends exception detail when
// DEBUG_ROUTE_ERRORS is explicitly 'true'.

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
