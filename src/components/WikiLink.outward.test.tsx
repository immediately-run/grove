// @vitest-environment jsdom
// An absolute link in an entry leaves through the HOST (dibber docs, 2026-12-03). A
// `<a target="_blank">` from the app frame opens a tab that inherits its sandbox: an
// immediately.run page there never boots, and a GitHub page opens without cookies.
//
// The input is the real page that showed it: dibber `docs/home.mdx` at
// immediately-run/dibber@7f474a4 links "its board" to its own tickets bundle on
// immediately.run, and links GitHub. Both hrefs are copied from that page verbatim.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { ReactNode } from 'react';
import { TinkerableContext } from '@immediately-run/sdk/TinkerableContext';

const { openExternal } = vi.hoisted(() => ({ openExternal: vi.fn<(url: string) => Promise<void>>() }));
vi.mock('@immediately-run/sdk', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  openExternal,
}));

const { default: WikiLink } = await import('./WikiLink');
const { EntryContext } = await import('../hooks/useEntryKey');

const BOARD = 'https://immediately.run/present/github/immediately-run/dibber/main/bundle/tickets/';
const GITHUB = 'https://github.com/immediately-run/dibber/blob/main/SPEC.md';
const OUTER = 'https://immediately.run/present/github/immediately-run/dibber/main/bundle/docs';

function host(children: ReactNode, outerHref: string = OUTER) {
  const entryKey = '/app/content/home.mdx';
  const value = {
    outerHref,
    navigationState: { mode: 'present', provider: 'github', repository: 'immediately-run/dibber', ref: 'main', sandboxPath: '/', hash: '', search: '' },
    routingSpec: { routes: [] },
    filesMetadata: { [entryKey]: { title: 'Dibber' } },
  };
  return (
    <EntryContext.Provider value={{ entryKey }}>
      <TinkerableContext.Provider value={value as never}>{children}</TinkerableContext.Provider>
    </EntryContext.Provider>
  );
}

async function render(node: ReactNode): Promise<HTMLAnchorElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => {
    createRoot(container).render(node);
  });
  return container.querySelector('a')!;
}

/** Click `el`; report whether the component prevented the default, then prevent it
 *  ourselves so jsdom does not attempt the navigation. */
async function click(el: Element, init: MouseEventInit = {}): Promise<{ prevented: boolean }> {
  const seen = { prevented: false };
  const atDocument = (e: Event) => {
    seen.prevented = e.defaultPrevented;
    e.preventDefault();
  };
  document.addEventListener('click', atDocument);
  try {
    await act(async () => {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }));
    });
  } finally {
    document.removeEventListener('click', atDocument);
  }
  return seen;
}

const settle = () => act(async () => new Promise((r) => setTimeout(r, 0)));

beforeEach(() => {
  openExternal.mockReset();
  vi.restoreAllMocks();
});

describe('an immediately.run link is a platform route, navigated by the host', () => {
  it('renders through PlatformLink: the same href, the same tab, the click is the host\'s', async () => {
    const a = await render(host(<WikiLink href={BOARD}>its board</WikiLink>));
    expect(a.getAttribute('href')).toBe(BOARD);
    expect(a.getAttribute('target')).toBe('_top'); // not a sandboxed _blank tab
    const { prevented } = await click(a);
    expect(prevented).toBe(true); // PlatformLink handed it to the host's navigate
    expect(openExternal).not.toHaveBeenCalled();
  });

  it('a host on another platform origin (staging, local) is matched by ITS origin', async () => {
    const a = await render(
      host(<WikiLink href="https://local.immediately.run/home?x=1#y">home</WikiLink>, 'https://local.immediately.run/present/x'),
    );
    expect(a.getAttribute('target')).toBe('_top');
    expect(a.getAttribute('href')).toBe('https://local.immediately.run/home?x=1#y');
  });
});

