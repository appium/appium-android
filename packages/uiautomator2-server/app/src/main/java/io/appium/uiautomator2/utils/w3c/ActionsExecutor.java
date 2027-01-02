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
import java.util.List;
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
    private boolean dispatchedPointer;
    private Point pointerDisplaySize;
    private int pointerDisplayTick = -1;
    private long pointerPreparationTimeNs;

    ActionsExecutor(ActionTokens actionTokens, TouchState touches) {
        this.touches = touches;
        this.actionTokens = actionTokens;
        this.keyCharacterMap = KeyCharacterMap.load(KeyCharacterMap.VIRTUAL_KEYBOARD);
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
    private boolean insertCharacter(KeyInputEventParams input) {
        int codePoint = input.keyCode;
        if (!input.value.codePoints().allMatch(ActionsExecutor::isTypeableCharacter)) {
            throw new InvalidArgumentException(String.format(
                    "The code point %s is neither a known W3C special key nor a printable character " +
                    "that could be typed", codePoint));
        }
        if (touches.keyboard.metaStateFor(input.sourceId) != 0) {
            throw new InvalidArgumentException(String.format(
                    "Cannot type the character with the code point %s while modifier keys are pressed",
                    codePoint));
        }
        final AccessibilityNodeInfo node = findFocusedEditableNode(codePoint);
        try {
            return insertCharacterIntoNode(node, input.value);
        } finally {
            recycleSafely(node);
        }
    }

    private boolean insertCharacterIntoNode(AccessibilityNodeInfo node, String inserted) {
        int codePoint = inserted.codePointAt(0);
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

    private boolean sendKey(KeyInputEventParams input, int keyCode, int metaState) {
        syncImeIfNeeded();
        boolean sent = touches.keyboard.send(input, keyCode, metaState);
        hasUnsettledKeyEvents = true;
        return sent;
    }

    private boolean injectKeyEvent(KeyInputEventParams eventParam) {
        final int keyCode = eventParam.keyCode;
        if (keyCode <= 0) {
            throw new InvalidArgumentException(String.format("'%s' is not a valid key code point", keyCode));
        }
        final int keyAction = eventParam.keyAction;

        // A grapheme can start with a typeable ASCII key. Insert the complete cluster
        // once, without emitting a physical key for the first code point.
        if (eventParam.value.length() != Character.charCount(keyCode)) {
            return keyAction != KeyEvent.ACTION_DOWN || insertCharacter(eventParam);
        }
        if (eventParam.specialKey == null) {
            if (!Character.isValidCodePoint(keyCode)) {
                throw new InvalidArgumentException(String.format("'%s' is not a valid code point", keyCode));
            }
            final KeyEvent[] events = keyCharacterMap.getEvents(Character.toChars(keyCode));
            if (events == null) {
                // The virtual keyboard layout knows only about Latin characters
                // The character is typed on key down, same as regular keys, so the order of
                // characters is preserved when a client presses all the keys before releasing them
                return keyAction != KeyEvent.ACTION_DOWN || insertCharacter(eventParam);
            }
            boolean result = true;
            for (KeyEvent event : events) {
                if (event.getAction() == keyAction) {
                    result &= sendKey(eventParam, event.getKeyCode(), event.getMetaState());
                }
            }
            return result;
        }

        return sendKey(eventParam, eventParam.specialKey.getAndroidCodePoint(), 0);
    }

    private boolean executeMotionEvents(List<MotionInputEventParams> events) {
        if (events.isEmpty()) {
            return true;
        }
        int metaState = touches.keyboard.metaState();
        if (events.get(0).properties.toolType == MotionEvent.TOOL_TYPE_FINGER) {
            dispatchedPointer = true;
            return touches.dispatch(events, actionTokens.getPointerSources(), metaState);
        }

        // The tokenizer allows only one mouse or stylus, so these never need pointer indices.
        for (MotionInputEventParams event : events) {
            String id = actionTokens.getPointerSources().get(event.properties.id);
            dispatchedPointer = true;
            if (event.actionCode == MotionEvent.ACTION_DOWN) {
                touches.beginGestureIfIdle(event.coordinates);
            }
            if (!touches.dispatchSinglePointer(id, event, metaState)) {
                return false;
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

    private boolean executeWheelEvent(WheelInputEventParams event, long startTimestamp) {
        final float[] position = resolveWheelPosition(event.target);
        if (event.deltaX == 0 && event.deltaY == 0) {
            return true;
        }
        final ViewConfiguration viewConfiguration = ViewConfiguration.get(getDisplayContext());
        final float verticalFactor = viewConfiguration.getScaledVerticalScrollFactor();
        final float horizontalFactor = viewConfiguration.getScaledHorizontalScrollFactor();
        final MotionEvent.PointerProperties[] props = {new MotionEvent.PointerProperties()};
        props[0].id = 0;
        props[0].toolType = MotionEvent.TOOL_TYPE_MOUSE;
        final int metaState = touches.keyboard.metaState();
        final MotionEvent.PointerCoords coords = new MotionEvent.PointerCoords();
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
        return MotionEventInjector.inject(scrollEvent, eventTime);
    }

    /**
     * Element positions are calculated here, when the scroll starts, as the element
     * could have been moved by the previous actions.
     */
    private static float[] resolveWheelPosition(WheelTarget target) {
        final float[] position = target.resolve();
        final Point displaySize = CustomUiDevice.getInstance().getDisplaySize(
                Settings.get(CurrentDisplayId.class).getValue());
        if (position[0] < 0 || position[1] < 0 || position[0] > displaySize.x || position[1] > displaySize.y) {
            throw new MoveTargetOutOfBoundsException(String.format(
                    "The wheel scroll position (%s, %s) is outside of the display bounds %sx%s",
                    position[0], position[1], displaySize.x, displaySize.y));
        }
        // Android hit testing excludes the far edges. Keep the cached logical target unchanged.
        if (position[0] == displaySize.x || position[1] == displaySize.y) {
            return new float[]{
                    position[0] == displaySize.x ? displaySize.x - 1 : position[0],
                    position[1] == displaySize.y ? displaySize.y - 1 : position[1]
            };
        }
        return position;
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

    private boolean waitForDeadline(long deadlineNs) {
        // parkNanos can return early. Retry only the time left on the original schedule.
        while (!touches.isClosed() && !Thread.currentThread().isInterrupted()) {
            if (deadlineNs - nanoTime() <= 0) {
                return true;
            }
            sleepTillNextEvent(deadlineNs);
        }
        return false;
    }

    public boolean execute() {
        if (actionTokens.shouldCancelPreviousGesture()) {
            touches.cancelGesture();
        }
        if (actionTokens.hasElementMoves() && !touches.hasPressedPointers()) {
            Device.waitForIdle();
        }
        boolean success = false;
        try {
            if (actionTokens.usesExactOffsets()) {
                dispatchedPointer = true;
                success = new RepeatedTaps(touches, this::nanoTime, this::sleepTillNextEvent)
                        .dispatch(actionTokens, this::prepareTapPositions);
            } else {
                success = dispatch();
            }
            // A dialog can hide the original window while it still owns the gesture.
            // Only treat a missing window as a completed release after injection fails.
            if (!success && actionTokens.endsPreviousGesture() && touches.windowDisappeared()) {
                touches.cancelGesture();
                success = true;
            }
            if (success) {
                touches.keyboard.commit();
                touches.finish(actionTokens);
            }
            return success;
        } finally {
            if (!success) {
                touches.keyboard.cancelNewKeys();
                if (dispatchedPointer) {
                    touches.cancelGesture();
                }
            }
        }
    }

    private boolean dispatch() {
        final long startTimestampMs = SystemClock.uptimeMillis();
        long nextEventTimestampNs = nanoTime();
        long moveStartNs = nextEventTimestampNs;
        final long maxDeltaMs = actionTokens.dispatchEnd();
        Logger.debug(String.format("Max actions chain time delta: %sms", maxDeltaMs));
        for (long currentDeltaMs = 0; currentDeltaMs <= maxDeltaMs; currentDeltaMs += EVENT_INJECTION_DELAY_MS) {
            if (touches.isClosed()) {
                return false;
            }
            List<InputEventParams> events = eventsAndPointerMovesAt(currentDeltaMs);
            nextEventTimestampNs += EVENT_INJECTION_DELAY_MS * NANOSECONDS_IN_MILLISECOND;

            // Different W3C ticks can share a timestamp. Keep source order within a tick.
            if (events.size() > 1) {
                events.sort(Comparator.comparingInt((InputEventParams event) -> event.tick)
                        .thenComparingInt(InputEventParams::sourceIndex));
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
                boolean startsMove = beginsTimedMove(tick, currentDeltaMs);
                long elapsedMs = startsMove ? 0 : (nanoTime() - moveStartNs) / NANOSECONDS_IN_MILLISECOND;
                long lookupBefore = touches.windowLookupTimeNs() + pointerPreparationTimeNs;
                if (!dispatchTick(tick, startTimestampMs, currentDeltaMs, elapsedMs)) {
                    return false;
                }
                if (startsMove) {
                    // A synchronous key or pointer DOWN at slot zero can outlast the whole move.
                    // Start both interpolation and pacing after those events have returned.
                    moveStartNs = nanoTime();
                    nextEventTimestampNs = moveStartNs + EVENT_INJECTION_DELAY_MS * NANOSECONDS_IN_MILLISECOND;
                } else {
                    // Keep time spent resolving pointer coordinates and finding the gesture window
                    // out of the next hold or swipe. A new move sets its deadline after both.
                    nextEventTimestampNs += touches.windowLookupTimeNs() + pointerPreparationTimeNs - lookupBefore;
                }
            }

            // A terminal move with no input sample does not require an injection interval.
            if (currentDeltaMs == maxDeltaMs && actionTokens.eventsAt(currentDeltaMs) == null) {
                return true;
            }

            // Start a standalone pause after the previous tick finishes injecting events.
            // A pause concurrent with a move must not extend the move.
            if (actionTokens.startsPauseAt(currentDeltaMs)) {
                nextEventTimestampNs = nanoTime() + EVENT_INJECTION_DELAY_MS * NANOSECONDS_IN_MILLISECOND;
            }
            if (!waitForDeadline(nextEventTimestampNs)) {
                return false;
            }
        }
        return true;
    }

    private static boolean beginsTimedMove(List<InputEventParams> events, long slotMs) {
        for (InputEventParams event : events) {
            if (event instanceof TimedTouchMove && event.startDelta == slotMs) {
                return true;
            }
        }
        return false;
    }

    private List<InputEventParams> eventsAndPointerMovesAt(long slotMs) {
        List<InputEventParams> events = actionTokens.eventsAt(slotMs);
        List<PointerMoveTarget> moves = actionTokens.pointerMovesAt(slotMs);
        if (moves.isEmpty()) {
            return events == null ? Collections.emptyList() : events;
        }
        List<InputEventParams> combined = new ArrayList<>(moves);
        if (events != null) {
            combined.addAll(events);
        }
        return combined;
    }

    private void prepareTapPositions(long slotMs) {
        for (PointerMoveTarget move : actionTokens.pointerMovesAt(slotMs)) {
            preparePointerMove(move);
        }
    }

    private void preparePointerMove(PointerMoveTarget move) {
        move.resolve(touches.hasPressedPointers());
        // A rotation between ticks can change the display limits mid-command.
        if (pointerDisplayTick != move.tick) {
            pointerDisplayTick = move.tick;
            pointerDisplaySize = CustomUiDevice.getInstance().getDisplaySize(
                    Settings.get(CurrentDisplayId.class).getValue());
        }
        move.validateAndRecord(pointerDisplaySize, actionTokens);
    }

    private static boolean isTouchMove(InputEventParams event) {
        if (!(event instanceof MotionInputEventParams)) {
            return false;
        }
        MotionInputEventParams motion = (MotionInputEventParams) event;
        return motion.actionCode == MotionEvent.ACTION_MOVE
                && motion.properties.toolType == MotionEvent.TOOL_TYPE_FINGER;
    }

    private boolean dispatchTick(List<InputEventParams> events, long startTimestampMs,
                                 long slotMs, long elapsedMs) {
        final List<MotionInputEventParams> touchMoves = new ArrayList<>();
        for (InputEventParams event : events) {
            if (event instanceof TimedTouchMove) {
                TimedTouchMove move = (TimedTouchMove) event;
                MotionInputEventParams sample = move.sample(slotMs - move.startDelta, elapsedMs);
                if (sample != null) {
                    touchMoves.add(sample);
                }
                continue;
            }
            if (isTouchMove(event)) {
                touchMoves.add((MotionInputEventParams) event);
                continue;
            }

            // A move by an unpressed finger updates only its target. It must not split
            // the other fingers' simultaneous moves into separate Android events.
            if (event instanceof PointerMoveTarget) {
                long before = nanoTime();
                try {
                    preparePointerMove((PointerMoveTarget) event);
                } catch (RuntimeException e) {
                    // Deliver the earlier moves in the batch before stopping at this target.
                    if (!executeMotionEvents(touchMoves)) {
                        return false;
                    }
                    throw e;
                }
                pointerPreparationTimeNs += nanoTime() - before;
                continue;
            }

            if (!executeMotionEvents(touchMoves)) {
                return false;
            }
            touchMoves.clear();
            if (event instanceof MotionInputEventParams) {
                if (!executeMotionEvents(Collections.singletonList((MotionInputEventParams) event))) {
                    return false;
                }
            } else if (event instanceof KeyInputEventParams) {
                if (!injectKeyEvent((KeyInputEventParams) event)) {
                    return false;
                }
            } else if (event instanceof ScrollIntoView) {
                ((ScrollIntoView) event).dispatch();
            } else if (event instanceof WheelInputEventParams
                    && !executeWheelEvent((WheelInputEventParams) event, startTimestampMs)) {
                return false;
            }
        }
        return executeMotionEvents(touchMoves);
    }
}
