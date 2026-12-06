// Synthetic `toc.pb` shapes mimicking what `bundletool build-apks` generates,
// plus a device spec matrix. Shared by the unit tests and the oracle regeneration script.
import {create} from '@bufbuild/protobuf';

import {
  type BuildApksResult,
  BuildApksResultSchema,
  DeliveryType,
  FeatureModuleType,
} from '../../lib/apks/proto/commands_pb.js';
import {type DeviceSpec, DeviceSpecSchema} from '../../lib/apks/proto/devices_pb.js';
import {
  Abi_AbiAlias as A,
  ScreenDensity_DensityAlias as D,
  TextureCompressionFormat_TextureCompressionFormatAlias as T,
} from '../../lib/apks/proto/targeting_pb.js';

type Init = Record<string, any>;

const sdk = (min: number) => ({min});
const sdkT = (value: number[], alternatives: number[] = []) => ({
  value: value.map(sdk),
  alternatives: alternatives.map(sdk),
});
const abis = (...names: A[]) => names.map((alias) => ({alias}));
const abiT = (value: A[], alternatives: A[] = []) => ({value: abis(...value), alternatives: abis(...alternatives)});
const multiAbiT = (value: A[][], alternatives: A[][] = []) => ({
  value: value.map((abi) => ({abi: abis(...abi)})),
  alternatives: alternatives.map((abi) => ({abi: abis(...abi)})),
});
const densities = (names: D[]) => names.map((alias) => ({densityOneof: {case: 'densityAlias', value: alias}}));
const densityT = (value: D[], alternatives: D[] = []) => ({
  value: densities(value),
  alternatives: densities(alternatives),
});
const langT = (value: string[], alternatives: string[] = []) => ({value, alternatives});
const tcfT = (value: T[], alternatives: T[] = []) => ({
  value: value.map((alias) => ({alias})),
  alternatives: alternatives.map((alias) => ({alias})),
});
const split = {case: 'splitApkMetadata', value: {}};
const standalone = {case: 'standaloneApkMetadata', value: {}};
const apk = (path: string, targeting: Init = {}, meta: Init = split): Init => ({
  path,
  targeting,
  apkMetadataOneofValue: meta,
});
const moduleMeta = (name: string, delivery: DeliveryType, extra: Init = {}): Init => ({
  name,
  moduleType: FeatureModuleType.FEATURE_MODULE,
  deliveryType: delivery,
  ...extra,
});
const toc = (init: Init): BuildApksResult =>
  create(BuildApksResultSchema, {packageName: 'io.appium.test', bundletool: {version: '1.18.3'}, ...init});

const ALL_ABIS = [A.ARMEABI_V7A, A.ARM64_V8A, A.X86, A.X86_64];
const ALL_DENSITIES = [D.LDPI, D.MDPI, D.HDPI, D.XHDPI, D.XXHDPI, D.XXXHDPI];

/** One density split per density; the base `master` split serves as the fallback. */
function densitySplits(prefix: string, only: D[] = ALL_DENSITIES): Init[] {
  return only.map((d) =>
    apk(`splits/${prefix}-${D[d].toLowerCase()}.apk`, {
      screenDensityTargeting: densityT(
        [d],
        only.filter((x) => x !== d),
      ),
    }),
  );
}

function languageSplits(prefix: string, langs: string[]): Init[] {
  return langs.map((l) =>
    apk(`splits/${prefix}-${l}.apk`, {
      languageTargeting: langT(
        [l],
        langs.filter((x) => x !== l),
      ),
    }),
  );
}

