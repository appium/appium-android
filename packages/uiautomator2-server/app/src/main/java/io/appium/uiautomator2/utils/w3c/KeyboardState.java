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
        int successfulDowns;

        HeldKey(KeyInputEventParams input, int code, long downTime) {
            this.source = input.sourceId;
            this.value = input.keyCode;
            this.code = code;
            this.downTime = downTime;
        }

        KeyEvent event(int action, long now, int metaState, int flags) {
            return new KeyEvent(downTime, now, action, code,
                    action == KeyEvent.ACTION_DOWN ? successfulDowns : 0, metaState,
                    KeyCharacterMap.VIRTUAL_KEYBOARD, 0, flags);
        }
    }

    private final List<HeldKey> held = new ArrayList<>();
    // Keys held before this command must survive a failure in an unrelated input source.
    private int committed;

    boolean send(KeyInputEventParams input, int code, int metaState) {
        long now = SystemClock.uptimeMillis();
        int index = 0;
        for (; index < held.size(); index++) {
            HeldKey candidate = held.get(index);
            if (candidate.code == code && candidate.value == input.keyCode
                    && candidate.source.equals(input.sourceId)) {
                break;
            }
        }
        if (index == held.size()) {
            if (input.keyAction == KeyEvent.ACTION_UP) {
                return true;
            }
            held.add(new HeldKey(input, code, now));
        }
        HeldKey key = held.get(index);
        KeyEvent event = key.event(input.keyAction, now, metaState, 0);
        boolean sent = CustomUiDevice.getInstance().injectInputEvent(event);
        if (sent && input.keyAction == KeyEvent.ACTION_DOWN) {
            key.successfulDowns++;
        } else if (sent) {
            held.remove(index);
            if (index < committed) {
                committed--;
            }
        }
        MotionEventInjector.logEvent(event, now, sent);
        return sent;
    }

    void commit() {
        committed = held.size();
    }

    void cancelNewKeys() {
        releaseFrom(committed, true);
    }

    boolean releaseAll(boolean cancel) {
        committed = 0;
        return releaseFrom(0, cancel);
    }

    private boolean releaseFrom(int start, boolean cancel) {
        boolean success = true;
        while (held.size() > start) {
            HeldKey key = held.remove(held.size() - 1);
            KeyEvent up = key.event(KeyEvent.ACTION_UP, SystemClock.uptimeMillis(), 0,
                    cancel ? KeyEvent.FLAG_CANCELED : 0);
            try {
                CustomUiDevice device = CustomUiDevice.getInstance();
                success &= cancel ? device.injectInputEventAsync(up) : device.injectInputEvent(up);
            } catch (RuntimeException e) {
                success = false;
                Logger.warn("Could not release key: " + e.getMessage());
            }
        }
        return success;
    }
}
