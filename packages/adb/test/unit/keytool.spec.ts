import assert from 'node:assert/strict';
import path from 'node:path';
import {afterEach, beforeEach, describe, it, mock} from 'node:test';

import {fs} from '@appium/support';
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

const {KeyTool} = await import('../../lib/java-tools/keytool.js');

const opts = {keystorePath: 'my.keystore', keyAlias: 'alias', keystorePassword: 'storeSecret'};

describe('KeyTool', function () {
  let sandbox: sinon.SinonSandbox;
  let execStub: sinon.SinonStub;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    sandbox.stub(fs, 'exists').resolves(true);
    execStub = sandbox.stub().resolves({stdout: 'Alias name: alias\nSHA256: AA:BB\n', stderr: ''});
    currentExec = execStub;
  });

  afterEach(function () {
    sandbox.restore();
  });

  describe('create', function () {
    it('should reject an empty or missing alias', function () {
      assert.throws(() => KeyTool.create({...opts, keyAlias: ''}), /alias/);
      assert.throws(() => KeyTool.create({...opts, keyAlias: undefined}), /alias/);
    });

    it('should reject a non-string password and accept an empty one', function () {
      assert.throws(() => KeyTool.create({...opts, keystorePassword: undefined}), /keystore password/);
      KeyTool.create({...opts, keystorePassword: ''});
    });

    it('should reject a missing keystore path', function () {
      assert.throws(() => KeyTool.create({...opts, keystorePath: undefined}), /keystore path/);
    });
  });

  describe('getCertHashes', function () {
    it('should pass the secret via env, a pinned locale and an absolute keystore path', async function () {
      assert.deepEqual(await KeyTool.create({...opts, keystorePath: '-J-XX:OnError=touch x'}).getCertHashes(), {
        sha256: 'aabb',
      });
      const [, args, execOpts] = execStub.firstCall.args;
      assert.deepEqual(args.slice(0, 2), ['-J-Duser.language=en', '-J-Duser.country=US']);
      assert.strictEqual(args[args.indexOf('-keystore') + 1], path.resolve('-J-XX:OnError=touch x'));
      assert.strictEqual(args[args.indexOf('-alias') + 1], 'alias');
      assert.strictEqual(args[args.indexOf('-storepass:env') + 1], 'APPIUM_ADB_STOREPASS');
      assert.ok(args.every((a: string) => !a.includes('Secret')));
      assert.strictEqual(execOpts.env.APPIUM_ADB_STOREPASS, 'storeSecret');
    });

    for (const keyAlias of ['-J-XX:OnError=touch x', '@release']) {
      it(`should never pass the alias '${keyAlias}' in argv`, async function () {
        execStub.resolves({
          stdout: `Alias name: other\nSHA256: 11:11\n\nAlias name: ${keyAlias}\nSHA256: AA:BB\n`,
          stderr: '',
        });
        assert.deepEqual(await KeyTool.create({...opts, keyAlias}).getCertHashes(), {sha256: 'aabb'});
        const [, args] = execStub.firstCall.args;
        assert.ok(!args.includes('-alias') && !args.includes(keyAlias));
      });
    }

    it('should distinguish aliases that differ only by trailing spaces', async function () {
      execStub.resolves({
        stdout: 'Alias name: @release \nSHA256: 11:11\n\nAlias name: @release\nSHA256: AA:BB\n',
        stderr: '',
      });
      assert.deepEqual(await KeyTool.create({...opts, keyAlias: '@release'}).getCertHashes(), {sha256: 'aabb'});
      assert.deepEqual(await KeyTool.create({...opts, keyAlias: '@release '}).getCertHashes(), {sha256: '1111'});
    });

    it('should fail if an unsafe alias is not in the keystore', async function () {
      execStub.resolves({stdout: 'Alias name: other\nSHA256: 11:11\n', stderr: ''});
      await assert.rejects(
        KeyTool.create({...opts, keyAlias: '@release'}).getCertHashes(),
        /cannot be found in the keystore/,
      );
    });

    it('should fail if the keystore does not exist', async function () {
      (fs.exists as sinon.SinonStub).resolves(false);
      await assert.rejects(KeyTool.create(opts).getCertHashes(), /doesn't exist/);
      assert.ok(execStub.notCalled);
    });

    it('should fail if no hashes can be parsed', async function () {
      execStub.resolves({stdout: 'garbage', stderr: ''});
      await assert.rejects(KeyTool.create(opts).getCertHashes(), /Cannot parse the hash/);
    });
  });
});