/** L+ split variant + standalone pre-L variants, as for minSdk < 21 bundles. */
function splitAndStandalone(): BuildApksResult {
  return toc({
    variant: [
      {
        variantNumber: 0,
        targeting: {sdkVersionTargeting: sdkT([1], [21])},
        apkSet: [
          {
            moduleMetadata: moduleMeta('base', DeliveryType.INSTALL_TIME, {targeting: {}}),
            apkDescription: [apk('standalones/standalone.apk', {sdkVersionTargeting: sdkT([1], [21])}, standalone)],
          },
        ],
      },
      {
        variantNumber: 1,
        targeting: {sdkVersionTargeting: sdkT([21], [1])},
        apkSet: [
          {
            moduleMetadata: moduleMeta('base', DeliveryType.INSTALL_TIME, {targeting: {}}),
            apkDescription: [
              apk('splits/base-master.apk', {sdkVersionTargeting: sdkT([21], [1])}),
              ...densitySplits('base'),
              ...languageSplits('base', ['en', 'de', 'fr', 'iw']),
            ],
          },
        ],
      },
    ],
  });
}

/** Native libs: ABI splits inside the split variant and one standalone variant per ABI. */
function abiSplits(): BuildApksResult {
  return toc({
    variant: [
      {
        variantNumber: 0,
        targeting: {sdkVersionTargeting: sdkT([21])},
        apkSet: [
          {
            moduleMetadata: moduleMeta('base', DeliveryType.INSTALL_TIME, {targeting: {}}),
            apkDescription: [
              apk('splits/base-master.apk', {sdkVersionTargeting: sdkT([21])}),
              ...ALL_ABIS.map((abi) =>
                apk(`splits/base-${A[abi].toLowerCase()}.apk`, {
                  sdkVersionTargeting: sdkT([21]),
                  abiTargeting: abiT(
                    [abi],
                    ALL_ABIS.filter((x) => x !== abi),
                  ),
                }),
              ),
              ...densitySplits('base', [D.MDPI, D.HDPI, D.XHDPI, D.XXHDPI, D.XXXHDPI]),
            ],
          },
        ],
      },
    ],
  });
}

/** Multi-ABI targeting (as in bundles with libs for several ABI sets). */
function multiAbiSplits(): BuildApksResult {
  const sets = [[A.ARM64_V8A, A.ARMEABI_V7A], [A.ARM64_V8A], [A.ARMEABI_V7A], [A.X86_64, A.X86], [A.X86]];
  return toc({
    variant: sets.map((set, i) => ({
      variantNumber: i,
      targeting: {
        sdkVersionTargeting: sdkT([21]),
        multiAbiTargeting: multiAbiT(
          [set],
          sets.filter((s) => s !== set),
        ),
      },
      apkSet: [
        {
          moduleMetadata: moduleMeta('base', DeliveryType.INSTALL_TIME, {targeting: {}}),
          apkDescription: [apk(`splits/base-master-${i}.apk`, {sdkVersionTargeting: sdkT([21])})],
        },
      ],
    })),
  });
}

/** Install-time, conditional and on-demand dynamic feature modules. */
function featureModules(): BuildApksResult {
  const master = (name: string) => apk(`splits/${name}-master.apk`, {sdkVersionTargeting: sdkT([21])});
  return toc({
    variant: [
      {
        variantNumber: 0,
        targeting: {sdkVersionTargeting: sdkT([21])},
        apkSet: [
          {
            moduleMetadata: moduleMeta('base', DeliveryType.INSTALL_TIME, {targeting: {}}),
            apkDescription: [master('base'), ...languageSplits('base', ['en', 'de'])],
          },
          {
            moduleMetadata: moduleMeta('install_time', DeliveryType.INSTALL_TIME, {targeting: {}}),
            apkDescription: [master('install_time')],
          },
          {
            moduleMetadata: moduleMeta('camera_only', DeliveryType.INSTALL_TIME, {
              targeting: {deviceFeatureTargeting: [{requiredFeature: {featureName: 'android.hardware.camera'}}]},
            }),
            apkDescription: [master('camera_only')],
          },
          {
            moduleMetadata: moduleMeta('gl_only', DeliveryType.INSTALL_TIME, {
              targeting: {
                deviceFeatureTargeting: [
                  {requiredFeature: {featureName: 'android.hardware.opengles.version', featureVersion: 0x30000}},
                ],
              },
            }),
            apkDescription: [master('gl_only')],
          },
          {
            moduleMetadata: moduleMeta('sdk26_only', DeliveryType.INSTALL_TIME, {
              targeting: {sdkVersionTargeting: sdkT([26])},
            }),
            apkDescription: [master('sdk26_only')],
          },
          {
            moduleMetadata: moduleMeta('on_demand', DeliveryType.ON_DEMAND, {targeting: {}}),
            apkDescription: [master('on_demand')],
          },
          {
            // install-time module that depends on an on-demand one is invalid; depend on install_time instead
            moduleMetadata: moduleMeta('dependent', DeliveryType.INSTALL_TIME, {
              dependencies: ['install_time'],
              targeting: {},
            }),
            apkDescription: [master('dependent')],
          },
        ],
      },
    ],
  });
}

