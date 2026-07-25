/**
 * Tokenisation for the local full-text index.
 *
 * Tuned for a German/English mixed personal corpus: Unicode letters are kept
 * (so "Ernährung" survives), CamelCase is split (so "LifeOS" also matches
 * "life"), and a small stop-word list for both languages keeps the index from
 * being dominated by "der/die/das/the/and".
 */

const STOP_WORDS = new Set([
  // German
  'der',
  'die',
  'das',
  'den',
  'dem',
  'des',
  'ein',
  'eine',
  'einen',
  'einem',
  'einer',
  'eines',
  'und',
  'oder',
  'aber',
  'nicht',
  'ist',
  'sind',
  'war',
  'waren',
  'wird',
  'werden',
  'wurde',
  'hat',
  'haben',
  'hatte',
  'für',
  'mit',
  'von',
  'zum',
  'zur',
  'auf',
  'aus',
  'bei',
  'nach',
  'über',
  'unter',
  'auch',
  'noch',
  'nur',
  'sich',
  'als',
  'wie',
  'wenn',
  'dass',
  'man',
  'ich',
  // English
  'the',
  'a',
  'an',
  'and',
  'or',
  'but',
  'not',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'have',
  'has',
  'had',
  'for',
  'with',
  'from',
  'to',
  'of',
  'in',
  'on',
  'at',
  'by',
  'as',
  'that',
  'this',
  'it',
  'its',
  'if',
  'then',
  'than',
  'so',
  'too',
  'very',
  'can',
  'will',
]);

const SPLIT_PATTERN = /[^\p{L}\p{N}_]+/u;

export interface TokenizeOptions {
  /** Keep stop words — needed when indexing very short fields like titles. */
  keepStopWords?: boolean;
  minLength?: number;
}

export function tokenize(input: string, options: TokenizeOptions = {}): string[] {
  const minLength = options.minLength ?? 2;
  const tokens: string[] = [];
  for (const chunk of input.split(SPLIT_PATTERN)) {
    if (!chunk) continue;
    for (const piece of splitCamelCase(chunk)) {
      const token = piece.toLocaleLowerCase();
      if (token.length < minLength) continue;
      if (!options.keepStopWords && STOP_WORDS.has(token)) continue;
      tokens.push(token);
    }
  }
  return tokens;
}

/** `SecondBrain` → [`SecondBrain`, `Second`, `Brain`]. */
function splitCamelCase(value: string): string[] {
  const parts = value.split(/(?<=\p{Ll})(?=\p{Lu})|(?<=\p{L})(?=\p{N})/u);
  return parts.length > 1 ? [value, ...parts] : [value];
}

/**
 * Very small suffix normaliser. Not a real stemmer: it only folds the plural
 * and inflection endings that cause the most obvious misses, and it never
 * shortens a word below four characters.
 */
export function normalizeToken(token: string): string {
  const suffixes = ['ungen', 'ende', 'ern', 'en', 'er', 'es', 'et', 'ies', 's'];
  for (const suffix of suffixes) {
    if (token.length - suffix.length >= 4 && token.endsWith(suffix)) {
      return token.slice(0, -suffix.length);
    }
  }
  return token;
}

export function tokenizeNormalized(input: string, options?: TokenizeOptions): string[] {
  return tokenize(input, options).map(normalizeToken);
}

/**
 * Locate query terms inside a snippet so the UI can wrap them in <mark>.
 * Offsets are returned against the original string, not the lower-cased copy.
 */
export function findHighlights(
  snippet: string,
  terms: string[],
): Array<{ start: number; end: number }> {
  if (terms.length === 0) return [];
  const haystack = snippet.toLocaleLowerCase();
  const spans: Array<{ start: number; end: number }> = [];
  for (const term of new Set(terms.map((t) => t.toLocaleLowerCase()))) {
    if (term.length < 2) continue;
    let from = 0;
    for (;;) {
      const index = haystack.indexOf(term, from);
      if (index === -1) break;
      spans.push({ start: index, end: index + term.length });
      from = index + term.length;
      if (spans.length > 50) break;
    }
  }
  return mergeSpans(spans);
}

function mergeSpans(
  spans: Array<{ start: number; end: number }>,
): Array<{ start: number; end: number }> {
  if (spans.length === 0) return [];
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number }> = [];
  let current = sorted[0]!;
  for (const span of sorted.slice(1)) {
    if (span.start <= current.end) {
      current = { start: current.start, end: Math.max(current.end, span.end) };
    } else {
      merged.push(current);
      current = span;
    }
  }
  merged.push(current);
  return merged;
}
