import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { readComponentDescription } from './componentDescription';

// ajv comes with eslint, as in scripts/check-manifest.mjs.
const Ajv = createRequire(import.meta.url)('ajv');
const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const passes = (schema: string, file: unknown): boolean =>
  new Ajv({ logger: false }).validate(JSON.parse(read(schema)), file);

/** The example of COMPONENT_LIBRARIES_SPEC §3. */
const PageLink = { summary: 'A link that finds its page by ID.', props: { id: 'page-id', children: 'node' } };
const EXAMPLE = {
  schemaVersion: 1,
  name: '@immediately-run/wiki-components',
  main: 'src/index.ts',
  components: { PageLink },
};
const without = (key: keyof typeof EXAMPLE) =>
  Object.fromEntries(Object.entries(EXAMPLE).filter(([name]) => name !== key));
const component = (fields: unknown, name = 'X') => ({ ...EXAMPLE, components: { PageLink, [name]: fields } });
const prop = (type: unknown) => component({ props: { p: type } });

/** Reads the file, and checks that the schema agrees with the reader. */
const readLibrary = (file: unknown) => {
  const result = readComponentDescription(JSON.stringify(file), 'library');
  expect(passes('component-library.schema.json', file)).toBe(result.errors.length === 0);
  return result;
};

describe('a component library', () => {
  it('is read from the example of the spec', () => {
    const { name, main, components } = EXAMPLE;
    expect(readLibrary(EXAMPLE)).toEqual({ description: { name, main, components }, errors: [] });
  });

  it.each([true, false])('preserves sanitizing: %s in both formats', (sanitizing) => {
    const shared = { props: { id: 'page-id' }, sanitizing };
    const file = component(shared);
    const viewer = {
      schemaVersion: 1,
      viewer: { name: EXAMPLE.name },
      components: { X: { ...shared, tier: 'engine', overridable: false } },
    };
    const result = readComponentDescription(JSON.stringify(viewer), 'viewer');
    expect(passes('viewer-manifest.schema.json', viewer)).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.description?.components.X).toEqual(shared);
    expect(readLibrary(file).description?.components.X).toEqual(shared);
  });

  it.each([
    ...['string', 'number', 'boolean', 'node', 'page-id', "'a'", "'a'|'b'", "'a b'|'c|d'"].flatMap((type) => [
      type,
      `${type}?`,
    ]),
  ])('takes the property type %s', (type) => {
    expect(readLibrary(prop(type)).description?.components.X).toEqual({ props: { p: type } });
  });

  it.each(['date', 'string[]', 'String', 'string??', '?', '', "'a'|", "''", "'a'|string", ' string', 1, null])(
    'reports the property type %j, and keeps the other components',
    (type) => {
      const { description, errors } = readLibrary(prop(type));
      expect(errors).toEqual([expect.stringContaining('components.X.props.p: ')]);
      expect(description?.components).toEqual({ PageLink });
    },
  );

  // Without a limit, a few million choices are more than a regular expression can take, and it throws.
  it('takes a property type of up to 10,000 characters, and reports a longer one', () => {
    const choices = (characters: number) => `'${'a'.repeat(characters - 2)}'`;
    expect(readLibrary(prop(choices(10_000))).errors).toEqual([]);
    for (const type of [choices(10_001), Array(2_600_000).fill("'a'").join('|')]) {
      const { description, errors } = readLibrary(prop(type));
      expect(errors).toEqual([`components.X.props.p: unknown type ${type}`]);
      expect(description?.components).toEqual({ PageLink });
    }
  });

  it.each(['pageLink', 'a', '__proto__', 'constructor', 'Page-Link', 'Page.Link', ''])(
    'reports the component name %j, and keeps the other components',
    (name) => {
      const { description, errors } = readLibrary(component({}, name));
      expect(errors).toEqual([`components.${name}: not a capitalized component name`]);
      expect(description?.components).toEqual({ PageLink });
    },
  );

  it.each([
    ['a component that is no object', component('src/X.tsx'), 'components.X: not an object'],
    ['props that are a list', component({ props: ['id'] }), 'components.X.props: not an object'],
    ['a summary that is no text', component({ summary: 1 }), 'components.X.summary: not text'],
    ['a sanitizing flag that is not boolean', component({ sanitizing: 'false' }), 'components.X.sanitizing: not a boolean'],
    ["a viewer's field", component({ tier: 'engine' }), 'components.X.tier: not a known field'],
    ['an unknown field', { ...EXAMPLE, version: '1' }, 'version: not a known field'],
    ['a $schema that is no text', { ...EXAMPLE, $schema: 1 }, '$schema: not text'],
  ])('reports %s, and can still be used', (_, file, error) => {
    const { description, errors } = readLibrary(file);
    expect(errors).toEqual([error]);
    expect(description?.components).toEqual({ PageLink });
  });

  it.each<[string, unknown, string]>([
    ['a missing main', without('main'), 'main: missing'],
    ['a missing name', without('name'), 'name: missing'],
    ['missing components', without('components'), 'components: not an object'],
    ['a missing version', without('schemaVersion'), 'schemaVersion: must be 1'],
    ['a later version', { ...EXAMPLE, schemaVersion: 2 }, 'schemaVersion: must be 1'],
    ['a list', [], 'the file is not an object'],
    ['null', null, 'the file is not an object'],
    ...['', '.', '..', '/etc/x.ts', '../x.ts', 'src/../../x.ts', 'a\n/../x.ts', 'src\\x.ts', 'src/', 1].map(
      (main): [string, unknown, string] => [
        `the main ${JSON.stringify(main)}`,
        { ...EXAMPLE, main },
        'main: not the path of a file in the library',
      ],
    ),
    ...['\u2028', '\u2029'].map((separator): [string, unknown, string] => [
      `a parent segment after U+${separator.charCodeAt(0).toString(16)}`,
      { ...EXAMPLE, main: `src${separator}/../index.ts` },
      'main: not the path of a file in the library',
    ]),
  ])("can't be used with %s", (_, file, error) => {
    expect(readLibrary(file)).toEqual({ description: null, errors: [error] });
  });

  it('takes a main that starts with a dot, or has two in a name', () => {
    for (const main of ['./src/index.ts', 'src/a..b.ts', 'src\u2028/index.ts', 'src\u2029/index.ts']) {
      expect(readLibrary({ ...EXAMPLE, main }).description?.main).toBe(main);
    }
  });

  it.each(['file', 'component'])('reports many unknown fields at the %s level without throwing', (level) => {
    const count = 160_000;
    const fields = Object.fromEntries(Array.from({ length: count }, (_, i) => [`extra${i}`, true]));
    const file = level === 'file' ? { ...EXAMPLE, ...fields } : component(fields);
    const { description, errors } = readComponentDescription(JSON.stringify(file), 'library');
    const at = level === 'file' ? '' : 'components.X.';
    expect(errors).toHaveLength(count);
    expect(errors[0]).toBe(`${at}extra0: not a known field`);
    expect(errors[count - 1]).toBe(`${at}extra${count - 1}: not a known field`);
    expect(description?.components).toEqual({ PageLink });
  });

  it('reports a file that is not JSON', () => {
    expect(readComponentDescription('{', 'library')).toEqual({
      description: null,
      errors: ['the file is not valid JSON'],
    });
  });
});

