#!/usr/bin/env node
// Small executable fixture for testing argv, output and process ownership on POSIX hosts.
const {spawn} = require('node:child_process');
const args = process.argv.slice(2);
if (process.env.ANDROID_CLI_APKSIM !== '1') {
  process.exit(2);
}
if (args.includes('help')) {
  process.stdout.write('am [--instance X] instrument [-w]\n');
} else if (args[0] === 'vm') {
  process.on('SIGTERM', () => {});
  process.stdout.write(String(process.pid) + '\n');
  setTimeout(() => {}, 15_000);
} else if (args.includes('list') || args.at(-1) === 'org.example/.Child') {
  const vm = spawn(process.execPath, [__filename, 'vm'], {stdio: ['ignore', 'pipe', 'ignore']});
  vm.stdout.pipe(process.stdout);
} else if (args.at(-1) === 'org.example/.Fast') {
  process.stdout.write('INSTRUMENTATION_STATUS_CODE: 1\nlast line');
  process.stderr.write('diagnostic');
} else if (args.at(-1) === 'org.example/.Fail') {
  process.exitCode = 3;
} else {
  process.stdout.write(JSON.stringify(args) + '\n');
  setInterval(() => {}, 1000);
}
