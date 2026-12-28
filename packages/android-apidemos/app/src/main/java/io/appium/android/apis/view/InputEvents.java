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

import android.app.Activity;
import android.os.Bundle;
import android.view.MotionEvent;
import android.view.View;
import android.widget.CheckBox;
import android.widget.TextView;

import org.json.JSONException;
import org.json.JSONObject;

import io.appium.android.apis.R;

/** Records touch events and publishes a JSON snapshot on Read and Reset. */
public class InputEvents extends Activity {
    private InputEventView area;
    private int revision;
    private int clicks;
    private int longClicks;
    private int lastClicked;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        setContentView(R.layout.input_events);
        area = findViewById(R.id.input_area);
        // A recreated recorder starts empty. Do not restore stale widget state.
        area.setSaveFromParentEnabled(false);
        if (state != null) {
            revision = state.getInt("revision");
        }
        findViewById(R.id.input_check).setOnClickListener(this::recordClick);
        View pad = findViewById(R.id.input_pad);
        pad.setOnClickListener(this::recordClick);
        pad.setOnTouchListener((view, event) -> {
            if (event.getActionMasked() == MotionEvent.ACTION_DOWN) {
                // Keep vertical drags on the pad even when the controls overflow.
                view.getParent().requestDisallowInterceptTouchEvent(true);
            }
            return false;
        });
        findViewById(R.id.input_hold).setOnClickListener(this::recordClick);
        findViewById(R.id.input_hold).setOnLongClickListener(view -> {
            longClicks++;
            return true;
        });
        findViewById(R.id.input_read).setOnClickListener(view -> read());
        findViewById(R.id.input_reset).setOnClickListener(view -> {
            area.reset();
            clicks = longClicks = lastClicked = 0;
            ((CheckBox) findViewById(R.id.input_check)).setChecked(false);
            findViewById(R.id.input_controls).scrollTo(0, 0);
            resetTargets();
            read();
        });
        read();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putInt("revision", revision);
    }

    /** Restore additional controls after Reset clears the recording and before it publishes. */
    protected void resetTargets() { }

    /** Call from a recorded control's click listener to count its callback. */
    protected void recordClick(View view) {
        clicks++;
        lastClicked = view.getId();
    }

    private void read() {
        try {
            JSONObject report = area.snapshot()
                    .put("revision", ++revision)
                    .put("clicks", clicks)
                    .put("longClicks", longClicks)
                    .put("lastClicked", lastClicked == 0 ? "" : getResources().getResourceEntryName(lastClicked));
            TextView summary = findViewById(R.id.input_summary);
            summary.setText(getString(R.string.input_report, report.getInt("eventCount"), clicks,
                    longClicks, report.getInt("doubleTaps"), report.getLong("lastDurationMs")));
            TextView history = findViewById(R.id.event_history);
            history.setText(report.toString());
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }
}
