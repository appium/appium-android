import assert from 'node:assert/strict';
import path from 'node:path';
import {describe, it, mock} from 'node:test';

import sinon from 'sinon';
import * as teenProcess from 'teen_process';

import * as utilsIndex from '../../lib/utils/index.js';

const javaHome = 'java_home';
let currentExec: (...args: any[]) => any = async () => ({stdout: '', stderr: ''});

mock.module('teen_process', {
  namedExports: {
    ...teenProcess,
    exec: (...args: any[]) => currentExec(...args),
  },
});
mock.module('../../lib/utils/index.js', {
  namedExports: {
    ...utilsIndex,
    getJavaHome: async () => javaHome,
  },
});

const {JarSigner} = await import('../../lib/java-tools/jarsigner.js');

const opts = {
  keystorePath: 'my.keystore',
  keyAlias: 'alias',
  keystorePassword: 'storeSecret',
  keyPassword: 'keySecret',
};

describe('JarSigner', function () {
  describe('create', function () {
    for (const keyAlias of ['-J-XX:OnError=touch x', '@/tmp/args', '', undefined]) {
      it(`should reject the alias ${JSON.stringify(keyAlias)}`, function () {
        assert.throws(() => JarSigner.create({...opts, keyAlias}), /alias/);
      });
    }

    it('should reject non-string secrets', function () {
      assert.throws(() => JarSigner.create({...opts, keystorePassword: undefined}), /keystore password/);
      assert.throws(() => JarSigner.create({...opts, keyPassword: undefined}), /key password/);
    });

    it('should accept empty secrets', function () {
      JarSigner.create({...opts, keystorePassword: '', keyPassword: ''});
    });

    it('should reject a missing keystore path', function () {
      assert.throws(() => JarSigner.create({...opts, keystorePath: undefined}), /keystore path/);
    });
  });

  describe('sign', function () {
    it('should pass only safe values in argv and secrets via env', async function () {
      const execStub = sinon.stub().resolves({stdout: '', stderr: ''});
      currentExec = execStub;
      // the paths could look like launcher options if not made absolute
      await JarSigner.create({...opts, keystorePath: '-J-XX:OnError=touch x'}).sign('@argfile.apk');

      const [cmd, args, execOpts] = execStub.firstCall.args;
      assert.strictEqual(path.basename(cmd, '.exe'), 'jarsigner');
      assert.ok(args.every((a: string) => !a.includes('Secret')));
      assert.deepEqual(args.slice(0, 4), ['-sigalg', 'MD5withRSA', '-digestalg', 'SHA1']);
      assert.strictEqual(args[args.indexOf('-keystore') + 1], path.resolve('-J-XX:OnError=touch x'));
      assert.strictEqual(args[args.indexOf('-storepass:env') + 1], 'APPIUM_ADB_STOREPASS');
      assert.strictEqual(args[args.indexOf('-keypass:env') + 1], 'APPIUM_ADB_KEYPASS');
      assert.deepEqual(args.slice(-2), [path.resolve('@argfile.apk'), 'alias']);
      assert.strictEqual(execOpts.env.APPIUM_ADB_STOREPASS, 'storeSecret');
      assert.strictEqual(execOpts.env.APPIUM_ADB_KEYPASS, 'keySecret');
    });

    it('should propagate jarsigner failures', async function () {
      currentExec = async () => {
        throw new Error('jarsigner failed');
      };
      await assert.rejects(JarSigner.create(opts).sign('app.apk'), /jarsigner failed/);
    });
  });
});
