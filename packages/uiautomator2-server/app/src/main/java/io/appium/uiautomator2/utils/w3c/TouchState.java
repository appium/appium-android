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

import android.graphics.Rect;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.view.accessibility.AccessibilityWindowInfo;

import androidx.annotation.Nullable;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import io.appium.uiautomator2.utils.AXWindowHelpers;
import io.appium.uiautomator2.utils.Logger;

/** Session input state shared across POST /actions calls. */
public class TouchState {
    static final class Finger {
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

    private final InputCancelList cancelList = new InputCancelList();
    final KeyboardState keyboard = new KeyboardState(cancelList);
    private final SinglePointerState mouse = new SinglePointerState(InputDevice.SOURCE_MOUSE);
    private final SinglePointerState pen = new SinglePointerState(InputDevice.SOURCE_STYLUS);
    private List<Finger> pressed = new ArrayList<>();
    private long downTime;
    private long windowLookupTimeNs;

    private final Map<String, String> sourceTypes = new HashMap<>();
    private final Map<String, MotionEvent.PointerCoords> positions = new HashMap<>();
    private volatile Gesture gesture;
    private volatile boolean closed;

    private static final class Gesture {
        private final Integer windowId;
        private final long startedAt = SystemClock.uptimeMillis();
        private volatile boolean interrupted;
        private volatile boolean activityChanged;
        // Only the accessibility callback thread tracks the transition.
        private long watchingSince;

        Gesture(Integer windowId) {
            this.windowId = windowId;
        }
    }

    /** Signal Home, Recents or screen-off without injecting on the receiver thread. */
    public void markInterrupted() {
        Gesture current = gesture;
        if (current != null) {
            current.interrupted = true;
        }
    }

    /** A focus change alone need not cancel a press in another visible pane. */
    public void onActivityChanged(int newWindowId, long eventTime) {
        Gesture current = gesture;
        if (current == null || current.windowId == null || newWindowId < 0 || eventTime <= current.startedAt) {
            return;
        }
        if (current.windowId == newWindowId) {
            current.watchingSince = 0;
            // Returning to the original Activity cannot revive an interrupted gesture.
            if (current.activityChanged) {
                current.interrupted = true;
            }
        } else if (!current.activityChanged) {
            // The old window can still be present while the new Activity animates in.
            current.watchingSince = eventTime;
            onWindowsChanged(null, eventTime);
        }
    }

    /** Confirm a pending transition without taking the dispatch lock or injecting input. */
    public void onWindowsChanged(@Nullable Integer removedWindowId, long eventTime) {
        Gesture current = gesture;
        if (current == null || current.watchingSince == 0 || eventTime < current.watchingSince) {
            return;
        }
        // A removal can be delivered after the window has already reappeared.
        // Android 8 only reports a generic change, so also check the visible windows.
        if (current.windowId.equals(removedWindowId) || windowDisappeared(current.windowId)) {
            current.activityChanged = true;
            current.watchingSince = 0;
        }
    }

    /** Stop dispatch at the next tick before waiting for the monitor to clean up. */
    public void close() {
        closed = true;
        cancelQuietly();
    }

    /** Release held keys and contacts, even if one of the releases fails. */
    public synchronized boolean release() {
        try {
            return cancelList.release();
        } finally {
            cancelQuietly();
        }
    }

    boolean isClosed() {
        return closed;
    }

    boolean isInterrupted() {
        Gesture current = gesture;
        return current != null && current.interrupted;
    }

    boolean hasActivityChanged() {
        Gesture current = gesture;
        return current != null && current.activityChanged;
    }

    void registerSources(Map<String, String> requested) {
        for (Map.Entry<String, String> source : requested.entrySet()) {
            String existing = sourceTypes.get(source.getKey());
            if (existing != null && !existing.equals(source.getValue())) {
                throw new ActionsParseException("Input source '" + source.getKey()
                        + "' is already registered as " + existing);
            }
        }
        sourceTypes.putAll(requested);
    }

    TouchState positionsOnly() {
        TouchState initial = new TouchState();
        initial.positions.putAll(positions);
        return initial;
    }

    SinglePointerState singlePointer(int toolType) {
        return toolType == MotionEvent.TOOL_TYPE_STYLUS ? pen : mouse;
    }

    boolean hasPressedSinglePointer() {
        return mouse.isPressed() || pen.isPressed();
    }

    boolean hasPressedPointers() {
        return !pressed.isEmpty() || hasPressedSinglePointer();
    }

    boolean windowDisappeared() {
        Gesture current = gesture;
        Integer windowId = current == null ? null : current.windowId;
        return windowId != null && windowDisappeared(windowId);
    }

    private static boolean windowDisappeared(int windowId) {
        try {
            List<AccessibilityWindowInfo> windows = AXWindowHelpers.getWindows();
            return !windows.isEmpty() && windows.stream().noneMatch(window -> window.getId() == windowId);
        } catch (RuntimeException e) {
            Logger.debug("Could not check touch window: " + e.getMessage());
            return false;
        }
    }

    long windowLookupTimeNs() {
        return windowLookupTimeNs;
    }

    void beginGestureIfIdle(MotionEvent.PointerCoords point) {
        // A second input stream must not replace the first press's target window.
        if (hasPressedPointers()) {
            return;
        }
        long start = System.nanoTime();
        try {
            gesture = new Gesture(targetWindow(point));
        } finally {
            windowLookupTimeNs += System.nanoTime() - start;
        }
    }

