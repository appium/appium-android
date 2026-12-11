// Port of bundletool 1.18.3 `ResourceTableMerger`: the tables of the fused modules are merged
// by package, type and entry ids. Everything but the repeated fields has to be equal.
import {clone, create, equals, type DescMessage, type MessageShape} from '@bufbuild/protobuf';

import {InvalidBundleError} from './errors.js';
import {RESOURCE_SOURCE_TYPE, stripSourceReferences} from './proto-util.js';
import {
  type ConfigValue,
  ConfigValueSchema,
  EntrySchema,
  type Entry,
  OverlayableItemSchema,
  type Overlayable,
  type Package,
  PackageSchema,
  StringPoolSchema,
  type ResourceTable,
  ResourceTableSchema,
  type Type,
  TypeSchema,
  VisibilitySchema,
  AllowNewSchema,
  type EntryId,
  EntryIdSchema,
  PackageIdSchema,
  TypeIdSchema,
} from './proto/Resources_pb.js';

/** Messages are compared like protobuf-java does: an unset message equals the default instance. */
function sameMessage<D extends DescMessage>(schema: D, a?: MessageShape<D>, b?: MessageShape<D>): boolean {
  return equals(schema, a ?? create(schema), b ?? create(schema));
}

function failNotEqual(fieldName: string, a: unknown, b: unknown): never {
  const show = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x));
  throw new InvalidBundleError(`Expected same values of field '${fieldName}', found [${show(a)}] and [${show(b)}]`);
}

function assertSame<T>(fieldName: string, a: T, b: T): void {
  if (a !== b) {
    failNotEqual(fieldName, a, b);
  }
}

function assertSameMessage<D extends DescMessage>(
  fieldName: string,
  schema: D,
  a?: MessageShape<D>,
  b?: MessageShape<D>,
): void {
  if (!sameMessage(schema, a, b)) {
    failNotEqual(fieldName, a, b);
  }
}

/**
 * Merges two repeated fields: the values with the same id are merged, the others are copied.
 * The result is ordered by id.
 */
function mergeRepeated<V, I extends number | string>(
  values1: readonly V[],
  values2: readonly V[],
  idOf: (v: V) => I,
  merge: (a: V, b: V) => V,
): V[] {
  const byId1 = new Map(values1.map((v) => [idOf(v), v]));
  const byId2 = new Map(values2.map((v) => [idOf(v), v]));
  const ids = [...new Set([...byId1.keys(), ...byId2.keys()])].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return ids.map((id) => {
    const v1 = byId1.get(id);
    const v2 = byId2.get(id);
    return v1 !== undefined && v2 !== undefined ? merge(v1, v2) : (v1 ?? (v2 as V));
  });
}

function mergeConfigValues(values1: readonly ConfigValue[], values2: readonly ConfigValue[]): ConfigValue[] {
  return [...values1, ...values2.filter((v2) => !values1.some((v1) => equals(ConfigValueSchema, v1, v2)))];
}

function mergeEntries(entry1: Entry, entry2: Entry): Entry {
  assertSameMessage('entry_id', EntryIdSchema, entry1.entryId, entry2.entryId);
  assertSame('name', entry1.name, entry2.name);
  assertSameMessage('visibility', VisibilitySchema, entry1.visibility, entry2.visibility);
  assertSameMessage('allow_new', AllowNewSchema, entry1.allowNew, entry2.allowNew);
  assertSameMessage('overlayable_item', OverlayableItemSchema, entry1.overlayableItem, entry2.overlayableItem);
  const merged = clone(EntrySchema, entry1);
  merged.configValue = mergeConfigValues(entry1.configValue, entry2.configValue);
  return merged;
}

function mergeTypes(type1: Type, type2: Type): Type {
  assertSameMessage('type_id', TypeIdSchema, type1.typeId, type2.typeId);
  assertSame('name', type1.name, type2.name);
  const merged = clone(TypeSchema, type1);
  merged.entry = mergeRepeated(
    type1.entry,
    type2.entry,
    (e: Entry) => (e.entryId as EntryId | undefined)?.id ?? 0,
    mergeEntries,
  );
  return merged;
}

function mergePackages(pkg1: Package, pkg2: Package): Package {
  assertSameMessage('package_id', PackageIdSchema, pkg1.packageId, pkg2.packageId);
  assertSame('package_name', pkg1.packageName, pkg2.packageName);
  const merged = clone(PackageSchema, pkg1);
  merged.type = mergeRepeated(pkg1.type, pkg2.type, (t: Type) => t.typeId?.id ?? 0, mergeTypes);
  return merged;
}

function mergeOverlayables(a: Overlayable, b: Overlayable): Overlayable {
  assertSame('name', a.name, b.name);
  assertSame('actor', a.actor, b.actor);
  return a;
}

/** The overlayables are referenced by their index in the list, which changes when the lists are merged. */
function reIndexOverlayables(table: ResourceTable, newIndexByName: ReadonlyMap<string, number>): ResourceTable {
  const oldToNew = new Map(table.overlayable.map((o, i) => [i, newIndexByName.get(o.name) as number]));
  const result = clone(ResourceTableSchema, table);
  for (const pkg of result.package) {
    for (const type of pkg.type) {
      for (const entry of type.entry) {
        if (entry.overlayableItem) {
          entry.overlayableItem.overlayableIdx = oldToNew.get(entry.overlayableItem.overlayableIdx) as number;
        }
      }
    }
  }
  return result;
}

/**
 * Merges two resource tables. The first one wins in everything that is not merged
 * (for instance the source pool).
 *
 * @throws {InvalidBundleError} If the tables conflict
 */
export function mergeResourceTables(table1: ResourceTable, table2: ResourceTable): ResourceTable {
  if (!sameMessage(StringPoolSchema, table1.sourcePool, table2.sourcePool)) {
    // The source pool cannot be merged, so the sources of the second table become invalid
    table2 = clone(ResourceTableSchema, table2);
    stripSourceReferences(ResourceTableSchema, table2, RESOURCE_SOURCE_TYPE);
  }

  const overlayables = mergeRepeated(
    table1.overlayable,
    table2.overlayable,
    (o: Overlayable) => o.name,
    mergeOverlayables,
  );
  if (overlayables.length) {
    const indexByName = new Map(overlayables.map((o, i) => [o.name, i]));
    table1 = reIndexOverlayables(table1, indexByName);
    table2 = reIndexOverlayables(table2, indexByName);
  }

  const merged = clone(ResourceTableSchema, table1);
  merged.overlayable = overlayables;
  merged.package = mergeRepeated(table1.package, table2.package, (p: Package) => p.packageId?.id ?? 0, mergePackages);
  return merged;
}
