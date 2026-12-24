// Typo-tolerant text search used by the transaction registers.
//
// A query is split into tokens; every token must match. A token matches a text when it is a
// substring of it, or when it is a few typos away from the start of one of the text's words
// ("buis" finds "Business", "grocries" finds "Groceries", "amzon" finds "Amazon"). Fuzzy matches
// keep the first letter, and 4–5 letter tokens allow only a missed letter or swapped neighbours,
// not a wrong letter ("rent" doesn't find "Reno"). Tokens under 4 characters or with digits only
// match as substrings.

/** Lowercase, strip accents and apostrophes, collapse whitespace. */
export function normalizeSearchText(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function searchTokens(q: string): string[] {
  return [...new Set(normalizeSearchText(q).split(" ").filter(Boolean))];
}

function maxEdits(token: string): number {
  if (token.length < 4 || /\d/.test(token)) return 0;
  return token.length <= 7 ? 1 : 2;
}

/**
 * Optimal string alignment distance (Levenshtein + adjacent transpositions), capped at `max + 1`.
 * `sub` is the cost of substituting a letter.
 */
function editDistance(a: string, b: string, max: number, sub = 1): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : sub;
      let v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2]! + 1);
      cur.push(v);
      rowMin = Math.min(rowMin, v);
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length]!;
}

/** Whether one normalized query token matches `text` (normalized internally). */
export function tokenMatches(token: string, text: string | null | undefined): boolean {
  if (!text) return false;
  const norm = normalizeSearchText(text);
  if (norm.includes(token)) return true;
  const k = maxEdits(token);
  if (k === 0) return false;
  const sub = token.length <= 5 ? 2 : 1;
  for (const word of norm.split(/[^a-z0-9]+/)) {
    if (word[0] !== token[0] || word.length < token.length - k) continue;
    // Whole words a little shorter than the token ("amazzon" vs "amazon"), else the word's
    // prefixes at least as long as the token ("buis" vs "busi"ness).
    if (word.length < token.length) {
      if (editDistance(token, word, k, sub) <= k) return true;
      continue;
    }
    for (let len = token.length; len <= Math.min(word.length, token.length + k); len++) {
      if (editDistance(token, word.slice(0, len), k, sub) <= k) return true;
    }
  }
  return false;
}

/** Whether every token of `q` matches at least one of `texts`. */
export function fuzzyMatches(q: string, texts: Array<string | null | undefined>): boolean {
  const tokens = searchTokens(q);
  return tokens.length > 0 && tokens.every((t) => texts.some((x) => tokenMatches(t, x)));
}
