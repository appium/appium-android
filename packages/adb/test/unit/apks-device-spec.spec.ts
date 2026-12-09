import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {create} from '@bufbuild/protobuf';

import {
  type Prober,
  parseAmAbis,
  parseAmLocales,
  parseConfigLocales,
  parseFeatures,
  parseGetprop,
  parseGlExtensions,
  probeDeviceSpec,
} from '../../lib/apks/device-spec.js';
import {BuildApksResultSchema, DeliveryType} from '../../lib/apks/proto/commands_pb.js';
import {selectApks} from '../../lib/apks/select.js';

const AM_GET_CONFIG = [
  'abi: arm64-v8a,armeabi-v7a,armeabi',
  'config: mcc310-mnc260-en-rUS-ldltr-sw411dp-w411dp-h866dp-normal-long-notround-lowdr-nowidecg-port-notnight-420dpi-finger-keysexposed-nokeys-navhidden-nonav-v34',
  'layoutDir: 0',
].join('\n');

describe('device spec parsers', function () {
  describe('parseConfigLocales', function () {
    it('parses a language with a region', function () {
      assert.deepEqual(parseConfigLocales('en-rUS-ldltr-sw411dp-v34'), ['en-US']);
    });
    it('skips mcc and mnc qualifiers', function () {
      assert.deepEqual(parseAmLocales(AM_GET_CONFIG.split('\n')), ['en-US']);
    });
    it('parses a language without a region', function () {
      assert.deepEqual(parseConfigLocales('fr-ldltr-sw411dp-v34'), ['fr']);
    });
    it('parses comma separated locale lists', function () {
      assert.deepEqual(parseConfigLocales('de-rDE,en-rUS-ldltr-v34'), ['de-DE', 'en-US']);
    });
    it('parses BCP-47 locales', function () {
      assert.deepEqual(parseConfigLocales('b+sr+Latn+RS-ldltr-v34'), ['sr-RS']);
      assert.deepEqual(parseConfigLocales('b+en-ldltr-v34'), ['en']);
    });
    it('does not treat the "car" ui mode as a language', function () {
      assert.deepEqual(parseConfigLocales('car-v34'), []);
    });
    it('returns nothing if there is no locale', function () {
      assert.deepEqual(parseConfigLocales('ldltr-sw411dp-v34'), []);
      assert.deepEqual(parseConfigLocales(''), []);
    });
  });

  describe('parseAmAbis', function () {
    it('keeps the order and drops unknown ABIs', function () {
      assert.deepEqual(parseAmAbis(['abi: x86_64, x86, foo-abi']), ['x86_64', 'x86']);
    });
    it('returns an empty list without the abi line', function () {
      assert.deepEqual(parseAmAbis(['config: en']), []);
    });
  });

  describe('parseFeatures', function () {
    it('strips the prefix and ignores warnings and blanks', function () {
      assert.deepEqual(
        parseFeatures(['WARNING: linker', 'feature:android.hardware.camera', '', 'feature:reqGlEsVersion=0x30002']),
        ['android.hardware.camera', 'reqGlEsVersion=0x30002'],
      );
    });
    it('throws on unexpected lines', function () {
      assert.throws(() => parseFeatures(['oops']), /Unexpected output/);
    });
  });

  describe('parseGlExtensions', function () {
    it('takes the line after the GLES header', function () {
      const out = [
        'Build configuration: [sf]',
        'SurfaceFlinger global state:',
        'EGL implementation : 1.4',
        'GLES: Google (NVIDIA), Android Emulator OpenGL ES Translator, OpenGL ES 3.0',
        '  GL_OES_EGL_image GL_EXT_texture_compression_s3tc GL_KHR_texture_compression_astc_ldr ',
        'next line',
      ];
      assert.deepEqual(parseGlExtensions(out), [
        'GL_OES_EGL_image',
        'GL_EXT_texture_compression_s3tc',
        'GL_KHR_texture_compression_astc_ldr',
      ]);
    });
    it('returns an empty list if the header is missing', function () {
      assert.deepEqual(parseGlExtensions(['nothing here']), []);
    });
  });

  describe('parseGetprop', function () {
    it('parses key/value pairs', function () {
      const props = parseGetprop('[ro.product.brand]: [google]\n[empty.prop]: []\ngarbage\n');
      assert.equal(props.get('ro.product.brand'), 'google');
      assert.equal(props.get('empty.prop'), '');
      assert.equal(props.size, 2);
    });
  });
});

function fakeDevice(shells: Record<string, string>, apiLevel = 34, curDeviceId = 'emulator-5554'): Prober {
  return {
    curDeviceId,
    getApiLevel: async () => apiLevel,
    shell: async (cmd: string[]) => {
      const key = cmd.join(' ');
      if (!(key in shells)) {
        throw new Error(`Unexpected shell command: ${key}`);
      }
      return shells[key];
    },
  };
}

