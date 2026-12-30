appium-adb
==========

[![NPM version](http://img.shields.io/npm/v/appium-adb.svg)](https://npmjs.org/package/appium-adb)
[![Downloads](http://img.shields.io/npm/dm/appium-adb.svg)](https://npmjs.org/package/appium-adb)

A wrapper over [Android Debugger Bridge](https://developer.android.com/tools/adb), implemented using ES6
and along with `async/await`. This package is mainly used by Appium to perform all adb operations on Android devices.

Devices must run Android 8.0 (API level 26) or later.

## Installing

```bash
npm install appium-adb
```

## Watch

```bash
npm run dev
```

## Test

### unit tests

```bash
npm run test
```

### functional tests

Start an emulator and set `ANDROID_AVD` to its virtual device name.
The default name is `Android Emulator`.

```bash
npm run test:e2e
```

## Usage:

example:

```js
import { ADB } from 'appium-adb';

const adb = await ADB.createADB({logLevel: 'info'});
console.log(await adb.getProcessIdsByName('com.android.phone'));
```

`logLevel` affects the shared Appium logger, not an individual ADB instance.
See [`ADBOptions.logLevel`](./lib/types.ts) for details.
