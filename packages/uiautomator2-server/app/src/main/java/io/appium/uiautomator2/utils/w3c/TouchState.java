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


import java.util.ArrayList;
import java.util.List;

import io.appium.uiautomator2.utils.Logger;

/** Active contacts in one W3C action sequence. */
final class TouchState {
    private static class Finger {
        final String source;
        final int button;
        final MotionEvent.PointerProperties properties = new MotionEvent.PointerProperties();
        final MotionEvent.PointerCoords coords;

        Finger(String source, int id, int button, MotionEvent.PointerCoords coords) {
            this.source = source;
            this.button = button;
            this.properties.id = id;
            this.properties.toolType = MotionEvent.TOOL_TYPE_FINGER;
            this.coords = coords;
        }

        Finger at(MotionEvent.PointerCoords position) {
            return new Finger(source, properties.id, button, position);
        }
    }

    private List<Finger> pressed = new ArrayList<>();
    private long downTime;

    void cancelQuietly() {
        try {
            if (!pressed.isEmpty() && !inject(MotionEvent.ACTION_CANCEL, pressed, 0, false)) {
                Logger.warn("Could not cancel W3C touches");
            }
        } catch (RuntimeException e) {
            Logger.warn("Could not cancel W3C touches: " + e.getMessage());
        } finally {
            pressed.clear();
        }
    }

    boolean dispatch(List<MotionInputEventParams> events, List<String> sources, int metaState) {
        // Flush pending moves before changing the set of contacts.
        List<Finger> moved = null;
        for (MotionInputEventParams event : events) {
            String source = sources.get(event.properties.id);
            int index = indexOf(source);
            if (event.actionCode == MotionEvent.ACTION_MOVE) {
                if (index >= 0) {
                    if (moved == null) {
                        moved = new ArrayList<>(pressed);
                    }
                    moved.set(index, pressed.get(index).at(event.coordinates));
                }
                continue;
            }
            if (moved != null) {
                if (!move(moved, metaState)) {
                    return false;
                }
                moved = null;
            }
            switch (event.actionCode) {
                case MotionEvent.ACTION_DOWN:
                    if (index < 0 && !press(source, event, metaState)) {
                        return false;
                    }
                    break;
                case MotionEvent.ACTION_UP:
                    if (index >= 0 && pressed.get(index).button == event.button && !lift(index, metaState)) {
                        return false;
                    }
                    break;
                case MotionEvent.ACTION_CANCEL:
                    // Android cancels the entire gesture, so only an active finger can cancel it.
                    if (index >= 0) {
                        if (!inject(MotionEvent.ACTION_CANCEL, pressed, metaState)) {
                            return false;
                        }
                        pressed.clear();
                    }
                    break;
                default:
                    break;
            }
        }
        return moved == null || move(moved, metaState);
    }

    private int indexOf(String source) {
        for (int i = 0; i < pressed.size(); i++) {
            if (pressed.get(i).source.equals(source)) {
                return i;
            }
        }
        return -1;
    }

    private int nextId() {
        int usedIds = 0;
        for (Finger finger : pressed) {
            usedIds |= 1 << finger.properties.id;
        }
        return Integer.numberOfTrailingZeros(~usedIds);
    }

    private boolean move(List<Finger> moved, int metaState) {
        if (!inject(MotionEvent.ACTION_MOVE, moved, metaState)) {
            return false;
        }
        pressed = moved;
        return true;
    }

    private boolean press(String source, MotionInputEventParams event, int metaState) {
        List<Finger> next = new ArrayList<>(pressed);
        next.add(new Finger(source, nextId(), event.button, event.coordinates));
        if (pressed.isEmpty()) {
            downTime = SystemClock.uptimeMillis();
        }
        int action = pressed.isEmpty() ? MotionEvent.ACTION_DOWN
                : MotionEvent.ACTION_POINTER_DOWN | (pressed.size() << MotionEvent.ACTION_POINTER_INDEX_SHIFT);
        // A failed synchronous injection can time out after delivery. Keep the first
        // contact available for best-effort CANCEL even if DOWN fails.
        if (pressed.isEmpty()) {
            pressed = next;
        }
        if (!inject(action, next, metaState)) {
            return false;
        }
        pressed = next;
        return true;
    }

    private boolean lift(int index, int metaState) {
        int action = pressed.size() == 1 ? MotionEvent.ACTION_UP
                : MotionEvent.ACTION_POINTER_UP | (index << MotionEvent.ACTION_POINTER_INDEX_SHIFT);
        if (!inject(action, pressed, metaState)) {
            return false;
        }
        pressed.remove(index);
        return true;
    }

    private boolean inject(int action, List<Finger> fingers, int metaState) {
        return inject(action, fingers, metaState, true);
    }

    private boolean inject(int action, List<Finger> fingers, int metaState, boolean sync) {
        MotionEvent.PointerProperties[] props = new MotionEvent.PointerProperties[fingers.size()];
        MotionEvent.PointerCoords[] coords = new MotionEvent.PointerCoords[fingers.size()];
        for (int i = 0; i < fingers.size(); i++) {
            props[i] = fingers.get(i).properties;
            coords[i] = fingers.get(i).coords;
        }
        long now = SystemClock.uptimeMillis();
        return MotionEventInjector.inject(MotionEvent.obtain(downTime, now, action,
                fingers.size(), props, coords, metaState, 0, 1, 1, 0, 0,
                InputDevice.SOURCE_TOUCHSCREEN, 0), now, sync);
    }
}
