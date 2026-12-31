/** Written in many ways, and often left out or added. */
const MUHAMMAD = /^(m|md|mohd|muh|mo?u?hamm?[aeu]d)$/;

/** The parts of a name without accents, dots and case. */
function parts(name: string): string[] {
  const words = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\s]/gu, '')
    .split(/\s+/)
    .filter(Boolean);
  const own = words.filter((word) => !MUHAMMAD.test(word));
  return own.length > 0 ? own : words.map(() => 'muhammad');
}

/** How many letters to change, add or take away. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const change = row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1);
      next.push(Math.min(change, row[j]! + 1, next[j - 1]! + 1));
    }
    row = next;
  }
  return row[b.length]!;
}

const consonants = (word: string) => word.replace(/[aeiouy]/g, '');

/** Ayesha and Aisha are the same word here, Ali and Ari are not. */
function sameWord(a: string, b: string): boolean {
  const letters = Math.min(a.length, b.length);
  const changes = distance(a, b);
  if (changes <= (letters < 5 ? 0 : letters < 8 ? 1 : 2)) return true;
  // The same name is often written with other vowels.
  return letters >= 4 && changes <= 2 && consonants(a) === consonants(b);
}

/**
 * Whether two names may belong to one person: every part of the shorter name is in the
 * longer one, in any order and with small differences in spelling.
 */
export function similarNames(one: string, two: string): boolean {
  const [short, long] = [parts(one), parts(two)].sort((a, b) => a.length - b.length);
  const left = [...long!];
  return (
    short!.length > 0 &&
    short!.every((word) => {
      const at = left.findIndex((other) => sameWord(word, other));
      if (at === -1) return false;
      left.splice(at, 1);
      return true;
    })
  );
}
