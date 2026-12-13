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

import android.graphics.Point;

import com.google.gson.Gson;
import com.google.gson.reflect.TypeToken;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;

import java.util.List;

import io.appium.uiautomator2.StaticMocks;
import io.appium.uiautomator2.common.exceptions.MoveTargetOutOfBoundsException;
import io.appium.uiautomator2.model.api.actions.W3CItemModel;
import io.appium.uiautomator2.model.internal.CustomUiDevice;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.assertThrows;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

@RunWith(RobolectricTestRunner.class)
public class ActionsExecutorTests {
    @Rule
    public final StaticMocks staticMocks = new StaticMocks();

    @Before
    public void setUp() {
        final CustomUiDevice device = mock(CustomUiDevice.class);
        when(device.getDisplaySize(anyInt())).thenReturn(new Point(1080, 2400));
        staticMocks.mock(CustomUiDevice.class).when(CustomUiDevice::getInstance).thenReturn(device);
    }

    private static ActionsExecutor executorOfWheelItems(String items) {
        final String json = "[ {\"type\": \"wheel\", \"id\": \"wheel\", \"actions\": [" + items + "]} ]";
        final List<W3CItemModel> models = new Gson().fromJson(json, new TypeToken<List<W3CItemModel>>() { }.getType());
        return new ActionsExecutor(new ActionsTokenizer().tokenize(new ActionsPreprocessor().preprocess(models)));
    }

    @Test
    public void wheelScrollOutsideOfDisplayFailsBeforeAnyActionIsPerformed() {
        for (String position : new String[]{"\"x\": -1, \"y\": 300", "\"x\": 300, \"y\": -1",
                "\"x\": 1080, \"y\": 300", "\"x\": 300, \"y\": 2400"}) {
            final ActionsExecutor executor = executorOfWheelItems(
                    "{\"type\": \"scroll\", " + position + ", \"deltaX\": 0, \"deltaY\": 100}");
            assertThrows(position, MoveTargetOutOfBoundsException.class, executor::execute);
        }
    }

    @Test
    public void zeroWheelScrollOutsideOfDisplayStillFails() {
        final ActionsExecutor executor = executorOfWheelItems(
                "{\"type\": \"scroll\", \"x\": -1, \"y\": 300, \"deltaX\": 0, \"deltaY\": 0}");
        assertThrows(MoveTargetOutOfBoundsException.class, executor::execute);
    }

    @Test
    public void wheelAxisValueKeepsTheDirectionOfTheDelta() {
        assertEquals(0f, ActionsExecutor.toAxisValue(0, 16f), 0f);
        assertTrue(ActionsExecutor.toAxisValue(Integer.MIN_VALUE, 16f) < 0);
        assertTrue(ActionsExecutor.toAxisValue(Integer.MAX_VALUE, 16f) > 0);
        assertTrue(ActionsExecutor.toAxisValue(-1, 16f) < 0);
        assertTrue(ActionsExecutor.toAxisValue(1, 16f) > 0);
    }
}
