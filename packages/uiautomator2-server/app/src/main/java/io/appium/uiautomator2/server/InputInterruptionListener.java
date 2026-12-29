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

package io.appium.uiautomator2.server;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;

import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;

import io.appium.uiautomator2.model.AppiumUIA2Driver;
import io.appium.uiautomator2.model.Session;
import io.appium.uiautomator2.utils.ActivityOrientationListener;

/** Observes Activity transitions and system interruptions for the current session. */
final class InputInterruptionListener extends BroadcastReceiver
        implements ActivityOrientationListener.ActivityChangeListener {
    void start(Context context) {
        IntentFilter filter = new IntentFilter(Intent.ACTION_SCREEN_OFF);
        filter.addAction(Intent.ACTION_CLOSE_SYSTEM_DIALOGS);
        ContextCompat.registerReceiver(context, this, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
        ActivityOrientationListener.getInstance().setActivityChangeListener(this);
    }

    @Override
    public void onActivityChanged(int windowId, long eventTime) {
        Session session = AppiumUIA2Driver.getInstance().getSession();
        if (session != null) {
            session.getTouchState().onActivityChanged(windowId, eventTime);
        }
    }

    @Override
    public void onWindowsChanged(@Nullable Integer removedWindowId, long eventTime) {
        Session session = AppiumUIA2Driver.getInstance().getSession();
        if (session != null) {
            session.getTouchState().onWindowsChanged(removedWindowId, eventTime);
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        String reason = intent.getStringExtra("reason");
        if (!Intent.ACTION_SCREEN_OFF.equals(intent.getAction())
                && !"homekey".equals(reason) && !"recentapps".equals(reason)) {
            return;
        }
        Session session = AppiumUIA2Driver.getInstance().getSession();
        if (session != null) {
            session.getTouchState().markInterrupted();
        }
    }

    void stop(Context context) {
        ActivityOrientationListener.getInstance().setActivityChangeListener(null);
        context.unregisterReceiver(this);
        Session session = AppiumUIA2Driver.getInstance().getSession();
        if (session != null) {
            session.getTouchState().close();
        }
    }
}
