// Port of bundletool 1.18.3 `SuffixStripper`: the assets targeting the other values than the default one
// of the configured dimensions are dropped, the targeting suffixes are removed from the paths of the rest.
import {readFile} from 'node:fs/promises';
import path from 'node:path';

import {fs} from '@appium/support';
import {fromBinary} from '@bufbuild/protobuf';

import {
  type BundleConfig,
  type SplitDimension,
  SplitDimension_Value as DimensionValue,
} from '../apks/proto/config_pb.js';
import {type Assets, AssetsSchema, type TargetedAssetsDirectory} from '../apks/proto/files_pb.js';
import {
  type AssetsDirectoryTargeting,
  TextureCompressionFormat_TextureCompressionFormatAlias as TcfAlias,
} from '../apks/proto/targeting_pb.js';
import {InvalidBundleError} from './errors.js';

interface DimensionHandler {
  /** The key used in the directory names, as in `name#key_value` */
  key: string;
  hasTargeting(t: AssetsDirectoryTargeting): boolean;
  clearTargeting(t: AssetsDirectoryTargeting): AssetsDirectoryTargeting;
  /** The value of the single targeted value, an empty string is the fallback directory */
  targetedValue(t: AssetsDirectoryTargeting): string;
  /** The value that is looked for if no default is configured */
  defaultValue: string;
}

const TCF_NAMES: ReadonlyMap<TcfAlias, string> = new Map([
  [TcfAlias.ASTC, 'astc'],
  [TcfAlias.ATC, 'atc'],
  [TcfAlias.DXT1, 'dxt1'],
  [TcfAlias.ETC1_RGB8, 'etc1'],
  [TcfAlias.ETC2, 'etc2'],
  [TcfAlias.LATC, 'latc'],
  [TcfAlias.PALETTED, 'paletted'],
  [TcfAlias.PVRTC, 'pvrtc'],
  [TcfAlias.S3TC, 's3tc'],
  [TcfAlias.THREE_DC, '3dc'],
]);

const HANDLERS = new Map<DimensionValue, DimensionHandler>([
  [
    DimensionValue.TEXTURE_COMPRESSION_FORMAT,
    {
      key: 'tcf',
      hasTargeting: (t) => Boolean(t.textureCompressionFormat),
      clearTargeting: (t) => ({...t, textureCompressionFormat: undefined}),
      // The formats that are not known by name never match
      targetedValue: (t) => {
        const alias = t.textureCompressionFormat?.value[0]?.alias;
        return alias === undefined ? '' : (TCF_NAMES.get(alias) ?? '\0');
      },
      defaultValue: '',
    },
  ],
  [
    DimensionValue.DEVICE_TIER,
    {
      key: 'tier',
      hasTargeting: (t) => Boolean(t.deviceTier),
      clearTargeting: (t) => ({...t, deviceTier: undefined}),
      targetedValue: (t) => String(t.deviceTier?.value[0]?.value ?? 0),
      // The default tier is 0
      defaultValue: '0',
    },
  ],
  [
    DimensionValue.DEVICE_GROUP,
    {
      key: 'group',
      hasTargeting: (t) => Boolean(t.deviceGroup),
      clearTargeting: (t) => ({...t, deviceGroup: undefined}),
      targetedValue: (t) => t.deviceGroup?.value[0] ?? '',
      defaultValue: '',
    },
  ],
  [
    DimensionValue.COUNTRY_SET,
    {
      key: 'countries',
      hasTargeting: (t) => Boolean(t.countrySet),
      clearTargeting: (t) => ({...t, countrySet: undefined}),
      targetedValue: (t) => t.countrySet?.value[0] ?? '',
      defaultValue: '',
    },
  ],
]);

interface Entry {
  /** The path inside the module */
  from: string;
  /** The path inside the apk */
  to: string;
}

const isUnder = (entryPath: string, dir: string) => entryPath === dir || entryPath.startsWith(`${dir}/`);

/** Removes `#key_value` from every segment of the path. */
function removeTargetingFromPath(p: string, key: string): string {
  if (!p.includes(`#${key}_`)) {
    return p;
  }
  return p
    .split('/')
    .map((segment) => {
      const [name, ...fragments] = segment.split('#');
      return [name, ...fragments.filter((f) => f.split('_')[0] !== key)]
        .map((part, i) => (i ? `#${part}` : part))
        .join('');
    })
    .join('/');
}

/** Whether the directory targets the dimension, but with a value other than the searched one. */
function targetsOtherValue(dir: TargetedAssetsDirectory, handler: DimensionHandler, searched: string): boolean {
  const targeting = dir.targeting;
  if (!targeting || !handler.hasTargeting(targeting)) {
    return false;
  }
  const value = handler.targetedValue(targeting);
  if (handler.key === 'tcf') {
    // The empty value of the texture formats is the fallback directory
    return (searched === '') !== (value === '') || (searched !== '' && searched !== value);
  }
  return (searched === '' ? handler.defaultValue : searched) !== value;
}

/** Reads `assets.pb` of the module, if there is one. */
export async function readAssetsConfig(moduleDir: string): Promise<Assets | undefined> {
  const file = path.join(moduleDir, 'assets.pb');
  if (!(await fs.exists(file))) {
    return undefined;
  }
  try {
    return fromBinary(AssetsSchema, await readFile(file));
  } catch (e) {
    throw new InvalidBundleError(`Cannot parse assets.pb of '${path.basename(moduleDir)}': ${(e as Error).message}`, {
      cause: e,
    });
  }
}

/**
 * Applies the suffix stripping of the bundle config to the assets of a module.
 *
 * @param paths - The paths of the assets inside the module (`assets/...`)
 * @param assets - The assets config of the module
 * @param config - The bundle config
 * @returns The kept paths and where they go in the universal apk
 */
export function stripAssetSuffixes(
  paths: readonly string[],
  assets: Assets | undefined,
  config: BundleConfig,
): Entry[] {
  let entries: Entry[] = paths.map((p) => ({from: p, to: p}));
  if (!assets) {
    return entries;
  }
  let directories = [...assets.directory];
  const dimensions: SplitDimension[] = (config.optimizations?.splitsConfig?.splitDimension ?? []).filter((d) =>
    HANDLERS.has(d.value),
  );
  for (const {value, suffixStripping} of dimensions) {
    const handler = HANDLERS.get(value) as DimensionHandler;
    const defaultSuffix = suffixStripping?.defaultSuffix ?? '';

    // Only keep the assets of the selected value
    const kept: TargetedAssetsDirectory[] = [];
    for (const dir of directories) {
      if (targetsOtherValue(dir, handler, defaultSuffix)) {
        entries = entries.filter((e) => !isUnder(e.to, dir.path));
      } else {
        kept.push(dir);
      }
    }
    directories = kept;

    if (suffixStripping?.enabled) {
      directories = directories.map((dir) => {
        if (!dir.targeting || !handler.hasTargeting(dir.targeting)) {
          return dir;
        }
        const original = dir.path;
        entries = entries.map((e) =>
          isUnder(e.to, original) ? {...e, to: removeTargetingFromPath(e.to, handler.key)} : e,
        );
        return {
          ...dir,
          path: removeTargetingFromPath(original, handler.key),
          targeting: handler.clearTargeting(dir.targeting),
        };
      });
    }
  }
  return entries;
}
