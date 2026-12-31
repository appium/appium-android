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
import android.view.KeyEvent;
import android.view.MotionEvent;

import androidx.annotation.Nullable;

import com.google.gson.JsonSyntaxException;

import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import io.appium.uiautomator2.model.AndroidElement;
import io.appium.uiautomator2.model.AppiumUIA2Driver;
import io.appium.uiautomator2.model.Session;
import io.appium.uiautomator2.model.api.ElementModel;
import io.appium.uiautomator2.model.api.actions.W3CGestureModel;
import io.appium.uiautomator2.model.api.actions.W3CItemModel;

import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_DELTA_X_KEY;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_DELTA_Y_KEY;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_DURATION_KEY;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_SCROLL;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_TYPE_WHEEL;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_ORIGIN_POINTER;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_ORIGIN_VIEWPORT;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_KEY;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_KEY_DOWN;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_KEY_UP;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_PAUSE;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_POINTER_DOWN;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_POINTER_MOVE;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_POINTER_UP;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_VALUE_KEY;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_TYPE_KEY;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_TYPE_NONE;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_TYPE_POINTER;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.EVENT_INJECTION_DELAY_MS;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.MOUSE_BUTTON_LEFT;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.MOUSE_BUTTON_MIDDLE;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.MOUSE_BUTTON_RIGHT;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.PARAMETERS_KEY_POINTER_TYPE;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.POINTER_TYPE_MOUSE;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.POINTER_TYPE_PEN;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.POINTER_TYPE_TOUCH;

public class ActionsTokenizer {
    // Each 20ms of a scroll is tokenized separately, so keep the number of steps reasonable
    private static final long MAX_WHEEL_SCROLL_DURATION_MS = 60_000;
    // The last tap ends with a lift. All preceding taps also have an inter-tap gap.
    private static final String[] TAP_CYCLE = {
            ACTION_ITEM_TYPE_POINTER_MOVE, ACTION_ITEM_TYPE_POINTER_DOWN, ACTION_ITEM_TYPE_PAUSE,
            ACTION_ITEM_TYPE_POINTER_UP, ACTION_ITEM_TYPE_PAUSE
    };

    private static final long MIN_TAP_PAUSE_MS = 2 * EVENT_INJECTION_DELAY_MS;
    private static final long MAX_TAP_PAUSE_MS = 250;
    private final TouchState touches;
    private ActionTokens tokenizedActions;
    private long[] tickStarts;
    private long[] tickDurations;

    public ActionsTokenizer() {
        this(new TouchState());
    }

    ActionsTokenizer(TouchState touches) {
        this.touches = touches;
    }

    private long alignToTick(long timeDelta, int tickIdx) {
        return Math.max(timeDelta, tickStarts[tickIdx]);
    }

    private long alignDuration(long ms) {
        if (tokenizedActions.hasTimedTaps()) {
            return ms;
        }
        if (ms <= 0) {
            return 0;
        }
        if (ms < EVENT_INJECTION_DELAY_MS) {
            return EVENT_INJECTION_DELAY_MS;
        }
        final long modResult = ms % EVENT_INJECTION_DELAY_MS;
        return modResult == 0 ? ms : ms + EVENT_INJECTION_DELAY_MS - modResult;
    }

    private static List<W3CItemModel> filterActionsByType(final List<W3CItemModel> items,
                                                          final String type) {
        return items.stream()
                .filter(item -> type.equals(item.type))
                .collect(Collectors.toList());
    }

    private static int extractButton(final W3CGestureModel gesture, final int toolType) {
        if (gesture.button != null && gesture.button < 0) {
            throw new ActionsParseException("Pointer button cannot be negative");
        }
        // Compare W3C button numbers across requests. Only convert mouse buttons at injection.
        int button = gesture.button == null ? MOUSE_BUTTON_LEFT : gesture.button;
        if (toolType != MotionEvent.TOOL_TYPE_STYLUS) {
            return button;
        }
        switch (button) {
            case MOUSE_BUTTON_LEFT:
                return MotionEvent.BUTTON_STYLUS_PRIMARY;
            case MOUSE_BUTTON_MIDDLE:
                return MotionEvent.BUTTON_TERTIARY;
            case MOUSE_BUTTON_RIGHT:
                return MotionEvent.BUTTON_STYLUS_SECONDARY;
            default:
                return button;
        }
    }


    private long durationForTick(W3CItemModel item, W3CGestureModel gesture, int tick) {
        // Missing durations inherit the longest action in this tick. An explicit zero stays instant.
        if (gesture.duration == null) {
            return tickStarts[tick + 1] - tickStarts[tick];
        }
        if (gesture.duration < 0) {
            throw new ActionsParseException(
                String.format(
                    "%s key cannot be negative for action item '%s' of action with id '%s'",
                    ACTION_ITEM_DURATION_KEY, gesture.type, item.id
                )
            );
        }
        return alignDuration(gesture.duration);
    }