describe("a viewer's own file", () => {
  const text = read('viewer.manifest.json');
  const manifest = JSON.parse(text);

  it('passes its schema, and is read by the same code', () => {
    expect(passes('viewer-manifest.schema.json', manifest)).toBe(true);
    const { description, errors } = readComponentDescription(text, 'viewer');
    expect(errors).toEqual([]);
    expect(description?.name).toBe('@immediately-run/grove');
    expect(description).not.toHaveProperty('main');
    expect(Object.keys(description!.components)).toEqual(Object.keys(manifest.components));
    expect(description?.components.a).toEqual({
      summary: manifest.components.a.summary,
      sanitizing: false,
      props: { href: 'string?', children: 'node?' },
    });
  });

  it('is no library, and a library is no viewer', () => {
    expect(readComponentDescription(text, 'library').description).toBeNull();
    expect(readComponentDescription(JSON.stringify(EXAMPLE), 'viewer')).toEqual({
      description: null,
      errors: [
        'viewer.name: missing',
        'components.PageLink.tier: must be one of engine, chrome, corpus',
        'components.PageLink.overridable: not a boolean',
      ],
    });
  });

  it.each([
    [{ summary: 'A widget' }, ['tier: must be one of engine, chrome, corpus', 'overridable: not a boolean']],
    [{ tier: 'widget', overridable: 'false' }, ['tier: must be one of engine, chrome, corpus', 'overridable: not a boolean']],
    [{ tier: 'engine', overridable: false, sanitizing: 1 }, ['sanitizing: not a boolean']],
    [{ tier: 'engine', overridable: false, extra: true }, ['extra: not a known field']],
  ] as const)('reports malformed component metadata %j and keeps valid entries', (Widget, diagnostics) => {
    const a = { tier: 'engine', overridable: false, props: { href: 'string?' } };
    const viewer = { schemaVersion: 1, viewer: { name: '@example/viewer' }, components: { Widget, a } };
    expect(passes('viewer-manifest.schema.json', viewer)).toBe(false);
    const { description, errors } = readComponentDescription(JSON.stringify(viewer), 'viewer');
    expect(errors).toEqual(diagnostics.map((diagnostic) => `components.Widget.${diagnostic}`));
    expect(description?.components).toEqual({ a: { props: a.props } });
  });
});
