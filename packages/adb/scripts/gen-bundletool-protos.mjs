// Dev-time only: vendors bundletool protos at a pinned tag and regenerates TS.
// Usage: node scripts/gen-bundletool-protos.mjs
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const TAG = '1.18.3';
const PROTOS = ['commands', 'config', 'device_targeting_config', 'devices', 'targeting'];
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const protoDir = path.join(root, 'proto', 'bundletool');
const outDir = path.join(root, 'lib', 'apks', 'proto');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bundletool-'));
try {
  execFileSync(
    'bash',
    [
      '-c',
      `curl -sfL https://github.com/google/bundletool/archive/refs/tags/${TAG}.tar.gz | tar xz --strip-components=1 -C "${tmp}"`,
    ],
    {stdio: 'inherit'},
  );
  fs.rmSync(protoDir, {recursive: true, force: true});
  fs.mkdirSync(protoDir, {recursive: true});
  for (const name of PROTOS) {
    fs.copyFileSync(path.join(tmp, 'src/main/proto', `${name}.proto`), path.join(protoDir, `${name}.proto`));
  }
  fs.copyFileSync(path.join(tmp, 'LICENSE'), path.join(protoDir, 'LICENSE'));
  fs.writeFileSync(path.join(protoDir, 'VERSION'), `${TAG}\n`);
} finally {
  fs.rmSync(tmp, {recursive: true, force: true});
}

fs.rmSync(outDir, {recursive: true, force: true});
const bin = (n) => path.join(root, '..', '..', 'node_modules', '.bin', n);
const template = JSON.stringify({
  version: 'v2',
  plugins: [{local: bin('protoc-gen-es'), out: outDir, opt: ['target=ts', 'import_extension=js']}],
});
execFileSync(bin('buf'), ['generate', '--template', template, protoDir], {stdio: 'inherit', cwd: root});
// Keep the committed output compliant with the repo formatting rules
execFileSync(bin('oxfmt'), ['-c', path.join(root, '..', '..', 'oxfmt.config.mjs'), outDir], {stdio: 'inherit'});
process.stdout.write(`Generated into ${outDir}\n`);
