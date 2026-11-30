/**
 * 043 EARS-3 — the person key: the primary e-mail trimmed and lower-cased.
 * EARS-2 joins an unjoined `WebUser` row to a Bubble user on it; EARS-3
 * groups the people of the union by it. An empty address has no key.
 */
export function personKey(email: string): string | null {
  const key = email.trim().toLowerCase();
  return key === "" ? null : key;
}
