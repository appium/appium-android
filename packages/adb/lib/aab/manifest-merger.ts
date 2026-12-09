// Port of bundletool 1.18.3 `FusingAndroidManifestMerger`: the application elements of the feature
// modules replace (or are merged into) the ones of the base module manifest.
import {clone, create, equals} from '@bufbuild/protobuf';

import {InvalidBundleError} from './errors.js';
import {isVersionAtLeast, withoutSources} from './proto-util.js';
import {type XmlElement, XmlElementSchema, type XmlNode, XmlNodeSchema} from './proto/Resources_pb.js';
import {childElements, findChild, getAndroidNameAttribute, rootElement} from './xml-util.js';

const GMS_VERSION_META_DATA = 'com.google.android.gms.version';

type MergeMode = 'replace' | 'merge-children';

interface MergerConfig {
  elementsToMerge: ReadonlySet<string>;
  mode: MergeMode;
}

export interface FeatureManifest {
  name: string;
  manifest: XmlNode;
}

/** Picks the merger the bundle version asks for: `undefined` means that the base manifest is used as is. */
export function getMergerConfig(bundletoolVersion: string): MergerConfig | undefined {
  if (isVersionAtLeast(bundletoolVersion, '1.8.0')) {
    return {
      elementsToMerge: new Set(['activity', 'activity-alias', 'meta-data', 'provider', 'receiver', 'service']),
      mode: 'merge-children',
    };
  }
  if (isVersionAtLeast(bundletoolVersion, '0.13.4')) {
    return {elementsToMerge: new Set(['activity']), mode: 'replace'};
  }
  return undefined;
}

const elementNode = (element: XmlElement): XmlNode => create(XmlNodeSchema, {node: {case: 'element', value: element}});
const elementKey = (type: string, name: string) => JSON.stringify([type, name]);

function isGmsCoreVersion(element: XmlElement): boolean {
  return getAndroidNameAttribute(element)?.value === GMS_VERSION_META_DATA;
}

/** Fuses the manifests of the feature modules (sorted by the module name) into the base one. */
export function mergeManifests(
  base: XmlNode,
  features: readonly FeatureManifest[],
  config: MergerConfig | undefined,
): XmlNode {
  if (!features.length || !config) {
    return base;
  }
  const {elementsToMerge, mode} = config;
  const sortedFeatures = [...features].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  // The application elements of all modules: the features go first, so they win over the base
  const applicationElements = new Map<string, XmlElement[]>();
  const ids = new Map<string, [string, string]>();
  let totalCount = 0;
  for (const {manifest} of [...sortedFeatures, {manifest: base}]) {
    const application = findChild(rootElement(manifest) as XmlElement, 'application');
    for (const child of application ? childElements(application) : []) {
      const name = getAndroidNameAttribute(child)?.value;
      if (!elementsToMerge.has(child.name) || name === undefined || isGmsCoreVersion(child)) {
        continue;
      }
      const key = elementKey(child.name, name);
      ids.set(key, [child.name, name]);
      applicationElements.set(key, [...(applicationElements.get(key) ?? []), child]);
      totalCount++;
    }
  }

  // No need to merge anything if the features have nothing to add
  const baseApplication = findChild(rootElement(base) as XmlElement, 'application');
  const baseMergeable = baseApplication
    ? childElements(baseApplication).filter((e) => elementsToMerge.has(e.name)).length
    : 0;
  if (baseMergeable === totalCount) {
    return base;
  }

  const merged = new Map<string, XmlElement>();
  for (const [key, elements] of applicationElements) {
    const [type, name] = ids.get(key) as [string, string];
    merged.set(key, mode === 'replace' || elements.length === 1 ? elements[0] : mergeChildren(type, name, elements));
  }

  const result = clone(XmlNodeSchema, base);
  const root = rootElement(result) as XmlElement;
  let application = findChild(root, 'application');
  if (!application) {
    application = create(XmlElementSchema, {name: 'application'});
    root.child.push(elementNode(application));
  }
  const replaced = new Set<XmlElement>();
  application.child = application.child.map((child) => {
    if (child.node.case !== 'element') {
      return child;
    }
    const name = getAndroidNameAttribute(child.node.value)?.value;
    const replacement = name === undefined ? undefined : merged.get(elementKey(child.node.value.name, name));
    if (!replacement) {
      return child;
    }
    replaced.add(replacement);
    return elementNode(clone(XmlElementSchema, replacement));
  });
  for (const element of merged.values()) {
    if (!replaced.has(element)) {
      application.child.push(elementNode(clone(XmlElementSchema, element)));
    }
  }
  return result;
}

/** Appends the item unless the equal one is already in the list. */
function addUnique(list: XmlElement[], item: XmlElement): void {
  if (!list.some((x) => equals(XmlElementSchema, x, item))) {
    list.push(item);
  }
}

/**
 * Takes the declaration of the first element and gathers all the distinct intent filters
 * and the meta-data of all the elements into it.
 */
function mergeChildren(type: string, name: string, elements: readonly XmlElement[]): XmlElement {
  const noSource = elements.map((e) => withoutSources(XmlElementSchema, e));

  const intentFilters: XmlElement[] = [];
  for (const element of noSource) {
    childElements(element, 'intent-filter').forEach((f) => addUnique(intentFilters, f));
  }

  const metaDataByName = new Map<string, XmlElement>();
  for (const element of noSource) {
    for (const meta of childElements(element, 'meta-data')) {
      const metaName = getAndroidNameAttribute(meta)?.value;
      if (metaName === undefined) {
        continue;
      }
      const existing = metaDataByName.get(metaName);
      if (existing && !equals(XmlElementSchema, existing, meta)) {
        throw new InvalidBundleError(`Multiple meta-data entries with the same name are found inside ${type}:${name}`);
      }
      if (!existing) {
        metaDataByName.set(metaName, meta);
      }
    }
  }

  const result = clone(XmlElementSchema, noSource[0]);
  result.child = result.child.filter((child) => {
    if (child.node.case !== 'element') {
      return true;
    }
    const el = child.node.value;
    if (el.name === 'intent-filter') {
      return false;
    }
    const metaName = getAndroidNameAttribute(el)?.value;
    return !(el.name === 'meta-data' && metaName !== undefined && metaDataByName.has(metaName));
  });
  for (const filter of intentFilters) {
    result.child.push(elementNode(filter));
  }
  for (const meta of metaDataByName.values()) {
    result.child.push(elementNode(meta));
  }
  return result;
}
