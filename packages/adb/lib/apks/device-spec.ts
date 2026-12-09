// Port of bundletool 1.18.3 `DeviceAnalyzer` (device probing over plain adb shell).
import {create, toJson} from '@bufbuild/protobuf';

import {log} from '../logger.js';
import {ABI_PLATFORM_TO_ALIAS, SDK_SANDBOX_MIN_VERSION} from './constants.js';
import {DeviceSpecError} from './errors.js';
import type {DeviceSpec} from './proto/devices_pb.js';
import {DeviceSpecSchema} from './proto/devices_pb.js';

/** The subset of {@link ADB} needed for probing (simplifies mocking in tests) */
export interface Prober {
  shell(cmd: string[]): Promise<string>;
  getApiLevel(): Promise<number>;
  curDeviceId?: string | null;
}

/** Probes the device and builds the same `DeviceSpec` as `bundletool get-device-spec` does. */
export class DeviceSpecProbe {
  private props = new Map<string, string>();
  private amConfig: string[] = [];

  /** @param adb - The adb instance bound to the device under test */
  constructor(private readonly adb: Prober) {}

  /**
   * Retrieves the device properties and builds the spec from them.
   *
   * @returns The spec of the device
   * @throws {DeviceSpecError} If a mandatory property cannot be detected
   */
  async probe(): Promise<DeviceSpec> {
    this.props = parseGetprop(await this.adb.shell(['getprop']));
    const sdkVersion = await this.getSdkVersion();
    // The remaining reads are independent of each other
    const [screenDensity, amConfig, features, glExtensions, supportsSdkRuntime, ramBytes] = await Promise.all([
      this.getScreenDensity(),
      this.adb.shell(['am', 'get-config']),
      this.adb.shell(['pm', 'list', 'features']),
      this.adb.shell(['dumpsys', 'SurfaceFlinger']),
      this.supportsPrivacySandbox(sdkVersion),
      this.getRamBytes(),
    ]);
    this.amConfig = splitLines(amConfig);

    const spec = create(DeviceSpecSchema, {
      sdkVersion,
      supportedAbis: this.getAbis(),
      supportedLocales: this.getLocales(),
      screenDensity,
      deviceFeatures: parseFeatures(splitLines(features)),
      glExtensions: parseGlExtensions(splitLines(glExtensions)),
      sdkRuntime: {supported: supportsSdkRuntime},
      ramBytes,
      codename: this.getCodename(),
      buildBrand: this.prop('ro.product.brand') ?? '',
      buildDevice: this.prop('ro.product.device') ?? '',
      socManufacturer: this.prop('ro.soc.manufacturer') ?? '',
      socModel: this.prop('ro.soc.model') ?? '',
    });
    log.debug(`Probed device spec: ${JSON.stringify(deviceSpecToJson(spec))}`);
    return spec;
  }

  private prop(name: string): string | undefined {
    return this.props.get(name) || undefined;
  }

  /** The feature level as in ddmlib: the SDK int plus one on preview builds, whatever the codename is. */
  private async getSdkVersion(): Promise<number> {
    const rawSdk = parseInt(this.prop('ro.build.version.sdk') ?? '', 10);
    // `getApiLevel()` guesses previews from a single-letter release, so only use it as a fallback
    const sdkVersion = rawSdk > 1 ? rawSdk + (this.getCodename() ? 1 : 0) : await this.adb.getApiLevel();
    if (!(sdkVersion > 1)) {
      throw new DeviceSpecError('Error retrieving device SDK version. Please try again.');
    }
    return sdkVersion;
  }

  /** Empty for release builds, as bundletool treats a missing codename as `REL`. */
  private getCodename(): string {
    const codename = this.prop('ro.build.version.codename');
    return codename && codename !== 'REL' ? codename : '';
  }

