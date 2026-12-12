// Port of the `bundletool build-apks --mode=universal` pipeline (1.18.3), no bundletool.jar is needed.
// The result is an aligned but unsigned APK.
import {readdir, readFile, stat} from 'node:fs/promises';
import path from 'node:path';

import {fs, tempDir} from '@appium/support';
import {fromBinary, toBinary} from '@bufbuild/protobuf';
import {exec} from 'teen_process';

import {
  BundleConfigSchema,
  type BundleConfig,
  StandaloneConfig_DexMergingStrategy,
  UncompressNativeLibraries_PageAlignment as PageAlignment,
} from '../apks/proto/config_pb.js';
import {log} from '../logger.js';
import {unzipFile} from '../utils/index.js';
import {readAssetsConfig, stripAssetSuffixes} from './assets.js';
import {InvalidBundleError, UnsupportedBundleError} from './errors.js';
import {globToRegExp} from './glob.js';
import {multimapKeyOrder} from './java-order.js';
import {getMergerConfig, mergeManifests} from './manifest-merger.js';
import {BASE_MODULE, type BundleModule, MANIFEST_ENTRY, readModules, selectModulesToFuse} from './module.js';
import {
  addMetaDataResourceId,
  addMetaDataValue,
  buildSplitsXml,
  getAllLanguages,
  injectXmlFileResource,
  removeSplitNames,
} from './proto-edit.js';
import {isVersionAtLeast} from './proto-util.js';
import {ResourceTableSchema, XmlNodeSchema, type ResourceTable, type XmlNode} from './proto/Resources_pb.js';
import {mergeResourceTables} from './resource-merger.js';
import {ANDROID_NS, findChild, getAttribute, getBooleanValue, getStringValue, rootElement} from './xml-util.js';
import {ZipWriter, type AddFileOptions} from './zip-writer.js';

const RESOURCE_TABLE_ENTRY = 'resources.arsc';
const FUSED_MODULES_KEY = 'com.android.dynamic.apk.fused.modules';
const SPLITS_KEY = 'com.android.vending.splits';
const AAPT2_TIMEOUT_MS = 5 * 60 * 1000;
const NATIVE_LIB_PATTERN = /^lib\/[^/]+\/[^/]+\.so$/;
const DEFAULT_ALIGNMENT = 4;
const PROFILE_METADATA_NAMESPACE = 'com.android.tools.build.profiles';
const LEGACY_PROFILE_METADATA_NAMESPACE = 'assets.dexopt';
const PROFILE_APK_DIR = 'assets/dexopt';
const PROFILE_FILES = ['baseline.prof', 'baseline.profm'];
const BUNDLETOOL_METADATA_NAMESPACE = 'com.android.tools.build.bundletool';
const TRANSPARENCY_FILE = 'code_transparency_signed.jwt';
const CURRENT_BUNDLETOOL_VERSION = '1.18.3';
const MIN_SDK_RESOURCE_ID = 0x0101020c;
const EXTRACT_NATIVE_LIBS_RESOURCE_ID = 0x010104ea;
const ANDROID_L_API_LEVEL = 21;
// bundletool applies this list to the bundles built by bundletool < 0.7.3 only
const LEGACY_NO_COMPRESSION_EXTENSIONS = new Set(
  (
    '3g2 3gp 3gpp 3gpp2 aac amr awb gif imy jet jpeg jpg m4a m4v mid midi mkv mp2 mp3 mp4 mpeg mpg ogg png ' +
    'rtttl smf wav webm wma wmv xmf'
  ).split(' '),
);

export interface BuildUniversalApkOptions {
  /** The full path to the aapt2 binary (`convert` command is required) */
  aapt2Path: string;
}

/** A file of the future APK and where it comes from. */
interface ApkFile {
  /** Absolute source path */
  src: string;
  /** Whether it is a resource converted by aapt2 (they are compressed better) */
  isResource: boolean;
  /** Whether the entry must not be compressed */
  stored?: boolean;
}

/**
 * Builds a universal (not split) APK from the given Android App Bundle.
 *
 * @param aabPath - The full path to the .aab file
 * @param dstApkPath - The full path to the resulting unsigned .apk
 * @param opts - Build options
 * @throws {InvalidBundleError} If the bundle is malformed
 * @throws {UnsupportedBundleError} If the bundle uses features that are not supported yet
 */
