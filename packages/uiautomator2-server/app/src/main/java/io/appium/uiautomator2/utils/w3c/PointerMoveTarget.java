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

import android.graphics.Point;
import android.view.MotionEvent;

import io.appium.uiautomator2.common.exceptions.MoveTargetOutOfBoundsException;

/** The target of a move, including moves that produce no native event. */
final class PointerMoveTarget extends PointerPreparation {
    private final MotionEvent.PointerCoords coordinates = new MotionEvent.PointerCoords();
    private final String source;
    private double x;
    private double y;

    PointerMoveTarget(int tick, String source, boolean deferred, float size, float pressure) {
        super(tick, deferred);
        this.source = source;
        coordinates.size = size;
        coordinates.pressure = pressure;
    }

    MotionEvent.PointerCoords coordinates() {
        return coordinates;
    }

    void setPosition(double x, double y) {
        // Preserve the resolved precision through the bounds check and subsequent relative moves.
        this.x = x;
        this.y = y;
        coordinates.x = (float) x;
        coordinates.y = (float) y;
    }

    void offsetFrom(PointerMoveTarget previous, double dx, double dy) {
        setPosition(previous.x + dx, previous.y + dy);
    }

    void validateAndRecord(Point displaySize, ActionTokens tokens) {
        if (!(x >= 0 && x <= displaySize.x && y >= 0 && y <= displaySize.y)) {
            throw new MoveTargetOutOfBoundsException(String.format(
                    "The pointer move target (%s, %s) is outside of the display bounds %sx%s",
                    x, y, displaySize.x, displaySize.y));
        }
        tokens.setPosition(source, coordinates);
    }
}
