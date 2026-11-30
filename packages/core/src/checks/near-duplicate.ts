import { contentWords } from './text.js';

export const NEAR_DUPLICATE_THRESHOLD = 0.6;
export const NEAR_DUPLICATE_MIN_WORDS = 5;
// A word in more than this share of rows is boilerplate for this SRS and is ignored.
export const BOILERPLATE_SHARE = 0.25;

export interface NearDuplicateRow {
  readonly id: string;
  readonly area: string | null;
  readonly text: string;
  // IDs this row is declared distinct from (requirement `distinctFrom`).
  readonly distinctFrom: readonly string[];
}

export interface NearDuplicateHit {
  readonly id: string;
  readonly score: number;
}

export interface NearDuplicateQuery {
  readonly text: string;
  readonly id?: string;
  readonly area?: string | null;
  readonly distinctFrom?: readonly string[];
}

interface IndexedRow {
  readonly row: NearDuplicateRow;
  readonly words: ReadonlySet<string>;
}

// Inverted index over content words, so one new proposal is compared only with rows sharing a word.
export class NearDuplicateIndex {
  readonly #rows: IndexedRow[];
  readonly #postings = new Map<string, number[]>();
  readonly #documentFrequency = new Map<string, number>();
  readonly #waivers = new Map<string, Set<string>>();
  readonly #maxFrequency: number;

  constructor(rows: readonly NearDuplicateRow[]) {
    const raw = rows.map((row) => contentWords(row.text));
    for (const words of raw) {
      for (const word of words) this.#documentFrequency.set(word, (this.#documentFrequency.get(word) ?? 0) + 1);
    }
    // At least 2: in a small SRS a share of the rows is under two, which would make every shared word boilerplate.
    this.#maxFrequency = Math.max(2, rows.length * BOILERPLATE_SHARE);
    this.#rows = rows.map((row, index) => ({ row, words: this.#meaningful(raw[index] ?? new Set()) }));
    for (const [index, { row, words }] of this.#rows.entries()) {
      for (const other of row.distinctFrom) {
        this.#waive(row.id, other);
        this.#waive(other, row.id);
      }
      if (words.size < NEAR_DUPLICATE_MIN_WORDS) continue;
      for (const word of words) {
        const list = this.#postings.get(word) ?? [];
        list.push(index);
        this.#postings.set(word, list);
      }
    }
  }

  get size(): number {
    return this.#rows.length;
  }

  #waive(a: string, b: string): void {
    const set = this.#waivers.get(a) ?? new Set();
    set.add(b);
    this.#waivers.set(a, set);
  }

  #meaningful(words: ReadonlySet<string>): Set<string> {
    return new Set([...words].filter((word) => (this.#documentFrequency.get(word) ?? 0) <= this.#maxFrequency));
  }

  // Rows in other areas whose content words overlap the query's by at least the threshold (Jaccard).
  query(query: NearDuplicateQuery): NearDuplicateHit[] {
    const words = this.#meaningful(contentWords(query.text));
    if (words.size < NEAR_DUPLICATE_MIN_WORDS) return [];
    const waived = new Set(query.distinctFrom ?? []);
    for (const other of query.id === undefined ? [] : (this.#waivers.get(query.id) ?? [])) waived.add(other);
    const shared = new Map<number, number>();
    for (const word of words) {
      for (const index of this.#postings.get(word) ?? []) shared.set(index, (shared.get(index) ?? 0) + 1);
    }
    const hits: NearDuplicateHit[] = [];
    for (const [index, overlap] of shared) {
      const candidate = this.#rows[index];
      if (candidate === undefined) continue;
      const { row } = candidate;
      if (row.id === query.id || waived.has(row.id)) continue;
      if (query.area !== undefined && query.area !== null && row.area === query.area) continue;
      const score = overlap / (words.size + candidate.words.size - overlap);
      if (score >= NEAR_DUPLICATE_THRESHOLD) hits.push({ id: row.id, score });
    }
    return hits.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
  }

  // Each row's hits among the indexed rows; a pair is reported from both sides.
  allHits(): Map<string, NearDuplicateHit[]> {
    const result = new Map<string, NearDuplicateHit[]>();
    for (const { row } of this.#rows) {
      const hits = this.query({ text: row.text, id: row.id, area: row.area, distinctFrom: row.distinctFrom });
      if (hits.length > 0) result.set(row.id, hits);
    }
    return result;
  }
}
