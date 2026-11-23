/** Identifiant unique ; `crypto.randomUUID` n'existe qu'en contexte sécurisé, d'où le repli. */
export function createId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const rand = () => Math.random().toString(16).slice(2, 10);
  return `${rand()}-${rand()}-${Date.now().toString(16)}`;
}