export async function buildUniversalApk(
  aabPath: string,
  dstApkPath: string,
  opts: BuildUniversalApkOptions,
): Promise<void> {
  const workDir = await tempDir.openDir();
  try {
    const bundleDir = path.join(workDir, 'bundle');
    await unzipFile(aabPath, bundleDir);
    const config = await readBundleConfig(bundleDir);
    const allModules = await readModules(aabPath, bundleDir);
    const modules = selectModulesToFuse(allModules);
    const featureModulesCount = allModules.filter((m) => !m.isAssetModule).length;

    // The split names are only used by split apks
    modules.forEach((m) => removeSplitNames(m.manifest));
    const manifest = mergeModuleManifests(modules, config);
    const dexFiles = await collectDexFiles(modules, manifest, config, featureModulesCount);
    const table = await mergeModuleTables(modules);
    const resFiles = await collectResFiles(modules);

    addMetaDataValue(manifest, FUSED_MODULES_KEY, [...new Set(modules.map((m) => m.name))].sort().join(','));
    const splitsXml = table ? injectSplitsXml(manifest, table, resFiles) : undefined;

    const converted = await convertResources(workDir, opts.aapt2Path, {manifest, table, splitsXml, resFiles});
    const files = await collectApkFiles(modules, converted, dexFiles, bundleDir, config);
    await writeApk(dstApkPath, files, config, manifest);
  } finally {
    await fs.rimraf(workDir);
  }
}

async function readBundleConfig(bundleDir: string): Promise<BundleConfig> {
  const configPath = path.join(bundleDir, 'BundleConfig.pb');
  if (!(await fs.exists(configPath))) {
    throw new InvalidBundleError('BundleConfig.pb cannot be found. Is it a valid .aab bundle?');
  }
  try {
    return fromBinary(BundleConfigSchema, await readFile(configPath));
  } catch (e) {
    throw new InvalidBundleError(`Cannot parse BundleConfig.pb: ${(e as Error).message}`, {cause: e});
  }
}

/** Recursively lists files as POSIX paths relative to the given directory. */
async function listFiles(dir: string): Promise<string[]> {
  if (!(await fs.exists(dir))) {
    return [];
  }
  const entries = await readdir(dir, {recursive: true, withFileTypes: true});
  return entries
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
    .sort();
}

function mergeModuleManifests(modules: readonly BundleModule[], config: BundleConfig): XmlNode {
  const base = modules.find((m) => m.name === BASE_MODULE) as BundleModule;
  const features = modules.filter((m) => m.name !== BASE_MODULE).map((m) => ({name: m.name, manifest: m.manifest}));
  return mergeManifests(base.manifest, features, getMergerConfig(config.bundletool?.version ?? ''));
}

async function mergeModuleTables(modules: readonly BundleModule[]): Promise<ResourceTable | undefined> {
  let merged: ResourceTable | undefined;
  for (const module of modules) {
    const tablePath = path.join(module.dir, 'resources.pb');
    if (!(await fs.exists(tablePath))) {
      continue;
    }
    const table = fromBinary(ResourceTableSchema, await readFile(tablePath));
    if (!merged) {
      merged = table;
      continue;
    }
    try {
      merged = mergeResourceTables(merged, table);
    } catch (e) {
      throw new InvalidBundleError(
        `Failed to merge with resource table of module '${module.name}': ${(e as Error).message}`,
        {cause: e},
      );
    }
  }
  return merged;
}

/** Whether the files have the same content. */
async function sameContent(a: string, b: string): Promise<boolean> {
  const [sa, sb] = await Promise.all([stat(a), stat(b)]);
  return sa.size === sb.size && (await readFile(a)).equals(await readFile(b));
}

/** Adds the file unless the path is taken: the entries of different modules must have the same content. */
async function addFile(files: Map<string, ApkFile>, apkPath: string, file: ApkFile, moduleName: string): Promise<void> {
  const existing = files.get(apkPath);
  if (!existing) {
    files.set(apkPath, file);
  } else if (existing.src !== file.src && !(await sameContent(existing.src, file.src))) {
    throw new InvalidBundleError(
      `Module '${moduleName}' and some other module(s) contain entry '${apkPath}' with different contents.`,
    );
  }
}

