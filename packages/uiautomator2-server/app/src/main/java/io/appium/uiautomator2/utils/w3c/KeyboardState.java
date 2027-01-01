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
        final int modifier;
        int repeats;

        HeldKey(KeyInputEventParams input, int code, long downTime) {
            this.source = input.sourceId;
            this.value = input.keyCode;
            this.code = code;
            this.downTime = downTime;
            // A Shift synthesized by KeyCharacterMap for "A" is not an explicit modifier.
            W3CKeyCode key = W3CKeyCode.fromCodePoint(value);
            modifier = key == null ? 0 : key.modifierMask();
        }

        boolean isSystemMeta() {
            // Injecting a standalone Meta UP can open the system taskbar over the app.
            // Preserve the modifier on other events without invoking that shortcut.
            return (modifier & KeyEvent.META_META_ON) != 0;
        }

        KeyEvent event(int action, long now, int metaState, int flags) {
            return new KeyEvent(downTime, now, action, code,
                    action == KeyEvent.ACTION_DOWN ? repeats : 0, metaState,
                    KeyCharacterMap.VIRTUAL_KEYBOARD, 0, flags);
        }
    }

    private final List<HeldKey> held = new ArrayList<>();
    // Keys held before this command must survive a failure in an unrelated input source.
    private int committed;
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
        } else if (input.keyAction == KeyEvent.ACTION_DOWN) {
            held.get(index).repeats++;
        }
        HeldKey key = held.get(index);
        boolean up = input.keyAction == KeyEvent.ACTION_UP;
        int modifiers = metaState(key.source, up ? key : null);
        KeyEvent event = key.event(input.keyAction, now, metaState | modifiers, 0);
        boolean sent = key.isSystemMeta() || CustomUiDevice.getInstance().injectInputEvent(event);
        if (sent && held.contains(key)) {
            if (up) {
                forget(key);
            } else {
                cancelList.add(key, () -> release(key, false));
            }
        }
        if (!key.isSystemMeta()) {
            MotionEventInjector.logEvent(event, now, sent);
        }
        return sent;
    }

    void commit() {
        committed = held.size();
    }

    private void forget(HeldKey key) {
        int index = held.indexOf(key);
        held.remove(index);
        if (index < committed) {
            committed--;
        }
        cancelList.remove(key);
    }

    private boolean release(HeldKey key, boolean cancel) {
        forget(key);
        if (key.isSystemMeta()) {
            return true;
        }
        KeyEvent up = key.event(KeyEvent.ACTION_UP, SystemClock.uptimeMillis(), metaStateFor(key.source),
                cancel ? KeyEvent.FLAG_CANCELED : 0);
        CustomUiDevice device = CustomUiDevice.getInstance();
        return cancel ? device.injectInputEventAsync(up) : device.injectInputEvent(up);
    }

    void cancelAll() {
        committed = 0;
        cancelNewKeys();
    }

    void cancelNewKeys() {
        while (held.size() > committed) {
            try {
                release(held.get(held.size() - 1), true);
            } catch (RuntimeException e) {
                Logger.warn("Could not cancel key: " + e.getMessage());
            }
        }
    }
}
