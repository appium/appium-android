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

import org.junit.Test;

import java.io.IOException;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

public class PendingAcceptTest {
    private final PendingAccept pending = new PendingAccept();
    private final AtomicInteger connections = new AtomicInteger();

    @Test
    public void stopBeforeBindSkipsAcceptWithoutConnectingToAnotherSession() throws Exception {
        pending.cancel(connections::incrementAndGet);
        assertNull(pending.await(() -> {
            throw new AssertionError("accept must not run after stop");
        }, 0, connections::incrementAndGet));
        assertEquals(0, connections.get());
    }

    @Test
    public void disconnectAfterAcceptDoesNotSendAnotherClient() throws Exception {
        Object client = new Object();
        assertSame(client, pending.await(() -> client, 10000, connections::incrementAndGet));
        pending.cancel(connections::incrementAndGet);
        assertEquals(0, connections.get());
    }

    @Test
    public void failedAcceptDisarmsWakeUpBeforeTheNameCanBeReused() {
        IOException failure = new IOException("socket closed");
        assertSame(failure, assertThrows(IOException.class, () -> pending.await(() -> {
            throw failure;
        }, 10000, connections::incrementAndGet)));
        // Exercise the same path as a watchdog waking just after the exception.
        pending.cancel(connections::incrementAndGet);
        assertEquals(0, connections.get());
    }

    @Test
    public void repeatedStopDuringAcceptWakesItOnlyOnce() throws Exception {
        pending.await(() -> {
            pending.cancel(connections::incrementAndGet);
            pending.cancel(connections::incrementAndGet);
            return null;
        }, 10000, connections::incrementAndGet);
        assertEquals(1, connections.get());
    }

    @Test
    public void timeoutCanUnblockAcceptAndDoesNotRaceALaterStop() throws Exception {
        CountDownLatch connected = new CountDownLatch(1);
        pending.await(() -> {
            assertTrue("watchdog did not wake accept", connected.await(5, TimeUnit.SECONDS));
            return null;
        }, 0, () -> {
            connections.incrementAndGet();
            connected.countDown();
        });
        pending.cancel(connections::incrementAndGet);
        assertEquals(1, connections.get());
    }
}