/** The files of `res/` of all the modules by their path inside of `res/`. */
async function collectResFiles(modules: readonly BundleModule[]): Promise<Map<string, string>> {
  const files = new Map<string, ApkFile>();
  for (const module of modules) {
    for (const rel of await listFiles(path.join(module.dir, 'res'))) {
      await addFile(files, rel, {src: path.join(module.dir, 'res', rel), isResource: true}, module.name);
    }
  }
  return new Map([...files].map(([rel, file]) => [rel, file.src]));
}

function getMinSdk(manifest: XmlNode): number {
  const root = rootElement(manifest);
  const usesSdk = root && findChild(root, 'uses-sdk');
  const attr = usesSdk?.attribute.find((a) => a.namespaceUri === ANDROID_NS && a.resourceId === MIN_SDK_RESOURCE_ID);
  if (!attr) {
    return 1;
  }
  const item = attr.compiledItem?.value;
  if (item?.case === 'prim' && item.value.oneofValue.case === 'intDecimalValue') {
    return item.value.oneofValue.value;
  }
  const parsed = parseInt(attr.value, 10);
  // A codename of a preview release is newer than any level we care about
  return Number.isNaN(parsed) ? Number.MAX_SAFE_INTEGER : parsed;
}

/** `classes.dex` is 1, `classes7.dex` is 7, anything else is -1. */
function getDexIndex(fileName: string): number {
  const m = /^classes(\d*)\.dex$/.exec(fileName);
  if (!m) {
    return -1;
  }
  return m[1] === '' ? 1 : parseInt(m[1], 10);
}

/**
 * Collects the dex files of the fused modules. Like bundletool does, the dex files of the other modules
 * are renamed to continue the sequence of the base module ones.
 *
 * @returns The apk path to the source file
 */
async function collectDexFiles(
  modules: readonly BundleModule[],
  mergedManifest: XmlNode,
  config: BundleConfig,
  featureModulesCount: number,
): Promise<Map<string, string>> {
  const dexDirs = new Map(modules.map((m) => [m.name, path.join(m.dir, 'dex')]));
  const byModule = new Map<string, string[]>();
  for (const module of modules) {
    const files = await listFiles(dexDirs.get(module.name) as string);
    for (const file of files) {
      if (file.includes('/') || !file.endsWith('.dex')) {
        throw new InvalidBundleError(
          `Only .dex files directly in the dex directory are supported, but found '${file}'`,
        );
      }
    }
    if (files.length) {
      byModule.set(module.name, files);
    }
  }
  const total = [...byModule.values()].reduce((sum, files) => sum + files.length, 0);
  const result = new Map<string, string>();

  // Nothing to rename if there is a single dex file or there are no feature modules
  if (total <= 1 || featureModulesCount <= 1) {
    for (const [name, files] of byModule) {
      for (const file of files) {
        if (result.has(file)) {
          throw new InvalidBundleError(
            `Module '${name}' and some other module(s) contain entry 'dex/${file}' with different contents.`,
          );
        }
        result.set(file, path.join(dexDirs.get(name) as string, file));
      }
    }
    return result;
  }

  const neverMerge =
    config.optimizations?.standaloneConfig?.dexMergingStrategy === StandaloneConfig_DexMergingStrategy.NEVER_MERGE;
  if (!neverMerge && getMinSdk(mergedManifest) < ANDROID_L_API_LEVEL) {
    throw new UnsupportedBundleError(
      `the dex files of several modules would have to be merged because of the minSdkVersion lower than ${ANDROID_L_API_LEVEL}`,
    );
  }

  const baseFiles = byModule.get(BASE_MODULE) ?? [];
  for (const file of baseFiles) {
    result.set(file, path.join(dexDirs.get(BASE_MODULE) as string, file));
  }
  // bundletool takes the modules in the iteration order of a Java hash map
  const others = multimapKeyOrder([...byModule.keys()]).filter((name) => name !== BASE_MODULE);
  let index = 0;
  for (const name of others) {
    const sorted = [...(byModule.get(name) as string[])].sort((a, b) => getDexIndex(a) - getDexIndex(b));
    for (const file of sorted) {
      const position = baseFiles.length + index++;
      result.set(
        position === 0 ? 'classes.dex' : `classes${position + 1}.dex`,
        path.join(dexDirs.get(name) as string, file),
      );
    }
  }
  return result;
}

