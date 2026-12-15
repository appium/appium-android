import assert from 'node:assert/strict';
import {it} from 'node:test';

import {ApkSim} from '../../lib/index.js';

const {ANDROID_CLI, APKSIM_APP, APKSIM_TEST_APP, APKSIM_RUNNER, APKSIM_INSTANCE} = process.env;

it('installs a signed fixture and starts instrumentation', {skip: !APKSIM_INSTANCE}, async function () {
  assert.ok(
    APKSIM_INSTANCE && APKSIM_APP && APKSIM_TEST_APP && APKSIM_RUNNER,
    'Provide both APK paths and the runner component',
  );
  const sim = await ApkSim.create({instance: APKSIM_INSTANCE, androidCli: ANDROID_CLI});
  assert.ok(await sim.getCliVersion());
  assert.ok(await sim.getVersion());
  await sim.install(APKSIM_APP);
  await sim.install(APKSIM_TEST_APP);
  assert.ok((await sim.listPackages()).includes(APKSIM_RUNNER.split('/')[0]));

  const run = await sim.startInstrumentation({component: APKSIM_RUNNER, timeoutSeconds: 60});
  try {
    const started = new Promise<void>((resolve) => {
      run.process.on('line-stdout', (line: string) => {
        if (/^INSTRUMENTATION_STATUS_CODE:\s*1$/.test(line)) {
          resolve();
        }
      });
    });
    await Promise.race([
      started,
      run.exited.then(({code, signal}) => assert.fail(`Runner exited before starting a test: ${code ?? signal}`)),
    ]);
  } finally {
    await run.stop();
  }
});
