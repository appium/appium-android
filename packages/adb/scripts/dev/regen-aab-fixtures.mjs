// Dev-time only (needs Java): regenerates test/fixtures/aab/*.aab and oracle.json.
// The bundles are borrowed from the bundletool test data (Apache-2.0) at the pinned tag, with the big
// payloads trimmed, plus derived variants. The oracle is what `bundletool build-apks --mode=universal` makes of them.
// Usage: npm run build && BUNDLETOOL_JAR=/path/to/bundletool-all-1.18.3.jar npm run regen:aab-fixtures
import {execFile} from 'node:child_process';
import {createHash, sign} from 'node:crypto';
import {mkdir, mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

import {zip} from '@appium/support';
import {create, fromBinary, toBinary} from '@bufbuild/protobuf';

import {ItemSchema, XmlNodeSchema} from '../../build/lib/aab/proto/Resources_pb.js';
import {ZipWriter} from '../../build/lib/aab/zip-writer.js';
import {
  BundleConfigSchema,
  OptimizationsSchema,
  SplitsConfigSchema,
  SplitDimension_Value,
  UncompressDexFilesSchema,
  UncompressNativeLibrariesSchema,
  UncompressDexFiles_UncompressedDexTargetSdk,
} from '../../build/lib/apks/proto/config_pb.js';
import {AssetsSchema} from '../../build/lib/apks/proto/files_pb.js';

const run = promisify(execFile);

const BUNDLETOOL_VERSION = '1.18.3';
const SOURCE_BUNDLES_DIR = path.join(
  'src',
  'test',
  'resources',
  'com',
  'android',
  'tools',
  'build',
  'bundletool',
  'testdata',
  'bundle',
);
const TRIM_THRESHOLD = 4096;
const TRIMMED_SIZE = 1024;
const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIXTURES_DIR = path.join(PACKAGE_ROOT, 'test', 'fixtures', 'aab');

/** Sets a boolean attribute of the first element with the given name in a proto manifest. */
function setBooleanAttribute(node, elementName, attributeName, value) {
  const visit = (n) => {
    if (n.node.case !== 'element') {
      return false;
    }
    const el = n.node.value;
    if (el.name === elementName) {
      const attr = el.attribute.find((a) => a.name === attributeName);
      if (attr) {
        attr.value = String(value);
        attr.compiledItem = create(ItemSchema, {
          value: {case: 'prim', value: {oneofValue: {case: 'booleanValue', value}}},
        });
        return true;
      }
    }
    return el.child.some(visit);
  };
  if (!visit(node)) {
    throw new Error(`<${elementName} ${attributeName}> cannot be found`);
  }
}

/** Sets minSdkVersion of the uses-sdk element in a proto manifest, if there is one. */
function setMinSdk(node, value) {
  const visit = (n) => {
    if (n.node.case !== 'element') {
      return false;
    }
    const el = n.node.value;
    const attr = el.name === 'uses-sdk' && el.attribute.find((a) => a.name === 'minSdkVersion');
    if (attr) {
      attr.value = String(value);
      attr.compiledItem = create(ItemSchema, {
        value: {case: 'prim', value: {oneofValue: {case: 'intDecimalValue', value}}},
      });
      return true;
    }
    return el.child.some(visit);
  };
  visit(node);
}

/** Removes the attribute from the first element with the given name in a proto manifest. */
function removeAttribute(node, elementName, attributeName) {
  const visit = (n) => {
    if (n.node.case !== 'element') {
      return false;
    }
    const el = n.node.value;
    if (el.name === elementName && el.attribute.some((a) => a.name === attributeName)) {
      el.attribute = el.attribute.filter((a) => a.name !== attributeName);
      return true;
    }
    return el.child.some(visit);
  };
  visit(node);
}

/** Applies a change to the proto manifest of a module. */
async function editManifest(dir, moduleName, edit) {
  const file = path.join(dir, moduleName, 'manifest', 'AndroidManifest.xml');
  const manifest = fromBinary(XmlNodeSchema, await readFile(file));
  edit(manifest);
  await writeFile(file, toBinary(XmlNodeSchema, manifest));
}

/** Applies a change to the BundleConfig of the bundle. */
async function editBundleConfig(dir, edit) {
  const file = path.join(dir, 'BundleConfig.pb');
  const config = fromBinary(BundleConfigSchema, await readFile(file));
  edit(config);
  await writeFile(file, toBinary(BundleConfigSchema, config));
}

// Since this version bundletool merges the children of the feature application elements, not just replaces activities
const setLatestVersion = (dir) =>
  editBundleConfig(dir, (config) => {
    config.bundletool = {...config.bundletool, version: BUNDLETOOL_VERSION};
  });

/** Adds the targeted directories (with some files) to the assets of a module. */
async function addTargetedAssets(dir, moduleName, directories) {
  const configFile = path.join(dir, moduleName, 'assets.pb');
  const existing = await readFile(configFile).then(
    (buf) => fromBinary(AssetsSchema, buf),
    () => create(AssetsSchema),
  );
  const added = [];
  for (const {path: dirPath, targeting} of directories) {
    await mkdir(path.join(dir, moduleName, dirPath), {recursive: true});
    await writeFile(path.join(dir, moduleName, dirPath, 'test.bin'), `content of ${dirPath}\n`);
    added.push({path: dirPath, targeting});
  }
  const config = create(AssetsSchema, {directory: [...existing.directory, ...added]});
  await writeFile(configFile, toBinary(AssetsSchema, config));
}

/** Configures the suffix stripping of the dimensions of the bundle. */
const setSuffixStripping = (dir, dimensions) =>
  editBundleConfig(dir, (config) => {
    config.optimizations ??= create(OptimizationsSchema);
    config.optimizations.splitsConfig = create(SplitsConfigSchema, {
      splitDimension: dimensions.map(([value, enabled, defaultSuffix]) => ({
        value,
        suffixStripping: {enabled, defaultSuffix},
      })),
    });
  });

const ASTC = 9;
const ETC2 = 10;
const TEXTURES = [
  {path: 'assets/textures#tcf_astc', targeting: {textureCompressionFormat: {value: [{alias: ASTC}]}}},
  {path: 'assets/textures#tcf_etc2', targeting: {textureCompressionFormat: {value: [{alias: ETC2}]}}},
];
const TIERS = [
  {path: 'assets/levels#tier_0', targeting: {deviceTier: {value: [{value: 0}]}}},
  {path: 'assets/levels#tier_1', targeting: {deviceTier: {value: [{value: 1}]}}},
];

/** A JWS signed with a throwaway key: bundletool wants a certificate chain in it. */
async function makeJws(workDir, payload) {
  const keyFile = path.join(workDir, 'jws-key.pem');
  const certFile = path.join(workDir, 'jws-cert.pem');
  await run(
    'openssl',
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes'].concat([
      '-keyout',
      keyFile,
      '-out',
      certFile,
      '-subj',
      '/CN=fixture',
      '-days',
      '36500',
    ]),
  );
  const der = Buffer.from((await readFile(certFile, 'utf8')).replace(/-----[A-Z ]+-----|\s/g, ''), 'base64');
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const data = `${encode({alg: 'RS256', x5c: [der.toString('base64')]})}.${encode(payload)}`;
  const signature = sign('sha256', Buffer.from(data), await readFile(keyFile));
  await Promise.all([rm(keyFile), rm(certFile)]);
  return `${data}.${signature.toString('base64url')}`;
}

