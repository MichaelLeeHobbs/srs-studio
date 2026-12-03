// Code-point order, not localeCompare, so sorted output is the same on every machine.
export function byCodepoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const CODE_SPAN = /(`+)[\s\S]*?\1/g;

// Text inside backticks (a markdown code span) is quoted, not meant: an ID there is an example, not a
// citation. Blanking the spans keeps every other character at its offset, so matches index the original.
export function blankCodeSpans(text: string): string {
  return text.replace(CODE_SPAN, (span) => ' '.repeat(span.length));
}
