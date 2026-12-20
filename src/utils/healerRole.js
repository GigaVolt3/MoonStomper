// Event roles are free-form names typed by hosts ("Healer", "Support Healer", ...).
// Match healing role names so 3v3 signups can derive the healer flag automatically.
export function isHealerRoleName(roleName) {
  if (roleName === null || roleName === undefined) return false;
  return /\bheal(?:er|ers|ing)?\b/i.test(String(roleName));
}

// Host-saved roles (role_confirmed=1) are authoritative; otherwise derive
// from the registration role so "Healer" signups show checked automatically.
export function effectiveHealerFlag(participant) {
  if (!participant) return 0;
  if (participant.is_healer === 1) return 1;
  if (!participant.role_confirmed && isHealerRoleName(participant.role_selected)) return 1;
  return 0;
}
