/**
 * A desk's title, broken into at most `maxLines` lines no wider than
 * `maxWidth`, so a long session name sits over its own monitor instead of
 * running across the neighbours'. Words break at spaces; a word too long for a
 * line on its own is cut wherever it must be. Whatever is left past the last
 * line is dropped for an ellipsis on that line.
 *
 * Pure: the caller measures (`measure` returns a line's width, in whatever
 * units `maxWidth` is in), so it is the same rule in the office and in tests.
 */
export function wrapTitle(
  text: string,
  maxWidth: number,
  measure: (line: string) => number,
  maxLines = 2
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  let i = 0;
  while (i < words.length && lines.length < maxLines) {
    const word = words[i];
    const tried = line ? `${line} ${word}` : word;
    if (measure(tried) <= maxWidth) {
      line = tried;
      i += 1;
      continue;
    }
    if (line) {
      lines.push(line);
      line = '';
      continue;
    }
    // A word wider than a whole line: as much of it as fits, the rest goes on.
    const cut = Math.max(1, fitting(word, maxWidth, measure));
    lines.push(word.slice(0, cut));
    words[i] = word.slice(cut);
  }
  if (line && lines.length < maxLines) {
    lines.push(line);
  }
  if (i < words.length && lines.length > 0) {
    lines[lines.length - 1] = ellipsized(lines[lines.length - 1], maxWidth, measure);
  }
  return lines;
}

/** How many of `word`'s leading characters fit in `maxWidth`. */
function fitting(word: string, maxWidth: number, measure: (line: string) => number): number {
  let n = 0;
  while (n < word.length && measure(word.slice(0, n + 1)) <= maxWidth) {
    n += 1;
  }
  return n;
}

/** `line` with an ellipsis on the end, shortened until both fit. */
function ellipsized(line: string, maxWidth: number, measure: (line: string) => number): string {
  let kept = line;
  while (kept && measure(`${kept}…`) > maxWidth) {
    kept = kept.slice(0, -1);
  }
  return `${kept.trimEnd()}…`;
}
