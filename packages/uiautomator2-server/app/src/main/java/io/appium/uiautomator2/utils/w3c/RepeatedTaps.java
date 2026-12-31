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

    private static final long MIN_TAP_PAUSE_MS = 2 * EVENT_INJECTION_DELAY_MS;
    private static final long MAX_TAP_PAUSE_MS = 250;

    private static final long LOOKAHEAD_NS = MILLISECONDS.toNanos(EVENT_INJECTION_DELAY_MS);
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
        int cycle = TAP_CYCLE.length;
        if (ticks.size() < 2 * cycle - 1 || (ticks.size() + 1) % cycle != 0) {
            return false;
        }
        for (W3CItemModel item : items) {
            if (!ACTION_TYPE_POINTER.equals(item.type) || ActionsTokenizer.actionToToolType(item) != MotionEvent.TOOL_TYPE_FINGER
                    || item.actions.size() != ticks.size()) {
                return false;
            }
            for (int i = 0; i < ticks.size(); i++) {
                if (!matchesTick(item.actions.get(i), TAP_CYCLE[i % cycle], ticks.get(i).duration)) {
                    return false;
                }
            }
        }
        return true;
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

    boolean dispatch(ActionTokens tokens) {
        long epoch = 0;
        long earliest = 0;
        long dispatchBudget = 0;
        long recovery = 0;
        for (int i = 0; i < tokens.size(); i++) {
            List<MotionInputEventParams> events = new ArrayList<>();
            for (InputEventParams event : tokens.eventsAtIndex(i)) {
                events.add((MotionInputEventParams) event);
            }
            boolean press = events.get(0).actionCode == MotionEvent.ACTION_DOWN;
            long offset = MILLISECONDS.toNanos(tokens.timeDeltaAt(i));
            long deadline = epoch + offset + recovery;
            if (!press && i + 1 < tokens.size()) {
                // Only borrow from the hold when dispatch would eat into the minimum gap.
                long gap = MILLISECONDS.toNanos(tokens.timeDeltaAt(i + 1)) - offset;
                // Leave headroom for variation in window synchronization between frames.
                long liftBudget = dispatchBudget + dispatchBudget / 4;
                long shortfall = liftBudget + MIN_GAP_NS - gap;
                deadline -= Math.min(MAX_LIFT_ADVANCE_NS, Math.max(0, shortfall));
            }
            if (i > 0 && earliest - deadline > 0) {
                deadline = earliest;
            }
            if (press) {
                // Resolve the target during the gap, before the next press is due.
                if (i > 0 && !await(deadline - LOOKAHEAD_NS)) {
                    return false;
                }
                touches.beginGestureIfIdle(events.get(0).coordinates);
                if (i == 0) {
                    epoch = now.getAsLong();
                    deadline = epoch;
                }
            }
            if (!await(deadline)) {
                return false;
            }
            long start = now.getAsLong();
            long late = start - (epoch + offset);
            if (late > LOOKAHEAD_NS) {
                epoch += late;
                recovery = 0;
            } else if (press) {
                // Recover a small missed deadline over several taps instead of
                // following one long interval with an equally short interval.
                recovery = Math.max(0, late - MAX_RECOVERY_NS);
            }
            if (!touches.dispatch(events, tokens.getPointerSources(), 0, true)) {
                return false;
            }
            // Start the floor after all fingers return, even if the estimate was too low.
            long end = now.getAsLong();
            earliest = end + (press ? MIN_HOLD_NS : MIN_GAP_NS);

            // Android synchronizes windows before DOWN and after UP. Track the
            // recent peak of both costs, letting it fall by 1 ms per tap.
            if (!press) {
                dispatchBudget -= MILLISECONDS.toNanos(1);
            }
            dispatchBudget = Math.min(MIN_GAP_NS, Math.max(dispatchBudget, end - start));
        }
        return true;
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
