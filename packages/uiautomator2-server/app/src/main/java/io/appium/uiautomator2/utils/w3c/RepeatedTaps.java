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

import java.util.ArrayList;
import java.util.List;
import java.util.function.LongConsumer;
import java.util.function.LongSupplier;

import io.appium.uiautomator2.model.api.actions.W3CGestureModel;
import io.appium.uiautomator2.model.api.actions.W3CItemModel;

import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_PAUSE;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_POINTER_DOWN;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_POINTER_MOVE;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_POINTER_UP;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_TYPE_POINTER;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.EVENT_INJECTION_DELAY_MS;
import static java.util.concurrent.TimeUnit.MILLISECONDS;

/** Eligibility and deadline scheduling for synchronized viewport taps. */
final class RepeatedTaps {
    // The last tap ends with a lift. All preceding taps also have an inter-tap gap.
    private static final String[] TAP_CYCLE = {
            ACTION_ITEM_TYPE_POINTER_MOVE, ACTION_ITEM_TYPE_POINTER_DOWN, ACTION_ITEM_TYPE_PAUSE,
            ACTION_ITEM_TYPE_POINTER_UP, ACTION_ITEM_TYPE_PAUSE
    };

    private static final int FIRST_TAP = 3; // Initial move, press and lead-in pause
    private static final long MIN_TAP_PAUSE_MS = 2 * EVENT_INJECTION_DELAY_MS;
    private static final long MAX_TAP_PAUSE_MS = 250;

    private static final long LOOKAHEAD_NS = MILLISECONDS.toNanos(EVENT_INJECTION_DELAY_MS);
    private static final long REBASE_THRESHOLD_NS = MILLISECONDS.toNanos(20);
    private static final long MAX_DISPATCH_COST_NS = MILLISECONDS.toNanos(40);
    private static final long PEAK_DECAY_NS = MILLISECONDS.toNanos(1);
    private static final long MAX_RECOVERY_NS = MILLISECONDS.toNanos(2);
    private static final long MAX_LIFT_ADVANCE_NS = MILLISECONDS.toNanos(20);
    private static final long MIN_HOLD_NS = MILLISECONDS.toNanos(20);
    private static final long MIN_GAP_NS = MILLISECONDS.toNanos(40);

    private final TouchState touches;
    private final LongSupplier now;
    private final LongConsumer sleepUntil;

    RepeatedTaps(TouchState touches, LongSupplier now, LongConsumer sleepUntil) {
        this.touches = touches;
        this.now = now;
        this.sleepUntil = sleepUntil;
    }

    // Only synchronized stationary taps can spend part of a gap looking up
    // the next window. Keep drag sampling and live element resolution unchanged.
    static boolean matches(List<W3CItemModel> items, TouchState touches) {
        if (touches.hasPressedPointers() || items.isEmpty()) {
            return false;
        }
        List<W3CGestureModel> ticks = items.get(0).actions;
        int size = ticks.size();
        if (size == 0) {
            return false;
        }
        // A tapping finger starts with a pause only when another finger stays down.
        List<W3CGestureModel> innerTaps = null;
        for (W3CItemModel item : items) {
            if (!ACTION_TYPE_POINTER.equals(item.type)
                    || ActionsTokenizer.actionToToolType(item) != MotionEvent.TOOL_TYPE_FINGER
                    || item.actions.size() != size) {
                return false;
            }
            if (ACTION_ITEM_TYPE_PAUSE.equals(item.actions.get(0).type)) {
                innerTaps = item.actions;
            }
        }
        if (innerTaps != null) {
            return matchesHeldTaps(items, innerTaps);
        }

        // A plain sequence ends on UP, without a trailing pause.
        int cycle = TAP_CYCLE.length;
        if (size < 2 * cycle - 1 || (size + 1) % cycle != 0) {
            return false;
        }
        for (W3CItemModel item : items) {
            if (!matchesCycles(item.actions, ticks, 0, size)) {
                return false;
            }
        }
        return true;
    }