/** Adds the signed list of the code files of the bundle, which bundletool verifies. */
async function addCodeTransparency(dir, {jar}) {
  // bundletool also lists the dex file of the archived apps from its own sources
  const archivedDex = 'com/android/tools/build/bundletool/archive/dex/0_0_0/classes.dex';
  const {stdout} = await run('unzip', ['-p', jar, archivedDex], {encoding: 'buffer', maxBuffer: 1 << 26});
  const codeRelatedFile = [
    {bundletoolRepoPath: `/${archivedDex}`, type: 'DEX', sha256: createHash('sha256').update(stdout).digest('hex')},
  ];
  for (const rel of await listFiles(dir)) {
    const isDex = /^[^/]+\/dex\/[^/]+\.dex$/.test(rel);
    const isLib = /^[^/]+\/lib\/.+\.so$/.test(rel);
    if (isDex || isLib) {
      const sha256 = createHash('sha256')
        .update(await readFile(path.join(dir, rel)))
        .digest('hex');
      codeRelatedFile.push(
        isDex
          ? {path: rel, type: 'DEX', sha256}
          : {path: rel, type: 'NATIVE_LIBRARY', apkPath: rel.slice(rel.indexOf('/') + 1), sha256},
      );
    }
  }
  const jws = await makeJws(dir, {codeRelatedFile, version: 1});
  await addMetadata(dir, {'com.android.tools.build.bundletool/code_transparency_signed.jwt': jws});
}

/** Puts files into BUNDLE-METADATA of the bundle. */
async function addMetadata(dir, files) {
  for (const [rel, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, 'BUNDLE-METADATA', rel)), {recursive: true});
    await writeFile(path.join(dir, 'BUNDLE-METADATA', rel), content);
  }
}

