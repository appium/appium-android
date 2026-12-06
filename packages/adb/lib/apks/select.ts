// Port of bundletool 1.18.3 `ApkMatcher`/`VariantMatcher` selection logic.
import {NEW_DELIVERY_TYPE_MIN_VERSION} from './constants.js';
import {IncompatibleDeviceError, InvalidApksError, UnsupportedApksFeatureError} from './errors.js';
import {DeviceMatcher} from './matchers.js';
import type {ApkDescription, ApkSet, BuildApksResult, ModuleMetadata, Variant} from './proto/commands_pb.js';
import {DeliveryType} from './proto/commands_pb.js';
import type {DeviceSpec} from './proto/devices_pb.js';
import type {ApkTargeting, ModuleTargeting} from './proto/targeting_pb.js';

/** A split APK of the .apks archive selected for the device. */
export interface SelectedApk {
  /** Path inside the .apks archive */
  path: string;
  moduleName: string;
  deliveryType: DeliveryType;
}

/**
 * Selects the APKs to be installed on a device, as `bundletool install-apks` does.
 *
 * @throws {UnsupportedApksFeatureError} If the bundle uses an unsupported feature
 * @throws {IncompatibleDeviceError} If the device cannot be served
 */
export function selectApks(toc: BuildApksResult, spec: DeviceSpec): SelectedApk[] {
  assertSupported(toc);
  const matcher = new DeviceMatcher(spec);
  const variant = matchVariant(toc, matcher);
  const bundleVersion = toc.bundletool?.version ?? '';
  const variantApks = variant ? apksFromVariant(variant, matcher, bundleVersion) : [];
  return [...variantApks, ...apksFromAssetModules(toc, matcher)];
}

/** Compares dotted numeric versions; unparsable (empty) bundle versions count as the latest. */
export function versionAtLeast(version: string, min: string): boolean {
  if (!version) {
    return true;
  }
  const parse = (v: string) => v.split(/[.-]/).map((p) => parseInt(p, 10) || 0);
  const [a, b] = [parse(version), parse(min)];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) {
      return diff > 0;
    }
  }
  return true;
}

function matchVariant(toc: BuildApksResult, matcher: DeviceMatcher): Variant | undefined {
  const all = toc.variant;
  let matching: Variant[];
  if (!matcher.spec.sdkRuntime && matcher.supportsSdkRuntime) {
    matching = matchingVariants(all, matcher);
  } else {
    const requiresRuntime = (v: Variant) => Boolean(v.targeting?.sdkRuntimeTargeting?.requiresSdkRuntime);
    matching = [];
    if (matcher.supportsSdkRuntime) {
      matching = matchingVariants(all.filter(requiresRuntime), matcher);
    }
    if (!matching.length) {
      matching = matchingVariants(
        all.filter((v) => !requiresRuntime(v)),
        matcher,
      );
    }
  }
  if (matching.length > 1) {
    throw new InvalidApksError(`Expected at most one matching variant, but got ${matching.length}.`);
  }
  return matching[0];
}

function matchingVariants(variants: Variant[], matcher: DeviceMatcher): Variant[] {
  const candidates = variants.filter((v) => !isInstantVariant(v));
  for (const variant of candidates) {
    matcher.checkCompatibleWithVariant(variant.targeting);
  }
  return candidates.filter((v) => matcher.matchesVariant(v.targeting));
}

function isInstantVariant(variant: Variant): boolean {
  return variant.apkSet
    .flatMap((set) => set.apkDescription)
    .every((apk) => apk.apkMetadataOneofValue.case === 'instantApkMetadata');
}

function apksFromVariant(variant: Variant, matcher: DeviceMatcher, bundleVersion: string): SelectedApk[] {
  const installTime = variant.apkSet
    .map(moduleOf)
    .filter((meta) => deliveredInstallTime(meta, matcher, bundleVersion))
    .map((meta) => meta.name);
  const modules = withDependencies(variant, new Set(installTime));
  return variant.apkSet.filter((set) => modules.has(moduleOf(set).name)).flatMap((set) => apksFromModule(set, matcher));
}

