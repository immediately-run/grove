// Where an absolute link in an entry goes, and how a plain click on one is carried out
// (dibber docs, 2026-12-03).
//
// The app frame's sandbox has `allow-popups` but deliberately not
// `allow-popups-to-escape-sandbox` (R3-619), so a `<a target="_blank">` clicked inside it
// opens a tab that inherits the sandbox: an opaque origin, no service worker, no cookies.
// An immediately.run page opened that way never boots (it sits on "loading…" forever); a
// GitHub page opens signed out. The platform's answer is that the HOST opens links:
//
//  - a link to the host's own origin is a PLATFORM route — `PlatformLink` asks the host to
//    navigate there, in this tab;
//  - any other `https:` link goes through `openExternal`: the host validates it and opens an
//    ordinary tab. It asks the reader first only for an unusual address or a restricted app.
//
//  - a web address the host won't open (`http:`, or one with a name and password in it) is
//    shown as text with the address, for the reader to copy. A frame that may not open
//    windows would do nothing with it as a link (IR-385).
//
// A modified click (cmd/ctrl/shift/middle) is left to the browser either way: what comes of
// it is the platform's choice, and copy-link still gets the authored href. Off-host (`vite dev`, no `outerHref`) there is nobody to ask, so the plain anchor
// stays.

import type { MouseEvent } from 'react';
import { isBrowserGestureClick } from '@immediately-run/sdk/anchorClick';

export type OutwardRoute =
  /** The host's own origin: navigate there through the host. `path` keeps search + hash. */
  | { kind: 'platform'; path: string }
  /** Another `https:` origin: ask the host to open it. */
  | { kind: 'external' }
  /** A web address the host won't open: the words, with the address beside them. */
  | { kind: 'text' }
  /** Anything else (`mailto:`, no host to ask): an anchor that the browser carries out. */
  | { kind: 'plain' };

/** Decide how an absolute href leaves the wiki, given the host's outer URL. */
export function outwardRoute(href: string, outerHref: string | null | undefined): OutwardRoute {
  if (!outerHref) return { kind: 'plain' };
  let target: URL;
  let host: URL;
  try {
    target = new URL(href);
    host = new URL(outerHref);
  } catch {
    return { kind: 'plain' };
  }
  const web = target.protocol === 'https:' || target.protocol === 'http:';
  if (target.username || target.password) return { kind: web ? 'text' : 'plain' };
  if (target.origin === host.origin) return { kind: 'platform', path: `${target.pathname}${target.search}${target.hash}` };
  if (target.protocol === 'https:') return { kind: 'external' };
  return { kind: web ? 'text' : 'plain' };
}

export interface OpenExternalDeps {
  openExternal: (url: string) => Promise<void>;
  /** Today's behaviour, for a host that cannot open links (`unsupported`). */
  openInBrowser: (url: string) => void;
}

/**
 * The click handler for an external `https:` link: a plain click asks the host to open
 * it; a modified click is the browser's. A host too old to open links (`unsupported`)
 * falls back to opening the tab from here, so the click is never lost. Every other
 * refusal is the host's decision — `declined` is the reader saying no — and is not
 * surfaced.
 */
export function openExternalOnClick(href: string, deps: OpenExternalDeps) {
  return (e: MouseEvent<HTMLAnchorElement>): void => {
    if (isBrowserGestureClick(e)) return;
    e.preventDefault();
    // Called synchronously inside the gesture: the host samples its own activation when the
    // request arrives, and anything deferred past the click is refused `no-activation`.
    deps.openExternal(href).catch((err: unknown) => {
      const code = (err as { code?: unknown } | null)?.code;
      if (code === 'unsupported') deps.openInBrowser(href);
      else if (code !== 'declined') console.debug(`[grove] the host did not open ${href}: ${String(code ?? err)}`);
    });
  };
}
