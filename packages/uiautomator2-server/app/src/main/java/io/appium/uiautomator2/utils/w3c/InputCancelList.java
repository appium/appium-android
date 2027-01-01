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

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.BooleanSupplier;

import io.appium.uiautomator2.utils.Logger;

/** Pending releases shared by all input sources in one session. */
final class InputCancelList {
    private final Map<Object, BooleanSupplier> pending = new LinkedHashMap<>();

    void add(Object input, BooleanSupplier release) {
        // A repeated keyDown moves its matching up to the front of the release order.
        pending.remove(input);
        pending.put(input, release);
    }

    void remove(Object input) {
        pending.remove(input);
    }

    boolean release() {
        List<BooleanSupplier> actions = new ArrayList<>(pending.values());
        pending.clear();
        boolean success = true;
        for (int i = actions.size() - 1; i >= 0; i--) {
            try {
                success &= actions.get(i).getAsBoolean();
            } catch (RuntimeException e) {
                Logger.warn("Could not release input: " + e.getMessage());
                success = false;
            }
        }
        return success;
    }
}