    @Nullable
    private Long findEntryPointDeltaForSecondaryAction(long timeDeltaMs) {
        Long result = null;
        int upDownBalance = 0;
        for (int i = 0; i < tokenizedActions.size(); ++i) {
            final long currentDelta = tokenizedActions.timeDeltaAt(i);
            if (currentDelta > timeDeltaMs) {
                break;
            }

            final List<InputEventParams> allParams = tokenizedActions.eventsAt(currentDelta);
            if (allParams == null || allParams.isEmpty()) {
                continue;
            }

            for (InputEventParams params : allParams) {
                if (!(params instanceof MotionInputEventParams)) {
                    continue;
                }
                final MotionInputEventParams motionParams = (MotionInputEventParams) params;
                if (motionParams.actionCode == MotionEvent.ACTION_DOWN) {
                    if (upDownBalance == 0) {
                        result = currentDelta;
                    }
                    upDownBalance++;
                } else if (motionParams.actionCode == MotionEvent.ACTION_UP) {
                    upDownBalance--;
                }
            }
        }

        return upDownBalance > 1 ? result : null;
    }

    private static int actionToToolType(final W3CItemModel item) {
        if (item.parameters != null && item.parameters.pointerType != null) {
            switch (item.parameters.pointerType) {
                case POINTER_TYPE_MOUSE:
                    return MotionEvent.TOOL_TYPE_MOUSE;
                case POINTER_TYPE_PEN:
                    return MotionEvent.TOOL_TYPE_STYLUS;
                case POINTER_TYPE_TOUCH:
                    return MotionEvent.TOOL_TYPE_FINGER;
                default:
                    // use default
                    break;
            }
        }
        return MotionEvent.TOOL_TYPE_FINGER;
    }

    private static String extractElementId(
            final String actionId, final W3CGestureModel gesture, final Object originValue) {
        String elementId = null;
        if (originValue instanceof String) {
            elementId = (String) originValue;
        } else if (originValue instanceof Map) {
            // It's how this is defined in WebDriver source:
            //
            // if isinstance(origin, WebElement):
            //    action["origin"] = {"element-6066-11e4-a52e-4f735466cecf": origin.id}
            //noinspection unchecked
            elementId = new ElementModel((Map<String, Object>) originValue).getUnifiedId();
        }
        if (elementId == null) {
            throw new ActionsParseException(
                String.format(
                    "An unknown element '%s' is set for action item '%s' of action '%s'",
                    originValue, gesture.type, actionId
                )
            );
        }
        return elementId;
    }

    private static AndroidElement findCachedElement(
            final String actionId, final String gestureType, final String elementId) {
        final Session session = AppiumUIA2Driver.getInstance().getSessionOrThrow();
        final AndroidElement element = session.getElementsCache().get(elementId);
        if (element == null) {
            throw new ActionsParseException(
                String.format(
                    "An unknown element id '%s' is set for the action item '%s' of action '%s'",
                    elementId, gestureType, actionId
                )
            );
        }
        return element;
    }

    private static MotionEvent.PointerCoords calculateElementCenter(
            final String actionId, final String gestureType, final String elementId) {
        final MotionEvent.PointerCoords result = new MotionEvent.PointerCoords();
        final Rect bounds = findCachedElement(actionId, gestureType, elementId).getBounds();
        if (bounds.width() == 0 || bounds.height() == 0) {
            throw new ActionsParseException(
                String.format(
                    "The element with id '%s' has zero width/height in the action item %s of action '%s'",
                    elementId, gestureType, actionId
                )
            );
        }
        // https://w3c.github.io/webdriver/webdriver-spec.html#pointer-actions
        // > Let x element and y element be the result of calculating the in-view center point of element.
        result.x = bounds.left + bounds.width() / 2.0f;
        result.y = bounds.top + bounds.height() / 2.0f;
        return result;
    }

    private static MotionEvent.PointerCoords requirePosition(
            String actionId, @Nullable MotionEvent.PointerCoords position) {
        if (position == null) {
            throw new ActionsParseException("Missing absolute coordinates for action '" + actionId + "'");
        }
        return position;
    }