  private async getScreenDensity(): Promise<number> {
    const isEmulator = Boolean(this.adb.curDeviceId?.startsWith('emulator-'));
    const names = isEmulator
      ? ['qemu.sf.lcd_density', 'ro.sf.lcd_density']
      : ['ro.sf.lcd_density', 'qemu.sf.lcd_density'];
    for (const name of names) {
      const density = parseInt(this.prop(name) ?? '', 10);
      if (density > 0) {
        return density;
      }
    }
    // e.g. Android S emulators do not expose the properties
    const m = /Physical density:\s*(\d+)/.exec(await this.adb.shell(['wm', 'density']));
    if (!m) {
      throw new DeviceSpecError('Error retrieving device density. Please try again.');
    }
    return parseInt(m[1], 10);
  }

  private getLocales(): string[] {
    const locales = parseAmLocales(this.amConfig);
    if (locales.length) {
      return locales;
    }
    const locale = this.prop('persist.sys.locale') ?? this.prop('ro.product.locale');
    if (!locale) {
      log.warn("Cannot detect the device locale, will use 'en-US'.");
    }
    return [locale ?? 'en-US'];
  }

  private getAbis(): string[] {
    const known = (abi: string) => abi in ABI_PLATFORM_TO_ALIAS;
    let abis = parseAmAbis(this.amConfig);
    if (!abis.length) {
      const list = this.prop('ro.product.cpu.abilist');
      abis = (list ? list.split(',') : [this.prop('ro.product.cpu.abi'), this.prop('ro.product.cpu.abi2')])
        .map((abi) => abi?.trim())
        .filter((abi): abi is string => Boolean(abi) && known(abi as string));
    }
    if (!abis.length) {
      throw new DeviceSpecError('Error retrieving device ABIs. Please try again.');
    }
    return abis;
  }

  private async supportsPrivacySandbox(sdkVersion: number): Promise<boolean> {
    if (sdkVersion < SDK_SANDBOX_MIN_VERSION) {
      return false;
    }
    return /\bsdk_sandbox\b/.test(await this.adb.shell(['service', 'list']));
  }

  private async getRamBytes(): Promise<bigint> {
    const m = /MemTotal:\s*(\d+)/i.exec(await this.adb.shell(['cat', '/proc/meminfo']));
    if (!m) {
      throw new DeviceSpecError('Error retrieving device RAM size. Please try again.');
    }
    return BigInt(m[1]) * 1024n;
  }
}

/**
 * Probes the device (selected in `adb`) and builds the same `DeviceSpec` as `bundletool get-device-spec`.
 *
 * @param adb - The adb instance bound to the device under test
 * @returns The spec of the device
 */
export async function probeDeviceSpec(adb: Prober): Promise<DeviceSpec> {
  return await new DeviceSpecProbe(adb).probe();
}

/** Serializes the spec in the proto-JSON format that bundletool reads (`--device-spec`). */
export function deviceSpecToJson(spec: DeviceSpec): unknown {
  return toJson(DeviceSpecSchema, spec);
}

// --- parsers (exported for unit tests) ---

/** Splits the shell output into lines (handles CRLF). */
export const splitLines = (output: string): string[] => output.split(/\r?\n/);

/** Parses `getprop` output (`[key]: [value]` lines) */
export function parseGetprop(output: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const line of splitLines(output)) {
    const m = /^\[([^\]]+)\]: \[(.*)\]\s*$/.exec(line);
    if (m) {
      result.set(m[1], m[2]);
    }
  }
  return result;
}

/** `pm list features` output parser (`DeviceFeaturesParser`) */
export function parseFeatures(lines: string[]): string[] {
  const features: string[] = [];
  for (const line of lines) {
    if (!line || line.startsWith('WARNING:')) {
      continue;
    }
    if (!line.startsWith('feature:')) {
      throw new DeviceSpecError(`Unexpected output of 'pm list features' command: '${line}'`);
    }
    features.push(line.substring('feature:'.length));
  }
  return features;
}

/** `dumpsys SurfaceFlinger` output parser (`GlExtensionsParser`) */
export function parseGlExtensions(lines: string[]): string[] {
  let state: 'search' | 'header' | 'gles' | 'done' = 'search';
  const extensions: string[] = [];
  for (const line of lines) {
    if (!line) {
      continue;
    }
    if (state === 'search') {
      if (line.startsWith('SurfaceFlinger global state:')) {
        state = 'header';
      }
    } else if (state === 'header') {
      if (line.startsWith('GLES:')) {
        state = 'gles';
      }
    } else if (state === 'gles') {
      // The extensions are on the line after "GLES:", without a prefix
      extensions.push(...line.trim().split(' '));
      state = 'done';
    }
  }
  if (state !== 'done') {
    log.warn("Unexpected output of 'dumpsys SurfaceFlinger' command: no GL extensions found.");
  }
  return extensions;
}

