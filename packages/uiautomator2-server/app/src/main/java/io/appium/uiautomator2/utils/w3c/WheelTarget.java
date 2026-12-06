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

import java.util.function.Supplier;

/**
 * The position of a wheel scroll, shared by all of its steps. A viewport position is known upfront,
 * while an element position is calculated when the scroll starts and reused by the remaining steps.
 */
public class WheelTarget {
    private final boolean isViewport;
    private final Supplier<float[]> positionSupplier;
    private float[] position;

    private WheelTarget(boolean isViewport, float[] position, Supplier<float[]> positionSupplier) {
        this.isViewport = isViewport;
        this.position = position;
        this.positionSupplier = positionSupplier;
    }

    public static WheelTarget viewport(float x, float y) {
        return new WheelTarget(true, new float[]{x, y}, null);
    }

    public static WheelTarget element(Supplier<float[]> positionSupplier) {
        return new WheelTarget(false, null, positionSupplier);
    }

    public boolean isViewport() {
        return isViewport;
    }

    /**
     * @return The [x, y] position. An element position is calculated on the first call.
     */
    public synchronized float[] resolve() {
        if (position == null) {
            position = positionSupplier.get();
        }
        return position;
    }
}