    private void recordEventParams(long timeDeltaMs, @Nullable final InputEventParams newParam) {
        if (newParam instanceof MotionInputEventParams) {
            final MotionInputEventParams motionParams = (MotionInputEventParams) newParam;
            if (motionParams.actionCode == MotionEvent.ACTION_UP
                    || motionParams.actionCode == MotionEvent.ACTION_DOWN
                    || motionParams.actionCode == MotionEvent.ACTION_MOVE) {
                Long entryPointDelta = findEntryPointDeltaForSecondaryAction(timeDeltaMs);
                if (entryPointDelta != null) {
                    // The entry point for secondary up/down and move actions
                    // will always be the timestamp
                    // of the very first touch down action in the chain
                    motionParams.startDelta = entryPointDelta;
                }
            }
        }
        tokenizedActions.addEventAt(timeDeltaMs, newParam);
    }

    private void applyEmptyActionToEventsMapping(final W3CItemModel item) {
        final List<W3CGestureModel> gestures = item.actions;
        long timeDelta = 0;
        for (int tick = 0; tick < gestures.size(); tick++) {
            W3CGestureModel gesture = gestures.get(tick);
            timeDelta = alignToTick(timeDelta, tick);
            if (!ACTION_ITEM_TYPE_PAUSE.equals(gesture.type)) {
                throw new ActionsParseException(
                    String.format(
                        "Unexpected action item %s '%s' in action with id '%s'",
                        ACTION_ITEM_TYPE_KEY, gesture.type, item.id
                    )
                );
            }
            timeDelta += durationForTick(item, gesture, tick);
            recordEventParams(timeDelta, null);
        }
    }

    private void applyKeyActionToEventsMapping(final W3CItemModel item) {
        final List<W3CGestureModel> gestures = item.actions;
        long timeDelta = 0;
        long chainEntryPointDelta = 0;
        for (int tickIdx = 0; tickIdx < gestures.size(); tickIdx++) {
            final W3CGestureModel gesture = gestures.get(tickIdx);
            timeDelta = alignToTick(timeDelta, tickIdx);
            switch (gesture.type) {
                case ACTION_ITEM_TYPE_PAUSE:
                    timeDelta += durationForTick(item, gesture, tickIdx);
                    recordEventParams(timeDelta, null);
                    break;
                case ACTION_ITEM_TYPE_KEY_DOWN:
                    chainEntryPointDelta = timeDelta;
                case ACTION_ITEM_TYPE_KEY_UP:
                    if (gesture.value == null) {
                        throw new ActionsParseException(
                            String.format(
                                "Missing %s key for action item '%s' of action with id '%s'",
                                ACTION_ITEM_VALUE_KEY, gesture.type, item.id
                            )
                        );
                    }
                    if (gesture.value.isEmpty()) {
                        throw new ActionsParseException(
                            String.format(
                                "%s key cannot be empty for action item '%s' of action with id '%s'",
                                ACTION_ITEM_VALUE_KEY, gesture.type, item.id
                            )
                        );
                    }
                    final KeyInputEventParams evtParams = new KeyInputEventParams(
                            chainEntryPointDelta,
                            gesture.type.equals(ACTION_ITEM_TYPE_KEY_DOWN)
                                    ? KeyEvent.ACTION_DOWN
                                    : KeyEvent.ACTION_UP,
                            gesture.value.codePointAt(0)
                    );
                    evtParams.tick = tickIdx;
                    recordEventParams(timeDelta, evtParams);
                    chainEntryPointDelta = timeDelta;
                    break;
                default:
                    throw new ActionsParseException(
                        String.format(
                            "Unexpected action item %s '%s' in action with id '%s'",
                            ACTION_ITEM_TYPE_KEY, gesture.type, item.id
                        )
                    );
            }
        }
    }

    private static int extractWheelDelta(final String actionId, final W3CGestureModel gesture,
                                         final Double delta, final String key) {
        if (delta == null || delta.isNaN() || delta.isInfinite()) {
            throw new ActionsParseException(
                String.format(
                    "A finite number must be set as %s for action item '%s' of action with id '%s'",
                    key, gesture.type, actionId
                )
            );
        }
        final long rounded = Math.round(delta);
        if (rounded < Integer.MIN_VALUE || rounded > Integer.MAX_VALUE) {
            throw new ActionsParseException(
                String.format(
                    "%s value %s is out of the supported range for action item '%s' of action with id '%s'",
                    key, delta, gesture.type, actionId
                )
            );
        }
        return (int) rounded;
    }

