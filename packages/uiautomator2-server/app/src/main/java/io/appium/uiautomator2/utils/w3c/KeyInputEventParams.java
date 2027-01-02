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

import androidx.annotation.Nullable;

public class KeyInputEventParams extends InputEventParams {
    final String sourceId;
    final String value;
    @Nullable final W3CKeyCode specialKey;
    public final int keyAction;
    public final int keyCode;

    public KeyInputEventParams(String sourceId, long startDelta, int keyAction, int keyCode) {
        this(sourceId, startDelta, keyAction, new String(Character.toChars(keyCode)));
    }

    KeyInputEventParams(String sourceId, long startDelta, int keyAction, String value) {
        this.value = value;
        this.sourceId = sourceId;
        this.startDelta = startDelta;
        this.keyAction = keyAction;
        this.keyCode = value.codePointAt(0);
        this.specialKey = W3CKeyCode.fromCodePoint(keyCode);
    }

    @Override
    public String toString() {
        return String.format("%s; startDelta=%s; keyAction=%s; keyCode=%s", super.toString(),
                startDelta, keyAction, keyCode);
    }
}
