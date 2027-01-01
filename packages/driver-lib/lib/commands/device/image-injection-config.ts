import path from 'node:path';

import {fs, util} from '@appium/support';
import {errors} from 'appium/driver.js';
import type {BaseDriver} from 'appium/driver.js';

import type {AndroidDriverConstraints} from '../../capabilities/constraints.js';

/** What these helpers need from the driver. */
type ImageInjectionHost = Pick<BaseDriver<AndroidDriverConstraints>, 'log' | 'opts'>;

const EMULATOR_RESOURCES_ROOT = ['emulator', 'resources'];
const CONFIG_NAME = 'Toren1BD.posters';
const DEFAULT_CONFIG_PAYLOAD_PREFIX = `poster wall
size 2 2
position -0.807 0.320 5.316
rotation 0 -150 0
default poster.png

poster table`;
// The `injectedImageProperties` groups and keys, with the default value of each
const POSTER_TABLE_DEFAULTS = {
  size: {scaleX: 1, scaleY: 1},
  position: {x: 0, y: 0, z: -1.5},
  rotation: {x: 0, y: 0, z: 0},
} as const;

/**
 * Updates the emulator configuration to show the
 * image using the given properties when one opens the Camera app.
 *
 * @param sdkRoot ADB SDK root folder path
 * @returns Promise that resolves to `true` if emulator services restart is needed
 * to load the updated config or `false` if the current config is already up to date
 * or does not need to be updated
 * @throws {errors.InvalidArgumentError} If an `injectedImageProperties` group is not an object,
 * or one of its values is neither a finite number nor a string containing one.
 */
export async function prepareEmulatorForImageInjection(this: ImageInjectionHost, sdkRoot: string): Promise<boolean> {
  const {injectedImageProperties: props} = this.opts;
  if (!props) {
    return false;
  }

  const size = `size ${toPosterValue(props, 'size', 'scaleX')} ${toPosterValue(props, 'size', 'scaleY')}`;
  const position =
    `position ${toPosterValue(props, 'position', 'x')} ${toPosterValue(props, 'position', 'y')} ` +
    `${toPosterValue(props, 'position', 'z')}`;
  const rotation =
    `rotation ${toPosterValue(props, 'rotation', 'x')} ${toPosterValue(props, 'rotation', 'y')} ` +
    `${toPosterValue(props, 'rotation', 'z')}`;
  const payload = `${DEFAULT_CONFIG_PAYLOAD_PREFIX}\n${size}\n${position}\n${rotation}\n`;
  const configPath = path.resolve(sdkRoot, ...EMULATOR_RESOURCES_ROOT, CONFIG_NAME);
  // Whole lines are compared, so 'rotation 0 0 0' does not match 'rotation 0 0 0.5'
  if (
    (await fs.exists(configPath)) &&
    readPosterTableLines(await fs.readFile(configPath, 'utf8'))?.join('\n') === [size, position, rotation].join('\n')
  ) {
    this.log.info(`The image injection config at '${configPath}' is already up to date. Doing nothing`);
    return false;
  }
  await fs.writeFile(configPath, payload, 'utf-8');
  this.log.info(
    `The image injection config at '${configPath}' has been successfully updated with ` +
      `${size}, ${position}, ${rotation}. ` +
      `Expecting further emulator restart to reload the changed config.`,
  );
  return true;
}

// #region Internal helpers

/**
 * Non-numeric values would produce an invalid posters config, so they are rejected
 * before anything is written. Numeric strings (e.g. '10') are written as numbers.
 */
function toPosterValue<G extends keyof typeof POSTER_TABLE_DEFAULTS>(
  props: object,
  group: G,
  key: keyof (typeof POSTER_TABLE_DEFAULTS)[G] & string,
): number {
  const defaultValue = (POSTER_TABLE_DEFAULTS[group] as Record<string, number>)[key];
  const groupValue: unknown = (props as Record<string, unknown>)[group];
  if (groupValue === undefined || groupValue === null) {
    return defaultValue;
  }
  if (!util.isPlainObject(groupValue)) {
    throw new errors.InvalidArgumentError(
      `The 'injectedImageProperties.${group}' value must be an object. ` +
        `${JSON.stringify(groupValue)} has been provided instead`,
    );
  }
  const value = groupValue[key];
  if (value === undefined || value === null) {
    return defaultValue;
  }
  const numericValue = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof numericValue !== 'number' || !Number.isFinite(numericValue)) {
    throw new errors.InvalidArgumentError(
      `The 'injectedImageProperties.${group}.${key}' value must be a finite number. ` +
        `${typeof value === 'number' ? value : JSON.stringify(value)} has been provided instead`,
    );
  }
  return numericValue;
}

/**
 * Returns the non-blank lines of the `poster table` section without trailing whitespace.
 * A BOM, CRLF line endings and other poster sections are ignored.
 * Returns `null` if the config has no `poster table` section or more than one.
 */
function readPosterTableLines(config: string): string[] | null {
  let tableLines: string[] | null = null;
  let isInTable = false;
  for (const rawLine of config.replace(/^\uFEFF/, '').split('\n')) {
    const line = rawLine.trimEnd();
    if (/^poster\s/.test(line)) {
      isInTable = line.slice('poster'.length).trim() === 'table';
      if (isInTable) {
        if (tableLines) {
          return null;
        }
        tableLines = [];
      }
    } else if (isInTable && line) {
      tableLines?.push(line);
    }
  }
  return tableLines;
}

// #endregion