/** Port of `SplitsXmlInjector` for the standalone (fused) APK. */
function injectSplitsXml(
  manifest: XmlNode,
  table: ResourceTable,
  existingRes: ReadonlyMap<string, string>,
): {path: string; xml: XmlNode} {
  let index = 0;
  while (existingRes.has(`xml/splits${index}.xml`)) {
    index++;
  }
  const resPath = `res/xml/splits${index}.xml`;
  const root = rootElement(manifest);
  const packageAttr = root && getAttribute(root, 'package');
  const packageName = packageAttr && getStringValue(packageAttr);
  const resourceId = injectXmlFileResource(table, packageName ?? '', resPath);
  addMetaDataResourceId(manifest, SPLITS_KEY, resourceId);
  return {path: resPath, xml: buildSplitsXml(getAllLanguages(table))};
}

/**
 * Converts the proto manifest, resource table and `res/` into the binary format with `aapt2 convert`.
 *
 * @returns The directory with the converted files
 */
async function convertResources(
  workDir: string,
  aapt2Path: string,
  input: {
    manifest: XmlNode;
    table?: ResourceTable;
    splitsXml?: {path: string; xml: XmlNode};
    resFiles: ReadonlyMap<string, string>;
  },
): Promise<string> {
  const protoApk = path.join(workDir, 'proto.apk');
  const stored: AddFileOptions = {compress: false};
  const writer = new ZipWriter(protoApk);
  try {
    await writer.addBuffer(MANIFEST_ENTRY, Buffer.from(toBinary(XmlNodeSchema, input.manifest)), stored);
    if (input.table) {
      await writer.addBuffer('resources.pb', Buffer.from(toBinary(ResourceTableSchema, input.table)), stored);
    }
    for (const [rel, src] of input.resFiles) {
      await writer.addFile(`res/${rel}`, src, stored);
    }
    if (input.splitsXml) {
      await writer.addBuffer(input.splitsXml.path, Buffer.from(toBinary(XmlNodeSchema, input.splitsXml.xml)), stored);
    }
    await writer.finish();
  } catch (e) {
    writer.destroy();
    throw e;
  }

  const binaryApk = path.join(workDir, 'binary.apk');
  try {
    await exec(aapt2Path, ['convert', '--output-format', 'binary', '-o', binaryApk, protoApk], {
      timeout: AAPT2_TIMEOUT_MS,
    });
  } catch (e) {
    const err = e as Error & {stderr?: string};
    throw new InvalidBundleError(`aapt2 cannot convert the bundle resources: ${err.stderr || err.message}`, {
      cause: e,
    });
  }
  const convertedDir = path.join(workDir, 'converted');
  await unzipFile(binaryApk, convertedDir);
  return convertedDir;
}

/** Maps APK paths to their sources. The entries of different modules must not conflict. */
async function collectApkFiles(
  modules: readonly BundleModule[],
  convertedDir: string,
  dexFiles: ReadonlyMap<string, string>,
  bundleDir: string,
  config: BundleConfig,
): Promise<Map<string, ApkFile>> {
  const files = new Map<string, ApkFile>();
  for (const rel of await listFiles(convertedDir)) {
    files.set(rel, {src: path.join(convertedDir, rel), isResource: true});
  }
  for (const [name, src] of dexFiles) {
    files.set(name, {src, isResource: false});
  }
  const dirs = [
    ['lib', 'lib/'],
    ['root', ''],
  ] as const;
  for (const module of modules) {
    for (const [dir, prefix] of dirs) {
      for (const rel of await listFiles(path.join(module.dir, dir))) {
        await addFile(files, `${prefix}${rel}`, {src: path.join(module.dir, dir, rel), isResource: false}, module.name);
      }
    }
    const assetPaths = (await listFiles(path.join(module.dir, 'assets'))).map((rel) => `assets/${rel}`);
    const assetsConfig = await readAssetsConfig(module.dir);
    for (const {from, to} of stripAssetSuffixes(assetPaths, assetsConfig, config)) {
      await addFile(files, to, {src: path.join(module.dir, from), isResource: false}, module.name);
    }
  }
  await addBundleMetadataFiles(files, bundleDir);
  return files;
}

