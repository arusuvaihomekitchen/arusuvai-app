export type NameTitle = 'Mr.' | 'Ms.' | '';

/** Split a stored client name into a Mr./Ms. prefix and the remaining name. */
export function splitNameTitle(rawName: string | null | undefined): { title: NameTitle; name: string } {
  const trimmed = (rawName ?? '').trim();
  const match = trimmed.match(/^(mr|ms)\.?\s+(.+)$/i);
  if (!match) {
    return { title: '', name: trimmed };
  }
  const title: NameTitle = match[1].toLowerCase() === 'ms' ? 'Ms.' : 'Mr.';
  return { title, name: match[2].trim() };
}

/** Prepend Mr. or Ms. to a name unless a salutation is already present. */
export function formatNameWithTitle(title: NameTitle, rawName: string): string {
  const trimmed = rawName.trim();
  if (!trimmed) return '';
  if (/^(mr|ms|mrs)\.?\s+/i.test(trimmed)) return trimmed;
  return title ? `${title} ${trimmed}` : trimmed;
}
