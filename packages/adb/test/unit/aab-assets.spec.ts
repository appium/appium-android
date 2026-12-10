import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {create} from '@bufbuild/protobuf';

import {stripAssetSuffixes} from '../../lib/aab/assets.js';
import {BundleConfigSchema, SplitDimension_Value as Dimension} from '../../lib/apks/proto/config_pb.js';
import {AssetsSchema} from '../../lib/apks/proto/files_pb.js';

const config = (...dimensions: [Dimension, boolean, string][]) =>
  create(BundleConfigSchema, {
    optimizations: {
      splitsConfig: {
        splitDimension: dimensions.map(([value, enabled, defaultSuffix]) => ({
          value,
          suffixStripping: {enabled, defaultSuffix},
        })),
      },
    },
  });

const result = (paths: string[], directories: object[], cfg: ReturnType<typeof config>) =>
  stripAssetSuffixes(paths, create(AssetsSchema, {directory: directories as never}), cfg).map((e) => [e.from, e.to]);

describe('stripAssetSuffixes', function () {
  const textures = [
    {path: 'assets/t#tcf_astc', targeting: {textureCompressionFormat: {value: [{alias: 9}]}}},
    {path: 'assets/t#tcf_etc2', targeting: {textureCompressionFormat: {value: [{alias: 10}]}}},
  ];
  const texturePaths = ['assets/t#tcf_astc/a.bin', 'assets/t#tcf_etc2/a.bin', 'assets/plain.bin'];

  it('keeps everything if no dimension is configured', function () {
    assert.deepEqual(
      result(texturePaths, textures, create(BundleConfigSchema)),
      texturePaths.map((p) => [p, p]),
    );
  });

  it('keeps the default value and strips its suffix', function () {
    assert.deepEqual(result(texturePaths, textures, config([Dimension.TEXTURE_COMPRESSION_FORMAT, true, 'astc'])), [
      ['assets/t#tcf_astc/a.bin', 'assets/t/a.bin'],
      ['assets/plain.bin', 'assets/plain.bin'],
    ]);
  });

  it('keeps the suffix if the stripping is disabled', function () {
    assert.deepEqual(result(texturePaths, textures, config([Dimension.TEXTURE_COMPRESSION_FORMAT, false, 'etc2'])), [
      ['assets/t#tcf_etc2/a.bin', 'assets/t#tcf_etc2/a.bin'],
      ['assets/plain.bin', 'assets/plain.bin'],
    ]);
  });

  it('drops all the targeted variants if there is no default value', function () {
    assert.deepEqual(result(texturePaths, textures, config([Dimension.TEXTURE_COMPRESSION_FORMAT, true, ''])), [
      ['assets/plain.bin', 'assets/plain.bin'],
    ]);
  });

  it('strips the device tier, the default one is 0', function () {
    const tiers = [
      {path: 'assets/l#tier_0', targeting: {deviceTier: {value: [{value: 0}]}}},
      {path: 'assets/l#tier_2', targeting: {deviceTier: {value: [{value: 2}]}}},
    ];
    assert.deepEqual(
      result(['assets/l#tier_0/x', 'assets/l#tier_2/x'], tiers, config([Dimension.DEVICE_TIER, true, ''])),
      [['assets/l#tier_0/x', 'assets/l/x']],
    );
  });

  it('strips the device group and the country set, the empty value is the default', function () {
    const dirs = [
      {path: 'assets/g#group_a', targeting: {deviceGroup: {value: ['a']}}},
      {path: 'assets/g', targeting: {deviceGroup: {}}},
      {path: 'assets/c#countries_latam', targeting: {countrySet: {value: ['latam']}}},
      {path: 'assets/c', targeting: {countrySet: {}}},
    ];
    const paths = ['assets/g#group_a/x', 'assets/g/x', 'assets/c#countries_latam/x', 'assets/c/x'];
    assert.deepEqual(
      result(paths, dirs, config([Dimension.DEVICE_GROUP, true, 'a'], [Dimension.COUNTRY_SET, false, ''])),
      [
        ['assets/g#group_a/x', 'assets/g/x'],
        ['assets/c/x', 'assets/c/x'],
      ],
    );
  });

  it('removes only the stripped dimension from the nested suffixes', function () {
    const dirs = [
      {
        path: 'assets/t#tcf_astc#tier_1',
        targeting: {textureCompressionFormat: {value: [{alias: 9}]}, deviceTier: {value: [{value: 1}]}},
      },
    ];
    assert.deepEqual(
      result(['assets/t#tcf_astc#tier_1/x'], dirs, config([Dimension.TEXTURE_COMPRESSION_FORMAT, true, 'astc'])),
      [['assets/t#tcf_astc#tier_1/x', 'assets/t#tier_1/x']],
    );
  });
});
