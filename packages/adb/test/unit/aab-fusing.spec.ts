import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {create} from '@bufbuild/protobuf';

import {hashMapOrder, multimapKeyOrder} from '../../lib/aab/java-order.js';
import {getMergerConfig, mergeManifests} from '../../lib/aab/manifest-merger.js';
import {type BundleModule, parseModule, selectModulesToFuse} from '../../lib/aab/module.js';
import {type XmlElement, type XmlNode, ResourceTableSchema, XmlNodeSchema} from '../../lib/aab/proto/Resources_pb.js';
import {mergeResourceTables} from '../../lib/aab/resource-merger.js';
import {
  ANDROID_NS,
  DIST_NS,
  childElements,
  findChild,
  getAndroidName,
  getAndroidNameAttribute,
  rootElement,
} from '../../lib/aab/xml-util.js';

const NAME_ID = 0x01010003;

const el = (name: string, attrs: Record<string, string> = {}, children: XmlNode[] = [], line = 0): XmlNode =>
  create(XmlNodeSchema, {
    source: line ? {lineNumber: line} : undefined,
    node: {
      case: 'element',
      value: {
        name,
        attribute: Object.entries(attrs).map(([n, value]) =>
          n === 'name' ? {namespaceUri: ANDROID_NS, name: n, value, resourceId: NAME_ID} : {name: n, value},
        ),
        child: children,
      },
    },
  });

const manifest = (...appChildren: XmlNode[]): XmlNode => el('manifest', {}, [el('application', {}, appChildren)]);
const appOf = (m: XmlNode): XmlElement => findChild(rootElement(m) as XmlElement, 'application') as XmlElement;
const names = (m: XmlNode) => childElements(appOf(m)).map((e) => `${e.name}:${getAndroidNameAttribute(e)?.value}`);
const filters = (e: XmlElement) =>
  childElements(e, 'intent-filter').map((f) => childElements(f, 'action')[0].attribute[0].value);

const intentFilter = (action: string, line = 0) =>
  el('intent-filter', {}, [el('action', {name: action}, [], line)], line);

