import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {create, fromBinary, toBinary} from '@bufbuild/protobuf';

import {
  addMetaDataResourceId,
  addMetaDataValue,
  buildSplitsXml,
  getAllLanguages,
  injectXmlFileResource,
  localeToLanguage,
} from '../../lib/aab/proto-edit.js';
import {
  FileReference_Type,
  ResourceTableSchema,
  TypeSchema,
  XmlNodeSchema,
  type XmlElement,
  type XmlNode,
} from '../../lib/aab/proto/Resources_pb.js';

const manifest = (withApplication = true): XmlNode =>
  create(XmlNodeSchema, {
    node: {
      case: 'element',
      value: {
        name: 'manifest',
        attribute: [{name: 'package', value: 'com.example'}],
        child: withApplication ? [{node: {case: 'element', value: {name: 'application'}}}] : [],
      },
    },
  });

const root = (node: XmlNode): XmlElement => (node.node.case === 'element' ? node.node.value : ({} as XmlElement));
const childElements = (el: XmlElement) => el.child.flatMap((c) => (c.node.case === 'element' ? [c.node.value] : []));

describe('aab proto edits', function () {
  describe('localeToLanguage', function () {
    it('keeps the language only', function () {
      assert.equal(localeToLanguage('en-US'), 'en');
      assert.equal(localeToLanguage('zh-Hans-CN'), 'zh');
      assert.equal(localeToLanguage('es-419'), 'es');
      assert.equal(localeToLanguage('fil'), 'fil');
    });

    it('maps to the legacy Java language codes', function () {
      assert.equal(localeToLanguage('he'), 'iw');
      assert.equal(localeToLanguage('id-ID'), 'in');
      assert.equal(localeToLanguage('yi'), 'ji');
    });

    it('returns nothing for the default locale', function () {
      assert.equal(localeToLanguage(''), '');
      assert.equal(localeToLanguage('und'), '');
    });
  });

  describe('meta-data', function () {
    it('appends the value and the resource entries to <application> in order', function () {
      const node = manifest();
      addMetaDataValue(node, 'a.b', 'base');
      addMetaDataResourceId(node, 'c.d', 0x7f120013);
      const [value, resource] = childElements(childElements(root(node))[0]);
      assert.equal(value.name, 'meta-data');
      assert.deepEqual(
        value.attribute.map((a) => [a.name, a.value, a.resourceId]),
        [
          ['name', 'a.b', 0x01010003],
          ['value', 'base', 0x01010024],
        ],
      );
      const ref = resource.attribute[1];
      assert.equal(ref.name, 'resource');
      assert.equal(ref.resourceId, 0x01010025);
      assert.equal(ref.compiledItem?.value.case, 'ref');
      assert.equal(ref.compiledItem?.value.value?.id, 0x7f120013);
    });

    it('creates <application> if it is missing', function () {
      const node = manifest(false);
      addMetaDataValue(node, 'a', 'b');
      const [application] = childElements(root(node));
      assert.equal(application.name, 'application');
      assert.equal(childElements(application).length, 1);
    });
  });

  describe('splits xml', function () {
    it('lists sorted languages of the base module', function () {
      const xml = root(buildSplitsXml(['fr', 'de', 'en']));
      assert.equal(xml.name, 'splits');
      const [module] = childElements(xml);
      assert.equal(module.attribute[0].name, 'name');
      assert.equal(module.attribute[0].value, '');
      const [language] = childElements(module);
      assert.deepEqual(
        childElements(language).map((e) => e.attribute.map((a) => a.value)),
        [
          ['de', ''],
          ['en', ''],
          ['fr', ''],
        ],
      );
    });
  });

  it('has no module in the splits xml without languages', function () {
    assert.equal(childElements(root(buildSplitsXml([]))).length, 0);
  });

  describe('resource table', function () {
    const table = () =>
      create(ResourceTableSchema, {
        package: [
          {
            packageId: {id: 0x7f},
            packageName: 'com.example',
            type: [
              {
                typeId: {id: 1},
                name: 'string',
                entry: [
                  {
                    entryId: {id: 0},
                    name: 'hello',
                    configValue: [{config: {locale: 'en-US'}}, {config: {locale: 'de'}}, {config: {}}],
                  },
                  {entryId: {id: 1}, name: 'bye', configValue: [{config: {locale: 'he'}}]},
                ],
              },
              {typeId: {id: 4}, name: 'layout', entry: []},
            ],
          },
        ],
      });

    it('collects the languages of all the config values', function () {
      assert.deepEqual([...getAllLanguages(table())].sort(), ['de', 'en', 'iw']);
    });

    it('creates the xml type with the next free type id', function () {
      const t = table();
      const id = injectXmlFileResource(t, 'com.example', 'res/xml/splits0.xml');
      assert.equal(id, 0x7f050000);
      const type = t.package[0].type.find((x) => x.name === 'xml');
      assert.equal(type?.typeId?.id, 5);
      const entry = type?.entry[0];
      assert.equal(entry?.name, 'splits0');
      const file = entry?.configValue[0].value?.value;
      assert.equal(file?.case, 'item');
      assert.equal(file?.value.value.case === 'file' && file.value.value.value.path, 'res/xml/splits0.xml');
      assert.equal(file?.value.value.case === 'file' && file.value.value.value.type, FileReference_Type.PROTO_XML);
    });

    it('appends to the existing xml type with the next free entry id', function () {
      const t = table();
      t.package[0].type.push(
        create(TypeSchema, {typeId: {id: 2}, name: 'xml', entry: [{entryId: {id: 18}, name: 'x'}]}),
      );
      const id = injectXmlFileResource(t, 'com.example', 'res/xml/splits1.xml');
      assert.equal(id, 0x7f020013);
    });

    it('creates the package if the table is empty', function () {
      const t = create(ResourceTableSchema);
      const id = injectXmlFileResource(t, 'com.example', 'res/xml/splits0.xml');
      assert.equal(id, 0x7f010000);
      assert.equal(t.package[0].packageName, 'com.example');
    });

    it('survives a serialization round trip', function () {
      const t = table();
      injectXmlFileResource(t, 'com.example', 'res/xml/splits0.xml');
      const back = fromBinary(ResourceTableSchema, toBinary(ResourceTableSchema, t));
      assert.equal(back.package[0].type.length, 3);
    });
  });
});