function textureFormats(): BuildApksResult {
  const formats = [T.ASTC, T.ETC2, T.S3TC];
  const variants = formats.map((f, i) => ({
    variantNumber: i,
    targeting: {
      sdkVersionTargeting: sdkT([21]),
      textureCompressionFormatTargeting: tcfT(
        [f],
        formats.filter((x) => x !== f),
      ),
    },
    apkSet: [
      {
        moduleMetadata: moduleMeta('base', DeliveryType.INSTALL_TIME, {targeting: {}}),
        apkDescription: [apk(`splits/base-master-${T[f].toLowerCase()}.apk`, {sdkVersionTargeting: sdkT([21])})],
      },
    ],
  }));
  // The fallback variant (no texture targeting) is selected when nothing else fits
  variants.push({
    variantNumber: formats.length,
    targeting: {
      sdkVersionTargeting: sdkT([21]),
      textureCompressionFormatTargeting: tcfT([], formats),
    },
    apkSet: [
      {
        moduleMetadata: moduleMeta('base', DeliveryType.INSTALL_TIME, {targeting: {}}),
        apkDescription: [apk('splits/base-master-other.apk', {sdkVersionTargeting: sdkT([21])})],
      },
    ],
  });
  return toc({variant: variants});
}

/** Install-time and on-demand asset packs next to the base module. */
function assetPacks(): BuildApksResult {
  return toc({
    variant: [
      {
        variantNumber: 0,
        targeting: {sdkVersionTargeting: sdkT([21])},
        apkSet: [
          {
            moduleMetadata: moduleMeta('base', DeliveryType.INSTALL_TIME, {targeting: {}}),
            apkDescription: [apk('splits/base-master.apk', {sdkVersionTargeting: sdkT([21])})],
          },
        ],
      },
    ],
    assetSliceSet: [
      {
        assetModuleMetadata: {name: 'install_pack', deliveryType: DeliveryType.INSTALL_TIME},
        apkDescription: [apk('assetslices/install_pack-master.apk', {}, {case: 'assetSliceMetadata', value: {}})],
      },
      {
        assetModuleMetadata: {name: 'on_demand_pack', deliveryType: DeliveryType.ON_DEMAND},
        apkDescription: [apk('assetslices/on_demand_pack-master.apk', {}, {case: 'assetSliceMetadata', value: {}})],
      },
    ],
  });
}

function sdkRuntime(): BuildApksResult {
  const variants = [false, true].map((requiresSdkRuntime, i) => ({
    variantNumber: i,
    targeting: {
      sdkVersionTargeting: sdkT([requiresSdkRuntime ? 34 : 21]),
      sdkRuntimeTargeting: {requiresSdkRuntime},
    },
    apkSet: [
      {
        moduleMetadata: moduleMeta('base', DeliveryType.INSTALL_TIME, {targeting: {}}),
        apkDescription: [
          apk(`splits/base-master-${i}.apk`, {sdkVersionTargeting: sdkT([requiresSdkRuntime ? 34 : 21])}),
        ],
      },
    ],
  }));
  return toc({variant: variants});
}

