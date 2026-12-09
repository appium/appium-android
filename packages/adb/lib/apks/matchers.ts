// Ports of bundletool 1.18.3 `device/*Matcher` classes (Tier 1 targeting dimensions).
import {
  ABI_ALIAS_TO_PLATFORM,
  ABI_PLATFORM_TO_ALIAS,
  ANY_DENSITY,
  ARCHITECTURE_ORDERING,
  CONDITIONAL_MODULES_OPEN_GL_NAME,
  DEFAULT_DENSITY,
  DENSITY_ALIAS_TO_DPI,
  GL_ES_VERSION_FEATURE_PREFIX,
  GL_EXTENSION_TO_TEXTURE_FORMAT,
  MDPI,
  NONE_DENSITY,
  PRE_RELEASE_SDK,
  SDK_SANDBOX_MIN_VERSION,
  TEXTURE_COMPRESSION_FORMAT_ORDERING,
} from './constants.js';
import {IncompatibleDeviceError, InvalidApksError} from './errors.js';
import type {DeviceSpec} from './proto/devices_pb.js';
import {
  type Abi,
  type Abi_AbiAlias,
  type AbiTargeting,
  type ApkTargeting,
  type DeviceFeatureTargeting,
  type LanguageTargeting,
  type ModuleTargeting,
  type MultiAbi,
  type MultiAbiTargeting,
  type ScreenDensity,
  type ScreenDensityTargeting,
  type SdkRuntimeTargeting,
  type SdkVersion,
  type SdkVersionTargeting,
  TextureCompressionFormat_TextureCompressionFormatAlias as TcfAlias,
  type TextureCompressionFormatTargeting,
  type VariantTargeting,
} from './proto/targeting_pb.js';

const RELEASE_CODENAME = 'REL';

/** `ResourcesUtils.convertLocaleToLanguage` (legacy Java language codes). */
export function localeToLanguage(locale: string): string {
  const language = locale.split('-')[0].toLowerCase();
  if (!/^[a-z]{2,8}$/.test(language)) {
    return '';
  }
  return ({he: 'iw', id: 'in', yi: 'ji'} as Record<string, string>)[language] ?? language;
}

/** Converts a `ScreenDensity` proto (alias or explicit dpi) to the dpi value. */
export function screenDensityToDpi(density: ScreenDensity): number {
  switch (density.densityOneof.case) {
    case 'densityAlias': {
      const dpi = DENSITY_ALIAS_TO_DPI[density.densityOneof.value];
      if (dpi === undefined) {
        throw new InvalidApksError(`Unknown screen density alias ${density.densityOneof.value}.`);
      }
      return dpi;
    }
    case 'densityDpi':
      return density.densityOneof.value;
    default:
      throw new InvalidApksError('ScreenDensity proto is not set properly.');
  }
}

/** `MULTI_ABI_ALIAS_COMPARATOR`: lexicographic comparison of the sorted (best first) sets. */
export function compareMultiAbi(a: Iterable<Abi_AbiAlias>, b: Iterable<Abi_AbiAlias>): number {
  const sa = sortAbisDesc(a);
  const sb = sortAbisDesc(b);
  const len = Math.min(sa.length, sb.length);
  for (let i = 0; i < len; i++) {
    const diff = abiRank(sa[i]) - abiRank(sb[i]);
    if (diff !== 0) {
      return diff;
    }
  }
  return sa.length - sb.length;
}

/**
 * Evaluates device-dependent targeting predicates, mirroring `ApkMatcher`,
 * `VariantMatcher` and `ModuleMatcher` of bundletool.
 */
export class DeviceMatcher {
  private readonly sdkVersion: number;
  private readonly codename: string;
  private readonly abis: string[];
  private readonly density: number;
  private readonly languages: Set<string>;
  private readonly features: Set<string>;
  private readonly glVersion: number;
  private readonly textureFormats: Set<TcfAlias>;

