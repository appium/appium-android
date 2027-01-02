/*
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * See the NOTICE file distributed with this work for additional
 * information regarding copyright ownership.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package io.appium.uiautomator2.utils.w3c;

import androidx.test.uiautomator.Configurator;

import java.util.ArrayList;
import java.util.List;

/** Prepare pointer coordinates before interpolating samples, deferring element lookup to dispatch. */
class PointerPreparation extends InputEventParams {
    private final List<Runnable> steps;

    PointerPreparation(int tick, boolean deferred) {
        this.tick = tick;
        steps = deferred ? new ArrayList<>() : null;
    }

    void add(Runnable step) {
        if (steps != null) {
            steps.add(step);
        } else {
            step.run();
        }
    }

    void resolve(boolean pointerDown) {
        if (steps == null) {
            return;
        }
        // Waiting for idle during a gesture consumes the hold or drag duration.
        Configurator config = Configurator.getInstance();
        long idleTimeout = config.getWaitForIdleTimeout();
        long selectorTimeout = config.getWaitForSelectorTimeout();
        try {
            config.setWaitForIdleTimeout(0);
            // Before DOWN, a temporarily missing selector can still recover safely.
            if (pointerDown) {
                config.setWaitForSelectorTimeout(0);
            }
            steps.forEach(Runnable::run);
        } finally {
            if (pointerDown) {
                config.setWaitForSelectorTimeout(selectorTimeout);
            }
            config.setWaitForIdleTimeout(idleTimeout);
        }
    }
}
