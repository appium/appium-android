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

import android.os.Bundle;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewStub;
import android.widget.CheckBox;
import android.widget.TextView;

import io.appium.android.apis.R;

/** Adds moving, scrollable and deliberately slow controls to the touch recorder. */
public class GestureTiming extends InputEvents {
    private int delayIndex;
    private TextView pad;
    private final Runnable clock = new Runnable() {
        @Override
        public void run() {
            pad.setText(Long.toString(SystemClock.uptimeMillis()));
            pad.postDelayed(this, 100);
        }
    };

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        ((ViewStub) findViewById(R.id.input_timing)).inflate();
        pad = findViewById(R.id.input_pad);
        TextView load = findViewById(R.id.input_load);
        int[] delays = {0, 120, 350};
        load.setText(getString(R.string.input_load, delays[0]));
        load.setOnClickListener(view -> {
            delayIndex = (delayIndex + 1) % delays.length;
            load.setText(getString(R.string.input_load, delays[delayIndex]));
        });
        findViewById(R.id.input_check).setOnClickListener(view -> {
            recordClick(view);
            // Simulate a slow app callback only when explicitly selected on this screen.
            if (delayIndex != 0) {
                SystemClock.sleep(delays[delayIndex]);
            }
        });
        View target = findViewById(R.id.input_target);
        target.setOnClickListener(this::recordClick);
        findViewById(R.id.input_scroll).setOnClickListener(this::recordClick);
        findViewById(R.id.input_shift).setOnClickListener(view -> {
            View parent = (View) target.getParent();
            target.setTranslationX(target.getTranslationX() == 0 ? parent.getWidth() - target.getWidth() : 0);
            recordClick(view);
        });
        CheckBox busy = findViewById(R.id.input_busy);
        busy.setOnCheckedChangeListener((button, checked) -> {
            pad.removeCallbacks(clock);
            if (checked) {
                clock.run();
            } else {
                pad.setText(R.string.input_pad);
            }
        });
    }

    @Override
    protected void resetTargets() {
        findViewById(R.id.input_target).setTranslationX(0);
        findViewById(R.id.input_viewport).scrollTo(0, 0);
        ((CheckBox) findViewById(R.id.input_scroll)).setChecked(false);
    }

    @Override
    protected void onStart() {
        super.onStart();
        if (((CheckBox) findViewById(R.id.input_busy)).isChecked()) {
            clock.run();
        }
    }

    @Override
    protected void onStop() {
        pad.removeCallbacks(clock);
        super.onStop();
    }
}
