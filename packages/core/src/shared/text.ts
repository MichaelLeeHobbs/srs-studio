export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const CODE_SPAN = /(`+)[\s\S]*?\1/g;

// Text inside backticks (a markdown code span) is quoted, not meant: an ID there is an example, not a
// citation. Blanking the spans keeps every other character at its offset, so matches index the original.
export function blankCodeSpans(text: string): string {
  return text.replace(CODE_SPAN, (span) => ' '.repeat(span.length));
}
