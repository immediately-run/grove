// The viewer-side corpus scan (R3-265) — how a DISPATCHED Grove learns what its corpus
// contains.
//
// In the fork packaging the frontmatter index is bundler-fed: the sandbox scans the app's
// own MDX at build time and hands the result to `TinkerableContext.filesMetadata`, which is
// what `useMetadataQuery` / `useFileMetadata` / `useAllMetadata` read. Under dispatch the
// corpus is a MOUNT, and the bundler never saw it — so nav, sidebar, search, backlinks,
// routing and the 404 index would all be empty while the files sit right there. Nothing
// errors; the wiki is simply blank, which is the failure mode this module exists to remove.
//
// The scan produces the SAME SHAPE the bundler produces — `Record<absolutePath, metadata>`,
// keyed by the ABSOLUTE path (sandbox #41; the JSDoc that once said "repo-relative" was
// wrong) — so every consumer keeps working with no call-site change. That is the whole
// design: swap the source of the map, not the map.
//
// **The sidecar is the fast path, when there is one.** `R3-168`'s pre-computed frontmatter
// sidecar makes this scan unnecessary for a repo that publishes one. A PRIVATE repo has no
// Pages site and therefore no sidecar BY DESIGN (publishing one would publish the corpus),
// so the scan is not a fallback for the pilot — it is the only path. Wiring the sidecar as a
// fast path is additive and belongs with R3-168.
//
// **A nested bundle is opaque.** A subdirectory carrying its own marker file is another
// bundle: the host opens it in its own right, with its own components and layouts, so none
// of its files belong in this index. The nested bundles are found once, by the listing; a
// marker created mid-session takes effect on the next load.

import type { Frontmatter } from './frontmatter';
import { parseFrontmatter } from './frontmatter';
import { BUNDLE_MARKER } from './content';
import { rejectedRow } from '@immediately-run/mdx-plugins/frontmatter';
import { collectHeadings } from '@immediately-run/sdk';
import { nestedBundleOf } from './nestedBundles';

/** The metadata map shape the SDK hooks read (`FilesMetadata`). */
export type CorpusMetadata = Record<string, Frontmatter>;

/** The slice of `fs.promises` the scan needs — injected, so the walk is testable without a
 *  sandbox and without mocking the module registry. */
export interface ScanFs {
  readdir(path: string, opts: { withFileTypes: true }): Promise<Array<{ name: string; isDirectory(): boolean }>>;
  readFile(path: string, encoding: 'utf8'): Promise<string>;
}

/** How many files are read at once. The sandbox fs is an RPC to the host, so a sequential
 *  walk of a 40-entry corpus is 40 round trips of latency; unbounded parallelism instead
 *  floods the channel the rest of the app shares. A small pool is the honest middle. */
const READ_CONCURRENCY = 8;

/** How often a running scan publishes a new metadata map. Every consumer of the index
 *  re-derives on a new identity, so a map per file would re-render the wiki a thousand
 *  times on a large corpus; a key the entry is waiting on publishes at once instead. */
const FLUSH_MS = 250;

/** Entry files. `_layout.mdx` is INCLUDED deliberately: `layoutChainForKey` resolves the
 *  chain by looking for layout keys in this very map, so excluding structural files here
 *  would silently drop every layout under dispatch. Reader-facing enumerations filter with
 *  `isContentEntry`, which is where `_`-prefixed files are meant to disappear. */
const ENTRY_RE = /\.mdx?$/;

/** Directories never worth walking in a content mount. */
const SKIP_DIRS = new Set(['.git', 'node_modules', '.immediately.run']);

export interface CorpusListing {
  /** Every entry path under the root, absolute and sorted, nested bundles excluded. */
  entries: string[];
  /** The outermost nested bundles: absolute directory paths, trailing slash, sorted. */
  nestedBundles: string[];
}

/** Whether the marker file at `path` declares a bundle, by the host's definition: any
 *  non-blank content does, malformed included. An unreadable one is treated as declaring. */