describe('an external https link is opened by the host, after its confirmation', () => {
  it('a plain click asks openExternal, keeping the authored href on the anchor', async () => {
    openExternal.mockResolvedValue(undefined);
    const a = await render(host(<WikiLink href={GITHUB}>GitHub</WikiLink>));
    expect(a.getAttribute('href')).toBe(GITHUB);
    const { prevented } = await click(a);
    expect(prevented).toBe(true);
    expect(openExternal).toHaveBeenCalledWith(GITHUB);
  });

  it.each([
    ['meta', { metaKey: true }],
    ['ctrl', { ctrlKey: true }],
    ['shift', { shiftKey: true }],
    ['middle button', { button: 1 }],
  ])('a %s click is the browser\'s: not intercepted, no host call', async (_n, init) => {
    const a = await render(host(<WikiLink href={GITHUB}>GitHub</WikiLink>));
    const { prevented } = await click(a, init as MouseEventInit);
    expect(prevented).toBe(false);
    expect(openExternal).not.toHaveBeenCalled();
  });

  it('an older host (`unsupported`) falls back to opening the tab, so the click is not lost', async () => {
    openExternal.mockRejectedValue(Object.assign(new Error('no'), { code: 'unsupported' }));
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const a = await render(host(<WikiLink href={GITHUB}>GitHub</WikiLink>));
    await click(a);
    await settle();
    expect(open).toHaveBeenCalledWith(GITHUB, '_blank', 'noreferrer');
  });

  it.each(['declined', 'no-activation', 'invalid', 'forbidden', 'unknown'])(
    'a `%s` refusal is the host\'s answer: no fallback tab, nothing thrown',
    async (code) => {
      openExternal.mockRejectedValue(Object.assign(new Error('no'), { code }));
      const open = vi.spyOn(window, 'open').mockReturnValue(null);
      vi.spyOn(console, 'debug').mockImplementation(() => {});
      const a = await render(host(<WikiLink href={GITHUB}>GitHub</WikiLink>));
      await click(a);
      await settle();
      expect(open).not.toHaveBeenCalled();
    },
  );
});

describe('a web address the host will not open is text with its address (IR-385)', () => {
  async function text(node: ReactNode): Promise<HTMLElement> {
    const container = document.createElement('div');
    await act(async () => {
      createRoot(container).render(node);
    });
    expect(container.querySelector('a')).toBeNull();
    return container;
  }

  it.each(['http://example.com/page', 'https://user:secret@example.com/'])('%s', async (href) => {
    expect((await text(host(<WikiLink href={href}>the page</WikiLink>))).textContent).toBe(`the page (${href})`);
  });

  it('an address that is its own label is shown once', async () => {
    const href = 'http://example.com/page';
    expect((await text(host(<WikiLink href={href}>{href}</WikiLink>))).textContent).toBe(href);
  });

  it('off-host it stays a link', async () => {
    const a = await render(host(<WikiLink href="http://example.com/page">the page</WikiLink>, ''));
    expect(a.getAttribute('target')).toBe('_blank');
  });
});

describe('what stays as authored', () => {
  it('#section stays on the page', async () => {
    const a = await render(host(<WikiLink href="#section">below</WikiLink>));
    expect(a.getAttribute('href')).toBe('#section');
    expect(a.getAttribute('target')).toBeNull();
    expect((await click(a)).prevented).toBe(false);
  });

  it.each(['mailto:someone@example.com', 'tel:+15550100'])('%s is the browser\'s, and never navigates the frame', async (href) => {
    const a = await render(host(<WikiLink href={href}>contact</WikiLink>));
    expect(a.getAttribute('href')).toBe(href);
    expect(a.getAttribute('target')).toBe('_blank');
    const { prevented } = await click(a);
    expect(prevented).toBe(false);
    expect(openExternal).not.toHaveBeenCalled();
  });

  it('off-host (no outerHref, `vite dev`) an https link is the plain new-tab anchor', async () => {
    const a = await render(host(<WikiLink href={GITHUB}>GitHub</WikiLink>, ''));
    expect(a.getAttribute('target')).toBe('_blank');
    const { prevented } = await click(a);
    expect(prevented).toBe(false);
    expect(openExternal).not.toHaveBeenCalled();
  });
});
