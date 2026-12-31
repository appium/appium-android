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

import android.net.LocalServerSocket;
import android.net.LocalSocket;

import org.junit.Test;

import java.io.IOException;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

public class StreamingSessionTest {
    @Test
    public void shutdownUnblocksAcceptWithoutAClient() throws Exception {
        String name = "appium-test-" + System.nanoTime();
        try (LocalServerSocket server = new LocalServerSocket(name)) {
            CountDownLatch started = new CountDownLatch(1);
            FutureTask<Void> accept = new FutureTask<>(() -> {
                started.countDown();
                try (LocalSocket ignored = server.accept()) {
                    fail("No client should have connected");
                } catch (IOException expected) {
                    // Shutting down the listener aborts accept.
                }
                return null;
            });
            Thread worker = new Thread(accept);
            worker.setDaemon(true);
            worker.start();
            assertTrue(started.await(5, TimeUnit.SECONDS));
            StreamingSession.shutdownListener(server);
            // The fallback must work before close(), without a wake-up connection.
            accept.get(5, TimeUnit.SECONDS);
        }
    }
}
