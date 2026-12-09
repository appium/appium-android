#!/usr/bin/env node
// Opens the architecture diagrams of a package: `npm run arch:preview -- <name>` (default: driver-lib).
import {spawnSync} from 'node:child_process';

const name = process.argv[2] ?? 'driver-lib';
const {status} = spawnSync('likec4', ['start', `packages/${name}/architecture`], {stdio: 'inherit'});
process.exit(status ?? 1);
