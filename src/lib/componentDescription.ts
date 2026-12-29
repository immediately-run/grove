// Reads what a set of components offers, without running them (COMPONENT_LIBRARIES_SPEC §3).
//
// Two files say it in the same shape: `component-library.json` in a component library, and a
// viewer's own `viewer.manifest.json`. The library's file is written by strangers, so nothing in it
// is trusted: every fault comes back as data, and one bad component doesn't cost the others.

import librarySchema from '../../component-library.schema.json';
import viewerSchema from '../../viewer-manifest.schema.json';

/** One listed component. The types of its props are described in `component-library.schema.json`. */
export interface DescribedComponent {
  summary?: string;
  sanitizing?: boolean;
  props: Record<string, string>;
}

export interface ComponentDescription {
  /** The package name of the library or the viewer. */
  name: string;
  /** The module that exports the components. A viewer's file has none. */
  main?: string;
  /** Only the components without a fault. */
  components: Record<string, DescribedComponent>;
}

export interface DescriptionResult {
  /** Null when the file as a whole can't be used. */
  description: ComponentDescription | null;
  /** Each names the place in the file and what is wrong there. */
  errors: string[];
}

type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// The patterns are the schema's own, so the two can't disagree.
const { main: mainSchema, components: componentsSchema } = librarySchema.properties;
const componentSchema = componentsSchema.additionalProperties;
const viewerComponentFields = viewerSchema.properties.components.additionalProperties.properties;
const viewerTiers = viewerComponentFields.tier.enum;
const MAIN = new RegExp(mainSchema.pattern, 'u');
const COMPONENT_NAME = new RegExp(componentsSchema.propertyNames.pattern, 'u');
const PROP_TYPE = new RegExp(componentSchema.properties.props.additionalProperties.pattern, 'u');

function reportUnknownFields(value: Fields, known: object, at: string, errors: string[]): void {
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(known, key)) errors.push(`${at}${key}: not a known field`);
  }
}

/** A viewer may describe an element such as `a`, has fields of its own, and its types are free text. */
function readComponent(name: string, value: unknown, inLibrary: boolean): DescribedComponent | string[] {
  const at = `components.${name}`;
  if (inLibrary && !COMPONENT_NAME.test(name)) return [`${at}: not a capitalized component name`];
  if (!isObject(value)) return [`${at}: not an object`];
  const errors: string[] = [];
  reportUnknownFields(value, inLibrary ? componentSchema.properties : viewerComponentFields, `${at}.`, errors);
  const { summary, sanitizing, props = {} } = value;
  if (!inLibrary) {
    const { tier, overridable } = value;
    if (typeof tier !== 'string' || !viewerTiers.includes(tier)) {
      errors.push(`${at}.tier: must be one of ${viewerTiers.join(', ')}`);
    }
    if (typeof overridable !== 'boolean') errors.push(`${at}.overridable: not a boolean`);
  }
  if (summary !== undefined && typeof summary !== 'string') errors.push(`${at}.summary: not text`);
  if (sanitizing !== undefined && typeof sanitizing !== 'boolean') errors.push(`${at}.sanitizing: not a boolean`);
  if (!isObject(props)) {
    errors.push(`${at}.props: not an object`);
    return errors;
  }
  for (const [prop, type] of Object.entries(props)) {
    if (typeof type !== 'string') errors.push(`${at}.props.${prop}: not text`);
    else if (inLibrary && !PROP_TYPE.test(type)) errors.push(`${at}.props.${prop}: unknown type ${type}`);
  }
  if (errors.length) return errors;
  return {
    ...(typeof summary === 'string' && { summary }),
    ...(typeof sanitizing === 'boolean' && { sanitizing }),
    props: props as Record<string, string>,
  };
}

/**
 * Read the text of a `component-library.json` (`library`) or a `viewer.manifest.json` (`viewer`).
 * The caller says which format to use. Reads component contracts, not viewer-only catalogues. Never throws.
 */
export function readComponentDescription(text: string, kind: 'library' | 'viewer'): DescriptionResult {
  const inLibrary = kind === 'library';
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    return { description: null, errors: ['the file is not valid JSON'] };
  }
  if (!isObject(file)) return { description: null, errors: ['the file is not an object'] };

  const { schemaVersion, main, viewer, components } = file;
  const name = inLibrary ? file.name : isObject(viewer) ? viewer.name : undefined;
  const errors: string[] = [];
  if (schemaVersion !== 1) errors.push('schemaVersion: must be 1');
  if (typeof name !== 'string' || name === '') errors.push(`${inLibrary ? 'name' : 'viewer.name'}: missing`);
  if (inLibrary && main === undefined) errors.push('main: missing');
  else if (inLibrary && !(typeof main === 'string' && MAIN.test(main))) {
    errors.push('main: not the path of a file in the library');
  }
  if (!isObject(components)) errors.push('components: not an object');
  const usable = errors.length === 0;

  if (inLibrary) {
    if (file.$schema !== undefined && typeof file.$schema !== 'string') errors.push('$schema: not text');
    reportUnknownFields(file, librarySchema.properties, '', errors);
  }
  const good: [string, DescribedComponent][] = [];
  for (const [component, value] of Object.entries(isObject(components) ? components : {})) {
    const read = readComponent(component, value, inLibrary);
    if (Array.isArray(read)) {
      for (const error of read) errors.push(error);
    } else good.push([component, read]);
  }
  if (!usable) return { description: null, errors };
  return {
    description: {
      name: name as string,
      ...(inLibrary && { main: main as string }),
      components: Object.fromEntries(good),
    },
    errors,
  };
}
