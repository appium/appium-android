#!/usr/bin/env node
// Small executable fixture for testing argv, output and process ownership on POSIX hosts.
const args = process.argv.slice(2);
if (process.env.ANDROID_CLI_APKSIM !== '1') {
  process.exit(2);
}
if (args.includes('help')) {
  process.stdout.write('am [--instance X] instrument [-w]\n');
} else if (args.at(-1) === 'org.example/.Fail') {
  process.exitCode = 3;
} else {
  process.stdout.write(JSON.stringify(args) + '\n');
  setInterval(() => {}, 1000);
}
