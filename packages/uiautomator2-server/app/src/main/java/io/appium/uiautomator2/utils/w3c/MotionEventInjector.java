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

import android.os.Build;
import android.os.SystemClock;
import android.view.MotionEvent;
import io.appium.uiautomator2.common.exceptions.UiAutomator2Exception;
import io.appium.uiautomator2.model.internal.CustomUiDevice;
import io.appium.uiautomator2.model.settings.CurrentDisplayId;
import io.appium.uiautomator2.model.settings.Settings;
import io.appium.uiautomator2.utils.Logger;
import static io.appium.uiautomator2.utils.ReflectionUtils.getMethod;
import static io.appium.uiautomator2.utils.ReflectionUtils.invoke;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.EVENT_INJECTION_DELAY_MS;

final class MotionEventInjector {
    private MotionEventInjector() { }

    static boolean inject(MotionEvent event, long eventTime) {
        return inject(event, eventTime, true);
    }

    static boolean inject(MotionEvent event, long eventTime, boolean sync) {
        try {
            return injectAndLog(event, eventTime, sync);
        } finally {
            event.recycle();
        }
    }

    private static boolean injectAndLog(MotionEvent event, long eventTime, boolean sync) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            final int displayId = Settings.get(CurrentDisplayId.class).getValue();
            try {
                // Method is marked as public with @hide in AOSP https://cs.android.com/android/platform/superproject/main/+/main:frameworks/base/core/java/android/view/MotionEvent.java;l=2419;drc=61197364367c9e404c7da6900658f1b16c42d0da;bpv=1;bpt=1?q=MotionEvent
                invoke(getMethod(event.getClass(), "setDisplayId", int.class), event, displayId);
            } catch (UiAutomator2Exception e) {
                Logger.error("Unable to set displayId on motion event", e);
            }
        }

        CustomUiDevice device = CustomUiDevice.getInstance();
        final boolean result = sync ? device.injectInputEvent(event) : device.injectInputEventAsync(event);
        logEvent(event, eventTime, result);
        return result;
    }

    static void logEvent(Object event, long eventTime, boolean result) {
        Logger.info(String.format("[%s (%s)] Synthesized: %s", eventTime, result ? "success" : "fail", event.toString()));
        long currentTime = SystemClock.uptimeMillis();
        if (currentTime > eventTime + EVENT_INJECTION_DELAY_MS) {
            Logger.info(String.format("The event has been delayed for %sms", currentTime - eventTime));
        }
    }
}