    private static WheelTarget extractWheelTarget(final String actionId, final W3CGestureModel gesture) {
        final Object origin = gesture.origin == null ? ACTION_ITEM_ORIGIN_VIEWPORT : gesture.origin;
        if (ACTION_ITEM_ORIGIN_POINTER.equals(origin)) {
            throw new ActionsParseException(
                String.format(
                    "The '%s' origin is not supported for action item '%s' of action with id '%s'. " +
                    "Use '%s' or an element",
                    ACTION_ITEM_ORIGIN_POINTER, gesture.type, actionId, ACTION_ITEM_ORIGIN_VIEWPORT
                )
            );
        }
        if (gesture.x == null || gesture.y == null) {
            throw new ActionsParseException(
                String.format(
                    "Both coordinates must be set for action item '%s' of action with id '%s'",
                    gesture.type, actionId
                )
            );
        }
        final float offsetX = gesture.x.floatValue();
        final float offsetY = gesture.y.floatValue();
        if (ACTION_ITEM_ORIGIN_VIEWPORT.equals(origin)) {
            return WheelTarget.viewport(offsetX, offsetY);
        }
        final String elementId = extractElementId(actionId, gesture, origin);
        // Fail early on unknown elements. The position is only calculated when the scroll starts,
        // because the element could have been moved by the previous actions
        findCachedElement(actionId, gesture.type, elementId);
        return WheelTarget.element(() -> {
            final MotionEvent.PointerCoords center = calculateElementCenter(actionId, gesture.type, elementId);
            return new float[]{center.x + offsetX, center.y + offsetY};
        });
    }

    private static long[] calculateTickDurations(final List<W3CItemModel> items) {
        final int ticksCount = items.stream().mapToInt(item -> item.actions.size()).max().orElse(0);
        final long[] result = new long[ticksCount];
        for (final W3CItemModel item : items) {
            for (int i = 0; i < item.actions.size(); i++) {
                final W3CGestureModel gesture = item.actions.get(i);
                // Only these items contribute to the tick duration, as per the W3C spec
                final boolean hasDuration = ACTION_ITEM_TYPE_PAUSE.equals(gesture.type)
                        || ACTION_ITEM_TYPE_POINTER_MOVE.equals(gesture.type)
                        || ACTION_ITEM_TYPE_SCROLL.equals(gesture.type);
                final Long duration = gesture.duration;
                if (hasDuration && duration != null && duration > 0) {
                    result[i] = Math.max(result[i], duration);
                }
            }
        }
        return result;
    }

    // Only synchronized stationary taps can spend part of a gap looking up
    // the next window. Keep drag sampling and live element resolution unchanged.
    private boolean canTimeTaps(List<W3CItemModel> items) {
        if (touches.hasPressedPointers() || items.isEmpty()) {
            return false;
        }
        List<W3CGestureModel> ticks = items.get(0).actions;
        int cycle = TAP_CYCLE.length;
        if (ticks.size() < 2 * cycle - 1 || (ticks.size() + 1) % cycle != 0) {
            return false;
        }
        for (W3CItemModel item : items) {
            if (!ACTION_TYPE_POINTER.equals(item.type) || actionToToolType(item) != MotionEvent.TOOL_TYPE_FINGER
                    || item.actions.size() != ticks.size()) {
                return false;
            }
            for (int i = 0; i < ticks.size(); i++) {
                if (!matchesTapTick(item.actions.get(i), TAP_CYCLE[i % cycle], ticks.get(i).duration)) {
                    return false;
                }
            }
        }
        return true;
    }

    private static boolean matchesTapTick(W3CGestureModel action, String type, @Nullable Long duration) {
        if (!type.equals(action.type)) {
            return false;
        }
        switch (type) {
            case ACTION_ITEM_TYPE_POINTER_MOVE:
                return isViewportOrigin(action) && Long.valueOf(0).equals(action.duration);
            case ACTION_ITEM_TYPE_PAUSE:
                // Leave time for synchronous injection and the next window lookup.
                return duration != null && duration.equals(action.duration)
                        && duration >= MIN_TAP_PAUSE_MS && duration <= MAX_TAP_PAUSE_MS;
            default:
                return action.button == null || action.button == 0;
        }
    }

    private static boolean isPauseOnlyTick(List<W3CItemModel> items, int tick) {
        return items.stream().allMatch(item -> tick >= item.actions.size()
                || ACTION_ITEM_TYPE_PAUSE.equals(item.actions.get(tick).type));
    }

    private long[] calculateTickStarts(final long[] tickDurations) {
        final long[] result = new long[tickDurations.length + 1];
        for (int i = 0; i < tickDurations.length; i++) {
            result[i + 1] = result[i] + alignDuration(tickDurations[i]);
        }
        return result;
    }

