import {util} from '@appium/support';
import type {AppiumLogger} from '@appium/types';
import type {LogEntry} from 'appium-adb';
import {errors} from 'appium/driver.js';

export type {LogEntry};

export const ADB_SHELL_FEATURE = 'adb_shell';
export const ADB_LISTEN_ALL_NETWORK_FEATURE = 'adb_listen_all_network';
export const GET_SERVER_LOGS_FEATURE = 'get_server_logs';
export const SET_STYLUS_HANDWRITING_FEATURE = 'set_stylus_handwriting';
const COLOR_CODE_PATTERN = /\u001b\[(\d+(;\d+)*)?m/g; // eslint-disable-line no-control-regex

/**
 * Runs one teardown step so that its failure neither masks a session startup error nor skips later cleanup.
 *
 * Never throws: if the step throws or rejects, only the error's message is logged, as a warning.
 *
 * @param log - Logger that receives the warning
 * @param action - What the step does, worded to complete the sentence "Cannot <action>"
 * @param step - The cleanup to run. A returned promise is awaited
 */
export async function runCleanup(log: Pick<AppiumLogger, 'warn'>, action: string, step: () => unknown): Promise<void> {
  try {
    await step();
  } catch (err) {
    log.warn(`Cannot ${action}. Original error: ${err instanceof Error ? err.message : String(err)}`);
  }
}

interface LogEntryWithPrefix {
  message: string;
  prefix?: string;
  timestamp?: number;
  level?: string;
}

/**
 * Assert the presence of particular keys in the given object
 *
 * @param argNames one or more key names
 * @param opts the object to check
 * @returns the same given object
 */
export function requireArgs(argNames: string | string[], opts: Record<string, any>): Record<string, any> {
  for (const argName of Array.isArray(argNames) ? argNames : [argNames]) {
    if (util.isPlainObject(opts) && !Object.hasOwn(opts, argName)) {
      throw new errors.InvalidArgumentError(`'${argName}' argument must be provided`);
    }
  }
  return opts;
}

/**
 * Parses a capability into an array of strings
 *
 * @param cap - The capability to parse: a string, a JSON array string or an array
 * @returns The parsed capability
 * @throws {Error} If the value is not a string or an array, or if any array item is not a string
 */
export function parseArray(cap: unknown): string[] {
  let items: unknown = cap;
  if (typeof cap === 'string') {
    try {
      items = JSON.parse(cap);
    } catch {}
    if (!Array.isArray(items)) {
      return [cap];
    }
  }
  if (!Array.isArray(items)) {
    throw new Error(`must provide a string or JSON Array; received ${String(cap)}`);
  }
  if (!items.every((item) => typeof item === 'string')) {
    throw new Error('all array items must be strings');
  }
  return items;
}

/**
 * Converts a native log entry to a Selenium log entry
 *
 * @param x - The native log entry
 * @returns The Selenium log entry
 */
export function nativeLogEntryToSeleniumEntry(x: LogEntryWithPrefix): LogEntry {
  const msg = util.isEmpty(x.prefix) ? x.message : `[${x.prefix}] ${x.message}`;
  return toLogRecord(x.timestamp ?? Date.now(), msg.replace(COLOR_CODE_PATTERN, ''));
}

/**
 * Converts a timestamp and message to a Selenium log entry
 *
 * @see {@link https://github.com/SeleniumHQ/selenium/blob/0d425676b3c9df261dd641917f867d4d5ce7774d/java/client/src/org/openqa/selenium/logging/LogEntry.java}
 * @param timestamp
 * @param message
 * @param level
 * @returns
 */
export function toLogRecord(timestamp: number, message: string, level: string = 'ALL'): LogEntry {
  return {
    timestamp,
    level: level as any,
    message,
  };
}
