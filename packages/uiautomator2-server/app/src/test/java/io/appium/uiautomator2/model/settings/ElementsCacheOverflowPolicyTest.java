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

package io.appium.uiautomator2.model.settings;

import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;

import io.appium.uiautomator2.common.exceptions.InvalidArgumentException;

public class ElementsCacheOverflowPolicyTest {

    private ElementsCacheOverflowPolicy policy;

    @Before
    public void setup() {
        policy = new ElementsCacheOverflowPolicy();
    }

    @Test
    public void shouldBeString() {
        Assert.assertEquals(String.class, policy.getValueType());
    }

    @Test
    public void shouldReturnValidSettingName() {
        Assert.assertEquals("elementsCacheOverflowPolicy", policy.getName());
    }

    @Test
    public void shouldTruncateByDefault() {
        Assert.assertEquals("truncate", policy.getValue());
        Assert.assertFalse(policy.isThrow());
    }

    @Test
    public void shouldBeAbleToThrow() {
        policy.update("throw");
        Assert.assertTrue(policy.isThrow());
    }

    @Test
    public void shouldIgnoreCase() {
        policy.update("THROW");
        Assert.assertEquals("throw", policy.getValue());
    }

    @Test
    public void shouldResetToDefault() {
        policy.update("throw");
        Assert.assertTrue(policy.reset());
        Assert.assertFalse(policy.isThrow());
    }

    @Test(expected = InvalidArgumentException.class)
    public void shouldRejectUnknownValue() {
        policy.update("grow");
    }

    @Test(expected = InvalidArgumentException.class)
    public void shouldRejectNull() {
        policy.update(null);
    }

    @Test(expected = InvalidArgumentException.class)
    public void shouldRejectNonString() {
        policy.update(true);
    }
}
