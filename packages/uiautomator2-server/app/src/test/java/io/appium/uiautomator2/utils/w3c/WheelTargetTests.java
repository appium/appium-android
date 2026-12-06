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

import org.junit.Test;

import java.util.concurrent.atomic.AtomicInteger;

import static org.hamcrest.CoreMatchers.equalTo;
import static org.hamcrest.CoreMatchers.is;
import static org.hamcrest.MatcherAssert.assertThat;

public class WheelTargetTests {
    @Test
    public void verifyViewportTargetIsKnownUpfront() {
        final WheelTarget target = WheelTarget.viewport(10, 20);
        assertThat(target.isViewport(), is(true));
        assertThat(target.resolve()[0], equalTo(10f));
        assertThat(target.resolve()[1], equalTo(20f));
    }

    @Test
    public void verifyElementTargetIsResolvedLazilyAndOnlyOnce() {
        final AtomicInteger calls = new AtomicInteger();
        final WheelTarget target = WheelTarget.element(() -> {
            // Each call would return a different position if the element has moved
            return new float[]{calls.incrementAndGet(), 5};
        });
        assertThat(target.isViewport(), is(false));
        assertThat(calls.get(), equalTo(0));

        assertThat(target.resolve()[0], equalTo(1f));
        // The remaining steps of the scroll reuse the position
        assertThat(target.resolve()[0], equalTo(1f));
        assertThat(calls.get(), equalTo(1));
    }
}
