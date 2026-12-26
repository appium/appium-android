/*
  Copyright 2012-present Appium Committers
  <p>
  Licensed under the Apache License, Version 2.0 (the "License");
  you may not use this file except in compliance with the License.
  You may obtain a copy of the License at
  <p>
  http://www.apache.org/licenses/LICENSE-2.0
  <p>
  Unless required by applicable law or agreed to in writing, software
  distributed under the License is distributed on an "AS IS" BASIS,
  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
  See the License for the specific language governing permissions and
  limitations under the License.
 */

package io.appium.settings.streaming;

import java.util.concurrent.Callable;

/**
 * One socket accept per session. A wake-up connection is addressed by name, so it must
 * never outlive the accept it belongs to: the next session may bind the same name.
 */
final class PendingAccept {
    private Thread watchdog;
    private boolean cancelled;

    <T> T await(Callable<T> accept, long timeoutMillis, Runnable onTimeout) throws Exception {
        synchronized (this) {
            if (cancelled) {
                // stopSession() ran before the server was bound.
                return null;
            }
            watchdog = new Thread(() -> {
                try {
                    Thread.sleep(timeoutMillis);
                } catch (InterruptedException ignored) {
                    return;
                }
                cancel(onTimeout);
            }, "streaming-accept-watchdog");
            watchdog.start();
        }

        try {
            return accept.call();
        } finally {
            synchronized (this) {
                watchdog.interrupt();
                watchdog = null;
            }
        }
    }

    // Serialize the wake-up with disarming the watchdog, including on an accept error.
    // The blocking accept itself never holds this lock.
    synchronized void cancel(Runnable wakeUp) {
        if (cancelled) {
            return;
        }
        cancelled = true;
        if (watchdog != null) {
            wakeUp.run();
        }
    }
}