/** The files that bundletool copies from `BUNDLE-METADATA` into the standalone APKs. */
async function addBundleMetadataFiles(files: Map<string, ApkFile>, bundleDir: string): Promise<void> {
  const find = async (namespace: string, fileName: string): Promise<string | undefined> => {
    const file = path.join(bundleDir, 'BUNDLE-METADATA', namespace, fileName);
    return (await fs.exists(file)) ? file : undefined;
  };
  for (const fileName of PROFILE_FILES) {
    const src =
      (await find(PROFILE_METADATA_NAMESPACE, fileName)) ?? (await find(LEGACY_PROFILE_METADATA_NAMESPACE, fileName));
    if (src) {
      await addFile(files, `${PROFILE_APK_DIR}/${fileName}`, {src, isResource: false, stored: true}, 'BUNDLE-METADATA');
    }
  }
  // The dex files are never merged here, so the signed code transparency file always goes to the APK
  const transparency = await find(BUNDLETOOL_METADATA_NAMESPACE, TRANSPARENCY_FILE);
  if (transparency) {
    await addFile(files, `META-INF/${TRANSPARENCY_FILE}`, {src: transparency, isResource: false}, 'BUNDLE-METADATA');
  }
}

function extractNativeLibs(manifest: XmlNode): boolean {
  const root = rootElement(manifest);
  const application = root && findChild(root, 'application');
  const attr = application?.attribute.find(
    (a) => a.namespaceUri === ANDROID_NS && a.resourceId === EXTRACT_NATIVE_LIBS_RESOURCE_ID,
  );
  return attr ? getBooleanValue(attr) : true;
}

/**
 * The alignment of the stored native libraries: the one requested in the bundle config,
 * otherwise the default of the bundletool version that built the bundle (16 KiB since 1.17.0).
 */
function getNativeLibAlignment(config: BundleConfig): number {
  switch (config.optimizations?.uncompressNativeLibraries?.alignment) {
    case PageAlignment.PAGE_ALIGNMENT_16K:
      return 16384;
    case PageAlignment.PAGE_ALIGNMENT_64K:
      return 65536;
    case PageAlignment.PAGE_ALIGNMENT_4K:
      return 4096;
  }
  return isVersionAtLeast(config.bundletool?.version || CURRENT_BUNDLETOOL_VERSION, '1.17.0') ? 16384 : 4096;
}

/** Port of the `ModuleSplitSerializer` rules deciding which entries are stored and how they are aligned. */
async function writeApk(
  dstApkPath: string,
  files: Map<string, ApkFile>,
  config: BundleConfig,
  manifest: XmlNode,
): Promise<void> {
  const uncompressedGlobs = (config.compression?.uncompressedGlob ?? []).map(globToRegExp);
  const useLegacyExtensions = !isVersionAtLeast(config.bundletool?.version ?? '', '0.7.3');
  const uncompressNativeLibs = !extractNativeLibs(manifest);
  const nativeLibAlignment = getNativeLibAlignment(config);

  const forceStored = (apkPath: string): boolean => {
    if (apkPath === RESOURCE_TABLE_ENTRY) {
      return true;
    }
    if (apkPath === MANIFEST_ENTRY) {
      return false;
    }
    return (
      uncompressedGlobs.some((re) => re.test(apkPath)) ||
      (uncompressNativeLibs && NATIVE_LIB_PATTERN.test(apkPath)) ||
      (useLegacyExtensions && LEGACY_NO_COMPRESSION_EXTENSIONS.has(path.extname(apkPath).slice(1)))
    );
  };

  const writer = new ZipWriter(dstApkPath);
  try {
    for (const apkPath of [...files.keys()].sort(compareZipPaths)) {
      const {src, isResource, stored} = files.get(apkPath) as ApkFile;
      const isRes = apkPath.startsWith('res/');
      await writer.addFile(apkPath, src, {
        compress:
          stored || forceStored(apkPath)
            ? false
            : {
                level: isResource ? 9 : 6,
                // Like aapt2: resources must gain at least 10%
                keep: (compressed, size) =>
                  isRes ? compressed !== size && compressed + Math.floor(compressed / 10) <= size : compressed < size,
              },
        align: apkPath.endsWith('.so') ? nativeLibAlignment : DEFAULT_ALIGNMENT,
      });
    }
    await writer.finish();
  } catch (e) {
    writer.destroy();
    throw e;
  }
  log.debug(`Written the universal APK '${dstApkPath}' (${(await stat(dstApkPath)).size} bytes)`);
}

/** Orders paths component by component like bundletool `ZipPath` does (`res/anim` < `res/anim-v21`). */
function compareZipPaths(a: string, b: string): number {
  const pa = a.split('/');
  const pb = b.split('/');
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    if (pa[i] !== pb[i]) {
      return pa[i] < pb[i] ? -1 : 1;
    }
  }
  return pa.length - pb.length;
}
