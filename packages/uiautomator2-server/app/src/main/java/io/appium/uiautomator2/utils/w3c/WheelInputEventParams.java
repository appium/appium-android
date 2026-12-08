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

/**
 * A single wheel tick. The deltas are in W3C pixels (positive is down/right).
 */
public class WheelInputEventParams extends InputEventParams {
    public final WheelTarget target;
    public final int deltaX;
    public final int deltaY;

    public WheelInputEventParams(long startDelta, WheelTarget target, int deltaX, int deltaY) {
        super();
        this.startDelta = startDelta;
        this.target = target;
        this.deltaX = deltaX;
        this.deltaY = deltaY;
    }

    @Override
    public String toString() {
        return String.format("%s; deltaX=%s; deltaY=%s", super.toString(), deltaX, deltaY);
    }
}