  constructor(readonly spec: DeviceSpec) {
    this.sdkVersion = spec.sdkVersion;
    this.codename = spec.codename || RELEASE_CODENAME;
    this.abis = spec.supportedAbis;
    this.density = spec.screenDensity;
    this.languages = new Set(spec.supportedLocales.map(localeToLanguage));
    this.features = new Set(spec.deviceFeatures);
    this.glVersion = this.parseGlVersion();
    this.textureFormats = this.computeTextureFormats();
  }

  // --- variant level ---

  /** Whether the variant targeting matches the device. Dimensions missing in the device spec are ignored. */
  matchesVariant(targeting: VariantTargeting | undefined): boolean {
    const t = targeting ?? ({} as VariantTargeting);
    const sdk = this.sdkVersion !== 0 ? this.matchesSdk(t.sdkVersionTargeting) : true;
    const abi = this.abis.length === 0 || this.matchesAbi(t.abiTargeting);
    const multi = this.abis.length === 0 || this.matchesMultiAbi(t.multiAbiTargeting);
    const density = this.density === 0 || this.matchesDensity(t.screenDensityTargeting);
    const tcf = this.spec.glExtensions.length === 0 || this.matchesTextureFormat(t.textureCompressionFormatTargeting);
    const runtime = !this.hasSdkRuntime || this.matchesSdkRuntime(t.sdkRuntimeTargeting);
    return sdk && abi && multi && density && tcf && runtime;
  }

  /** @throws {IncompatibleDeviceError} If the device cannot be served by the variant at all */
  checkCompatibleWithVariant(targeting: VariantTargeting | undefined): void {
    const t = targeting ?? ({} as VariantTargeting);
    if (this.sdkVersion !== 0) {
      this.checkSdk(t.sdkVersionTargeting);
    }
    if (this.abis.length) {
      this.checkAbi(t.abiTargeting);
      this.checkMultiAbi(t.multiAbiTargeting);
    }
    if (this.spec.glExtensions.length) {
      this.checkTextureFormat(t.textureCompressionFormatTargeting);
    }
  }

  // --- APK level ---

  /** Whether the split APK targeting matches the device. */
  matchesApk(targeting: ApkTargeting | undefined): boolean {
    const t = targeting ?? ({} as ApkTargeting);
    return (
      this.matchesSdk(t.sdkVersionTargeting) &&
      this.matchesAbi(t.abiTargeting) &&
      this.matchesMultiAbi(t.multiAbiTargeting) &&
      this.matchesDensity(t.screenDensityTargeting) &&
      this.matchesLanguage(t.languageTargeting) &&
      this.matchesTextureFormat(t.textureCompressionFormatTargeting)
    );
  }

  /** @throws {IncompatibleDeviceError} If the device cannot be served by the split APK at all */
  checkCompatibleWithApk(targeting: ApkTargeting | undefined): void {
    const t = targeting ?? ({} as ApkTargeting);
    if (this.sdkVersion !== 0) {
      this.checkSdk(t.sdkVersionTargeting);
    }
    if (this.abis.length) {
      this.checkAbi(t.abiTargeting);
      this.checkMultiAbi(t.multiAbiTargeting);
    }
    if (this.spec.glExtensions.length) {
      this.checkTextureFormat(t.textureCompressionFormatTargeting);
    }
  }

  // --- module level ---

  /** Whether the module delivery conditions (SDK, device features, OpenGL) match the device. */
  matchesModule(targeting: ModuleTargeting | undefined): boolean {
    const t = targeting ?? ({} as ModuleTargeting);
    const sdk = this.sdkVersion === 0 || this.matchesSdk(t.sdkVersionTargeting);
    const featureTargetings = t.deviceFeatureTargeting ?? [];
    const featuresPresent = this.spec.deviceFeatures.length > 0;
    return (
      sdk &&
      (!featuresPresent || (this.matchesDeviceFeatures(featureTargetings) && this.matchesOpenGl(featureTargetings)))
    );
  }

