// Edits of the proto-format manifest and resource table, ported from bundletool 1.18.3
// (`ManifestEditor`, `ResourceInjector`, `SplitsProtoXmlBuilder`, `ResourcesUtils`).
import {create} from '@bufbuild/protobuf';

import {InvalidBundleError} from './errors.js';
import {
  type Entry,
  EntrySchema,
  type ResourceTable,
  PackageSchema,
  TypeSchema,
  type XmlAttribute,
  XmlAttributeSchema,
  type XmlElement,
  XmlElementSchema,
  type XmlNode,
  XmlNodeSchema,
  FileReference_Type,
} from './proto/Resources_pb.js';

export const ANDROID_NS = 'http://schemas.android.com/apk/res/android';
const NAME_RESOURCE_ID = 0x01010003;
const VALUE_RESOURCE_ID = 0x01010024;
const RESOURCE_RESOURCE_ID = 0x01010025;
const SPLIT_NAME_RESOURCE_ID = 0x01010549;
const SPLIT_NAME_ELEMENTS = new Set(['activity', 'service', 'provider']);
const BASE_PACKAGE_ID = 0x7f;
const MAX_ENTRY_ID = 0xffff;
const MAX_TYPE_ID = 0xff;
const XML_TYPE_NAME = 'xml';

const elementNode = (element: XmlElement): XmlNode => create(XmlNodeSchema, {node: {case: 'element', value: element}});

function plainElement(name: string, attributes: Record<string, string> = {}, children: XmlNode[] = []): XmlNode {
  return elementNode(
    create(XmlElementSchema, {
      name,
      attribute: Object.entries(attributes).map(([attrName, value]) => ({name: attrName, value})),
      child: children,
    }),
  );
}

function getOrCreateApplication(manifest: XmlNode): XmlElement {
  if (manifest.node.case !== 'element') {
    throw new InvalidBundleError('The manifest root is not an element');
  }
  const root = manifest.node.value;
  for (const child of root.child) {
    if (child.node.case === 'element' && child.node.value.name === 'application') {
      return child.node.value;
    }
  }
  const application = create(XmlElementSchema, {name: 'application'});
  root.child.push(elementNode(application));
  return application;
}

function addMetaData(manifest: XmlNode, name: string, valueAttribute: XmlAttribute): void {
  getOrCreateApplication(manifest).child.push(
    elementNode(
      create(XmlElementSchema, {
        name: 'meta-data',
        attribute: [
          create(XmlAttributeSchema, {
            namespaceUri: ANDROID_NS,
            name: 'name',
            value: name,
            resourceId: NAME_RESOURCE_ID,
          }),
          valueAttribute,
        ],
      }),
    ),
  );
}

/**
 * Removes `android:splitName` of the activities, services and providers (it is only needed
 * by split APKs), creating `<application>` if it is missing like bundletool does.
 */
export function removeSplitNames(manifest: XmlNode): void {
  for (const child of getOrCreateApplication(manifest).child) {
    if (child.node.case === 'element' && SPLIT_NAME_ELEMENTS.has(child.node.value.name)) {
      child.node.value.attribute = child.node.value.attribute.filter(
        (a) => !(a.namespaceUri === ANDROID_NS && a.resourceId === SPLIT_NAME_RESOURCE_ID),
      );
    }
  }
}

/** Appends `<meta-data android:name="key" android:value="value"/>` to `<application>`. */
export function addMetaDataValue(manifest: XmlNode, key: string, value: string): void {
  addMetaData(
    manifest,
    key,
    create(XmlAttributeSchema, {namespaceUri: ANDROID_NS, name: 'value', value, resourceId: VALUE_RESOURCE_ID}),
  );
}

/** Appends `<meta-data android:name="key" android:resource="@0x..."/>` to `<application>`. */
export function addMetaDataResourceId(manifest: XmlNode, key: string, resourceId: number): void {
  addMetaData(
    manifest,
    key,
    create(XmlAttributeSchema, {
      namespaceUri: ANDROID_NS,
      name: 'resource',
      resourceId: RESOURCE_RESOURCE_ID,
      compiledItem: {value: {case: 'ref', value: {id: resourceId}}},
    }),
  );
}