async function declaresBundle(path: string, fs: ScanFs): Promise<boolean> {
  try {
    return (await fs.readFile(path, 'utf8')).trim() !== '';
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[grove] could not read ${path}, leaving its directory out: ${message}`);
    return true;
  }
}

/** List the corpus under `root`, stopping at every nested bundle. Sibling directories are
 *  walked concurrently: the listing is on the path to first paint, and the only bodies it
 *  reads are the markers of subdirectories that carry one. */
export async function listCorpusFiles(root: string, fs: ScanFs, maxDepth = 12): Promise<CorpusListing> {
  const entries: string[] = [];
  const nestedBundles: string[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > maxDepth) return;
    let items: Array<{ name: string; isDirectory(): boolean }>;
    try {
      items = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return; // an unreadable directory is not a corpus error — it contributes nothing
    }
    // The root's own marker declares THIS bundle, so it never stops the walk.
    const marked = depth > 0 && items.some((it) => it.name === BUNDLE_MARKER && !it.isDirectory());
    if (marked && (await declaresBundle(`${dir}${BUNDLE_MARKER}`, fs))) {
      nestedBundles.push(dir);
      return;
    }
    const dirs: string[] = [];
    for (const it of items) {
      if (it.isDirectory()) {
        if (!SKIP_DIRS.has(it.name)) dirs.push(`${dir}${it.name}/`);
      } else if (ENTRY_RE.test(it.name)) {
        entries.push(`${dir}${it.name}`);
      }
    }
    await Promise.all(dirs.map((d) => walk(d, depth + 1)));
  };
  await walk(root.endsWith('/') ? root : `${root}/`, 0);
  return { entries: entries.sort(), nestedBundles: nestedBundles.sort() };
}

/** One entry's index row: its frontmatter, plus the additive headings index extension
 *  (GROVE_AGENT_SPEC §4). A dispatched row carries its entry's `headings: [{id, text,
 *  depth}]`, ids from the same mdx-plugins canon the render path emits (via the SDK's
 *  `collectHeadings` — one implementation, shared with the tool that reads the field). The
 *  author's own frontmatter `headings` key wins; a row with none of either simply lacks the
 *  field (readers degrade to body reads). */
function rowFor(raw: string): Frontmatter {
  const parsed = parseFrontmatter(raw);
  // A rejected block has no keys; the row says so instead of reading as "no frontmatter",
  // so the render-mode decision fails closed (renderMode.ts, R3-1350 review 1-A-1).
  const row: Frontmatter = parsed.error ? rejectedRow(parsed.error) : parsed.data;
  const headings = collectHeadings(parsed.body);
  if (headings.length && !Object.prototype.hasOwnProperty.call(row, 'headings')) {
    return { ...row, headings } as Frontmatter & { headings?: unknown };
  }
  return row;
}

/** A file that is simply not there is a corpus property, not a failure. */
function isNotFound(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'ENOENT';
}

export type CorpusScanStatus = 'listing' | 'reading' | 'complete';

export interface CorpusScanSnapshot {
  status: CorpusScanStatus;
  /** Every listed entry, keyed by absolute path. A row is `{}` until its file is read, so
   *  existence and link resolution are right from the first render; whether a row has been
   *  READ is `isSettled`'s question, never the row's. */
  metadata: CorpusMetadata;
  /** `CorpusListing.nestedBundles`; empty until the listing has landed. */
  nestedBundles: readonly string[];
}

/** The part of a scan the wiki's entry gate needs. The fork packaging's index is complete
 *  at boot, so its stand-in answers "settled" for every key. */
export interface CorpusScanGate {
  /** True once `key` has been read, has failed to read, or the listing has finished
   *  without it. False while the listing is still running. */
  isSettled(key: string): boolean;
  /** Read these keys next, ahead of the rest of the corpus. */
  prioritize(keys: readonly string[]): void;
  /** Why a settled key's read failed, when the cause was anything but "not found". */
  readFailure(key: string): string | null;
}

export interface CorpusScan extends CorpusScanGate {
  /** The current published state. Stable identity between publishes. */
  snapshot(): CorpusScanSnapshot;
  subscribe(listener: () => void): () => void;
  /** Resolves when the scan completes or is disposed. */
  readonly done: Promise<void>;
  /** Re-read these absolute paths (R3-1373): a corpus file changed under the reader. A
   *  path that is not an entry under `root` is ignored; a new entry joins the index, a
   *  removed one leaves it. Arriving during the listing, it waits for the listing. */
  refresh(paths: readonly string[]): void;
  /** Stop reading, cancel the pending publish, drop every listener. */
  dispose(): void;
}

export interface CorpusScanOptions {
  concurrency?: number;
  flushMs?: number;
}

/**
 * Start building the frontmatter index for a corpus resident at `root`.
 *
 * The listing comes first and reads no file bodies; every listed path is then in the index
 * as an empty row, and the rows fill in as the files are read, a bounded pool at a time.
 * A key passed to `prioritize` jumps the queue, which is how an entry the reader is waiting
 * for is read before the rest of the corpus.
 *
 * Failure is per-file by design: a corpus is a foreign author's tree, and one malformed or
 * unreadable entry may not take the wiki down with it. An unreadable entry leaves the index
 * — the same state it would be in if the author had not written it — and counts as settled.
 */
export function createCorpusScan(root: string, fs: ScanFs, opts: CorpusScanOptions = {}): CorpusScan {
  const concurrency = Math.max(1, opts.concurrency ?? READ_CONCURRENCY);
  const flushMs = opts.flushMs ?? FLUSH_MS;
  const rows: CorpusMetadata = {};
  // A key is SETTLED only once its row is in a published snapshot — `isSettled` must never
  // run ahead of the metadata a render can see, or the entry gate would open on an empty
  // row that reads as `render` unset. `read` holds keys whose row is in `rows` but not yet
  // published.
  const settled = new Set<string>();
  const read = new Set<string>();
  // Reads that failed for a reason other than "no such file" — a dropped RPC, a rate
  // limit. The row is gone either way, but the entry gate must not treat a transient
  // failure of a file it needs as "this file has no frontmatter".
  const failures = new Map<string, string>();
  const wanted = new Set<string>();
  // Keys whose read began OUTSIDE the queue — a prioritize() that arrives while the
  // listing is still running cannot wait for it (R3-1090: on a cold mount of a
  // 1,600-file corpus the walk alone ran ~13 s, and the reader's entry painted only
  // after it, 25.5 s in — the design's entry-first intent defeated by the queue being
  // empty until the listing completes). The listing skips keys already started.
  const started = new Set<string>();
  const listeners = new Set<() => void>();
  // R3-1373: reads in flight (pool, priority or refresh), and the keys a refresh asked for
  // while one was — re-read once it lands, so the newest bytes always win.
  const inFlight = new Set<string>();
  const stale = new Set<string>();
  // Refreshes that arrived during the listing; replayed when it finishes.
  const deferred = new Set<string>();
  const base = root.endsWith('/') ? root : `${root}/`;
  let listed: Set<string> | null = null;
  let nested: readonly string[] = []; // known once the listing has landed
  let queue: string[] = [];
  let status: CorpusScanStatus = 'listing';
  let snap: CorpusScanSnapshot = { status, metadata: {}, nestedBundles: nested };
  let active = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  let resolveDone!: () => void;
  const done = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });

  const publish = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (disposed) return;
    for (const key of read) settled.add(key);
    read.clear();
    snap = { status, metadata: { ...rows }, nestedBundles: nested };
    for (const listener of [...listeners]) listener();
  };
  const schedule = (): void => {
    if (timer === null && !disposed) timer = setTimeout(publish, flushMs);
  };
  const finish = (): void => {
    status = 'complete';
    publish();
    resolveDone();
  };

  const inNestedBundle = (path: string): boolean => nestedBundleOf(path, nested) !== null;
  const readOne = async (path: string): Promise<void> => {
    try {
      const row = rowFor(await fs.readFile(path, 'utf8'));
      // A priority read can outlast the listing that found its path in a nested bundle.
      if (inNestedBundle(path)) return;
      rows[path] = row;
      failures.delete(path);
    } catch (err) {
      if (inNestedBundle(path)) return;
      delete rows[path];
      // A file that is gone is not a failed read: a refresh after a transient failure and a
      // delete must not keep reporting the old failure (R3-1373 review, 1-A-1).
      if (isNotFound(err)) failures.delete(path);
      if (!isNotFound(err)) {
        const message = err instanceof Error ? err.message : String(err);
        failures.set(path, message);
        console.warn(`[grove] could not read ${path}: ${message}`);
      }
    }
  };
  // The read-completion chain, shared by the pool and by priority reads started
  // ahead of the listing.
  const onRead = (path: string) => (): void => {
    active--;
    inFlight.delete(path);
    if (disposed) return;
    if (stale.delete(path)) refreshOne(path);
    read.add(path);
    if (wanted.delete(path)) publish();
    else schedule();
    pump();
  };
  const startRead = (path: string): void => {
    started.add(path);
    inFlight.add(path);
    active++;
    // `readOne` settles every failure itself, so this chain has no rejection to lose.
    void readOne(path).then(onRead(path));
  };
  // A refresh read runs outside the pool's count: it is one file the reader just changed,
  // and the scan may long since be complete.
  const refreshOne = (path: string): void => {
    if (disposed) return;
    if (inFlight.has(path)) {
      stale.add(path);
      return;
    }
    started.add(path);
    listed?.add(path);
    inFlight.add(path);
    void readOne(path).then(() => {
      inFlight.delete(path);
      if (disposed) return;
      if (stale.delete(path)) return refreshOne(path);
      read.add(path);
      if (wanted.delete(path)) publish();
      else schedule();
    });
  };
  /** An entry path under `root`, outside every skipped directory and nested bundle. */
  const isCorpusEntry = (path: string): boolean => {
    if (!path.startsWith(base) || !ENTRY_RE.test(path) || inNestedBundle(path)) return false;
    return !path
      .slice(base.length)
      .split('/')
      .some((seg) => seg === '' || seg === '.' || seg === '..' || SKIP_DIRS.has(seg));
  };
  const pump = (): void => {
    while (!disposed && active < concurrency && queue.length) {
      const path = queue.shift()!;
      if (started.has(path)) continue; // a priority read already has it in flight
      startRead(path);
    }
    if (!disposed && status === 'reading' && active === 0 && queue.length === 0) finish();
  };

  void listCorpusFiles(root, fs)
    .then(({ entries: paths, nestedBundles }) => {
      if (disposed) return;
      listed = new Set(paths);
      nested = nestedBundles;
      // Drop whatever a priority read brought in before the nested bundles were known.
      for (const key of Object.keys(rows)) if (inNestedBundle(key)) delete rows[key];
      for (const key of [...failures.keys()]) if (inNestedBundle(key)) failures.delete(key);
      for (const key of [...settled]) if (inNestedBundle(key)) settled.delete(key);
      // Never clobber a row a priority read already filled (review round 1, both
      // passes): `rows[path] = {}` here would empty it while isSettled stays true,
      // and `started` keeps the key out of the queue, so the wipe would be final.
      for (const path of paths) if (!(path in rows)) rows[path] = {};
      const first = [...wanted].filter((k) => listed!.has(k) && !started.has(k));
      const firstSet = new Set(first);
      queue = [...first, ...paths.filter((p) => !firstSet.has(p) && !started.has(p))];
      status = 'reading';
      // A refresh that waited for the listing: a queued key is read by the pool anyway;
      // anything else (new since the walk, or read early by a priority read) is re-read.
      // Before the pump, so the pool never starts a key this is about to read.
      for (const path of deferred) if (isCorpusEntry(path) && !queue.includes(path)) refreshOne(path);
      deferred.clear();
      publish();
      pump();
    })
    .catch((err: unknown) => {
      // `listCorpusFiles` swallows per-directory failures, so this is a bug, not a corpus
      // property: say so, and settle as an empty corpus rather than "Opening…" forever.
      console.error('[grove] corpus listing failed', err);
      if (disposed) return;
      listed = new Set();
      finish();
    });

  return {
    snapshot: () => snap,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    isSettled: (key) => settled.has(key) || (listed !== null && !listed.has(key)),
    readFailure: (key) => (settled.has(key) ? (failures.get(key) ?? null) : null),
    prioritize(keys) {
      const front: string[] = [];
      let readButUnpublished = false;
      for (const key of keys) {
        // A key that cannot be an entry (a folder URL's routeKey, R3-1090 round 3)
        // must never be READ: its readFile rejects EISDIR, which is not ENOENT, and
        // the failure would surface to the reader as "Could not read … Reload".
        if (!ENTRY_RE.test(key)) continue;
        if (read.has(key)) readButUnpublished = true;
        if (settled.has(key) || read.has(key) || wanted.has(key)) continue;
        wanted.add(key);
        const at = queue.indexOf(key);
        if (at !== -1) {
          queue.splice(at, 1);
          front.push(key);
        } else if (listed === null && !started.has(key)) {
          // The walk has not finished (or has not reached it): read the key NOW,
          // outside the queue, or the entry's first paint waits for the whole
          // listing (R3-1090). A key the corpus does not hold reads ENOENT and
          // settles as absent — the same state the listing would have given it.
          startRead(key);
        }
      }
      queue.unshift(...front);
      // Wanted, and already read before anyone asked: publish now rather than at the timer.
      if (readButUnpublished) publish();
    },
    refresh(paths) {
      if (disposed) return;
      for (const path of paths) {
        if (!isCorpusEntry(path)) continue;
        if (listed === null) deferred.add(path);
        else refreshOne(path);
      }
    },
    done,
    dispose() {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      queue = [];
      listeners.clear();
      resolveDone();
    },
  };
}

/** Build the whole index and resolve with it — for callers that want the finished map. */
export async function scanCorpus(root: string, fs: ScanFs): Promise<CorpusMetadata> {
  const scan = createCorpusScan(root, fs);
  await scan.done;
  return scan.snapshot().metadata;
}