  /** Whether the device is able to run SDK sandbox (privacy sandbox) variants. */
  get supportsSdkRuntime(): boolean {
    if (this.spec.sdkRuntime) {
      return this.spec.sdkRuntime.supported;
    }
    return this.sdkVersion === 0 || this.sdkVersion >= SDK_SANDBOX_MIN_VERSION;
  }

  // --- dimension implementations ---

  private matchesSdk(targeting: SdkVersionTargeting | undefined): boolean {
    const values = targeting?.value ?? [];
    if (values.length > 1) {
      throw new InvalidApksError('Found more than one SDK version value in the variant targeting.');
    }
    const value: SdkVersion = values[0] ?? ({} as SdkVersion);
    if (!this.matchesDeviceSdk(value)) {
      return false;
    }
    for (const alt of targeting?.alternatives ?? []) {
      // A better alternative is one the device satisfies with a higher minimum SDK.
      if (this.matchesDeviceSdk(alt) && alt.min !== undefined && alt.min > (value.min ?? 0)) {
        return false;
      }
    }
    return true;
  }

  private matchesDeviceSdk(value: SdkVersion): boolean {
    const preRelease = this.codename !== RELEASE_CODENAME;
    if (preRelease && value.min === PRE_RELEASE_SDK) {
      return true;
    }
    return value.min === undefined || value.min <= this.sdkVersion;
  }

  private checkSdk(targeting: SdkVersionTargeting | undefined): void {
    const value = targeting?.value?.[0] ?? ({} as SdkVersion);
    if (![value, ...(targeting?.alternatives ?? [])].some((v) => this.matchesDeviceSdk(v))) {
      throw new IncompatibleDeviceError(`SDK version (${this.spec.sdkVersion}) of the device is not supported.`);
    }
  }

  private matchesAbi(targeting: AbiTargeting | undefined): boolean {
    if (!targeting || (!targeting.value.length && !targeting.alternatives.length)) {
      return true;
    }
    const values = aliasSet(targeting.value);
    const alternatives = aliasSet(targeting.alternatives);
    assertDisjoint(values, alternatives);
    for (const abi of this.abis) {
      const alias = abiAlias(abi);
      if (values.has(alias)) {
        return true;
      }
      if (alternatives.has(alias)) {
        return false;
      }
    }
    return values.size === 0;
  }

  private checkAbi(targeting: AbiTargeting | undefined): void {
    if (!targeting || (!targeting.value.length && !targeting.alternatives.length)) {
      return;
    }
    const all = new Set([...targeting.value, ...targeting.alternatives].map((a) => ABI_ALIAS_TO_PLATFORM[a.alias]));
    if (!this.abis.some((abi) => all.has(abi))) {
      throw new IncompatibleDeviceError(
        `The app doesn't support ABI architectures of the device. ` +
          `Device ABIs: [${this.abis.join(', ')}], app ABIs: [${[...all].join(', ')}].`,
      );
    }
  }

  private get deviceAbiAliases(): Set<Abi_AbiAlias> {
    return new Set(this.abis.map(abiAlias));
  }

  private matchesMultiAbi(targeting: MultiAbiTargeting | undefined): boolean {
    if (!targeting || (!targeting.value.length && !targeting.alternatives.length)) {
      return true;
    }
    const values = targeting.value.map(multiAbiSet);
    const device = this.deviceAbiAliases;
    if (!values.some((v) => isSubset(v, device))) {
      return false;
    }
    const alternatives = targeting.alternatives.map(multiAbiSet);
    return !alternatives.some(
      (alt) => isSubset(alt, device) && values.every((value) => compareMultiAbi(alt, value) > 0),
    );
  }

