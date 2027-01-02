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
        final int modifier;
        private int successfulDowns;

        HeldKey(KeyInputEventParams input, int code, long downTime) {
            this.source = input.sourceId;
            this.value = input.keyCode;
            this.code = code;
            this.downTime = downTime;
            // A Shift synthesized by KeyCharacterMap for "A" is not an explicit modifier.
            modifier = input.specialKey == null ? 0 : input.specialKey.modifierMask();
        }

        boolean isSystemMeta() {
            // Injecting a standalone Meta UP can open the system taskbar over the app.
            // Preserve the modifier on other events without invoking that shortcut.
            return (modifier & KeyEvent.META_META_ON) != 0;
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
    private final InputCancelList cancelList;

    KeyboardState(InputCancelList cancelList) {
        this.cancelList = cancelList;
    }

    int metaState() {
        return metaState(null, null);
    }

    int metaStateFor(String source) {
        return metaState(source, null);
    }

    boolean send(KeyInputEventParams input, int code, int metaState) {
        long now = SystemClock.uptimeMillis();
        HeldKey key = findOrPress(input, code, now);
        if (key == null) {
            return true;
        }

        boolean up = input.keyAction == KeyEvent.ACTION_UP;
        if (!key.isSystemMeta() && !sharesModifier(key)) {
            int modifiers = metaState(key.source, up ? key : null);
            KeyEvent event = key.event(input.keyAction, now, metaState | modifiers, 0);
            boolean sent = CustomUiDevice.getInstance().injectInputEvent(event);
            MotionEventInjector.logEvent(event, now, sent);
            if (!sent) {
                return false;
            }
        }
        // Session teardown can clear the keys during injection.
        int index = held.indexOf(key);
        if (index < 0) {
            return false;
        }
        if (up) {
            forget(index);
        } else {
            key.recordDown();
            cancelList.add(key, () -> release(key, false));
        }
        return true;
    }

    void commit() {
        committedCount = held.size();
    }

    void cancelAll() {
        committedCount = 0;
        cancelNewKeys();
    }

    void cancelNewKeys() {
        while (held.size() > committedCount) {
            try {
                release(held.get(held.size() - 1), true);
            } catch (RuntimeException e) {
                Logger.warn("Could not cancel key: " + e.getMessage());
            }
        }
    }

    // Key events use their own keyboard. Pointer and wheel events use all keyboards.
    private int metaState(String source, HeldKey released) {
        int mask = 0;
        for (HeldKey key : held) {
            if (key != released && (source == null || source.equals(key.source))) {
                mask |= key.modifier;
            }
        }
        return mask;
    }

    @Nullable
    private HeldKey findOrPress(KeyInputEventParams input, int code, long now) {
        for (HeldKey key : held) {
            if (key.matches(input, code)) {
                return key;
            }
            if (key.code == code && KeyEvent.isModifierKey(code)) {
                // Whichever owner releases last must use the original physical DOWN.
                now = key.downTime;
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

    // A KeyCharacterMap chord and multiple keyboards can hold the same physical Shift.
    // Track each owner for Release Actions but inject only the first DOWN and last UP.
    private boolean sharesModifier(HeldKey key) {
        if (KeyEvent.isModifierKey(key.code)) {
            for (HeldKey other : held) {
                if (other != key && other.code == key.code) {
                    return true;
                }
            }
        }
        return false;
    }

    private void forget(int index) {
        HeldKey key = held.remove(index);
        cancelList.remove(key);
        if (index < committedCount) {
            committedCount--;
        }
    }

    private boolean release(HeldKey key, boolean cancel) {
        forget(held.indexOf(key));
        return key.isSystemMeta() || sharesModifier(key) || key.release(metaStateFor(key.source), cancel);
    }
}
