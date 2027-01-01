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

import android.os.SystemClock;
import android.view.InputDevice;
import android.view.MotionEvent;

import androidx.annotation.Nullable;

import io.appium.uiautomator2.utils.Logger;

/** One mouse or stylus stream, including the press that may outlive a request. */
final class SinglePointerState {
    private static final int PEN_BARREL_BUTTON = 2;

    private final int inputSource;
    private String source;
    private MotionInputEventParams last;
    private long downTime;

    SinglePointerState(int inputSource) {
        this.inputSource = inputSource;
    }

    boolean isPressed() {
        return last != null;
    }

    @Nullable
    MotionInputEventParams pressedBy(String id) {
        return id.equals(source) ? last : null;
    }

    boolean dispatch(String id, MotionInputEventParams event, int metaState) {
        if (isPressed() && !id.equals(source)) {
            return false;
        }
        int action = event.actionCode;
        if (action == MotionEvent.ACTION_DOWN) {
            if (isPressed()) {
                return true;
            }
            downTime = SystemClock.uptimeMillis();
            source = id;
            last = event;
        }
        if (!inject(action, event, metaState, true)) {
            return false;
        }
        if (isPressed() && action == MotionEvent.ACTION_MOVE) {
            last = event;
        } else if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
            clear();
        }
        return true;
    }

    boolean release(int metaState) {
        if (isPressed() && !inject(MotionEvent.ACTION_UP, last, metaState, true)) {
            return false;
        }
        clear();
        return true;
    }

    void cancel() {
        try {
            if (isPressed() && !inject(MotionEvent.ACTION_CANCEL, last, 0, false)) {
                Logger.warn("Could not cancel pointer source " + inputSource);
            }
        } catch (RuntimeException e) {
            Logger.warn("Could not cancel pointer source " + inputSource + ": " + e.getMessage());
        } finally {
            clear();
        }
    }

    private void clear() {
        last = null;
        source = null;
        downTime = 0;
    }

    private int buttonState(int button) {
        if (inputSource == InputDevice.SOURCE_STYLUS) {
            // Android reports tip contact through the action, not a button bit.
            return button == PEN_BARREL_BUTTON ? MotionEvent.BUTTON_STYLUS_PRIMARY : 0;
        }
        switch (button) {
            case ActionsConstants.MOUSE_BUTTON_LEFT:
                return MotionEvent.BUTTON_PRIMARY;
            case ActionsConstants.MOUSE_BUTTON_MIDDLE:
                return MotionEvent.BUTTON_TERTIARY;
            case ActionsConstants.MOUSE_BUTTON_RIGHT:
                return MotionEvent.BUTTON_SECONDARY;
            case 3:
                return MotionEvent.BUTTON_BACK;
            case 4:
                return MotionEvent.BUTTON_FORWARD;
            default:
                return 0;
        }
    }

    private boolean inject(int action, MotionInputEventParams event, int metaState, boolean sync) {
        long now = SystemClock.uptimeMillis();
        boolean pressed = action == MotionEvent.ACTION_DOWN || action == MotionEvent.ACTION_MOVE;
        int buttons = pressed ? buttonState(event.button) : 0;
        MotionEvent motion = MotionEvent.obtain(downTime == 0 ? now : downTime, now, action, 1,
                new MotionEvent.PointerProperties[]{event.properties},
                new MotionEvent.PointerCoords[]{event.coordinates},
                metaState, buttons, 1, 1, 0, 0, inputSource, 0);
        return MotionEventInjector.inject(motion, now, sync);
    }
}
