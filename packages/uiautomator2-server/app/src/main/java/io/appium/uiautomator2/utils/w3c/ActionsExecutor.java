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

import android.content.Context;
import android.hardware.display.DisplayManager;
import android.os.Bundle;
import android.graphics.Point;
import android.os.SystemClock;
import android.view.Display;
import android.view.InputDevice;
import android.view.KeyCharacterMap;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.ViewConfiguration;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;

import androidx.annotation.Nullable;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Set;
import java.util.concurrent.locks.LockSupport;

import io.appium.uiautomator2.common.exceptions.InvalidArgumentException;
import io.appium.uiautomator2.common.exceptions.InvalidElementStateException;
import io.appium.uiautomator2.common.exceptions.MoveTargetOutOfBoundsException;
import io.appium.uiautomator2.common.exceptions.StaleElementReferenceException;
import io.appium.uiautomator2.model.internal.CustomUiDevice;
import io.appium.uiautomator2.model.settings.CurrentDisplayId;
import io.appium.uiautomator2.model.settings.Settings;
import io.appium.uiautomator2.utils.Device;
import io.appium.uiautomator2.utils.Logger;

import static androidx.test.platform.app.InstrumentationRegistry.getInstrumentation;
import static io.appium.uiautomator2.core.AxNodeInfoHelper.recycleSafely;
import static io.appium.uiautomator2.utils.AXWindowHelpers.getWindows;
import static io.appium.uiautomator2.utils.ElementHelpers.setText;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.EVENT_INJECTION_DELAY_MS;

public class ActionsExecutor {
    private static final long TEXT_SETTLE_TIMEOUT_MS = 1000;
    private static final long TEXT_SETTLE_STABLE_MS = 150;
    private static final long TEXT_SETTLE_POLL_MS = 30;
    private static final long TEXT_VERIFY_TIMEOUT_MS = 1000;
    private static final long IME_SYNC_DELAY_MS = 150;
    private static final long FOCUS_WAIT_TIMEOUT_MS = 1000;
    private static final long FOCUS_WAIT_POLL_MS = 100;
    // Set when regular key events were injected after the last direct text insertion
    private boolean hasUnsettledKeyEvents = false;
    // The input method needs a moment to pick up the text and the cursor set by us
    private boolean isImeSyncPending = false;
    private final KeyCharacterMap keyCharacterMap;
    private static final long NANOSECONDS_IN_MILLISECOND = 1000000;
    private final ActionTokens actionTokens;

    private final TouchState touches;
    private final List<KeyEvent> heldKeys = new ArrayList<>();
    private MotionEvent heldButton;
    private boolean dispatchedPointer;

    public ActionsExecutor(ActionTokens actionTokens) {
        this(actionTokens, new TouchState());
    }

    ActionsExecutor(ActionTokens actionTokens, TouchState touches) {
        this.touches = touches;
        this.actionTokens = actionTokens;
        this.keyCharacterMap = KeyCharacterMap.load(KeyCharacterMap.VIRTUAL_KEYBOARD);
    }

    private static int metaKeysToState(final Set<Integer> metaKeys) {
        return metaKeys.stream()
                .reduce(0, (result, metaKey) -> result | metaKey);
    }

    private static boolean isTypeableCharacter(int codePoint) {
        final int type = Character.getType(codePoint);
        return Character.isValidCodePoint(codePoint) && !Character.isISOControl(codePoint)
                && type != Character.PRIVATE_USE && type != Character.UNASSIGNED && type != Character.SURROGATE;
    }

    /**
     * Inserts a character that has no key event representation (e.g. Cyrillic, Arabic, emoji)
     * into the focused element at the current cursor position, replacing the selection if any.
     */
    private boolean insertCharacter(int codePoint, Set<Integer> depressedMetaKeys) {
        if (!isTypeableCharacter(codePoint)) {
            throw new InvalidArgumentException(String.format(
                    "The code point %s is neither a known W3C special key nor a printable character " +
                    "that could be typed", codePoint));
        }
        if (!depressedMetaKeys.isEmpty()) {
            throw new InvalidArgumentException(String.format(
                    "Cannot type the character with the code point %s while modifier keys are pressed",
                    codePoint));
        }
        final AccessibilityNodeInfo node = findFocusedEditableNode(codePoint);
        try {
            return insertCharacterIntoNode(node, codePoint);
        } finally {
            recycleSafely(node);
        }
    }

