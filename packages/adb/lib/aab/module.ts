// Discovery of the bundle modules and of the ones that make the universal apk
// (port of `BundleParser.extractModules`, `BuildApksManager.getModulesForStandaloneApks` and `modulesToFuse`).
import {readFile} from 'node:fs/promises';
import path from 'node:path';

import {fs, zip} from '@appium/support';
import {fromBinary} from '@bufbuild/protobuf';

import {InvalidBundleError} from './errors.js';
import {hashMapOrder} from './java-order.js';
import {type XmlAttribute, type XmlNode, XmlNodeSchema} from './proto/Resources_pb.js';
import {
  childElements,
  DIST_NS,
  findChild,
  getAttribute,
  getBooleanValue,
  getStringValue,
  rootElement,
} from './xml-util.js';

export const BASE_MODULE = 'base';
export const MANIFEST_ENTRY = 'AndroidManifest.xml';
const NON_MODULE_DIRECTORIES = new Set(['BUNDLE-METADATA', 'META-INF']);
const ASSET_MODULE_TYPES = new Set(['asset-pack', 'ai-pack']);
const KNOWN_MODULE_TYPES = new Set(['feature', 'ml-pack', 'sdk', ...ASSET_MODULE_TYPES]);

export interface BundleModule {
  name: string;
  /** The module directory in the extracted bundle */
  dir: string;
  manifest: XmlNode;
  isAssetModule: boolean;
  /** Whether it is installed with the app unconditionally */
  isAlwaysInitialInstall: boolean;
  includedInFusing: boolean;
}

/** Names of the top level directories of the bundle in the order of their first appearance in the zip. */
async function listModuleNames(aabPath: string): Promise<string[]> {
  const names: string[] = [];
  await zip.readEntries(aabPath, ({entry}) => {
    const [first, ...rest] = entry.fileName.split('/');
    if (rest.length && !NON_MODULE_DIRECTORIES.has(first) && !names.includes(first)) {
      names.push(first);
    }
  });
  return names;
}

/** @internal */
export function parseModule(name: string, dir: string, manifest: XmlNode): BundleModule {
  const root = rootElement(manifest);
  const moduleElement = root && findChild(root, 'module', DIST_NS);
  const typeAttr = moduleElement && getAttribute(moduleElement, 'type', DIST_NS);
  const type = (typeAttr && getStringValue(typeAttr)) || 'feature';
  if (!KNOWN_MODULE_TYPES.has(type)) {
    throw new InvalidBundleError(`Found invalid type attribute '${type}' for <module> element of '${name}'`);
  }
  const delivery = moduleElement && findChild(moduleElement, 'delivery', DIST_NS);
  let isAlwaysInitialInstall: boolean;
  if (delivery) {
    const installTime = findChild(delivery, 'install-time', DIST_NS);
    const conditions = installTime && findChild(installTime, 'conditions', DIST_NS);
    const hasConditions = conditions ? childElements(conditions).length > 0 : false;
    isAlwaysInitialInstall = Boolean(installTime) && !hasConditions;
  } else {
    // Legacy on-demand attribute; the base module has no delivery information
    const onDemand = moduleElement && getAttribute(moduleElement, 'onDemand', DIST_NS);
    isAlwaysInitialInstall = !(onDemand && getBooleanValue(onDemand));
  }
  const fusing = moduleElement && findChild(moduleElement, 'fusing', DIST_NS);
  const include = fusing?.attribute.find((a) => a.name === 'include');
  if (name !== BASE_MODULE && !include) {
    throw new InvalidBundleError(
      `Unable to determine if the module '${name}' should be fused: missing <dist:fusing> in its manifest`,
    );
  }
  return {
    name,
    dir,
    manifest,
    isAssetModule: ASSET_MODULE_TYPES.has(type),
    isAlwaysInitialInstall,
    includedInFusing: name === BASE_MODULE || getBooleanValue(include as XmlAttribute),
  };
}

/**
 * Reads the modules of the extracted bundle in the order bundletool processes them.
 *
 * @param aabPath - The .aab file (only the list of entries is read)
 * @param bundleDir - The directory the bundle is extracted to
 */
export async function readModules(aabPath: string, bundleDir: string): Promise<BundleModule[]> {
  const names = hashMapOrder(await listModuleNames(aabPath));
  if (!names.includes(BASE_MODULE)) {
    throw new InvalidBundleError(`The '${BASE_MODULE}' module cannot be found in the bundle`);
  }
  const modules: BundleModule[] = [];
  for (const name of names) {
    const dir = path.join(bundleDir, name);
    const manifestPath = path.join(dir, 'manifest', MANIFEST_ENTRY);
    if (!(await fs.exists(manifestPath))) {
      throw new InvalidBundleError(`The '${name}' module has no manifest`);
    }
    modules.push(parseModule(name, dir, fromBinary(XmlNodeSchema, await readFile(manifestPath))));
  }
  return modules;
}

/** The modules that are fused into the universal apk: feature modules and the always installed asset ones. */
export function selectModulesToFuse(modules: readonly BundleModule[]): BundleModule[] {
  const features = modules.filter((m) => !m.isAssetModule);
  const assets = modules.filter((m) => m.isAssetModule && m.isAlwaysInitialInstall);
  return [...features, ...assets].filter((m) => m.includedInFusing);
}