    /**
     * The wheel items are aligned to the ticks of the whole chain: the Nth item of every
     * input source starts when all the items before it, of any source, are finished.
     * The items without duration last as long as the tick does.
     */
    private void applyWheelActionToEventsMapping(final W3CItemModel item) {
        for (int tickIdx = 0; tickIdx < item.actions.size(); tickIdx++) {
            final W3CGestureModel gesture = item.actions.get(tickIdx);
            final long tickStart = tickStarts[tickIdx];
            final long tickEnd = tickStarts[tickIdx + 1];
            final long duration = durationForTick(item, gesture, tickIdx);
            switch (gesture.type) {
                case ACTION_ITEM_TYPE_PAUSE:
                    recordEventParams(tickEnd, null);
                    break;
                case ACTION_ITEM_TYPE_SCROLL: {
                    final int deltaX = extractWheelDelta(item.id, gesture, gesture.deltaX,
                            ACTION_ITEM_DELTA_X_KEY);
                    final int deltaY = extractWheelDelta(item.id, gesture, gesture.deltaY,
                            ACTION_ITEM_DELTA_Y_KEY);
                    final WheelTarget target = extractWheelTarget(item.id, gesture);
                    // The effective duration may be inherited from the tick
                    final long rawDuration = gesture.duration == null ? duration : gesture.duration;
                    if (rawDuration > MAX_WHEEL_SCROLL_DURATION_MS) {
                        throw new ActionsParseException(
                            String.format(
                                "The scroll duration %sms cannot exceed %sms for action item '%s' of action with id '%s'",
                                rawDuration, MAX_WHEEL_SCROLL_DURATION_MS, gesture.type, item.id
                            )
                        );
                    }
                    // The scroll is spread over the duration, so it looks like a real wheel rotation
                    final long stepsCount = Math.max(1, duration / EVENT_INJECTION_DELAY_MS);
                    for (long step = 0; step < stepsCount; step++) {
                        final int stepDeltaX = (int) ((deltaX * (step + 1)) / stepsCount - (deltaX * step) / stepsCount);
                        final int stepDeltaY = (int) ((deltaY * (step + 1)) / stepsCount - (deltaY * step) / stepsCount);
                        // The first event always exists, so the target is resolved and
                        // validated when the scroll starts, even if it produces no motion
                        if (step > 0 && stepDeltaX == 0 && stepDeltaY == 0) {
                            continue;
                        }
                        final long stepDelta = tickStart + step * EVENT_INJECTION_DELAY_MS;
                        WheelInputEventParams event = new WheelInputEventParams(stepDelta, target, stepDeltaX, stepDeltaY);
                        event.tick = tickIdx;
                        recordEventParams(stepDelta, event);
                    }
                    recordEventParams(tickEnd, null);
                }
                break;
                default:
                    throw new ActionsParseException(
                        String.format(
                            "Unexpected action item %s '%s' in action with id '%s'",
                            ACTION_ITEM_TYPE_KEY, gesture.type, item.id
                        )
                    );
            }
        }
    }

    private static void assertPointersCount(int toolType, int pointerIndex) {
        if (toolType == MotionEvent.TOOL_TYPE_MOUSE && pointerIndex > 0) {
            throw new ActionsParseException(
                String.format(
                    "No more that one simultaneous pointer is supported for %s %s",
                    PARAMETERS_KEY_POINTER_TYPE, POINTER_TYPE_MOUSE
                )
            );
        }
        if (toolType == MotionEvent.TOOL_TYPE_STYLUS && pointerIndex > 0) {
            throw new ActionsParseException(
                String.format(
                    "No more that one simultaneous pointer is supported for %s %s",
                    PARAMETERS_KEY_POINTER_TYPE, POINTER_TYPE_PEN
                )
            );
        }
    }

    private static boolean isViewportOrigin(W3CGestureModel gesture) {
        return gesture.origin == null || ACTION_ITEM_ORIGIN_VIEWPORT.equals(gesture.origin);
    }

    private static MotionEvent.PointerCoords prepareMoveTarget(
            String actionId, W3CGestureModel gesture, @Nullable MotionEvent.PointerCoords previous,
            PointerPreparation preparation) {
        MotionEvent.PointerCoords target = new MotionEvent.PointerCoords();
        target.size = gesture.size == null ? 1 : gesture.size.floatValue();
        target.pressure = gesture.pressure == null ? 1 : gesture.pressure.floatValue();

        if (isViewportOrigin(gesture)) {
            if (gesture.x == null || gesture.y == null) {
                throw new ActionsParseException("Missing viewport coordinates for '" + actionId + "'");
            }
            target.x = gesture.x.floatValue();
            target.y = gesture.y.floatValue();
            return target;
        }

        float dx = gesture.x == null ? 0 : gesture.x.floatValue();
        float dy = gesture.y == null ? 0 : gesture.y.floatValue();
        if (ACTION_ITEM_ORIGIN_POINTER.equals(gesture.origin)) {
            MotionEvent.PointerCoords start = requirePosition(actionId, previous);
            preparation.add(() -> {
                target.x = start.x + dx;
                target.y = start.y + dy;
            });
        } else {
            String elementId = extractElementId(actionId, gesture, gesture.origin);
            // Reject unknown ids before injecting any input. Bounds can change until this tick.
            AppiumUIA2Driver.getInstance().getSessionOrThrow().getElementsCache().requireCached(elementId);
            preparation.add(() -> {
                MotionEvent.PointerCoords center = calculateElementCenter(actionId, gesture.type, elementId);
                target.x = center.x + dx;
                target.y = center.y + dy;
            });
        }
        return target;
    }

