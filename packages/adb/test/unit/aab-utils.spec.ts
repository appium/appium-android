import assert from 'node:assert/strict';
import path from 'node:path';
import {describe, it} from 'node:test';

import {fs, tempDir} from '@appium/support';

import {ADB} from '../../lib/adb.js';

describe('extractUniversalApk', function () {
  it('should pass keystore passwords to bundletool via files and remove them afterwards', async function () {
    const tmp = await tempDir.openDir();
    try {
      const aab = path.join(tmp, 'app.aab');
      const keystore = path.join(tmp, 'my.keystore');
      await fs.writeFile(aab, 'aab');
      await fs.writeFile(keystore, 'ks');

      const adb = new ADB();
      adb.initAapt2 = async () => ({}) as any;
      adb.binaries = {aapt2: 'aapt2'} as typeof adb.binaries;
      let seenArgs: string[] = [];
      const seenContents: Record<string, string> = {};
      let seenFiles: string[] = [];
      adb.execBundletool = async (args: string[]) => {
        seenArgs = args;
        for (const flag of ['--ks-pass', '--key-pass']) {
          const value = args[args.indexOf(flag) + 1];
          const file = value.replace(/^file:/, '');
          seenFiles.push(file);
          seenContents[flag] = await fs.readFile(file, 'utf8');
        }
        throw new Error('stop here');
      };
      await assert.rejects(
        adb.extractUniversalApk(aab, {
          keystore,
          keystorePassword: 'storeSecret',
          keyAlias: 'alias',
          keyPassword: 'keySecret',
        }),
        /stop here/,
      );
      assert.ok(!seenArgs.some((a) => a.includes('storeSecret') || a.includes('keySecret')));
      assert.ok(seenArgs[seenArgs.indexOf('--ks-pass') + 1].startsWith('file:'));
      assert.deepEqual(seenContents, {'--ks-pass': 'storeSecret', '--key-pass': 'keySecret'});
      for (const f of seenFiles) {
        assert.ok(!(await fs.exists(f)));
      }
    } finally {
      await fs.rimraf(tmp);
    }
  });

  it('should reject passwords with line breaks', async function () {
    const tmp = await tempDir.openDir();
    try {
      const aab = path.join(tmp, 'app.aab');
      const keystore = path.join(tmp, 'my.keystore');
      await fs.writeFile(aab, 'aab');
      await fs.writeFile(keystore, 'ks');
      const adb = new ADB();
      await assert.rejects(
        adb.extractUniversalApk(aab, {keystore, keystorePassword: 'a\nb', keyAlias: 'alias', keyPassword: 'c'}),
        /line breaks/,
      );
    } finally {
      await fs.rimraf(tmp);
    }
  });
});
