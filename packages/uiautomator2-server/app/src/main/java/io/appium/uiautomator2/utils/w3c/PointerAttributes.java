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

import android.view.MotionEvent;

import io.appium.uiautomator2.model.api.actions.W3CGestureModel;

/** Translate WebDriver contact dimensions and stylus angles to Android motion axes. */
final class PointerAttributes {
    private PointerAttributes() {}

    static void apply(W3CGestureModel item, MotionEvent.PointerCoords coords, int tool) {
        if (item.pressure != null) {
            coords.pressure = item.pressure.floatValue();
        }
        if (item.width != null || item.height != null) {
            float width = item.width == null ? 1 : (float) Math.min(item.width, Float.MAX_VALUE);
            float height = item.height == null ? 1 : (float) Math.min(item.height, Float.MAX_VALUE);
            coords.touchMajor = Math.max(width, height);
            coords.touchMinor = Math.min(width, height);
            if (tool == MotionEvent.TOOL_TYPE_FINGER) {
                coords.orientation = width > height ? (float) (Math.PI / 2) : 0;
            }
        }
        if (tool != MotionEvent.TOOL_TYPE_STYLUS) {
            return;
        }
        if (item.altitudeAngle != null || item.azimuthAngle != null) {
            double altitude = item.altitudeAngle == null ? Math.PI / 2 : item.altitudeAngle;
            double azimuth = item.azimuthAngle == null ? 0 : item.azimuthAngle;
            setAngles(coords, Math.PI / 2 - altitude, azimuth);
        } else if (item.tiltX != null || item.tiltY != null) {
            // Pointer Events defines tiltX and tiltY as angles in orthogonal planes.
            double x = Math.tan(Math.toRadians(item.tiltX == null ? 0 : item.tiltX));
            double y = Math.tan(Math.toRadians(item.tiltY == null ? 0 : item.tiltY));
            setAngles(coords, Math.atan(Math.hypot(x, y)), Math.atan2(y, x));
        }
        if (item.twist != null) {
            // Discover the framework axis at runtime. Never reuse another axis for barrel rotation.
            int axis = MotionEvent.axisFromString("AXIS_TWIST");
            if (axis >= 0 && "AXIS_TWIST".equals(MotionEvent.axisToString(axis))) {
                coords.setAxisValue(axis, (float) Math.toRadians(item.twist > 180 ? item.twist - 360 : item.twist));
            }
        }
        // Android has no corresponding axis for tangentialPressure.
    }

    private static void setAngles(MotionEvent.PointerCoords coords, double tilt, double azimuth) {
        coords.setAxisValue(MotionEvent.AXIS_TILT, (float) tilt);
        // Android measures orientation clockwise from up, WebDriver azimuth from right.
        double angle = azimuth + Math.PI / 2;
        coords.orientation = tilt == 0 ? 0 : (float) (angle > Math.PI ? angle - 2 * Math.PI : angle);
    }
}