describe('aab modules fusing', function () {
  describe('getMergerConfig', function () {
    it('picks the mode by the bundletool version of the bundle', function () {
      assert.equal(getMergerConfig('0.13.3'), undefined);
      assert.equal(getMergerConfig('')?.mode, undefined);
      assert.equal(getMergerConfig('0.13.4')?.mode, 'replace');
      assert.deepEqual([...(getMergerConfig('1.7.9')?.elementsToMerge ?? [])], ['activity']);
      assert.equal(getMergerConfig('1.8.0')?.mode, 'merge-children');
      assert.ok(getMergerConfig('1.18.3')?.elementsToMerge.has('service'));
    });
  });

  describe('mergeManifests', function () {
    const replace = getMergerConfig('1.0.0');
    const mergeChildren = getMergerConfig('1.18.3');

    it('takes the compiled string of android:name, the raw one is a fallback', function () {
      const compiled = (name: string) =>
        create(XmlNodeSchema, {
          node: {
            case: 'element',
            value: {
              name: 'activity',
              attribute: [
                {
                  namespaceUri: ANDROID_NS,
                  name: 'name',
                  value: '',
                  resourceId: NAME_ID,
                  compiledItem: {value: {case: 'str', value: {value: name}}},
                },
              ],
            },
          },
        });
      const base = manifest(el('activity', {name: 'Base'}));
      const result = mergeManifests(
        base,
        [{name: 'f', manifest: manifest(compiled('First'), compiled('Second'), el('activity', {name: 'Third'}))}],
        mergeChildren,
      );
      assert.deepEqual(childElements(appOf(result)).map(getAndroidName), ['Base', 'First', 'Second', 'Third']);
    });

    it('returns the base manifest if there is nothing to merge', function () {
      const base = manifest(el('activity', {name: 'A'}));
      assert.equal(mergeManifests(base, [], mergeChildren), base);
      assert.equal(mergeManifests(base, [{name: 'f', manifest: manifest(el('uses-permission'))}], mergeChildren), base);
      assert.equal(
        mergeManifests(base, [{name: 'f', manifest: manifest(el('activity', {name: 'B'}))}], undefined),
        base,
      );
    });

    it('adds the elements of the features and replaces the same ones', function () {
      const base = manifest(el('activity', {name: 'A'}, [intentFilter('base')]), el('service', {name: 'S'}));
      const feature = manifest(el('activity', {name: 'A'}, [intentFilter('feature')]), el('activity', {name: 'B'}));
      const result = mergeManifests(base, [{name: 'f', manifest: feature}], replace);
      // The service is not merged in this mode, but it is kept
      assert.deepEqual(names(result), ['activity:A', 'service:S', 'activity:B']);
      assert.deepEqual(filters(childElements(appOf(result), 'activity')[0]), ['feature']);
    });

    it('merges the intent filters and the meta-data of the same elements', function () {
      const meta = (n: string, v: string) => el('meta-data', {name: n, value: v});
      const base = manifest(el('service', {name: 'S'}, [intentFilter('one', 5), meta('a', '1')]));
      const feature = manifest(
        el('service', {name: 'S'}, [intentFilter('one', 9), intentFilter('two'), meta('a', '1'), meta('b', '2')]),
      );
      const result = mergeManifests(base, [{name: 'f', manifest: feature}], mergeChildren);
      const [service] = childElements(appOf(result), 'service');
      // Equal filters that differ in the source lines are only taken once
      assert.deepEqual(filters(service), ['one', 'two']);
      assert.deepEqual(
        childElements(service, 'meta-data').map((e) => e.attribute[1].value),
        ['1', '2'],
      );
    });

    it('fails on the meta-data with the same name but different values', function () {
      const meta = (v: string) => el('meta-data', {name: 'a', value: v});
      const base = manifest(el('service', {name: 'S'}, [meta('1')]));
      const feature = manifest(el('service', {name: 'S'}, [meta('2')]));
      assert.throws(() => mergeManifests(base, [{name: 'f', manifest: feature}], mergeChildren), /Multiple meta-data/);
    });

    it('does not touch the gms core version meta-data of the features', function () {
      const gms = el('meta-data', {name: 'com.google.android.gms.version', value: '1'});
      const result = mergeManifests(
        manifest(el('activity', {name: 'A'})),
        [{name: 'f', manifest: manifest(gms)}],
        mergeChildren,
      );
      assert.deepEqual(names(result), ['activity:A']);
    });

    it('takes the features in the order of their names', function () {
      const base = manifest(el('activity', {name: 'A'}));
      const f = (name: string) => ({name, manifest: manifest(el('activity', {name: `from-${name}`}))});
      const result = mergeManifests(base, [f('z'), f('b')], mergeChildren);
      assert.deepEqual(names(result), ['activity:A', 'activity:from-b', 'activity:from-z']);
    });
  });

  describe('mergeResourceTables', function () {
    const table = (entries: {id: number; name: string; locale?: string}[], pkgId = 0x7f) =>
      create(ResourceTableSchema, {
        package: [
          {
            packageId: {id: pkgId},
            packageName: 'com.example',
            type: [
              {
                typeId: {id: 1},
                name: 'string',
                entry: entries.map(({id, name, locale}) => ({
                  entryId: {id},
                  name,
                  configValue: [{config: {locale: locale ?? ''}}],
                })),
              },
            ],
          },
        ],
      });

    it('merges the entries and the config values by ids and sorts them', function () {
      const merged = mergeResourceTables(
        table([
          {id: 2, name: 'b'},
          {id: 0, name: 'a', locale: 'de'},
        ]),
        table([
          {id: 1, name: 'x'},
          {id: 0, name: 'a', locale: 'fr'},
          {id: 2, name: 'b'},
        ]),
      );
      const entries = merged.package[0].type[0].entry;
      assert.deepEqual(
        entries.map((e) => [e.entryId?.id, e.name, e.configValue.map((c) => c.config?.locale)]),
        [
          [0, 'a', ['de', 'fr']],
          [1, 'x', ['']],
          [2, 'b', ['']],
        ],
      );
    });

    it('fails if the same id has different names', function () {
      assert.throws(
        () => mergeResourceTables(table([{id: 0, name: 'a'}]), table([{id: 0, name: 'b'}])),
        /Expected same values of field 'name'/,
      );
    });

    it('keeps the packages with different ids side by side', function () {
      const merged = mergeResourceTables(table([{id: 0, name: 'a'}], 0x7f), table([{id: 0, name: 'a'}], 0x80));
      assert.deepEqual(
        merged.package.map((p) => p.packageId?.id),
        [0x7f, 0x80],
      );
    });

    it('does not change the arguments', function () {
      const t1 = table([{id: 0, name: 'a'}]);
      const t2 = table([{id: 1, name: 'b'}]);
      mergeResourceTables(t1, t2);
      assert.equal(t1.package[0].type[0].entry.length, 1);
      assert.equal(t2.package[0].type[0].entry.length, 1);
    });
  });

  describe('parseModule', function () {
    const bool = (name: string, value: boolean, raw = String(value)) => ({
      namespaceUri: DIST_NS,
      name,
      value: raw,
      compiledItem: {
        value: {case: 'prim' as const, value: {oneofValue: {case: 'booleanValue' as const, value}}},
      },
    });
    const featureManifest = (include: Record<string, unknown>) =>
      create(XmlNodeSchema, {
        node: {
          case: 'element',
          value: {
            name: 'manifest',
            child: [
              {
                node: {
                  case: 'element',
                  value: {
                    name: 'module',
                    namespaceUri: DIST_NS,
                    child: [
                      {
                        node: {
                          case: 'element',
                          value: {name: 'fusing', namespaceUri: DIST_NS, attribute: [include as never]},
                        },
                      },
                    ],
                  },
                },
              },
            ],
          },
        },
      });

    it('reads the compiled boolean of the fusing attribute, not the raw string', function () {
      assert.equal(parseModule('f', 'f', featureManifest(bool('include', true, ''))).includedInFusing, true);
      assert.equal(parseModule('f', 'f', featureManifest(bool('include', false, 'true'))).includedInFusing, false);
    });

    it('rejects the fusing attribute that is not a boolean', function () {
      const attr = {namespaceUri: DIST_NS, name: 'include', value: 'true'};
      assert.throws(() => parseModule('f', 'f', featureManifest(attr)), /expected to be a boolean/);
    });
  });

  describe('selectModulesToFuse', function () {
    const module = (name: string, opts: Partial<BundleModule> = {}): BundleModule => ({
      name,
      dir: name,
      manifest: create(XmlNodeSchema),
      isAssetModule: false,
      isAlwaysInitialInstall: true,
      includedInFusing: name === 'base',
      ...opts,
    });

    it('takes the base, the fused features and the unconditionally installed asset packs', function () {
      const all = [
        module('on-demand-asset', {isAssetModule: true, isAlwaysInitialInstall: false, includedInFusing: true}),
        module('asset', {isAssetModule: true, includedInFusing: true}),
        module('not-fused'),
        module('feature', {includedInFusing: true}),
        module('base'),
      ];
      assert.deepEqual(
        selectModulesToFuse(all).map((m) => m.name),
        ['feature', 'base', 'asset'],
      );
    });
  });

  describe('Java hash order', function () {
    it('is a stable permutation', function () {
      const input = ['base', 'assets', 'initialInstall', 'java', 'feature_a', 'feature_b'];
      for (const order of [hashMapOrder, multimapKeyOrder]) {
        const result = order(input);
        assert.deepEqual([...result].sort(), [...input].sort());
        assert.deepEqual(order(input), result);
      }
    });

    it('follows the bucket order of the Java hash maps', function () {
      // The buckets were calculated with the JVM: AutoValue hash `1000003 ^ name.hashCode()` spread as HashMap does
      const names = ['base', 'assets', 'initialInstall', 'java', 'runtime', 'feature_a'];
      assert.deepEqual(hashMapOrder(names), ['base', 'runtime', 'feature_a', 'initialInstall', 'assets', 'java']);
      assert.deepEqual(multimapKeyOrder(names), ['runtime', 'initialInstall', 'base', 'feature_a', 'assets', 'java']);
    });
  });
});
