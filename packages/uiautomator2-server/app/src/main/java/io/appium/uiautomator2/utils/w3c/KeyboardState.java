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
import android.view.KeyCharacterMap;
import android.view.KeyEvent;

import androidx.annotation.Nullable;

import java.util.ArrayList;
import java.util.List;

import io.appium.uiautomator2.model.internal.CustomUiDevice;
import io.appium.uiautomator2.utils.Logger;

/** Physical keys held across requests, serialized with the session's pointer state. */
final class KeyboardState {
    // One WebDriver key can map to a chord, for example Shift + A.
    private static final class HeldKey {
        final String source;
        final int value;
        final int code;
        final long downTime;
        private int successfulDowns;

        HeldKey(KeyInputEventParams input, int code, long downTime) {
            this.source = input.sourceId;
            this.value = input.keyCode;
            this.code = code;
            this.downTime = downTime;
        }

        boolean matches(KeyInputEventParams input, int keyCode) {
            return code == keyCode && value == input.keyCode && source.equals(input.sourceId);
        }

        void recordDown() {
            successfulDowns++;
        }

        KeyEvent event(int action, long now, int metaState, int flags) {
            return new KeyEvent(downTime, now, action, code,
                    action == KeyEvent.ACTION_DOWN ? successfulDowns : 0, metaState,
                    KeyCharacterMap.VIRTUAL_KEYBOARD, 0, flags);
        }

        boolean release(int metaState, boolean cancel) {
            KeyEvent up = event(KeyEvent.ACTION_UP, SystemClock.uptimeMillis(), metaState,
                    cancel ? KeyEvent.FLAG_CANCELED : 0);
            CustomUiDevice device = CustomUiDevice.getInstance();
            return cancel ? device.injectInputEventAsync(up) : device.injectInputEvent(up);
        }
    }

    private final List<HeldKey> held = new ArrayList<>();
    // Keys held before this command must survive a failure in an unrelated input source.
    private int committedCount;

    @Nullable
    private HeldKey findOrPress(KeyInputEventParams input, int code, long now) {
        for (HeldKey key : held) {
            if (key.matches(input, code)) {
                return key;
            }
        }
        if (input.keyAction == KeyEvent.ACTION_UP) {
            return null;
        }
        // Even a timed-out DOWN may reach Android. Track it for failure cleanup.
        HeldKey key = new HeldKey(input, code, now);
        held.add(key);
        return key;
    }

    boolean send(KeyInputEventParams input, int code, int metaState) {
        long now = SystemClock.uptimeMillis();
        HeldKey key = findOrPress(input, code, now);
        if (key == null) {
            return true;
        }

        KeyEvent event = key.event(input.keyAction, now, metaState, 0);
        boolean sent = CustomUiDevice.getInstance().injectInputEvent(event);
        MotionEventInjector.logEvent(event, now, sent);
        // Session teardown can clear the keys during injection.
        int index = held.indexOf(key);
        if (!sent || index < 0) {
            return false;
        }
        if (input.keyAction == KeyEvent.ACTION_UP) {
            forget(index);
        } else {
            key.recordDown();
        }
        return true;
    }

    private void forget(int index) {
        held.remove(index);
        if (index < committedCount) {
            committedCount--;
        }
    }

    void commit() {
        committedCount = held.size();
    }

    void cancelNewKeys() {
        releaseFrom(committedCount, true);
    }

    boolean releaseAll(boolean cancel) {
        committedCount = 0;
        return releaseFrom(0, cancel);
    }

    private boolean releaseFrom(int start, boolean cancel) {
        boolean success = true;
        while (held.size() > start) {
            HeldKey key = held.remove(held.size() - 1);
            try {
                success &= key.release(0, cancel);
            } catch (RuntimeException e) {
                success = false;
                Logger.warn("Could not release key: " + e.getMessage());
            }
        }
        return success;
    }
}
