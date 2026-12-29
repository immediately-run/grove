// The print block names chrome by class. A renamed class would silently stop being hidden,
// so every class the block names must still occur in the engine's source.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(process.cwd(), 'src');
const css = readFileSync(join(SRC, 'GroveApp.css'), 'utf8');
const printBlock = css.slice(css.indexOf('@media print'));
const sources = (dir: string) =>
  readdirSync(join(SRC, dir))
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => readFileSync(join(SRC, dir, f), 'utf8'));
// The hooks are read for the classes that come with compiled MDX (the heading permalink).
const rendered = [readFileSync(join(SRC, 'GroveWiki.tsx'), 'utf8'), ...sources('components'), ...sources('hooks')].join('\n');
const classes = [...new Set([...printBlock.matchAll(/\.([a-z][a-z_-]+)/g)].map((m) => m[1]!))];

describe('the print block', () => {
  it('is in the stylesheet', () => {
    expect(css).toContain('@media print');
    expect(classes).toContain('grove-entry-actions');
  });

  it('beats the inline background that the sandbox sets on html', () => {
    expect(printBlock).toMatch(/\bhtml \{\s*background: #fff !important;/);
  });

  it.each(classes)('names .%s, which the engine still knows', (name) => {
    expect(rendered).toMatch(new RegExp(`(?<![\\w-])${name}(?![\\w-])`));
  });
});
