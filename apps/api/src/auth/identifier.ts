/**
 * The account a person typed: an email address in lower case, or a phone number in the
 * stored "+92..." form. Both "0300 1234567" and "+92 300 1234567" are accepted.
 */
export function readIdentifier(text: string): { email: string } | { phone: string } {
  const value = text.trim();
  if (value.includes('@')) return { email: value.toLowerCase() };
  const digits = value.replace(/[\s()-]/g, '').replace(/^(\+92|0092|92|0)/, '');
  return { phone: `+92${digits}` };
}

/** The stored form of the number. The request shape allows no email address here. */
export function phoneOf(text: string): string {
  return (readIdentifier(text) as { phone: string }).phone;
}
