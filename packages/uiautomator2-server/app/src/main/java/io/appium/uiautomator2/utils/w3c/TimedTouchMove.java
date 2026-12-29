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

import androidx.annotation.Nullable;

import static io.appium.uiautomator2.utils.w3c.ActionsConstants.EVENT_INJECTION_DELAY_MS;

/** A touch path shared by the sampling slots of one pointer action. */
final class TimedTouchMove extends InputEventParams {
    private final MotionEvent.PointerCoords from;
    private final MotionInputEventParams target;
    private final long durationMs;
    private long lastFrame;
    private boolean finished;

    TimedTouchMove(long startMs, long durationMs, MotionEvent.PointerCoords from,
                   MotionInputEventParams target) {
        this.startDelta = startMs;
        this.tick = target.tick;
        this.from = from;
        this.target = target;
        this.durationMs = durationMs;
    }

    @Nullable
    MotionInputEventParams sample(long slotMs, long elapsedMs) {
        MotionEvent.PointerCoords to = target.coordinates;
        if (slotMs == 0 || finished) {
            return null;
        }
        if (from.x == to.x && from.y == to.y) {
            // A stationary finger can still change pressure or contact size.
            finished = true;
            return from.pressure == to.pressure && from.size == to.size ? null : target;
        }
        // Use the nearest sampling interval at the end, capped at 5% of the
        // path. Skipping the penultimate MOVE can leave a gap that kills a fling.
        long toleranceMs = Math.min(EVENT_INJECTION_DELAY_MS / 2, durationMs / 20);
        if (slotMs >= durationMs || elapsedMs >= durationMs - toleranceMs) {
            finished = true;
            return target;
        }
        // All fingers use the same elapsed time, even if one finishes earlier.
        // Multiple overdue slots in this interval must not replay the same MOVE.
        long frame = elapsedMs / EVENT_INJECTION_DELAY_MS;
        if (frame <= lastFrame) {
            return null;
        }
        lastFrame = frame;
        double progress = (double) elapsedMs / durationMs;
        MotionEvent.PointerCoords point = new MotionEvent.PointerCoords(to);
        point.x = (float) (from.x + (to.x - from.x) * progress);
        point.y = (float) (from.y + (to.y - from.y) * progress);
        return new MotionInputEventParams(target.startDelta, MotionEvent.ACTION_MOVE,
                point, target.button, target.properties, tick);
    }
}
