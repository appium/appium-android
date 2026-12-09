import assert from 'node:assert/strict';
import path from 'node:path';
import {afterEach, beforeEach, describe, it, mock} from 'node:test';

import {fs, util} from '@appium/support';
import sinon from 'sinon';
import * as teenProcess from 'teen_process';

import * as utilsIndex from '../../lib/utils/index.js';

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
    getJavaHome: async () => 'java_home',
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
  let sandbox: sinon.SinonSandbox;
  let execStub: sinon.SinonStub;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    sandbox.stub(fs, 'exists').resolves(true);
    execStub = sandbox.stub().resolves({stdout: '', stderr: ''});
    currentExec = execStub;
  });

  afterEach(function () {
    sandbox.restore();
  });

  describe('create', function () {
    for (const keyAlias of ['-J-XX:OnError=touch x', '@/tmp/args', '', undefined]) {
      it(`should reject the alias ${JSON.stringify(keyAlias)}`, async function () {
        await assert.rejects(JarSigner.create({...opts, keyAlias}), /alias/);
      });
    }

    it('should reject non-string secrets', async function () {
      await assert.rejects(JarSigner.create({...opts, keystorePassword: undefined}), /keystore password/);
      await assert.rejects(JarSigner.create({...opts, keyPassword: undefined}), /key password/);
    });

    it('should accept empty secrets', async function () {
      await JarSigner.create({...opts, keystorePassword: '', keyPassword: ''});
    });

    it('should reject a missing keystore path', async function () {
      await assert.rejects(JarSigner.create({...opts, keystorePath: undefined}), /keystore path/);
    });

    it('should reject a non-existing keystore', async function () {
      (fs.exists as sinon.SinonStub).resolves(false);
      await assert.rejects(JarSigner.create(opts), /doesn't exist/);
    });
  });

  describe('sign', function () {
    it('should pass only safe values in argv and secrets via env', async function () {
      // the paths could look like launcher options if not made absolute
      const jarsigner = await JarSigner.create({...opts, keystorePath: '-J-XX:OnError=touch x'});
      await jarsigner.sign('@argfile.apk');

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
      execStub.rejects(new Error('jarsigner failed'));
      await assert.rejects((await JarSigner.create(opts)).sign('app.apk'), /jarsigner failed/);
    });

    it('should not leak secrets into the thrown error', async function () {
      execStub.callsFake(async (cmd: string, args: string[]) => {
        throw new Error(`Command failed: ${util.quote([cmd, ...args])}`);
      });
      await assert.rejects((await JarSigner.create(opts)).sign('app.apk'), (err: Error) => {
        assert.match(err.message, /Command failed: .*jarsigner/);
        assert.ok(!err.message.includes('Secret'));
        return true;
      });
    });
  });
});