    private boolean insertCharacterIntoNode(AccessibilityNodeInfo node, int codePoint) {
        refreshNode(node, hasUnsettledKeyEvents);
        hasUnsettledKeyEvents = false;

        final boolean isHintShown = node.isShowingHintText();
        final CharSequence currentText = node.getText();
        // An empty field reports no text and an unknown (-1) or zero selection
        if (node.isPassword() || (currentText == null && !isHintShown
                && Math.max(node.getTextSelectionStart(), node.getTextSelectionEnd()) > 0)) {
            // The content is masked or hidden, so replacing the text would corrupt it
            throw new InvalidElementStateException(String.format(
                    "Cannot type the character with the code point %s: the current text " +
                    "of the focused element is not exposed", codePoint));
        }
        final String text = currentText == null || isHintShown ? "" : currentText.toString();
        final int rawStart = isHintShown ? 0 : clamp(node.getTextSelectionStart(), text.length());
        final int rawEnd = isHintShown ? 0 : clamp(node.getTextSelectionEnd(), text.length());
        // The selection may be reversed if it has been made from right to left
        final int start = Math.min(rawStart, rawEnd);
        final int end = Math.max(rawStart, rawEnd);

        final String inserted = new String(Character.toChars(codePoint));
        final int maxLength = node.getMaxTextLength();
        if (maxLength > 0 && text.length() - (end - start) + inserted.length() > maxLength) {
            // Same as regular typing: the new character is dropped, the existing text is kept
            Logger.info(String.format("Not typing the character with the code point %s: " +
                    "the max text length %s would be exceeded", codePoint, maxLength));
            return true;
        }
        final String newText = text.substring(0, start) + inserted + text.substring(end);
        if (!setText(node, newText)) {
            return false;
        }
        // Setting the text moves the cursor to the end; put it right after the inserted character
        final int cursor = start + inserted.length();
        final boolean isCursorMoved = cursor < newText.length();
        if (isCursorMoved) {
            final Bundle args = new Bundle();
            args.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, cursor);
            args.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, cursor);
            if (!node.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, args)) {
                throw new InvalidElementStateException(String.format(
                        "The character with the code point %s has been typed, but the cursor " +
                        "could not be moved to the position %s", codePoint, cursor));
            }
        }
        isImeSyncPending = true;
        verifyInsertion(node, codePoint, newText, isCursorMoved ? cursor : -1);
        return true;
    }

    /**
     * The input method may silently revert our modification, so make sure it has been applied.
     * The case is ignored, as input filters may change it. The cursor is checked if it has been moved.
     */
    private static void verifyInsertion(AccessibilityNodeInfo node, int codePoint,
                                        String expectedText, int expectedCursor) {
        final long deadline = SystemClock.uptimeMillis() + TEXT_VERIFY_TIMEOUT_MS;
        String actualText;
        int actualStart;
        int actualEnd;
        while (true) {
            if (!node.refresh()) {
                throw new StaleElementReferenceException();
            }
            final CharSequence text = node.getText();
            actualText = text == null ? "" : text.toString();
            actualStart = node.getTextSelectionStart();
            actualEnd = node.getTextSelectionEnd();
            if (expectedText.equalsIgnoreCase(actualText)
                    && (expectedCursor < 0 || (actualStart == expectedCursor && actualEnd == expectedCursor))) {
                return;
            }
            if (SystemClock.uptimeMillis() >= deadline) {
                break;
            }
            SystemClock.sleep(TEXT_SETTLE_POLL_MS);
        }
        throw new InvalidElementStateException(String.format(
                "The character with the code point %s has been typed, but the expected state of the " +
                "focused element was not observed within %sms (text length: expected %s, actual %s; " +
                "cursor: expected %s, actual %s-%s)", codePoint, TEXT_VERIFY_TIMEOUT_MS,
                expectedText.length(), actualText.length(),
                expectedCursor < 0 ? "any" : expectedCursor, actualStart, actualEnd));
    }

    /**
     * Looks for the input focus in the windows of the applications only, because the active window
     * (and the focused attribute) may point to the window of the input method.
     */
    @Nullable
    private static AccessibilityNodeInfo findInputFocusedNode() {
        final List<AccessibilityWindowInfo> windows = getWindows();
        try {
            for (AccessibilityWindowInfo window : windows) {
                if (window.getType() == AccessibilityWindowInfo.TYPE_INPUT_METHOD) {
                    continue;
                }
                final AccessibilityNodeInfo root = window.getRoot();
                try {
                            final AccessibilityNodeInfo node = root == null
                            ? null
                            : root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
                    if (node != null) {
                        return node;
                    }
                } finally {
                    recycleSafely(root);
                }
            }
            return null;
        } finally {
            windows.forEach(window -> recycleSafely(window));
        }
    }

    /**
     * The focus may be moved to the element right after a click, so give it some time.
     */
    private static AccessibilityNodeInfo findFocusedEditableNode(int codePoint) {
        final long deadline = SystemClock.uptimeMillis() + FOCUS_WAIT_TIMEOUT_MS;
        while (true) {
            final AccessibilityNodeInfo node = findInputFocusedNode();
            if (node != null && node.isEditable()) {
                return node;
            }
            final boolean isFocused = node != null;
            recycleSafely(node);
            if (SystemClock.uptimeMillis() >= deadline) {
                throw new InvalidElementStateException(String.format(
                        "Cannot type the character with the code point %s: %s", codePoint,
                        isFocused ? "the focused element is not editable" : "no element is focused"));
            }
            SystemClock.sleep(FOCUS_WAIT_POLL_MS);
        }
    }

    /**
     * Reloads the node bypassing the accessibility cache, which may still return the state
     * from before our previous modification. Key events are delivered to the input method
     * asynchronously, so if there were any, wait until the text and the cursor stop changing.
     */
    private static void refreshNode(AccessibilityNodeInfo node, boolean waitForSettle) {
        final long deadline = SystemClock.uptimeMillis() + TEXT_SETTLE_TIMEOUT_MS;
        String lastState = null;
        long stableSince = SystemClock.uptimeMillis();
        do {
            if (!node.refresh()) {
                throw new StaleElementReferenceException();
            }
            if (!waitForSettle) {
                return;
            }
            final String state = node.getText() + "|" + node.getTextSelectionStart() + "|" + node.getTextSelectionEnd();
            final long now = SystemClock.uptimeMillis();
            if (!state.equals(lastState)) {
                lastState = state;
                stableSince = now;
            } else if (now - stableSince >= TEXT_SETTLE_STABLE_MS) {
                return;
            }
            SystemClock.sleep(TEXT_SETTLE_POLL_MS);
        } while (SystemClock.uptimeMillis() < deadline);
        Logger.warn(String.format("The text of the focused element did not settle in %sms", TEXT_SETTLE_TIMEOUT_MS));
    }

    private void syncImeIfNeeded() {
        if (isImeSyncPending) {
            isImeSyncPending = false;
            SystemClock.sleep(IME_SYNC_DELAY_MS);
        }
    }

    private static int clamp(int index, int length) {
        // Negative index means the cursor position is unknown, so append
        return index < 0 ? length : Math.min(index, length);
    }

    private boolean sendKey(int action, int keyCode, int metaState) {
        syncImeIfNeeded();
        long now = SystemClock.uptimeMillis();
        // A pause or slow injection can put us behind schedule. Pair UP with its own DOWN.
        long downTime = now;
        if (action == KeyEvent.ACTION_UP) {
            for (KeyEvent held : heldKeys) {
                if (held.getKeyCode() == keyCode) {
                    downTime = held.getDownTime();
                    break;
                }
            }
        }
        KeyEvent key = new KeyEvent(downTime, now, action, keyCode, 0, metaState,
                KeyCharacterMap.VIRTUAL_KEYBOARD, 0, 0);
        if (action == KeyEvent.ACTION_DOWN) {
            heldKeys.removeIf(down -> down.getKeyCode() == keyCode);
            heldKeys.add(key);
        }
        boolean sent = CustomUiDevice.getInstance().injectInputEvent(key);
        if (sent && action == KeyEvent.ACTION_UP) {
            heldKeys.removeIf(down -> down.getKeyCode() == keyCode);
        }
        MotionEventInjector.logEvent(key, now, sent);
        hasUnsettledKeyEvents = true;
        return sent;
    }

    private boolean sendButton(MotionEvent motion, long now) {
        int action = motion.getActionMasked();
        if (action == MotionEvent.ACTION_DOWN) {
            clearButton();
            heldButton = MotionEvent.obtainNoHistory(motion);
        }
        boolean sent = MotionEventInjector.inject(motion, now);
        if (sent && (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL)) {
            clearButton();
        }
        return sent;
    }

    private void clearButton() {
        if (heldButton != null) {
            heldButton.recycle();
            heldButton = null;
        }
    }

    private void releaseAfterFailure() {
        if (heldButton != null) {
            MotionEvent cancel = heldButton;
            heldButton = null;
            cancel.setAction(MotionEvent.ACTION_CANCEL);
            try {
                MotionEventInjector.inject(cancel, SystemClock.uptimeMillis(), false);
            } catch (RuntimeException e) {
                Logger.warn("Could not cancel pointer: " + e.getMessage());
            }
        }
        for (int i = heldKeys.size() - 1; i >= 0; i--) {
            KeyEvent down = heldKeys.get(i);
            KeyEvent up = new KeyEvent(down.getDownTime(), SystemClock.uptimeMillis(),
                    KeyEvent.ACTION_UP, down.getKeyCode(), 0, 0, down.getDeviceId(),
                    down.getScanCode(), KeyEvent.FLAG_CANCELED, down.getSource());
            try {
                CustomUiDevice.getInstance().injectInputEventAsync(up);
            } catch (RuntimeException e) {
                Logger.warn("Could not release key: " + e.getMessage());
            }
        }
    }

    private boolean injectKeyEvent(KeyInputEventParams eventParam,
                                   Set<Integer> depressedMetaKeys) {
        final int keyCode = eventParam.keyCode;
        if (keyCode <= 0) {
            throw new InvalidArgumentException(String.format("'%s' is not a valid key code point", keyCode));
        }
        final int keyAction = eventParam.keyAction;

        final W3CKeyCode w3CKeyCode = W3CKeyCode.fromCodePoint(keyCode);
        if (w3CKeyCode == null) {
            if (!Character.isValidCodePoint(keyCode)) {
                throw new InvalidArgumentException(String.format("'%s' is not a valid code point", keyCode));
            }
            final KeyEvent[] events = keyCharacterMap.getEvents(Character.toChars(keyCode));
            if (events == null) {
                // The virtual keyboard layout knows only about Latin characters
                // The character is typed on key down, same as regular keys, so the order of
                // characters is preserved when a client presses all the keys before releasing them
                return keyAction != KeyEvent.ACTION_DOWN || insertCharacter(keyCode, depressedMetaKeys);
            }
            boolean result = true;
            for (KeyEvent event : events) {
                if (event.getAction() == keyAction) {
                    result &= sendKey(keyAction, event.getKeyCode(),
                            event.getMetaState() | metaKeysToState(depressedMetaKeys));
                }
            }
            return result;
        }

        final Integer metaCode = w3CKeyCode.toAndroidMetaKeyCode();
        if (metaCode != null) {
            if (keyAction == KeyEvent.ACTION_DOWN) {
                depressedMetaKeys.add(metaCode);
            } else {
                depressedMetaKeys.remove(metaCode);
            }
            return true;
        }

        return sendKey(keyAction, w3CKeyCode.getAndroidCodePoint(), metaKeysToState(depressedMetaKeys));
    }

    private boolean executeKeyEvents(List<KeyInputEventParams> events,
                                     Set<Integer> depressedMetaKeys) {
        return events.stream()
                .allMatch(event -> injectKeyEvent(event, depressedMetaKeys));
    }

    private boolean executeMotionEvents(List<MotionInputEventParams> events,
                                        Set<Integer> depressedMetaKeys) {
        int metaState = metaKeysToState(depressedMetaKeys);
        if (events.get(0).properties.toolType == MotionEvent.TOOL_TYPE_FINGER) {
            dispatchedPointer = true;
            return touches.dispatch(events, actionTokens.getPointerSources(), metaState);
        }

        // The tokenizer allows only one mouse or stylus, so these never need pointer indices.
        for (MotionInputEventParams event : events) {
            if (event.properties.toolType == MotionEvent.TOOL_TYPE_MOUSE) {
                String id = actionTokens.getPointerSources().get(event.properties.id);
                dispatchedPointer = true;
                if (event.actionCode == MotionEvent.ACTION_DOWN) {
                    touches.beginGestureIfIdle(event.coordinates);
                }
                if (!touches.mouse.dispatch(id, event, metaState)) {
                    return false;
                }
            } else {
                long now = SystemClock.uptimeMillis();
                long downTime = event.actionCode == MotionEvent.ACTION_DOWN || heldButton == null
                        ? now : heldButton.getDownTime();
                MotionEvent motion = MotionEvent.obtain(downTime, now, event.actionCode, 1,
                        new MotionEvent.PointerProperties[]{event.properties},
                        new MotionEvent.PointerCoords[]{event.coordinates},
                        metaState, event.button, 1, 1, 0, 0, InputDevice.SOURCE_STYLUS, 0);
                if (!sendButton(motion, now)) {
                    return false;
                }
            }
        }
        return true;
    }

    /**
     * The scroll factors depend on the display density, so use the selected display.
     */
    private static Context getDisplayContext() {
        final Context context = getInstrumentation().getTargetContext();
        final DisplayManager displayManager = (DisplayManager) context.getSystemService(Context.DISPLAY_SERVICE);
        final Display display = displayManager == null
                ? null
                : displayManager.getDisplay(Settings.get(CurrentDisplayId.class).getValue());
        return display == null ? context : context.createDisplayContext(display);
    }

    private static boolean executeWheelEvents(List<WheelInputEventParams> events, long startTimestamp,
                                              Set<Integer> depressedMetaKeys) {
        final ViewConfiguration viewConfiguration = ViewConfiguration.get(getDisplayContext());
        final float verticalFactor = viewConfiguration.getScaledVerticalScrollFactor();
        final float horizontalFactor = viewConfiguration.getScaledHorizontalScrollFactor();
        final MotionEvent.PointerProperties[] props = {new MotionEvent.PointerProperties()};
        props[0].id = 0;
        props[0].toolType = MotionEvent.TOOL_TYPE_MOUSE;
        final int metaState = metaKeysToState(depressedMetaKeys);
        boolean result = true;
        for (final WheelInputEventParams event : events) {
            final MotionEvent.PointerCoords coords = new MotionEvent.PointerCoords();
            final float[] position = resolveWheelPosition(event.target);
            if (event.deltaX == 0 && event.deltaY == 0) {
                // Only resolves and validates the target
                continue;
            }
            coords.x = position[0];
            coords.y = position[1];
            coords.size = 1;
            coords.pressure = 1;
            // Wheel axes are measured in scroll units, which views multiply by the scroll factor.
            // Positive AXIS_VSCROLL scrolls up, but W3C deltaY scrolls down, hence the inversion.
            coords.setAxisValue(MotionEvent.AXIS_HSCROLL, toAxisValue(event.deltaX, horizontalFactor));
            coords.setAxisValue(MotionEvent.AXIS_VSCROLL, -toAxisValue(event.deltaY, verticalFactor));
            final long eventTime = SystemClock.uptimeMillis();
            // The thread may wake up slightly before the scheduled time
            final long downTime = Math.min(startTimestamp + event.startDelta, eventTime);
            final MotionEvent scrollEvent = MotionEvent.obtain(downTime, eventTime, MotionEvent.ACTION_SCROLL, 1, props, new MotionEvent.PointerCoords[]{coords},
                    metaState, 0, 1, 1, 0, 0, InputDevice.SOURCE_MOUSE, 0);
            result &= MotionEventInjector.inject(scrollEvent, eventTime);
        }
        return result;
    }

    /**
     * Element positions are calculated here, when the scroll starts, as the element
     * could have been moved by the previous actions.
     */
    private static float[] resolveWheelPosition(WheelTarget target) {
        final float[] position = target.resolve();
        final Point displaySize = CustomUiDevice.getInstance().getDisplaySize(
                Settings.get(CurrentDisplayId.class).getValue());
        if (position[0] < 0 || position[1] < 0 || position[0] >= displaySize.x || position[1] >= displaySize.y) {
            throw new MoveTargetOutOfBoundsException(String.format(
                    "The wheel scroll position (%s, %s) is outside of the display bounds %sx%s",
                    position[0], position[1], displaySize.x, displaySize.y));
        }
        return position;
    }

    /**
     * Viewport positions are known upfront, so fail before any action is performed.
     */
    private void verifyViewportWheelTargets() {
        final Set<WheelTarget> verifiedTargets = Collections.newSetFromMap(new IdentityHashMap<>());
        for (int i = 0; i < actionTokens.size(); i++) {
            for (final InputEventParams params : actionTokens.eventsAtIndex(i)) {
                if (params instanceof WheelInputEventParams) {
                    final WheelTarget target = ((WheelInputEventParams) params).target;
                    if (target.isViewport() && verifiedTargets.add(target)) {
                        resolveWheelPosition(target);
                    }
                }
            }
        }
    }

    static float toAxisValue(int pixels, float scrollFactor) {
        // Views truncate the scrolled distance to an integer, so compensate float rounding errors
        return pixels == 0 ? 0 : (pixels + Math.copySign(0.01f, pixels)) / scrollFactor;
    }

    // Tests advance this clock and the wait below together to simulate slow injection.
    long nanoTime() {
        return System.nanoTime();
    }

    void sleepTillNextEvent(long nextEventTimestampNs) {
        // LockSupport.parkNanos is precise, unlike Thread.sleep
        LockSupport.parkNanos(nextEventTimestampNs - nanoTime());
    }

    public boolean execute() {
        verifyViewportWheelTargets();
        if (actionTokens.shouldCancelPreviousGesture()) {
            touches.cancelGesture();
        }
        if (actionTokens.hasElementMoves() && !touches.hasPressedPointers()) {
            Device.waitForIdle();
        }
        boolean success = false;
        try {
            success = actionTokens.hasTimedTaps() ? dispatchTimedTaps() : dispatch();
            // A dialog can hide the original window while it still owns the gesture.
            // Only treat a missing window as a completed release after injection fails.
            if (!success && actionTokens.endsPreviousGesture() && touches.windowDisappeared()) {
                touches.cancelGesture();
                success = true;
            }
            if (success) {
                touches.finish(actionTokens);
            }
            return success;
        } finally {
            if (!success) {
                releaseAfterFailure();
                if (dispatchedPointer) {
                    touches.cancelGesture();
                }
            } else {
                clearButton();
            }
        }
    }

    private boolean waitForTap(long deadline) {
        while (!touches.isClosed() && !Thread.currentThread().isInterrupted()) {
            if (deadline - nanoTime() <= 0) {
                return true;
            }
            sleepTillNextEvent(deadline);
        }
        return false;
    }

    private boolean dispatchTimedTaps() {
        final long sampleNs = EVENT_INJECTION_DELAY_MS * NANOSECONDS_IN_MILLISECOND;
        long epoch = 0;
        // Each token holds one complete down or up tick for all sources.
        for (int i = 0; i < actionTokens.size(); i++) {
            List<MotionInputEventParams> events = new ArrayList<>();
            for (InputEventParams event : actionTokens.eventsAtIndex(i)) {
                events.add((MotionInputEventParams) event);
            }
            long offset = actionTokens.timeDeltaAt(i) * NANOSECONDS_IN_MILLISECOND;
            if (events.get(0).actionCode == MotionEvent.ACTION_DOWN) {
                // Spend the end of the gap resolving the next target window.
                if (i > 0 && !waitForTap(epoch + offset - sampleNs)) {
                    return false;
                }
                dispatchedPointer = true;
                touches.beginGestureIfIdle(events.get(0).coordinates);
                if (i == 0) {
                    epoch = nanoTime();
                }
            }
            if (!waitForTap(epoch + offset)) {
                return false;
            }
            // Rebase after a stall instead of injecting a burst of overdue taps.
            long late = nanoTime() - (epoch + offset);
            if (late > sampleNs) {
                epoch += late;
            }
            if (!touches.dispatchPreparedTap(events, actionTokens.getPointerSources())) {
                return false;
            }
        }
        return true;
    }

    private boolean dispatch() {
        final Set<Integer> depressedMetaKeys = new HashSet<>();
        final long startTimestampMs = SystemClock.uptimeMillis();
        long nextEventTimestampNs = nanoTime();
        long moveStartNs = nextEventTimestampNs;
        final long maxDeltaMs = actionTokens.maxTimeDelta();
        Logger.debug(String.format("Max actions chain time delta: %sms", maxDeltaMs));
        for (long currentDeltaMs = 0; currentDeltaMs <= maxDeltaMs; currentDeltaMs += EVENT_INJECTION_DELAY_MS) {
            if (touches.isClosed()) {
                return false;
            }
            List<InputEventParams> events = actionTokens.eventsAt(currentDeltaMs);
            nextEventTimestampNs += EVENT_INJECTION_DELAY_MS * NANOSECONDS_IN_MILLISECOND;
            // A pause can start between samples, with no event to inject at this timestamp.
            if (events == null) {
                events = Collections.emptyList();
            }

            // Different W3C ticks can share a timestamp. Keep source order within a tick.
            if (events.size() > 1) {
                events.sort(Comparator.comparingInt(event -> event.tick));
            }
            for (int first = 0, end; first < events.size(); first = end) {
                if (touches.isClosed()) {
                    return false;
                }
                end = first + 1;
                while (end < events.size() && events.get(end).tick == events.get(first).tick) {
                    end++;
                }
                List<InputEventParams> tick = events.subList(first, end);
                boolean startsMove = false;
                // Time spent resolving a moving element must not shorten the next hold or drag.
                for (InputEventParams event : tick) {
                    if (event instanceof PointerPreparation) {
                        long before = nanoTime();
                        ((PointerPreparation) event).resolve(touches.hasPressedPointers() || heldButton != null);
                        nextEventTimestampNs += nanoTime() - before;
                    } else if (event instanceof TimedTouchMove && event.startDelta == currentDeltaMs) {
                        startsMove = true;
                    }
                }
                long elapsedMs = startsMove ? 0 : (nanoTime() - moveStartNs) / NANOSECONDS_IN_MILLISECOND;
                long lookupBefore = touches.windowLookupTimeNs();
                if (!dispatchTick(tick, startTimestampMs, depressedMetaKeys, currentDeltaMs, elapsedMs)) {
                    return false;
                }
                if (startsMove) {
                    // A synchronous key or pointer DOWN at slot zero can outlast the whole move.
                    // Start both interpolation and pacing after those events have returned.
                    moveStartNs = nanoTime();
                    nextEventTimestampNs = moveStartNs + EVENT_INJECTION_DELAY_MS * NANOSECONDS_IN_MILLISECOND;
                } else {
                    // Do not shorten a hold or swipe to catch up after finding its target window.
                    // A new move already sets its deadline after the lookup.
                    nextEventTimestampNs += touches.windowLookupTimeNs() - lookupBefore;
                }
            }

            // Start a standalone pause after the previous tick finishes injecting events.
            // A pause concurrent with a move must not extend the move.
            if (actionTokens.startsPauseAt(currentDeltaMs)) {
                nextEventTimestampNs = nanoTime() + EVENT_INJECTION_DELAY_MS * NANOSECONDS_IN_MILLISECOND;
            }
            sleepTillNextEvent(nextEventTimestampNs);
        }
        return true;
    }

    private boolean dispatchTick(List<InputEventParams> events, long startTimestampMs,
                                 Set<Integer> depressedMetaKeys, long slotMs, long elapsedMs) {
        final List<MotionInputEventParams> motionEvents = new ArrayList<>();
        final List<KeyInputEventParams> keyEvents = new ArrayList<>();
        final List<WheelInputEventParams> wheelEvents = new ArrayList<>();
        for (final InputEventParams eventParam : events) {
            if (eventParam instanceof KeyInputEventParams) {
                keyEvents.add((KeyInputEventParams) eventParam);
            } else if (eventParam instanceof TimedTouchMove) {
                TimedTouchMove move = (TimedTouchMove) eventParam;
                MotionInputEventParams sample = move.sample(slotMs - move.startDelta, elapsedMs);
                if (sample != null) {
                    motionEvents.add(sample);
                }
            } else if (eventParam instanceof MotionInputEventParams) {
                motionEvents.add((MotionInputEventParams) eventParam);
            } else if (eventParam instanceof WheelInputEventParams) {
                wheelEvents.add((WheelInputEventParams) eventParam);
            }
        }
        return (keyEvents.isEmpty() || executeKeyEvents(keyEvents, depressedMetaKeys))
                && (motionEvents.isEmpty() || executeMotionEvents(motionEvents, depressedMetaKeys))
                && (wheelEvents.isEmpty() || executeWheelEvents(wheelEvents, startTimestampMs, depressedMetaKeys));
    }
}
