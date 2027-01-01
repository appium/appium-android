import path from 'node:path';

import {util, logger} from '@appium/support';
import {DOMParser} from '@xmldom/xmldom';
import {asyncmap} from 'asyncbox';
import {select as xpathSelect} from 'xpath';

import {
  STORAGE_REQ_TIMEOUT_MS,
  GOOGLEAPIS_CDN,
  ARCH,
  CPU,
  APPLE_ARM_SUFFIXES,
  NEW_CD_VERSION_FORMAT_MAJOR_VERSION,
} from '../constants.js';
import type {AdditionalDriverDetails, ChromedriverDetails, ChromedriverDetailsMapping} from '../types.js';
import {retrieveData} from '../utils.js';

const log = logger.getLogger('ChromedriverGoogleapisStorageClient');
const MAX_PARALLEL_DOWNLOADS = 5;
const MAX_CONSECUTIVE_NOTES_TIMEOUTS = 3;
const TIMEOUT_ERROR_CODES = ['ECONNABORTED', 'ETIMEDOUT'];

/**
 * Finds a child node in an XML node by name and/or text content
 *
 * @param parent - The parent XML node to search in
 * @param childName - Optional child node name to match
 * @param text - Optional text content to match
 * @returns The matching child node or null if not found
 */
export function findChildNode(
  parent: Node | Attr,
  childName: string | null = null,
  text: string | null = null,
): Node | Attr | null {
  if (!childName && !text) {
    return null;
  }
  if (!parent.hasChildNodes()) {
    return null;
  }

  for (let childNodeIdx = 0; childNodeIdx < parent.childNodes.length; childNodeIdx++) {
    const childNode = parent.childNodes[childNodeIdx] as Element | Attr;
    if (childName && !text && childName === childNode.localName) {
      return childNode;
    }
    if (text) {
      const childText = extractNodeText(childNode);
      if (!childText) {
        continue;
      }
      if (childName && childName === childNode.localName && text === childText) {
        return childNode;
      }
      if (!childName && text === childText) {
        return childNode;
      }
    }
  }
  return null;
}

/**
 * Gets additional chromedriver details from chromedriver
 * release notes
 *
 * @param content - Release notes of the corresponding chromedriver
 * @returns AdditionalDriverDetails
 */
export function parseNotes(content: string): AdditionalDriverDetails {
  const result: AdditionalDriverDetails = {};
  const versionMatch = /^\s*[-]+ChromeDriver[\D]+([\d.]+)/im.exec(content);
  if (versionMatch) {
    result.version = versionMatch[1];
  }
  const minBrowserVersionMatch = /^\s*Supports Chrome[\D]+(\d+)/im.exec(content);
  if (minBrowserVersionMatch) {
    result.minBrowserVersion = minBrowserVersionMatch[1];
  }
  return result;
}

/**
 * Parses chromedriver storage XML and returns
 * the parsed results
 *
 * @param xml - The chromedriver storage XML
 * @param shouldParseNotes [true] - If set to `true`
 * then additional information about the drivers up to v73 is going to be
 * parsed and assigned to `this.mapping`
 * @param timeout - Release notes request timeout in milliseconds
 * @returns Promise<ChromedriverDetailsMapping>
 */
export async function parseGoogleapiStorageXml(
  xml: string,
  shouldParseNotes = true,
  timeout = STORAGE_REQ_TIMEOUT_MS,
): Promise<ChromedriverDetailsMapping> {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const driverNodes = xpathSelect(`//*[local-name(.)='Contents']`, doc as unknown as Node) as Array<Node | Attr>;
  log.debug(`Parsed ${driverNodes.length} entries from storage XML`);
  if (driverNodes.length === 0) {
    throw new Error('Cannot retrieve any valid Chromedriver entries from the storage config');
  }

  const mapping: ChromedriverDetailsMapping = {};
  for (const driverNode of driverNodes) {
    const key = extractNodeText(findChildNode(driverNode, 'Key'));
    const cdInfo = key ? parseDriverDetails(key, driverNode) : null;
    if (key && cdInfo) {
      mapping[key] = cdInfo;
    }
  }
  if (shouldParseNotes) {
    await applyReleaseNotes(mapping, driverNodes, timeout);
  }
  log.info(`The total count of entries in the mapping: ${Object.keys(mapping).length}`);
  return mapping;
}

/**
 * Builds the driver info for a single storage entry
 *
 * @param key - The entry key, e.g. `2.46/chromedriver_linux64.zip`
 * @param driverNode - The XML node of the entry
 * @returns The driver info or null if the entry is not a valid chromedriver archive
 */