    private static boolean matchesHeldTaps(List<W3CItemModel> items, List<W3CGestureModel> taps) {
        int count = taps.size() - FIRST_TAP - 1;
        if (items.size() < 2 || count < 2 * TAP_CYCLE.length || count % TAP_CYCLE.length != 0) {
            return false;
        }
        boolean hasStationaryContact = false;
        for (W3CItemModel item : items) {
            List<W3CGestureModel> actions = item.actions;
            if (ACTION_ITEM_TYPE_POINTER_MOVE.equals(actions.get(0).type)) {
                if (!isStationaryContact(actions, taps)) {
                    return false;
                }
                hasStationaryContact = true;
            } else if (!matchesInnerTaps(actions, taps)) {
                return false;
            }
        }
        return hasStationaryContact;
    }

    private static boolean isStationaryContact(List<W3CGestureModel> actions, List<W3CGestureModel> taps) {
        int last = actions.size() - 1;
        if (!matchesTick(actions.get(0), ACTION_ITEM_TYPE_POINTER_MOVE, null)
                || !matchesTick(actions.get(1), ACTION_ITEM_TYPE_POINTER_DOWN, null)
                || !matchesTick(actions.get(last), ACTION_ITEM_TYPE_POINTER_UP, null)) {
            return false;
        }
        for (int i = 2; i < last; i++) {
            W3CGestureModel tap = taps.get(i);
            // DOWN and UP have no W3C duration, even if the client supplied one.
            Long pause = ACTION_ITEM_TYPE_PAUSE.equals(tap.type) ? tap.duration : null;
            if (!waitsFor(actions.get(i), pause)) {
                return false;
            }
        }
        return true;
    }

    private static boolean matchesInnerTaps(List<W3CGestureModel> actions, List<W3CGestureModel> taps) {
        int last = actions.size() - 1;
        if (!waitsFor(actions.get(0), null) || !waitsFor(actions.get(1), null)
                || !matchesTick(actions.get(2), ACTION_ITEM_TYPE_PAUSE, taps.get(2).duration)
                || !waitsFor(actions.get(last), null)) {
            return false;
        }
        return matchesCycles(actions, taps, FIRST_TAP, last);
    }

    private static boolean matchesCycles(List<W3CGestureModel> actions, List<W3CGestureModel> taps,
                                         int start, int end) {
        for (int i = start; i < end; i++) {
            String expected = TAP_CYCLE[(i - start) % TAP_CYCLE.length];
            if (!matchesTick(actions.get(i), expected, taps.get(i).duration)) {
                return false;
            }
        }
        return true;
    }

    private static boolean waitsFor(W3CGestureModel action, @Nullable Long duration) {
        return ACTION_ITEM_TYPE_PAUSE.equals(action.type)
                && (action.duration == null || action.duration == 0 || action.duration.equals(duration));
    }

    private static boolean matchesTick(W3CGestureModel action, String type, @Nullable Long duration) {
        if (!type.equals(action.type)) {
            return false;
        }
        switch (type) {
            case ACTION_ITEM_TYPE_POINTER_MOVE:
                return ActionsTokenizer.isViewportOrigin(action) && Long.valueOf(0).equals(action.duration);
            case ACTION_ITEM_TYPE_PAUSE:
                // Leave time for synchronous injection and the next window lookup.
                return duration != null && duration.equals(action.duration)
                        && duration >= MIN_TAP_PAUSE_MS && duration <= MAX_TAP_PAUSE_MS;
            default:
                return action.button == null || action.button == 0;
        }
    }

