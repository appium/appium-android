#!/usr/bin/env node
// Small executable fixture for testing argv, output and process ownership on POSIX hosts.
import {spawn} from 'node:child_process';

main();

function main() {
  const args = process.argv.slice(2);
  const command = args[3]; // Follows --no-metrics apksim --
  const component = args.at(-1);
  const leaveChild = command === 'orphan' || component === 'org.example/.Orphan';
  if (process.env.ANDROID_CLI_APKSIM !== '1') {
    process.exit(2);
  }
  if (command === 'help') {
    process.stdout.write('am [--instance X] instrument [-w]\n');
  } else if ((command === 'run' && args[4] === 'org.example.env') || component === 'org.example/.Env') {
    process.stdout.write(process.env.APKSIM_FIXTURE_VALUE + '\n');
  } else if (command === 'overflow') {
    const line = 'x'.repeat(1023) + '\n';
    process.stdout.write(line.repeat(8193)); // One KiB over the 8 MiB limit.
  } else if (args[0] === 'vm') {
    runVm();
  } else if (component === 'org.example/.Pipes') {
    holdPipesOpen();
  } else if (leaveChild || command === 'list' || component === 'org.example/.Child') {
    launchVm(leaveChild);
  } else if (component === 'org.example/.Fast') {
    process.stdout.write('INSTRUMENTATION_STATUS_CODE: 1\nlast line');
    process.stderr.write('diagnostic');
  } else if (component === 'org.example/.Fail') {
    process.exitCode = 3;
  } else {
    process.stdout.write(JSON.stringify(args) + '\n');
    setInterval(() => {}, 1000);
  }
}

function runVm() {
  process.on('SIGTERM', () => {});
  process.stdout.write(String(process.pid) + '\n');
  setTimeout(() => {}, 15_000);
}

function holdPipesOpen() {
  // This independent process keeps the pipes open even after the launcher exits.
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 8000)'], {detached: true, stdio: 'inherit'});
  process.stdout.write(String(child.pid) + '\n');
  child.unref();
}

/** @param {boolean} leaveChild */
function launchVm(leaveChild) {
  const vm = spawn(process.execPath, [import.meta.filename, 'vm'], {stdio: ['ignore', 'pipe', 'ignore']});
  if (leaveChild) {
    vm.stdout.once('data', (pid) => {
      process.stdout.write(pid);
      vm.stdout.destroy();
      vm.unref();
    });
  } else {
    vm.stdout.pipe(process.stdout);
  }
}