function apksFromModule(set: ApkSet, matcher: DeviceMatcher): SelectedApk[] {
  const meta = moduleOf(set);
  const matched = set.apkDescription.filter((apk) => {
    matcher.checkCompatibleWithApk(apk.targeting);
    return matcher.matchesApk(apk.targeting);
  });
  // `install-apks` requires one ABI and/or density split per module that has such splits
  const available = abiAndDensityDimensions(set.apkDescription);
  const present = abiAndDensityDimensions(matched);
  const missing = [...available].filter((dim) => !present.has(dim));
  if (missing.length) {
    throw new IncompatibleDeviceError(
      `Missing APKs for [${missing.join(', ')}] dimensions in the module '${meta.name}' for the provided device.`,
    );
  }
  return matched.map((apk) => ({path: apk.path, moduleName: meta.name, deliveryType: meta.deliveryType}));
}

function abiAndDensityDimensions(apks: ApkDescription[]): Set<string> {
  const dimensions = new Set<string>();
  for (const {targeting} of apks) {
    if (targeting?.abiTargeting) {
      dimensions.add('ABI');
    }
    if (targeting?.screenDensityTargeting) {
      dimensions.add('SCREEN_DENSITY');
    }
  }
  return dimensions;
}

function apksFromAssetModules(toc: BuildApksResult, matcher: DeviceMatcher): SelectedApk[] {
  return toc.assetSliceSet
    .filter((slice) => slice.assetModuleMetadata?.deliveryType === DeliveryType.INSTALL_TIME)
    .flatMap(({assetModuleMetadata, apkDescription}) =>
      apkDescription
        .filter((apk) => matcher.matchesApk(apk.targeting))
        .map((apk) => ({
          path: apk.path,
          moduleName: assetModuleMetadata?.name ?? '',
          deliveryType: assetModuleMetadata?.deliveryType ?? DeliveryType.UNKNOWN_DELIVERY_TYPE,
        })),
    );
}

function moduleOf(set: ApkSet): ModuleMetadata {
  if (!set.moduleMetadata) {
    throw new InvalidApksError('An APK set has no module metadata.');
  }
  return set.moduleMetadata;
}

function deliveredInstallTime(meta: ModuleMetadata, matcher: DeviceMatcher, bundleVersion: string): boolean {
  const installTime = versionAtLeast(bundleVersion, NEW_DELIVERY_TYPE_MIN_VERSION)
    ? meta.deliveryType === DeliveryType.INSTALL_TIME
    : !meta.onDemandDeprecated;
  return installTime && matcher.matchesModule(meta.targeting);
}

/** Install-time modules plus (transitively) the modules they depend on; every module depends on base. */
function withDependencies(variant: Variant, requested: Set<string>): Set<string> {
  const adjacency = new Map<string, string[]>();
  for (const set of variant.apkSet) {
    const meta = moduleOf(set);
    adjacency.set(meta.name, [...meta.dependencies, 'base']);
  }
  const result = new Set(requested);
  const visit = (name: string) => {
    for (const dep of adjacency.get(name) ?? []) {
      if (!result.has(dep)) {
        result.add(dep);
        visit(dep);
      }
    }
  };
  requested.forEach(visit);
  return result;
}

/** Unknown/unsupported targeting must fail loudly: silent mis-selection is worse than an error. */
function assertSupported(toc: BuildApksResult): void {
  if (toc.localTestingInfo?.enabled) {
    throw new UnsupportedApksFeatureError('local testing mode');
  }
  const checkApk = (apk: ApkDescription) => assertApkTargetingSupported(apk.targeting);
  toc.variant
    .flatMap((v) => v.apkSet)
    .forEach((set) => {
      set.apkDescription.forEach(checkApk);
      assertModuleTargetingSupported(set.moduleMetadata?.targeting);
    });
  toc.assetSliceSet.flatMap((s) => s.apkDescription).forEach(checkApk);
}

function assertApkTargetingSupported(t: ApkTargeting | undefined): void {
  if (t?.deviceTierTargeting?.value.length || t?.deviceTierTargeting?.alternatives.length) {
    throw new UnsupportedApksFeatureError('device tier targeting');
  }
  if (t?.countrySetTargeting?.value.length || t?.countrySetTargeting?.alternatives.length) {
    throw new UnsupportedApksFeatureError('country set targeting');
  }
  if (t?.deviceGroupTargeting?.value.length || t?.deviceGroupTargeting?.alternatives.length) {
    throw new UnsupportedApksFeatureError('device group targeting');
  }
}

function assertModuleTargetingSupported(t: ModuleTargeting | undefined): void {
  if (t?.deviceGroupTargeting?.value.length) {
    throw new UnsupportedApksFeatureError('device group module targeting');
  }
}
