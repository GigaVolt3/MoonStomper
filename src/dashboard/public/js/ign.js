export const IGN_MAX_LENGTH = 30;





export function normalizeIgn(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}








export function validateIgn(value) {
  const ign = normalizeIgn(value);
  if (!ign) {
    return { ok: false, error: 'Enter your in-game name to continue.' };
  }
  if (ign.length > IGN_MAX_LENGTH) {
    return { ok: false, error: `Keep it to ${IGN_MAX_LENGTH} characters or fewer.` };
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(ign)) {
    return { ok: false, error: 'Remove control characters from the name.' };
  }
  return { ok: true, value: ign };
}


export function prefillIgn(username) {
  return normalizeIgn(username);
}