    boolean dispatch(ActionTokens tokens, LongConsumer prepareMoves) {
        Schedule schedule = new Schedule(false);
        for (int i = 0; i < tokens.size(); i++) {
            List<MotionInputEventParams> events = new ArrayList<>();
            for (InputEventParams event : tokens.eventsAtIndex(i)) {
                events.add((MotionInputEventParams) event);
            }
            boolean press = events.get(0).actionCode == MotionEvent.ACTION_DOWN;
            long slotMs = tokens.timeDeltaAt(i);
            long offset = MILLISECONDS.toNanos(slotMs);
            long deadline;
            if (i == 0) {
                // Exclude initial window lookup from the cadence.
                touches.beginGestureIfIdle(events.get(0).coordinates);
                deadline = now.getAsLong();
                schedule.startAt(deadline);
            } else {
                deadline = schedule.deadline(tokens, i, offset, press);
                if (press && !touches.hasPressedPointers()) {
                    if (!await(deadline - LOOKAHEAD_NS)) {
                        return false;
                    }
                    touches.beginGestureIfIdle(events.get(0).coordinates);
                }
            }
            if (!await(deadline)) {
                return false;
            }
            // Only viewport moves qualify for this path. Check the display at the tap deadline.
            if (press) {
                prepareMoves.accept(slotMs);
            }
            long start = now.getAsLong();
            if (!touches.dispatch(events, tokens.getPointerSources(), touches.keyboard.metaState(), true)) {
                return false;
            }
            // Two consecutive presses mark the stationary group and the
            // first independent tap. Keep setup latency out of the tap clock.
            if (i == 1 && press) {
                schedule = new Schedule(true);
                schedule.startAt(start - offset);
            }
            schedule.record(press, offset, start, now.getAsLong());
        }
        return true;
    }

    /** One timeline per command. All times are monotonic nanoseconds. */
    private static final class Schedule {
        private final boolean overHolds;
        private long epoch;
        private long earliest;
        private long remainingDelay;
        private long peakCost;

        Schedule(boolean overHolds) {
            this.overHolds = overHolds;
        }

        void startAt(long firstPress) {
            epoch = firstPress;
        }

        long deadline(ActionTokens tokens, int index, long offset, boolean press) {
            long target = epoch + offset + remainingDelay;
            // With held fingers the last event releases the stationary group.
            int lastTapLift = tokens.size() - (overHolds ? 2 : 1);
            if (!press && index < lastTapLift) {
                long gap = MILLISECONDS.toNanos(tokens.timeDeltaAt(index + 1)) - offset;
                long advance = liftAdvance(gap);
                if (overHolds) {
                    // Keep at least half the cycle for the press when it is longer
                    // than the gap. The last tap has no following press to protect.
                    long hold = offset - MILLISECONDS.toNanos(tokens.timeDeltaAt(index - 1));
                    advance = Math.min(advance, Math.max(0L, (hold - gap) / 2));
                }
                target -= advance;
            }
            return earliest - target > 0 ? earliest : target;
        }

        private long liftAdvance(long gap) {
            // Allow 25% headroom for frame-to-frame variation in window synchronization.
            long budget = peakCost + peakCost / 4;
            long shortfall = budget + MIN_GAP_NS - gap;
            return Math.min(MAX_LIFT_ADVANCE_NS, Math.max(0, shortfall));
        }

        void record(boolean press, long offset, long start, long end) {
            // The minimum pause starts only after every finger returns.
            earliest = end + (press ? MIN_HOLD_NS : MIN_GAP_NS);

            long late = start - (epoch + offset);
            if (late > REBASE_THRESHOLD_NS) {
                epoch += late;
                remainingDelay = 0;
            } else if (press) {
                // Spread recovery across taps instead of following a late press with a burst.
                remainingDelay = Math.max(0, late - MAX_RECOVERY_NS);
            }

            // Android synchronizes windows before DOWN and after UP. Track both
            // costs and let an isolated stall age out once per completed tap.
            long previousPeak = press ? peakCost : peakCost - PEAK_DECAY_NS;
            peakCost = Math.min(MAX_DISPATCH_COST_NS, Math.max(previousPeak, end - start));
        }
    }

    private boolean await(long deadline) {
        while (!touches.isClosed() && !Thread.currentThread().isInterrupted()) {
            if (deadline - now.getAsLong() <= 0) {
                return true;
            }
            sleepUntil.accept(deadline);
        }
        return false;
    }
}
