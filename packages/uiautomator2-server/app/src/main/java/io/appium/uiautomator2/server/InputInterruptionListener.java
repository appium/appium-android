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

import androidx.core.content.ContextCompat;

import io.appium.uiautomator2.model.AppiumUIA2Driver;
import io.appium.uiautomator2.model.Session;

/** Handles system interruptions even when the launcher sends no Activity event. */
final class InputInterruptionListener extends BroadcastReceiver {
    void start(Context context) {
        IntentFilter filter = new IntentFilter(Intent.ACTION_SCREEN_OFF);
        filter.addAction(Intent.ACTION_CLOSE_SYSTEM_DIALOGS);
        ContextCompat.registerReceiver(context, this, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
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
        context.unregisterReceiver(this);
        Session session = AppiumUIA2Driver.getInstance().getSession();
        if (session != null) {
            session.getTouchState().close();
        }
    }
}
