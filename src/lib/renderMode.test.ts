// The safe-vs-compiled rule is ONE-DIRECTIONAL (owner, 2026-11-18): a wiki whose home entry
// declares `render: safe` renders every entry safely, and no entry's own frontmatter can
// turn that back to compiled; an entry may only opt ITSELF into safe within a wiki that is
// otherwise compiled. A frontmatter block the parser rejects counts as `render: safe` for
// whatever it governs (R3-1350), which moves in the same, safe direction only.
import { describe, it, expect } from 'vitest';

import { FRONTMATTER_REJECTED_KEY, rejectedRow } from '@immediately-run/mdx-plugins/frontmatter';
import { resolveSafeRender } from './renderMode';

// The row both index writers produce, from the function both call: `corpusScan` under
// dispatch and the host's metadata scan for a fork (R3-1352).
const rejected = rejectedRow({ kind: 'yaml', message: 'x', line: 2 });

describe('resolveSafeRender — safe only ever wins', () => {
  it('a safe wiki stays safe whatever the entry says', () => {
    const home = { render: 'safe' };
    for (const entry of [null, {}, { render: 'compiled' }, { render: 'unsafe' }, { render: false }, { render: '' }]) {
      expect(resolveSafeRender(home, entry as Record<string, unknown> | null)).toBe(true);
    }
  });

  it('an entry can opt itself into safe inside a compiled wiki', () => {
    expect(resolveSafeRender({ title: 'Home' }, { render: 'safe' })).toBe(true);
    expect(resolveSafeRender(null, { render: 'safe' })).toBe(true);
  });

  it('only the exact value `safe` opts in; nothing else changes a compiled wiki', () => {
    for (const entry of [null, {}, { render: 'compiled' }, { render: 'Safe' }, { render: true }]) {
      expect(resolveSafeRender({ title: 'Home' }, entry as Record<string, unknown> | null)).toBe(false);
    }
  });

  it('a rejected block counts as safe for what it governs: the wiki (home) or that entry', () => {
    expect(resolveSafeRender(rejected, null)).toBe(true);
    expect(resolveSafeRender(rejected, { render: 'compiled' })).toBe(true);
    expect(resolveSafeRender({ title: 'Home' }, rejected)).toBe(true);
  });

  it('a host row, built from the error the transpiler throws, makes a forked wiki safe', () => {
    // The host passes the transpiler's `FrontmatterParseError`: an Error carrying the parser's
    // fields. The row arrives over a message channel, so it is read back through JSON here.
    const thrown = Object.assign(new Error('frontmatter: x'), { kind: 'yaml' as const, line: undefined });
    const hostRow = JSON.parse(JSON.stringify(rejectedRow(thrown))) as Record<string, unknown>;
    expect(resolveSafeRender(hostRow, null)).toBe(true);
    expect(resolveSafeRender(hostRow, { title: 'Page' })).toBe(true);
    expect(resolveSafeRender({ title: 'Home' }, hostRow)).toBe(true);
    // No row at all is an entry without frontmatter, not a rejection.
    expect(resolveSafeRender(null, null)).toBe(false);
  });

  it('a rejected ENTRY governs only itself: it never makes the wiki, or another entry, safe', () => {
    // The rejected block reaches the resolver only as `entry` when it is the entry being
    // rendered; rendering another entry passes that entry's own frontmatter, and the home
    // argument is the HOME entry's frontmatter, never the rejected entry's (review 3-r3-2).
    // So the case to pin is a rejected block in the ENTRY slot leaving a compiled wiki's
    // other entries compiled — checked by rendering them in turn against the same home.
    const home = { title: 'Home' };
    const pages: Record<string, Record<string, unknown>> = { a: rejected, b: { title: 'Other' }, c: {} };
    const safe = Object.fromEntries(Object.entries(pages).map(([k, fm]) => [k, resolveSafeRender(home, fm)]));
    expect(safe).toEqual({ a: true, b: false, c: false });
    // And the home stays as it was: resolving `a` did not mark it.
    expect(FRONTMATTER_REJECTED_KEY in home).toBe(false);
  });
});