  private checkMultiAbi(targeting: MultiAbiTargeting | undefined): void {
    if (!targeting || (!targeting.value.length && !targeting.alternatives.length)) {
      return;
    }
    const all = [...targeting.value, ...targeting.alternatives].map(multiAbiSet);
    const device = this.deviceAbiAliases;
    if (!all.some((s) => isSubset(s, device))) {
      throw new IncompatibleDeviceError(
        'No set of ABI architectures that the app supports is contained in the ABI architecture set of the device. ' +
          `Device ABIs: [${this.abis.join(', ')}].`,
      );
    }
  }

  private matchesDensity(targeting: ScreenDensityTargeting | undefined): boolean {
    const all = [...(targeting?.value ?? []), ...(targeting?.alternatives ?? [])];
    if (!all.length) {
      return true;
    }
    const best = selectBestDensity(all.map(screenDensityToDpi), this.density);
    return (targeting?.value ?? []).map(screenDensityToDpi).includes(best);
  }

  private matchesLanguage(targeting: LanguageTargeting | undefined): boolean {
    if (!targeting || (!targeting.value.length && !targeting.alternatives.length)) {
      return true;
    }
    if (targeting.value.length) {
      return intersects(targeting.value, this.languages);
    }
    // Fallback split: matches unless the device language has its own split.
    return ![...this.languages].every((lang) => targeting.alternatives.includes(lang));
  }

  private matchesTextureFormat(targeting: TextureCompressionFormatTargeting | undefined): boolean {
    if (!targeting || (!targeting.value.length && !targeting.alternatives.length)) {
      return true;
    }
    const values = new Set(targeting.value.map((v) => v.alias));
    const alternatives = new Set(targeting.alternatives.map((v) => v.alias));
    assertDisjoint(values, alternatives);
    const ordered = [...this.textureFormats].sort((a, b) => tcfRank(b) - tcfRank(a));
    for (const format of ordered) {
      if (values.has(format)) {
        return true;
      }
      if (alternatives.has(format)) {
        return false;
      }
    }
    return values.size === 0 && alternatives.size > 0;
  }

  private checkTextureFormat(targeting: TextureCompressionFormatTargeting | undefined): void {
    if (!targeting || (!targeting.value.length && !targeting.alternatives.length)) {
      return;
    }
    if (!targeting.value.length) {
      return; // fallback
    }
    const all = new Set([...targeting.value, ...targeting.alternatives].map((v) => v.alias));
    if (![...this.textureFormats].some((f) => all.has(f))) {
      throw new IncompatibleDeviceError(
        `The app doesn't support texture compression formats of the device. ` +
          `Device formats: [${[...this.textureFormats].map((f) => TcfAlias[f]).join(', ')}].`,
      );
    }
  }

  private get hasSdkRuntime(): boolean {
    return this.spec.sdkRuntime !== undefined;
  }

  private matchesSdkRuntime(targeting: SdkRuntimeTargeting | undefined): boolean {
    return !targeting?.requiresSdkRuntime || Boolean(this.spec.sdkRuntime?.supported);
  }

  private matchesDeviceFeatures(targetings: DeviceFeatureTargeting[]): boolean {
    return targetings
      .map((t) => t.requiredFeature?.featureName ?? '')
      .filter((name) => name !== CONDITIONAL_MODULES_OPEN_GL_NAME)
      .every((name) => this.features.has(name));
  }

  private matchesOpenGl(targetings: DeviceFeatureTargeting[]): boolean {
    const required = targetings
      .map((t) => t.requiredFeature)
      .filter((f) => f?.featureName === CONDITIONAL_MODULES_OPEN_GL_NAME);
    if (required.length > 1) {
      throw new InvalidApksError('More than one OpenGL version requirement found in the module targeting.');
    }
    return required.every((feature) => this.glVersion >= (feature?.featureVersion ?? 0));
  }

  private parseGlVersion(): number {
    const feature = this.spec.deviceFeatures.find((f) => f.startsWith('reqGlEsVersion='));
    return feature ? (decodeInt(feature.substring(feature.indexOf('=') + 1)) ?? 0) : 0;
  }