    @Nullable
    private static Integer targetWindow(MotionEvent.PointerCoords point) {
        // In split screen the focused app can be in the other pane. Windows are in Z order.
        Integer active = null;
        Rect bounds = new Rect();
        try {
            for (AccessibilityWindowInfo window : AXWindowHelpers.getWindows()) {
                if (window.isActive()) {
                    active = window.getId();
                }
                if (window.getType() == AccessibilityWindowInfo.TYPE_APPLICATION) {
                    window.getBoundsInScreen(bounds);
                    if (bounds.contains((int) point.x, (int) point.y)) {
                        return window.getId();
                    }
                }
            }
        } catch (RuntimeException e) {
            Logger.debug("Could not identify touch window: " + e.getMessage());
        }
        return active;
    }

    void finish(ActionTokens tokens) {
        positions.putAll(tokens.getPositions());
        if (!hasPressedPointers()) {
            gesture = null;
        }
    }

    private boolean tryCancel(List<Finger> fingers) {
        try {
            return inject(MotionEvent.ACTION_CANCEL, fingers, 0, false);
        } catch (RuntimeException e) {
            Logger.warn("Could not cancel W3C touches: " + e.getMessage());
            return false;
        }
    }

    private void clearFingers() {
        for (Finger finger : pressed) {
            cancelList.remove(finger.source);
        }
        pressed.clear();
    }

    private boolean releaseFinger(String source) {
        int index = indexOf(source);
        if (index < 0 || isInterrupted()) {
            return true;
        }
        try {
            return lift(index, keyboard.metaState(), null) || windowDisappeared();
        } finally {
            // Never send another UP on a stream after a rejected lift.
            if (isPressed(source)) {
                cancelGesture();
            }
        }
    }

    boolean dispatchSinglePointer(String source, MotionInputEventParams event, int metaState) {
        SinglePointerState pointer = singlePointer(event.properties.toolType);
        boolean wasPressed = pointer.isPressed();
        if (!pointer.dispatch(source, event, metaState)) {
            return false;
        }
        if (!pointer.isPressed()) {
            cancelList.remove(pointer);
        } else if (!wasPressed) {
            cancelList.add(pointer, () -> isInterrupted()
                    || pointer.release(keyboard.metaState()) || windowDisappeared());
        }
        return true;
    }

    void cancelGesture() {
        gesture = null;
        if (!pressed.isEmpty() && !tryCancel(pressed)) {
            Logger.warn("Could not cancel W3C touches");
        }
        clearFingers();
        cancelList.remove(mouse);
        cancelList.remove(pen);
        mouse.cancel();
        pen.cancel();
    }

    @Nullable
    MotionEvent.PointerCoords lastMove(String source) {
        return positions.get(source);
    }

    @Nullable
    Finger pressedFinger(String source) {
        int index = indexOf(source);
        return index < 0 ? null : pressed.get(index);
    }

    boolean isPressed(String source) {
        return pressedFinger(source) != null;
    }

    boolean dispatch(List<MotionInputEventParams> events, List<String> sources, int metaState) {
        return dispatch(events, sources, metaState, false);
    }

    boolean dispatch(List<MotionInputEventParams> events, List<String> sources, int metaState,
                     boolean windowPrepared) {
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
                    if (!windowPrepared && pressed.isEmpty()) {
                        beginGestureIfIdle(event.coordinates);
                    }
                    if (index < 0 && !press(source, event, metaState)) {
                        return false;
                    }
                    break;
                case MotionEvent.ACTION_UP:
                    if (index >= 0 && pressed.get(index).button == event.button
                            && !lift(index, metaState, event.coordinates)) {
                        return false;
                    }
                    break;
                case MotionEvent.ACTION_CANCEL:
                    // Android cancels the entire gesture, so only an active finger can cancel it.
                    if (index >= 0) {
                        if (!inject(MotionEvent.ACTION_CANCEL, pressed, metaState)) {
                            return false;
                        }
                        clearFingers();
                    }
                    break;
                default:
                    break;
            }
        }
        return moved == null || move(moved, metaState);
    }

    /** Cancel remaining inputs and forget pointer positions. Serialized with perform and release. */
    private synchronized void cancelQuietly() {
        keyboard.cancelAll();
        sourceTypes.clear();
        positions.clear();
        cancelGesture();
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
        cancelList.add(source, () -> releaseFinger(source));
        return true;
    }

    private boolean lift(int index, int metaState, @Nullable MotionEvent.PointerCoords coords) {
        List<Finger> fingers = pressed;
        Finger finger = pressed.get(index);
        if (coords != null && coords != finger.coords) {
            // An explicit UP pressure applies only to this event, even if injection fails.
            fingers = new ArrayList<>(pressed);
            fingers.set(index, finger.at(coords));
        }
        int action = pressed.size() == 1 ? MotionEvent.ACTION_UP
                : MotionEvent.ACTION_POINTER_UP | (index << MotionEvent.ACTION_POINTER_INDEX_SHIFT);
        if (!inject(action, fingers, metaState)) {
            // Android can remove the lifted ID before delivery to a lost window fails.
            // CANCEL must match the IDs still down. If rejected, leave the original
            // set for cancelGesture() in case the lift never reached the verifier.
            if (pressed.size() > 1) {
                List<Finger> remaining = new ArrayList<>(pressed);
                remaining.remove(index);
                if (tryCancel(remaining)) {
                    clearFingers();
                }
            }
            return false;
        }
        cancelList.remove(pressed.remove(index).source);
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