    private final class PointerChain {
        private final W3CItemModel item;
        private final MotionEvent.PointerProperties props = new MotionEvent.PointerProperties();
        private final String actionId;
        private final boolean touch;
        private final boolean mouse;
        private final boolean tracksPress;
        private final boolean continuingTouch;
        private final boolean otherMouseHeld;
        private long timeDelta;
        private long chainEntryPointDelta;
        private long recentUpDelta;
        private long recentDownDelta;
        private boolean isPointerDown;
        private boolean isHovering;
        private int recentButton;
        private MotionEvent.PointerCoords position;
        private boolean deferred;

        PointerChain(W3CItemModel item, int pointerIndex) {
            this.item = item;
            actionId = item.id;
            props.id = pointerIndex;
            props.toolType = actionToToolType(item);
            assertPointersCount(props.toolType, pointerIndex);
            tokenizedActions.getPointerSources().add(actionId);
            touch = props.toolType == MotionEvent.TOOL_TYPE_FINGER;
            mouse = props.toolType == MotionEvent.TOOL_TYPE_MOUSE;
            tracksPress = touch || mouse;
            final MotionInputEventParams heldMouse = mouse ? touches.mouse.pressedBy(actionId) : null;
            continuingTouch = touch && touches.isPressed(actionId);
            otherMouseHeld = mouse && heldMouse == null && touches.mouse.isPressed();
            recentUpDelta = -1;
            recentDownDelta = -1;
            isPointerDown = heldMouse != null;
            recentButton = heldMouse == null ? 0 : heldMouse.button;
            position = tracksPress ? touches.coordinates(actionId) : null;
            if (heldMouse != null) {
                position = heldMouse.coordinates;
            }
        }

        void tokenize() {
            for (int tick = 0; tick < item.actions.size(); tick++) {
                W3CGestureModel gesture = item.actions.get(tick);
                timeDelta = alignToTick(timeDelta, tick);
                switch (gesture.type) {
                    case ACTION_ITEM_TYPE_PAUSE:
                        handlePause(gesture, tick);
                        break;
                    case ActionsConstants.ACTION_ITEM_TYPE_POINTER_CANCEL:
                        handlePointerCancel(tick);
                        break;
                    case ACTION_ITEM_TYPE_POINTER_DOWN:
                        handlePointerDown(gesture, tick);
                        break;
                    case ACTION_ITEM_TYPE_POINTER_UP:
                        handlePointerUp(gesture, tick);
                        break;
                    case ACTION_ITEM_TYPE_POINTER_MOVE:
                        handlePointerMove(gesture, tick);
                        break;
                    default:
                        throw new ActionsParseException("Unexpected pointer action '" + gesture.type
                                + "' in '" + actionId + "'");
                }
            }
        }

        private void handlePause(W3CGestureModel gesture, int tick) {
            timeDelta += durationForTick(item, gesture, tick);
            recordEventParams(timeDelta, null);
        }

        private void handlePointerCancel(int tick) {
            if (!(isPointerDown || continuingTouch)) {
                return;
            }
            recordEventParams(timeDelta, new MotionInputEventParams(chainEntryPointDelta,
                    MotionEvent.ACTION_CANCEL, requirePosition(actionId, position), 0, props, tick));
            isPointerDown = false;
            recentDownDelta = -1;
            return;
        }

        private void handlePointerDown(W3CGestureModel gesture, int tick) {
            if (otherMouseHeld) {
                throw new ActionsParseException("Another mouse is already pressed");
            }
            int button = extractButton(gesture, props.toolType);
            if (tracksPress && isPointerDown && button == recentButton) {
                return;
            }
            if (mouse && isPointerDown) {
                throw new ActionsParseException("Cannot press mouse button " + button
                        + " while button " + recentButton + " is already held by '" + actionId + "'");
            }
            if (isPointerDown || recentDownDelta == timeDelta) {
                throw new ActionsParseException(
                    String.format(
                        "You cannot perform two or more '%s' actions without a pause between them at " +
                                "%sms in '%s' chain", gesture.type, timeDelta, actionId
                    )
                );
            }

            chainEntryPointDelta = timeDelta;
            recentButton = button;
            recordEventParams(timeDelta, new MotionInputEventParams(chainEntryPointDelta, MotionEvent.ACTION_DOWN,
                    requirePosition(actionId, position), recentButton, props, tick));
            if (tracksPress) {
                recentUpDelta = -1;
            }
            isPointerDown = true;
            recentDownDelta = timeDelta;
        }

