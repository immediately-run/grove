// @vitest-environment jsdom
// R3-1353 — an entry embedded under the stock shell decides for itself. The shell computes
// `safe`, `includePath`, `layout`, `showRails` and `mins` for the ROUTED entry; an entry a
// shell composes beside it (`<GroveEntry frame="none">`) must not inherit them:
//   • its own `render: safe` holds, so its author code never reaches the compiled path;
//   • it renders its own body, on either path;
//   • the routed entry keeps the shell's values, except that nothing turns safe back off;
//   • wiki-wide state (writability, viewport) is still the shell's for every entry.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TinkerableContext } from '@immediately-run/sdk/TinkerableContext';

const { readFile } = vi.hoisted(() => ({ readFile: vi.fn() }));
vi.mock('fs', () => ({ default: { promises: { readFile: (...a: unknown[]) => readFile(...a) } } }));
(globalThis as { __sandpackSharedFs?: unknown }).__sandpackSharedFs = {
  promises: { readFile: (...a: unknown[]) => readFile(...a) },
};

// The compiled evaluator exists only in the sandbox bundler, so `<Include>` is a stand-in
// that says which file it was asked to run.
vi.mock('@immediately-run/sdk', async (importActual) => ({
  ...(await importActual<typeof import('@immediately-run/sdk')>()),
  Include: ({ filename }: { filename: string }) => <div data-compiled={filename} />,
}));

const { default: GroveEntry } = await import('./GroveEntry');
const { GroveShellContext } = await import('../lib/shell');
const { keyToInclude } = await import('../lib/content');

const ROUTED = '/app/content/wiki/routed.mdx';
const EMBEDDED = '/app/content/wiki/embedded.mdx';
const HOME = '/app/content/home.mdx';

/** What the stock shell provides while ROUTED is on screen, compiled. */
const SHELL = {
  siteTitle: 'Fixture',
  navItems: [],
  entryKey: ROUTED,
  includePath: keyToInclude(ROUTED),
  layout: 'doc',
  showRails: false,
  safe: false,
  mins: 7,
  vw: 'desktop',
  navMode: 'side',
  writable: false,
  openEditor: () => {},
  editBusy: false,
  editRefused: false,
  editHint: '',
  directory: { status: 'none' },
  missing: false,
};

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  readFile.mockReset();
  readFile.mockImplementation(async (path: string) => `---\ntitle: T\n---\n\nThe bytes of ${path}\n`);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function render(
  entryKey: string,
  { rows = {}, shell = {} }: { rows?: Record<string, object>; shell?: Partial<typeof SHELL> } = {},
) {
  const filesMetadata = {
    [HOME]: { title: 'Home' },
    [ROUTED]: { title: 'Routed.' },
    [EMBEDDED]: { title: 'Embedded.' },
    ...rows,
  };
  await act(async () => {
    root.render(
      <TinkerableContext.Provider
        value={{ outerHref: 'https://immediately.run/x', navigationState: { sandboxPath: ROUTED, hash: '', search: '' }, routingSpec: { routes: [] }, filesMetadata } as never}
      >
        <GroveShellContext.Provider value={{ ...SHELL, ...shell } as never}>
          <GroveEntry entryKey={entryKey} frame="none" />
        </GroveShellContext.Provider>
      </TinkerableContext.Provider>,
    );
  });
  for (let i = 0; i < 6; i++) await act(async () => {});
}

const compiled = () => container.querySelector('[data-compiled]')?.getAttribute('data-compiled') ?? null;
const body = () => container.querySelector('[data-entry]');

describe('an entry embedded under a compiled routed page (R3-1353)', () => {
  it('that says render: safe is rendered as data, and nothing compiles it', async () => {
    await render(EMBEDDED, { rows: { [EMBEDDED]: { title: 'Embedded.', render: 'safe' } } });
    expect(compiled()).toBeNull();
    expect(body()?.getAttribute('data-entry')).toBe(EMBEDDED);
    expect(body()?.textContent).toContain('embedded.mdx');
    expect(body()?.textContent).not.toContain('routed.mdx');
  });

  it('whose frontmatter was rejected is rendered as data', async () => {
    await render(EMBEDDED, { rows: { [EMBEDDED]: { frontmatterRejected: { kind: 'invalid-yaml' } } } });
    expect(compiled()).toBeNull();
    expect(body()?.textContent).toContain('embedded.mdx');
  });

  it('that is compiled runs its own file, not the routed entry’s', async () => {
    await render(EMBEDDED);
    expect(compiled()).toBe(keyToInclude(EMBEDDED));
  });

  it('uses its own layout and reading time', async () => {
    await render(EMBEDDED, { rows: { [EMBEDDED]: { title: 'Embedded.', layout: 'full' } } });
    expect(container.querySelector('article')?.getAttribute('data-layout')).toBe('full');
    expect(container.querySelector('.grove-meta')?.textContent).toContain('1 min read');
  });

  it('still takes writability from the shell, and offers no Print', async () => {
    await render(EMBEDDED, { shell: { writable: true } });
    expect(container.querySelector('.grove-edit-affordance')).toBeTruthy();
    expect(container.querySelector('.grove-print-affordance')).toBeNull();
  });
});

describe('the routed entry under its shell (R3-1353)', () => {
  it('still renders compiled, with the shell’s values', async () => {
    await render(ROUTED);
    expect(compiled()).toBe(keyToInclude(ROUTED));
    expect(container.querySelector('.grove-meta')?.textContent).toContain('7 min read');
    expect(readFile).not.toHaveBeenCalled(); // the shell already read it for `mins`
  });

  it('is safe when either the shell or its own frontmatter says so', async () => {
    await render(ROUTED, { shell: { safe: true } });
    expect(compiled()).toBeNull();
    await render(ROUTED, { rows: { [ROUTED]: { title: 'Routed.', render: 'safe' } } });
    expect(compiled()).toBeNull();
    expect(body()?.textContent).toContain('routed.mdx');
  });
});