export const SYNTHETIC_TOCS: Readonly<Record<string, () => BuildApksResult>> = {
  'split-and-standalone': splitAndStandalone,
  'abi-splits': abiSplits,
  'multi-abi': multiAbiSplits,
  'feature-modules': featureModules,
  'texture-formats': textureFormats,
  'asset-packs': assetPacks,
  'sdk-runtime': sdkRuntime,
};

/** All files an .apks archive of the given toc must contain. */
export function listTocApks(result: BuildApksResult): string[] {
  const paths = result.variant.flatMap((v) => v.apkSet).flatMap((s) => s.apkDescription);
  paths.push(...result.assetSliceSet.flatMap((s) => s.apkDescription));
  return paths.map((a) => a.path);
}

// --- device spec matrix ---

export interface SpecInit {
  sdkVersion: number;
  supportedAbis: string[];
  supportedLocales: string[];
  screenDensity: number;
  deviceFeatures?: string[];
  glExtensions?: string[];
  sdkRuntimeSupported?: boolean;
  codename?: string;
}

export function makeSpec(init: SpecInit): DeviceSpec {
  return create(DeviceSpecSchema, {
    sdkVersion: init.sdkVersion,
    supportedAbis: init.supportedAbis,
    supportedLocales: init.supportedLocales,
    screenDensity: init.screenDensity,
    deviceFeatures: init.deviceFeatures ?? [],
    glExtensions: init.glExtensions ?? [],
    codename: init.codename ?? '',
    sdkRuntime: init.sdkRuntimeSupported === undefined ? undefined : {supported: init.sdkRuntimeSupported},
  });
}

const SDKS = [19, 21, 24, 26, 30, 34, 36];
const ABI_SETS = [
  ['arm64-v8a', 'armeabi-v7a', 'armeabi'],
  ['armeabi-v7a', 'armeabi'],
  ['x86_64', 'x86'],
  ['x86'],
  ['arm64-v8a'],
  ['riscv64'],
];
const DENSITIES = [120, 160, 213, 240, 280, 320, 420, 480, 560, 640];
const LOCALES = [['en-US'], ['de-DE', 'en-US'], ['he-IL'], ['id-ID'], ['ja-JP'], ['fr']];
const FEATURE_SETS: string[][] = [
  [],
  ['reqGlEsVersion=0x20000', 'android.hardware.camera'],
  ['reqGlEsVersion=0x30002', 'android.hardware.camera', 'android.hardware.wifi'],
  ['reqGlEsVersion=0x30000'],
];
const GL_SETS: string[][] = [
  [],
  ['GL_OES_compressed_ETC1_RGB8_texture'],
  ['GL_KHR_texture_compression_astc_ldr', 'GL_EXT_texture_compression_s3tc'],
  ['GL_EXT_texture_compression_s3tc'],
];

/** Deterministic pseudo-random sample of the cartesian product (no RNG dependency). */
export function specMatrix(count = 60): Record<string, SpecInit> {
  const result: Record<string, SpecInit> = {};
  let seed = 7;
  const next = (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return (seed >>> 16) % n;
  };
  for (let i = 0; i < count; i++) {
    const sdkVersion = SDKS[next(SDKS.length)];
    const init: SpecInit = {
      sdkVersion,
      supportedAbis: ABI_SETS[next(ABI_SETS.length)],
      supportedLocales: LOCALES[next(LOCALES.length)],
      screenDensity: DENSITIES[next(DENSITIES.length)],
      deviceFeatures: FEATURE_SETS[next(FEATURE_SETS.length)],
      glExtensions: GL_SETS[next(GL_SETS.length)],
      sdkRuntimeSupported: sdkVersion >= 34 ? next(2) === 1 : false,
    };
    result[`spec-${String(i).padStart(2, '0')}`] = init;
  }
  return result;
}