        private void handlePointerUp(W3CGestureModel gesture, int tick) {
            int button = extractButton(gesture, props.toolType);
            if (tracksPress) {
                // For a touch held across requests, dispatch checks the active finger's button.
                if (!(isPointerDown || continuingTouch)) {
                    return;
                }
                if (isPointerDown && button != recentButton) {
                    return;
                }
            } else if (recentUpDelta == timeDelta) {
                throw new ActionsParseException("Duplicate stylus release in '" + actionId + "'");
            }
            recordEventParams(timeDelta, new MotionInputEventParams(chainEntryPointDelta, MotionEvent.ACTION_UP,
                    requirePosition(actionId, position), button, props, tick));
            isPointerDown = false;
            recentButton = 0;
            chainEntryPointDelta = timeDelta;
            recentUpDelta = timeDelta;
            if (tracksPress) {
                recentDownDelta = -1;
            }
        }

        private void handlePointerMove(W3CGestureModel gesture, int tick) {
            long duration = durationForTick(item, gesture, tick);
            final MotionEvent.PointerCoords previous = position;
            // Moves after an element origin can depend on coordinates resolved at dispatch.
            if (!isViewportOrigin(gesture) && !ACTION_ITEM_ORIGIN_POINTER.equals(gesture.origin)) {
                tokenizedActions.markElementMove();
                deferred = true;
            }
            PointerPreparation preparation = new PointerPreparation(tick, deferred);
            final MotionEvent.PointerCoords endCoordinates =
                    prepareMoveTarget(actionId, gesture, previous, preparation);
            if (deferred) {
                recordEventParams(timeDelta, preparation);
            }
            position = endCoordinates;
            if (tracksPress) {
                // A dropped release may finish early. Only publish targets once resolved.
                preparation.add(() -> tokenizedActions.setPosition(actionId, endCoordinates));
            }
            // Android has one mouse stream. Hovering must not cancel another source's drag.
            if (otherMouseHeld) {
                timeDelta += duration;
                recordEventParams(timeDelta, null);
                return;
            }
            if (duration < EVENT_INJECTION_DELAY_MS) {
                if (tracksPress && (isPointerDown || continuingTouch)) {
                    recordEventParams(timeDelta, new MotionInputEventParams(chainEntryPointDelta,
                            MotionEvent.ACTION_MOVE, endCoordinates,
                            recentButton, props, tick));
                }
                return;
            }
            // The start position may come from a move-only request.
            if (previous == null) {
                timeDelta += duration;
                recordEventParams(timeDelta, null);
                return;
            }
            // Keep the short-move path when there is no full intermediate sampling interval.
            if (touch && duration > 2 * EVENT_INJECTION_DELAY_MS) {
                long requestedMs = gesture.duration == null ? tickDurations[tick] : gesture.duration;
                TimedTouchMove path = new TimedTouchMove(timeDelta, requestedMs, previous,
                        new MotionInputEventParams(chainEntryPointDelta, MotionEvent.ACTION_MOVE,
                                endCoordinates, recentButton, props, tick));
                for (long offset = 0; offset <= duration; offset += EVENT_INJECTION_DELAY_MS) {
                    recordEventParams(timeDelta + offset, path);
                }
                timeDelta += duration;
                return;
            }
            interpolateMove(tick, duration, previous, endCoordinates, preparation);
        }

