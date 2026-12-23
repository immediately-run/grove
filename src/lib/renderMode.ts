// The safe-vs-compiled render decision, in ONE place (R3-872 review, round 1):
// interpreter mode is read from the HOME entry (wiki-wide) OR the current entry
// (per-entry), and the two answer different questions — wiki-wide is the
// interpreter declaration for foreign content; per-entry exists for the document
// that is only correct as data (R3-252's proof page). Three renderers decide on
// this — the layout chain's renderer pick, the entry body's pick, and the shell's
// `safe` field — and drift between them is a trust-boundary hole (an executing
// body inside a safe chain), never a style issue. Pure, so the rule is testable
// without a render.

// `FRONTMATTER_REJECTED_KEY` marks an entry whose frontmatter block the parser REJECTED
// (invalid YAML, not a map, a non-JSON value). Such a block yields no keys at all — so a
// `render: safe` in it is invisible — and the only safe reading of "this entry's
// declaration could not be read" is the non-executable one (R3-1350 review 1-A-1: under
// mdx-plugins 0.8.0 a home entry with one stray `key: a: b` line silently fell OPEN to
// compiled rendering). Both index writers put it on their rows through mdx-plugins'
// `rejectedRow`: `corpusScan` under dispatch, the host's metadata scan for a fork (R3-1352).
// A row that is missing altogether is NOT a rejection: most often it is an entry without
// frontmatter.
import { FRONTMATTER_REJECTED_KEY } from '@immediately-run/mdx-plugins/frontmatter';

/** True when the entry renders through the non-executable interpreter path.
 *
 *  ONE-DIRECTIONAL (owner, 2026-11-18): the home entry's `render: safe` makes the whole wiki
 *  safe and no entry can turn it back to compiled; an entry may only opt ITSELF into safe
 *  within an otherwise compiled wiki. Hence an OR, and only the value `safe` counts. A
 *  rejected frontmatter block counts as `render: safe` for what it governs — the wiki for
 *  the home entry, that entry for any other — which moves in the safe direction only
 *  (fail closed). `renderMode.test.ts` pins all of it. */
export function resolveSafeRender(
  homeMeta: Record<string, unknown> | null | undefined,
  entryMeta: Record<string, unknown> | null | undefined,
): boolean {
  return (
    homeMeta?.render === 'safe' ||
    entryMeta?.render === 'safe' ||
    Boolean(homeMeta?.[FRONTMATTER_REJECTED_KEY]) ||
    Boolean(entryMeta?.[FRONTMATTER_REJECTED_KEY])
  );
}

/** One reason code is turned off that the author did not ask for: a frontmatter block that
 *  could not be read. */
export interface FrontmatterNotice {
  /** What the block governs: the whole wiki (the home entry's) or one page. */
  scope: 'wiki' | 'page';
  /** The metadata key of the broken file, which need not be the page on screen. */
  key: string;
  /** 1-based line in that file; null when the parser gave none. */
  line: number | null;
  message: string;
}

/** The rejected blocks that make the current page render safely, the home entry's first
 *  (R3-1445). A valid `render: safe` is the author's choice and yields nothing. The row's
 *  value is untyped, so a marker of another shape still yields a notice, with a generic
 *  message: the page is in safe mode either way, and silence is the defect. */
export function frontmatterNotices({
  homeKey,
  homeMeta,
  entryKey,
  entryMeta,
}: {
  homeKey: string;
  homeMeta: Record<string, unknown> | null | undefined;
  entryKey: string;
  entryMeta: Record<string, unknown> | null | undefined;
}): FrontmatterNotice[] {
  const notices: FrontmatterNotice[] = [];
  const add = (scope: FrontmatterNotice['scope'], key: string, meta: Record<string, unknown> | null | undefined) => {
    const rejected = meta?.[FRONTMATTER_REJECTED_KEY];
    if (!rejected) return;
    const { line, message } = rejected as { line?: unknown; message?: unknown };
    notices.push({
      scope,
      key,
      line: typeof line === 'number' ? line : null,
      message: typeof message === 'string' && message ? message : 'The frontmatter could not be read.',
    });
  };
  add('wiki', homeKey, homeMeta);
  if (entryKey !== homeKey) add('page', entryKey, entryMeta);
  return notices;
}
