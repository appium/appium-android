/*
 * Copyright (C) 2026 Appium contributors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package io.appium.android.apis.view;

import android.content.Context;
import android.util.AttributeSet;
import android.view.GestureDetector;
import android.view.MotionEvent;
import android.widget.LinearLayout;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.Iterator;

/** Record the unsplit stream before child views handle it. Read and Reset are outside this view. */
public class InputEventView extends LinearLayout {
    private static final int LIMIT = 128;
    // Leave room for the counters and JSON envelope below the accessibility text limit.
    private static final int HISTORY_CHARS = 98_000;
    private final ArrayDeque<MotionEvent> events = new ArrayDeque<>();
    private GestureDetector detector;
    private int count;
    private int active;
    private int doubles;
    private long duration;

    public InputEventView(Context context, AttributeSet attrs) {
        super(context, attrs);
        reset();
    }

    void reset() {
        while (!events.isEmpty()) {
            events.removeFirst().recycle();
        }
        count = active = doubles = 0;
        duration = 0;
        detector = new GestureDetector(getContext(), new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onDoubleTap(MotionEvent event) {
                doubles++;
                return true;
            }
        });
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent event) {
        if (events.size() == LIMIT) {
            events.removeFirst().recycle();
        }
        events.addLast(MotionEvent.obtainNoHistory(event));
        count++;
        active = event.getPointerCount();
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_POINTER_UP:
                active--;
                break;
            case MotionEvent.ACTION_CANCEL:
            case MotionEvent.ACTION_UP:
                active = 0;
                duration = event.getEventTime() - event.getDownTime();
                break;
        }
        detector.onTouchEvent(event);
        return super.dispatchTouchEvent(event);
    }

    @Override
    public boolean onTouchEvent(MotionEvent event) {
        return true; // Keep recording gestures that start between controls.
    }

    private static String actionName(int action) {
        // actionToString appends an index for pointer actions. Report it separately.
        switch (action) {
            case MotionEvent.ACTION_POINTER_DOWN:
                return "ACTION_POINTER_DOWN";
            case MotionEvent.ACTION_POINTER_UP:
                return "ACTION_POINTER_UP";
            default:
                return MotionEvent.actionToString(action);
        }
    }

    private static JSONObject describe(MotionEvent event) throws JSONException {
        JSONArray pointers = new JSONArray();
        float offsetX = event.getRawX() - event.getX();
        float offsetY = event.getRawY() - event.getY();
        for (int i = 0; i < event.getPointerCount(); i++) {
            pointers.put(new JSONObject()
                    .put("id", event.getPointerId(i))
                    .put("x", event.getX(i) + offsetX)
                    .put("y", event.getY(i) + offsetY)
                    .put("toolType", event.getToolType(i))
                    .put("pressure", event.getPressure(i))
                    .put("size", event.getSize(i)));
        }
        return new JSONObject()
                .put("action", actionName(event.getActionMasked()))
                .put("actionIndex", event.getActionIndex())
                .put("downTime", event.getDownTime())
                .put("eventTime", event.getEventTime())
                .put("source", event.getSource())
                .put("buttonState", event.getButtonState())
                .put("pointers", pointers);
    }

    JSONObject snapshot() throws JSONException {
        ArrayDeque<JSONObject> history = new ArrayDeque<>();
        int remaining = HISTORY_CHARS;
        Iterator<MotionEvent> it = events.descendingIterator();
        while (it.hasNext()) {
            JSONObject event = describe(it.next());
            remaining -= event.toString().length() + 1;
            if (remaining < 0) {
                break;
            }
            history.addFirst(event);
        }
        return new JSONObject()
                .put("eventCount", count)
                .put("activePointers", active)
                .put("doubleTaps", doubles)
                .put("lastDurationMs", duration)
                .put("events", new JSONArray(history));
    }
}