        private void interpolateMove(int tick, long duration, MotionEvent.PointerCoords previous,
                                     MotionEvent.PointerCoords endCoordinates, PointerPreparation preparation) {
            int actionCode = !isPointerDown && mouse
                    ? MotionEvent.ACTION_HOVER_MOVE
                    : MotionEvent.ACTION_MOVE;
            final MotionEvent.PointerCoords startCoordinates = new MotionEvent.PointerCoords(previous);
            if (deferred) {
                preparation.add(() -> {
                    startCoordinates.x = previous.x;
                    startCoordinates.y = previous.y;
                });
            }

            // The target action supplies the contact properties for every sample.
            // Never mutate the previous request's stored position before injection succeeds.
            if (touch) {
                startCoordinates.pressure = endCoordinates.pressure;
                startCoordinates.size = endCoordinates.size;
            }
            final long startDelta = timeDelta;
            final long firstActionDelta = recentDownDelta == startDelta || recentUpDelta == startDelta
                    ? startDelta + EVENT_INJECTION_DELAY_MS : startDelta;
            long stepsCount = (startDelta + duration - firstActionDelta) / EVENT_INJECTION_DELAY_MS;
            if (actionCode == MotionEvent.ACTION_HOVER_MOVE && !isHovering) {
                recordEventParams(firstActionDelta, new MotionInputEventParams(
                        firstActionDelta, MotionEvent.ACTION_HOVER_ENTER, startCoordinates, 0, props, tick));
                isHovering = true;
                if (stepsCount < 3) {
                    // Hover gesture should also include enter and exit
                    // events, so we must book enough time for these
                    stepsCount = 3;
                    duration = EVENT_INJECTION_DELAY_MS * 3;
                }
            } else {
                recordEventParams(firstActionDelta, new MotionInputEventParams(chainEntryPointDelta, MotionEvent.ACTION_MOVE,
                        stepsCount <= 1 ? endCoordinates : startCoordinates, recentButton, props, tick));
            }
            timeDelta = firstActionDelta + EVENT_INJECTION_DELAY_MS;

            for (long step = 2; step <= stepsCount; step++) {
                final MotionEvent.PointerCoords currentCoordinates = touch
                        ? new MotionEvent.PointerCoords(endCoordinates) : new MotionEvent.PointerCoords();
                final float fraction = (float) step / stepsCount;
                preparation.add(() -> {
                    currentCoordinates.x = startCoordinates.x + (endCoordinates.x - startCoordinates.x) * fraction;
                    currentCoordinates.y = startCoordinates.y + (endCoordinates.y - startCoordinates.y) * fraction;
                });
                if (step == stepsCount && isHovering) {
                    recordEventParams(timeDelta, new MotionInputEventParams(
                            firstActionDelta, MotionEvent.ACTION_HOVER_EXIT, endCoordinates, 0, props, tick));
                    isHovering = false;
                } else {
                    recordEventParams(timeDelta, new MotionInputEventParams(
                            chainEntryPointDelta, actionCode, currentCoordinates, recentButton, props, tick));
                }
                timeDelta += EVENT_INJECTION_DELAY_MS;
            }
            timeDelta = startDelta + duration;
        }
    }

    /**
     * Parses actions JSON and transforms it into timeflow mapping,
     * where keys are timestamps in milliseconds and values are lists
     * of corresponding action properties. Repeated viewport taps keep exact offsets.
     * Other actions are aligned to the event injection interval.
     *
     * @param preprocessedItems a valid W3C actions chain
     * @return tokenized chain of events
     * @throws JsonSyntaxException   if the given json has invalid format
     * @throws ActionsParseException if the given actions chain cannot be tokenized properly
     */
    public ActionTokens tokenize(List<W3CItemModel> preprocessedItems) {
        tokenizedActions = new ActionTokens();
        if (canTimeTaps(preprocessedItems)) {
            tokenizedActions.markTimedTaps();
        }
        final List<W3CItemModel> wheelActions = filterActionsByType(preprocessedItems, ACTION_TYPE_WHEEL);
        final List<W3CItemModel> pointerActions = filterActionsByType(preprocessedItems, ACTION_TYPE_POINTER);
        tickDurations = calculateTickDurations(preprocessedItems);
        tickStarts = calculateTickStarts(tickDurations);
        for (int tick = 0; tick + 1 < tickStarts.length; tick++) {
            if (tickStarts[tick + 1] > tickStarts[tick] && isPauseOnlyTick(preprocessedItems, tick)) {
                tokenizedActions.addPauseStart(tickStarts[tick]);
            }
        }

        final List<W3CItemModel> emptyActions = filterActionsByType(preprocessedItems, ACTION_TYPE_NONE);
        for (final W3CItemModel emptyAction : emptyActions) {
            applyEmptyActionToEventsMapping(emptyAction);
        }

        final List<W3CItemModel> keyInputActions = filterActionsByType(preprocessedItems, ACTION_TYPE_KEY);
        for (final W3CItemModel keyAction : keyInputActions) {
            applyKeyActionToEventsMapping(keyAction);
        }

        for (int pointerIdx = 0; pointerIdx < pointerActions.size(); pointerIdx++) {
            new PointerChain(pointerActions.get(pointerIdx), pointerIdx).tokenize();
        }

        for (final W3CItemModel wheelAction : wheelActions) {
            applyWheelActionToEventsMapping(wheelAction);
        }

        return tokenizedActions;
    }
}