function parseDriverDetails(key: string, driverNode: Node | Attr): ChromedriverDetails | null {
  const version = key.split('/')[0];
  if (!key.includes('/chromedriver_') || /_debug(_symbols)?\.zip$/.test(key) || !version) {
    return null;
  }

  const etag = extractNodeText(findChildNode(driverNode, 'ETag'));
  if (!etag) {
    log.debug(`The entry '${key}' does not contain the checksum. Skipping it`);
    return null;
  }

  const filename = path.basename(key);
  const osNameMatch = /_([a-z]+)/i.exec(filename);
  if (!osNameMatch) {
    log.debug(`The entry '${key}' does not contain valid OS name. Skipping it`);
    return null;
  }

  const majorVersion = parseInt(version, 10);
  return {
    url: `${GOOGLEAPIS_CDN}/${key}`,
    etag: etag.replace(/^"+|"+$/g, ''),
    version,
    minBrowserVersion: majorVersion > NEW_CD_VERSION_FORMAT_MAJOR_VERSION ? `${majorVersion}` : null,
    os: {
      name: osNameMatch[1],
      arch: filename.includes(ARCH.X64) ? ARCH.X64 : ARCH.X86,
      cpu: APPLE_ARM_SUFFIXES.some((suffix) => filename.includes(suffix)) ? CPU.ARM : CPU.INTEL,
    },
  };
}

/**
 * Sets `minBrowserVersion` from release notes for the drivers whose version does not define it
 *
 * @param mapping - The drivers mapping (will be mutated)
 * @param driverNodes - All entries of the storage XML
 * @param timeout - Request timeout in milliseconds
 */
async function applyReleaseNotes(
  mapping: ChromedriverDetailsMapping,
  driverNodes: Array<Node | Attr>,
  timeout: number,
): Promise<void> {
  const storageKeys = new Set(driverNodes.map((node) => extractNodeText(findChildNode(node, 'Key'))));
  // All archives of the same driver version share the same release notes
  const driversByNotesUrl = new Map<string, ChromedriverDetails[]>();
  for (const [key, cdInfo] of Object.entries(mapping)) {
    if (cdInfo.minBrowserVersion) {
      continue;
    }
    const notesPath = `${cdInfo.version}/notes.txt`;
    if (!storageKeys.has(notesPath)) {
      log.info(`The entry '${key}' does not contain any notes. Skipping it`);
      continue;
    }
    const notesUrl = `${GOOGLEAPIS_CDN}/${notesPath}`;
    driversByNotesUrl.set(notesUrl, [...(driversByNotesUrl.get(notesUrl) ?? []), cdInfo]);
  }

  let consecutiveTimeouts = 0;
  await asyncmap(
    [...driversByNotesUrl],
    async ([notesUrl, drivers]) => {
      if (consecutiveTimeouts >= MAX_CONSECUTIVE_NOTES_TIMEOUTS) {
        log.debug(`Skipping release notes at ${notesUrl} because of the previous timeouts`);
        return;
      }
      try {
        await retrieveAdditionalDriverInfo(notesUrl, drivers, timeout);
        consecutiveTimeouts = 0;
      } catch (e) {
        const err = e as Error & {code?: string};
        consecutiveTimeouts = TIMEOUT_ERROR_CODES.includes(String(err.code)) ? consecutiveTimeouts + 1 : 0;
        log.warn(`Cannot retrieve release notes from ${notesUrl}. Skipping them. Original error: ${err.message}`);
      }
    },
    {concurrency: MAX_PARALLEL_DOWNLOADS},
  );
}

/**
 * Downloads chromedriver release notes and updates the info of the drivers they belong to
 *
 * Mutates `drivers` by setting `minBrowserVersion` if found in notes
 * @param notesUrl - The URL of chromedriver notes
 * @param drivers - The drivers these notes describe (will be mutated)
 * @param timeout - Request timeout in milliseconds
 */
async function retrieveAdditionalDriverInfo(
  notesUrl: string,
  drivers: ChromedriverDetails[],
  timeout: number,
): Promise<void> {
  const notes = await retrieveData(
    notesUrl,
    {
      'user-agent': 'appium',
      accept: '*/*',
    },
    {timeout},
  );
  const {minBrowserVersion} = parseNotes(notes);
  if (!minBrowserVersion) {
    log.debug(`There are no valid release notes at ${notesUrl}. Skipping them`);
    return;
  }
  for (const driver of drivers) {
    driver.minBrowserVersion = minBrowserVersion;
  }
}

function extractNodeText(node: Node | null | undefined): string | null {
  return !node?.firstChild || !util.hasValue(node.firstChild.nodeValue) ? null : node.firstChild.nodeValue;
}