  /** `DeviceSpecUtils.getDeviceSupportedTextureCompressionFormats` */
  private computeTextureFormats(): Set<TcfAlias> {
    const formats = new Set<TcfAlias>();
    for (const ext of this.spec.glExtensions) {
      const format = GL_EXTENSION_TO_TEXTURE_FORMAT[ext];
      if (format !== undefined) {
        formats.add(format);
      }
    }
    const glEs = this.spec.deviceFeatures
      .filter((f) => f.startsWith(GL_ES_VERSION_FEATURE_PREFIX))
      .map((f) => decodeInt(f.substring(GL_ES_VERSION_FEATURE_PREFIX.length)))
      .filter((v): v is number => v !== undefined);
    // OpenGL ES 3.0+ mandates ETC2.
    if (glEs.length && Math.max(...glEs) >= 0x30000) {
      formats.add(TcfAlias.ETC2);
    }
    return formats;
  }
}

/** `ScreenDensitySelector.selectBestDensity`: picks the density the Android framework would choose. */
export function selectBestDensity(densities: number[], desiredDpi: number): number {
  const desired = desiredDpi === DEFAULT_DENSITY || desiredDpi === ANY_DENSITY ? MDPI : desiredDpi;
  if (desired === NONE_DENSITY) {
    throw new InvalidApksError('Device density cannot be NODPI.');
  }
  const compareOrdered = (lower: number, higher: number): number => {
    if (desired >= higher) {
      return -1;
    }
    if (desired <= lower) {
      return 1;
    }
    return (2 * lower - desired) * higher > desired * desired ? 1 : -1;
  };
  const compare = (a: number, b: number): number => {
    if (a === b) {
      return 0;
    }
    if (a === ANY_DENSITY) {
      return 1;
    }
    if (b === ANY_DENSITY) {
      return -1;
    }
    return a > b ? -compareOrdered(b, a) : compareOrdered(a, b);
  };
  return densities.reduce((best, cur) => (compare(cur, best) > 0 ? cur : best));
}

// --- private helpers ---

function abiAlias(platformName: string): Abi_AbiAlias {
  const alias = ABI_PLATFORM_TO_ALIAS[platformName];
  if (alias === undefined) {
    throw new IncompatibleDeviceError(`Unrecognized ABI '${platformName}' in device spec.`);
  }
  return alias;
}

const abiRank = (a: Abi_AbiAlias) => ARCHITECTURE_ORDERING.indexOf(a);
const tcfRank = (a: TcfAlias) => TEXTURE_COMPRESSION_FORMAT_ORDERING.indexOf(a);

/** Sorts ABIs from the most to the least preferable. */
const sortAbisDesc = (abis: Iterable<Abi_AbiAlias>) => [...abis].sort((a, b) => abiRank(b) - abiRank(a));

const aliasSet = (abis: Abi[]) => new Set(abis.map((abi) => abi.alias));
const multiAbiSet = (m: MultiAbi) => aliasSet(m.abi);
const isSubset = (sub: Set<unknown>, sup: Set<unknown>) => [...sub].every((x) => sup.has(x));
const intersects = <T>(a: Iterable<T>, b: Set<T>) => [...a].some((x) => b.has(x));

function assertDisjoint<T>(values: Set<T>, alternatives: Set<T>): void {
  const both = [...values].filter((v) => alternatives.has(v));
  if (both.length) {
    throw new InvalidApksError(
      `Expected targeting values and alternatives to be mutually exclusive, but both contain: ${both.join(', ')}`,
    );
  }
}

/** `Integer.decode`-like parsing (decimal, 0x hex, leading-zero octal). */
function decodeInt(raw: string): number | undefined {
  const s = raw.trim();
  if (/^-?0[xX][0-9a-fA-F]+$/.test(s) || /^-?[1-9]\d*$|^0$/.test(s)) {
    return Number(s);
  }
  if (/^-?0[0-7]+$/.test(s)) {
    return parseInt(s, 8);
  }
  return undefined;
}