describe('probeDeviceSpec', function () {
  const GETPROP = [
    '[ro.build.version.sdk]: [34]',
    '[ro.build.version.codename]: [REL]',
    '[ro.sf.lcd_density]: [420]',
    '[ro.product.brand]: [google]',
    '[ro.product.device]: [emu64a]',
    '[ro.soc.manufacturer]: [Google]',
  ].join('\n');
  const shells = {
    getprop: GETPROP,
    'am get-config': AM_GET_CONFIG,
    'pm list features': 'feature:android.hardware.camera\nfeature:reqGlEsVersion=0x30002\n',
    'dumpsys SurfaceFlinger': 'SurfaceFlinger global state:\nGLES: x\n GL_EXT_texture_compression_s3tc\n',
    'service list': '1\tsdk_sandbox: [android.app.sdksandbox.ISdkSandboxManager]\n',
    'cat /proc/meminfo': 'MemTotal:        2036220 kB\nMemFree: 1 kB\n',
  };

  it('builds a spec from the shell outputs', async function () {
    const spec = await probeDeviceSpec(fakeDevice(shells));
    assert.equal(spec.sdkVersion, 34);
    assert.deepEqual(spec.supportedAbis, ['arm64-v8a', 'armeabi-v7a', 'armeabi']);
    assert.deepEqual(spec.supportedLocales, ['en-US']);
    assert.equal(spec.screenDensity, 420);
    assert.deepEqual(spec.deviceFeatures, ['android.hardware.camera', 'reqGlEsVersion=0x30002']);
    assert.deepEqual(spec.glExtensions, ['GL_EXT_texture_compression_s3tc']);
    assert.equal(spec.sdkRuntime?.supported, true);
    assert.equal(spec.ramBytes, 2036220n * 1024n);
    assert.equal(spec.buildBrand, 'google');
    assert.equal(spec.buildDevice, 'emu64a');
    assert.equal(spec.socManufacturer, 'Google');
    assert.equal(spec.codename, '');
  });

  it('falls back to wm density, locale and ABI properties', async function () {
    const spec = await probeDeviceSpec(
      fakeDevice(
        {
          ...shells,
          getprop:
            '[ro.build.version.sdk]: [30]\n[persist.sys.locale]: [de-DE]\n[ro.product.cpu.abilist]: [x86_64,x86]',
          'am get-config': 'config: ',
          'wm density': 'Physical density: 440\nOverride density: 300',
        },
        30,
      ),
    );
    assert.equal(spec.screenDensity, 440);
    assert.deepEqual(spec.supportedLocales, ['de-DE']);
    assert.deepEqual(spec.supportedAbis, ['x86_64', 'x86']);
    assert.equal(spec.sdkRuntime?.supported, false);
  });

  it('falls back to ro.product.locale and then to en-US', async function () {
    const withProps = (props: string) => fakeDevice({...shells, getprop: props, 'am get-config': 'abi: x86\nconfig: '});
    const base = '[ro.build.version.sdk]: [34]\n[ro.sf.lcd_density]: [240]';
    assert.deepEqual((await probeDeviceSpec(withProps(`${base}\n[ro.product.locale]: [fr-CA]`))).supportedLocales, [
      'fr-CA',
    ]);
    assert.deepEqual((await probeDeviceSpec(withProps(base))).supportedLocales, ['en-US']);
  });

  it('reports pre-release codenames', async function () {
    const spec = await probeDeviceSpec(
      fakeDevice({...shells, getprop: `${GETPROP}\n[ro.build.version.codename]: [VanillaIceCream]`}),
    );
    assert.equal(spec.codename, 'VanillaIceCream');
  });

  describe('preview builds', function () {
    const preview = (codename: string, sdk = 34) =>
      fakeDevice(
        {
          ...shells,
          getprop: `${GETPROP.replace('[ro.build.version.sdk]: [34]', `[ro.build.version.sdk]: [${sdk}]`)}\n[ro.build.version.codename]: [${codename}]`,
        },
        // what `getApiLevel()` returns for a multi-letter codename: the raw SDK
        sdk,
      );

    it('reports the feature level for a multi-letter codename', async function () {
      const spec = await probeDeviceSpec(preview('VanillaIceCream'));
      assert.equal(spec.sdkVersion, 35);
      assert.equal(spec.codename, 'VanillaIceCream');
    });

    it('reports the feature level for a single-letter codename', async function () {
      assert.equal((await probeDeviceSpec(preview('V'))).sdkVersion, 35);
    });

    it('does not bump the level for a release build', async function () {
      assert.equal((await probeDeviceSpec(preview('REL'))).sdkVersion, 34);
    });

    it('selects the variant targeting the upcoming API', async function () {
      const toc = create(BuildApksResultSchema, {
        variant: [34, 35].map((min) => ({
          variantNumber: min,
          targeting: {sdkVersionTargeting: {value: [{min}], alternatives: [{min: min === 34 ? 35 : 34}]}},
          apkSet: [
            {
              moduleMetadata: {name: 'base', deliveryType: DeliveryType.INSTALL_TIME},
              apkDescription: [
                {
                  path: `standalones/standalone-${min}.apk`,
                  standaloneApkMetadata: {fusedModuleName: ['base']},
                },
              ],
            },
          ],
        })),
      });
      const selected = selectApks(toc, await probeDeviceSpec(preview('VanillaIceCream')));
      assert.deepEqual(
        selected.map((a) => a.path),
        ['standalones/standalone-35.apk'],
      );
    });
  });

  it('fails if the density cannot be detected', async function () {
    await assert.rejects(
      probeDeviceSpec(fakeDevice({...shells, getprop: '[ro.build.version.sdk]: [34]', 'wm density': ''})),
      /density/,
    );
  });
});