/** A bundle that asks for the uncompressed dex files and has the given minSdkVersion. */
function uncompressDexFixture(minSdk, targetSdk) {
  return {
    source: 'install-time-permanent-modules',
    mutate: async (dir) => {
      for (const entry of await readdir(dir, {withFileTypes: true})) {
        if (entry.isDirectory() && entry.name !== 'BUNDLE-METADATA' && entry.name !== 'META-INF') {
          await editManifest(dir, entry.name, (m) => setMinSdk(m, minSdk));
        }
      }
      await editBundleConfig(dir, (config) => {
        config.optimizations = create(OptimizationsSchema, {
          ...config.optimizations,
          uncompressDexFiles: create(UncompressDexFilesSchema, {enabled: true, uncompressedDexTargetSdk: targetSdk}),
        });
      });
    },
  };
}

/**
 * The fixtures: `source` is a bundle of the bundletool test data, `mutate` derives a variant from it.
 */
const FIXTURES = {
  // `runtime` is install-time, but not fused
  'watch-face': {source: 'watch-face-from-tool'},
  // the same, with `runtime` (native libs, more dex files) fused into the universal apk
  'watch-face-fused-runtime': {
    source: 'watch-face-from-tool',
    mutate: (dir) => editManifest(dir, 'runtime', (m) => setBooleanAttribute(m, 'fusing', 'include', true)),
  },
  // the base and three fused feature modules
  'install-time-modules': {source: 'install-time-permanent-modules'},
  // the same bundles as if they were built by the current bundletool
  'watch-face-fused-runtime-latest': {
    source: 'watch-face-from-tool',
    mutate: async (dir) => {
      await editManifest(dir, 'runtime', (m) => setBooleanAttribute(m, 'fusing', 'include', true));
      await setLatestVersion(dir);
    },
  },
  'install-time-modules-latest': {source: 'install-time-permanent-modules', mutate: setLatestVersion},
  // the targeted assets of the default texture format and tier are kept, their suffixes are removed
  'asset-suffix-stripping': {
    source: 'watch-face-from-tool',
    mutate: async (dir) => {
      await addTargetedAssets(dir, 'base', [...TEXTURES, ...TIERS]);
      await setSuffixStripping(dir, [
        [SplitDimension_Value.TEXTURE_COMPRESSION_FORMAT, true, 'astc'],
        [SplitDimension_Value.DEVICE_TIER, true, ''],
      ]);
    },
  },
  // the assets of the other texture format are dropped, but the suffix stays
  'asset-default-suffix-only': {
    source: 'watch-face-from-tool',
    mutate: async (dir) => {
      await addTargetedAssets(dir, 'base', TEXTURES);
      await setSuffixStripping(dir, [[SplitDimension_Value.TEXTURE_COMPRESSION_FORMAT, false, 'etc2']]);
    },
  },
  // bundletool does not store the dex files of the universal apk, whatever the config and minSdkVersion say
  'uncompress-dex-q': uncompressDexFixture(29, UncompressDexFiles_UncompressedDexTargetSdk.UNSPECIFIED),
  'uncompress-dex-t-sdk33': uncompressDexFixture(33, UncompressDexFiles_UncompressedDexTargetSdk.SDK_33),
  // the native libraries are not stored if the manifest does not say so, whatever the config asks for
  'uncompress-native-libs': {
    source: 'watch-face-from-tool',
    mutate: async (dir) => {
      await editManifest(dir, 'runtime', (m) => setBooleanAttribute(m, 'fusing', 'include', true));
      await editManifest(dir, 'base', (m) => removeAttribute(m, 'application', 'extractNativeLibs'));
      await editBundleConfig(dir, (config) => {
        config.optimizations = create(OptimizationsSchema, {
          ...config.optimizations,
          uncompressNativeLibraries: create(UncompressNativeLibrariesSchema, {enabled: true}),
        });
      });
    },
  },
  // the baseline profile and the code transparency file of the bundle metadata
  'bundle-metadata': {
    source: 'watch-face-from-tool',
    mutate: (dir) =>
      addMetadata(dir, {
        'com.android.tools.build.profiles/baseline.prof': 'prof\n'.repeat(300),
        'com.android.tools.build.profiles/baseline.profm': 'profm\n',
      }),
    // after the code files are final
    finalize: addCodeTransparency,
  },
  // the legacy location of the baseline profile
  'bundle-metadata-legacy': {
    source: 'watch-face-from-tool',
    mutate: (dir) => addMetadata(dir, {'assets.dexopt/baseline.prof': 'legacy prof\n'}),
  },
};

/**
 * Downloads the pinned bundletool sources.
 *
 * @returns {Promise<string>} The directory with the `<name>.aab` test bundles
 */