/**
 * Builds the `res/xml/splits0.xml` content: all the given languages belong to the base module
 * and are served by the master split (empty split id).
 */
export function buildSplitsXml(languages: Iterable<string>): XmlNode {
  const entries = [...languages].sort().map((key) => plainElement('entry', {key, split: ''}));
  // A module only appears if it has languages
  return plainElement(
    'splits',
    {},
    entries.length ? [plainElement('module', {name: ''}, [plainElement('language', {}, entries)])] : [],
  );
}

const LEGACY_LANGUAGES: Readonly<Record<string, string>> = {he: 'iw', id: 'in', yi: 'ji'};

/** Converts a BCP-47 locale to the (legacy) language code like `Locale.getLanguage()` does. */
export function localeToLanguage(locale: string): string {
  const language = locale.split(/[-_]/)[0].toLowerCase();
  if (!/^[a-z]{2,8}$/.test(language) || language === 'und') {
    return '';
  }
  return LEGACY_LANGUAGES[language] ?? language;
}

/** All the non-empty languages the resources have values for. */
export function getAllLanguages(table: ResourceTable): Set<string> {
  const result = new Set<string>();
  for (const pkg of table.package) {
    for (const type of pkg.type) {
      for (const entry of type.entry) {
        for (const configValue of entry.configValue) {
          const language = localeToLanguage(configValue.config?.locale ?? '');
          if (language) {
            result.add(language);
          }
        }
      }
    }
  }
  return result;
}

const maxOf = (values: Iterable<number>, floor: number): number => {
  let max = floor;
  for (const v of values) {
    max = Math.max(max, v);
  }
  return max;
};

/**
 * Adds an XML file resource named after the file (`res/xml/splits0.xml` -> `xml/splits0`)
 * to the first package of the table, creating the package and the type if needed.
 *
 * @returns The full id of the new resource
 */
export function injectXmlFileResource(table: ResourceTable, packageName: string, resourcePath: string): number {
  let pkg = table.package[0];
  if (!pkg) {
    pkg = create(PackageSchema, {packageName, packageId: {id: BASE_PACKAGE_ID}});
    table.package.push(pkg);
  }
  let type = pkg.type.find((t) => t.name === XML_TYPE_NAME);
  if (!type) {
    const highestTypeId = maxOf(
      pkg.type.map((t) => t.typeId?.id ?? 0),
      0,
    );
    if (highestTypeId >= MAX_TYPE_ID) {
      throw new InvalidBundleError('No free type id left in the resource table');
    }
    type = create(TypeSchema, {name: XML_TYPE_NAME, typeId: {id: highestTypeId + 1}});
    pkg.type.push(type);
  }
  const highestEntryId = maxOf(
    type.entry.map((e) => e.entryId?.id ?? 0),
    -1,
  );
  if (highestEntryId >= MAX_ENTRY_ID) {
    throw new InvalidBundleError('No free entry id left in the resource table');
  }
  const entryId = highestEntryId + 1;
  const fileName = resourcePath.slice(resourcePath.lastIndexOf('/') + 1);
  type.entry.push(createEntry(fileName.split('.')[0], entryId, resourcePath));
  const packageId = pkg.packageId?.id ?? BASE_PACKAGE_ID;
  const typeId = type.typeId?.id ?? 0;
  return ((packageId << 24) | (typeId << 16) | entryId) >>> 0;
}

function createEntry(name: string, entryId: number, resourcePath: string): Entry {
  return create(EntrySchema, {
    name,
    entryId: {id: entryId},
    configValue: [
      {
        value: {
          value: {
            case: 'item',
            value: {value: {case: 'file', value: {path: resourcePath, type: FileReference_Type.PROTO_XML}}},
          },
        },
      },
    ],
  });
}
