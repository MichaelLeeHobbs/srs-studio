const ESCAPES: Readonly<Record<string, string>> = {
  '\\': '\\\\',
  '|': '\\|',
  '`': '\\`',
  '<': '&lt;',
  '>': '&gt;',
};

// Item text is untrusted (agents and packs write it), so it may neither split a table cell, open a code
// span nor inject HTML. Line breaks would end a table row, so all whitespace collapses to one space.
export function escapeMarkdown(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\|`<>]/g, (char) => ESCAPES[char] ?? char);
}