/** `abi: ` line of `am get-config`; only known ABIs are kept (`AbiStringParser`). */
export function parseAmAbis(lines: string[]): string[] {
  const line = lines.find((l) => l.startsWith('abi: '));
  return line
    ? line
        .substring('abi: '.length)
        .split(',')
        .map((abi) => abi.trim())
        .filter((abi) => abi in ABI_PLATFORM_TO_ALIAS)
    : [];
}

/** Locales from the `config: ` line of `am get-config` (`ResourceConfigParser` + `LocaleParser`). */
export function parseAmLocales(lines: string[]): string[] {
  const line = lines.find((l) => l.startsWith('config: '));
  return line ? parseConfigLocales(line.substring('config: '.length)) : [];
}

const LANGUAGE_PATTERN = /^(?!car$)[A-Za-z]{2,3}$/;
const REGION_CONTINUATION_PATTERN = /^r[A-Z]{2}($|,.+)/;
const LANGUAGE_REGION_PATTERN = /^([A-Za-z]{2,3})(-r([A-Za-z]{2}))?$/;

/**
 * Only MCC/MNC/locale qualifiers are of interest. A qualifier parser advances the cursor
 * only if it succeeded, exactly like in bundletool.
 */
export function parseConfigLocales(config: string): string[] {
  const parts = config.split('-');
  const locales: string[] = [];
  let index = 0; // equivalent of the first iterator.next()
  const hasNext = () => index < parts.length - 1;
  const parsers: (() => boolean)[] = [
    () => /^mcc\d+$/.test(parts[index]),
    () => /^mnc\d+$/.test(parts[index]),
    () => {
      const saved = index;
      const segments: string[] = [];
      const first = parts[index];
      if (first.includes(',') || LANGUAGE_PATTERN.test(first) || first.startsWith('b+')) {
        segments.push(first);
        while (hasNext()) {
          const next = parts[++index];
          if (REGION_CONTINUATION_PATTERN.test(next) || next.includes(',')) {
            segments.push(next);
          }
        }
      }
      const found: string[] = [];
      for (const locale of segments.join('-').split(',')) {
        if (locale.startsWith('b+')) {
          const parsed = parseBcp47(locale.substring(2));
          if (parsed === undefined) {
            index = saved;
            return false;
          }
          found.push(parsed);
          continue;
        }
        const m = LANGUAGE_REGION_PATTERN.exec(locale);
        if (!m) {
          index = saved;
          return false;
        }
        found.push(m[3] ? `${m[1]}-${m[3]}` : m[1]);
      }
      locales.push(...found);
      return true;
    },
  ];
  for (const parse of parsers) {
    if (parse()) {
      if (!hasNext()) {
        return locales;
      }
      index++;
    }
  }
  return locales;
}

/** `LocaleParser.initFromBcp47Tag`; undefined for invalid/unsupported tags */
function parseBcp47(tag: string): string | undefined {
  const subtags = tag.split('+');
  const language = subtags[0];
  const regionOf = (): string | undefined | null => {
    // null: no region, undefined: unsupported
    switch (subtags.length) {
      case 1:
        return null;
      case 2:
        if (subtags[1].length === 2 || subtags[1].length === 3) {
          return subtags[1];
        }
        return subtags[1].length >= 4 && subtags[1].length <= 8 ? null : undefined;
      case 3:
        if (subtags[1].length === 2 || subtags[1].length === 3) {
          return subtags[1];
        }
        if (subtags[2].length === 2 || subtags[2].length === 3) {
          return subtags[2];
        }
        return subtags[2].length >= 4 ? null : undefined;
      case 4:
        return subtags[2];
      default:
        return undefined;
    }
  };
  const region = regionOf();
  return region === undefined ? undefined : region === null ? language : `${language}-${region}`;
}