async function fetchSourceBundles(dstDir) {
  const url = `https://github.com/google/bundletool/archive/refs/tags/${BUNDLETOOL_VERSION}.tar.gz`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Cannot download ${url}: ${response.status} ${response.statusText}`);
  }
  const archive = path.join(dstDir, 'sources.tar.gz');
  await writeFile(archive, Buffer.from(await response.arrayBuffer()));
  await run('tar', ['-xzf', archive, '--strip-components=1', '-C', dstDir]);
  return path.join(dstDir, SOURCE_BUNDLES_DIR);
}

/** Lists the files of a directory recursively as POSIX paths. */
async function listFiles(dir) {
  const entries = await readdir(dir, {recursive: true, withFileTypes: true});
  return entries
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
    .sort();
}

/** Trims the big payloads (dex, native libs) and the jar signature, which is invalid after the edits. */
async function trim(dir) {
  for (const rel of await listFiles(dir)) {
    const file = path.join(dir, rel);
    if (/^META-INF\/[^/]+\.(SF|RSA|DSA|EC)$/.test(rel) || rel === 'META-INF/MANIFEST.MF') {
      await rm(file);
    } else if (/\/(dex|lib)\//.test(rel)) {
      const content = await readFile(file);
      if (content.length > TRIM_THRESHOLD) {
        await writeFile(file, content.subarray(0, TRIMMED_SIZE));
      }
    }
  }
}

/** Zips the directory deterministically. Bundletool rejects directory entries. */
async function zipDir(dir, dstPath) {
  const writer = new ZipWriter(dstPath);
  for (const rel of await listFiles(dir)) {
    await writer.addFile(rel, path.join(dir, rel), {compress: {level: 9, keep: (c, s) => c < s}});
  }
  await writer.finish();
}

/** Reads the entries of the universal apk made by bundletool. */
async function readApkEntries(apkPath) {
  const entries = [];
  await zip.readEntries(apkPath, ({entry}) => {
    entries.push({
      name: entry.fileName,
      method: entry.compressionMethod,
      size: entry.uncompressedSize,
      compressedSize: entry.compressedSize,
      crc: entry.crc32,
    });
  });
  return entries;
}

async function aapt2Version(aapt2) {
  const {stdout, stderr} = await run(aapt2, ['version']);
  return (stdout || stderr).trim();
}

async function main() {
  const jar = process.env.BUNDLETOOL_JAR;
  const aapt2 = process.env.AAPT2;
  if (!jar || !aapt2) {
    throw new Error('Set BUNDLETOOL_JAR to bundletool-all-1.18.3.jar and AAPT2 to the aapt2 binary path');
  }
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'aab-fixtures-'));
  try {
    const sourcesRoot = path.join(tmpDir, 'sources');
    await mkdir(sourcesRoot);
    const sources = await fetchSourceBundles(sourcesRoot);
    await mkdir(FIXTURES_DIR, {recursive: true});
    for (const file of await readdir(FIXTURES_DIR)) {
      if (file.endsWith('.aab')) {
        await rm(path.join(FIXTURES_DIR, file));
      }
    }
    const oracle = {bundletool: BUNDLETOOL_VERSION, aapt2: await aapt2Version(aapt2), fixtures: {}};
    for (const [name, {source, mutate, finalize}] of Object.entries(FIXTURES)) {
      const workDir = path.join(tmpDir, name);
      await zip.extractAllTo(path.join(sources, `${source}.aab`), workDir);
      await mutate?.(workDir);
      await trim(workDir);
      await finalize?.(workDir, {jar});
      const aab = path.join(FIXTURES_DIR, `${name}.aab`);
      await zipDir(workDir, aab);
      const apks = path.join(tmpDir, `${name}.apks`);
      await run('java', [
        '-jar',
        jar,
        'build-apks',
        `--bundle=${aab}`,
        `--output=${apks}`,
        '--mode=universal',
        `--aapt2=${aapt2}`,
      ]);
      const apksDir = path.join(tmpDir, `${name}-apks`);
      await zip.extractAllTo(apks, apksDir);
      oracle.fixtures[name] = await readApkEntries(path.join(apksDir, 'universal.apk'));
      process.stdout.write(`${name}: ${oracle.fixtures[name].length} entries\n`);
    }
    // one entry per line to keep the diffs readable
    const lines = Object.entries(oracle.fixtures).map(
      ([name, entries]) =>
        `    ${JSON.stringify(name)}: [\n${entries.map((e) => `      ${JSON.stringify(e)}`).join(',\n')}\n    ]`,
    );
    const json =
      `{\n  "bundletool": ${JSON.stringify(oracle.bundletool)},\n  "aapt2": ${JSON.stringify(oracle.aapt2)},\n` +
      `  "fixtures": {\n${lines.join(',\n')}\n  }\n}\n`;
    await writeFile(path.join(FIXTURES_DIR, 'oracle.json'), json);
  } finally {
    await rm(tmpDir, {recursive: true, force: true});
  }
}

await main();
