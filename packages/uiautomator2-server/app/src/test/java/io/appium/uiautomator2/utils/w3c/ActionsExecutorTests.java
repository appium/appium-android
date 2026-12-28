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
import android.view.KeyEvent;
import android.view.MotionEvent;


import com.google.gson.Gson;
import com.google.gson.reflect.TypeToken;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.stubbing.Answer;
import org.robolectric.RobolectricTestRunner;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import io.appium.uiautomator2.StaticMocks;
import io.appium.uiautomator2.common.exceptions.MoveTargetOutOfBoundsException;
import io.appium.uiautomator2.model.api.actions.W3CItemModel;
import io.appium.uiautomator2.model.internal.CustomUiDevice;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

@RunWith(RobolectricTestRunner.class)
public class ActionsExecutorTests {
    @Rule
    public final StaticMocks staticMocks = new StaticMocks();

    private final List<String> events = new ArrayList<>();
    private final List<Float> pressures = new ArrayList<>();
    private final List<Float> sizes = new ArrayList<>();
    private int rejectedAction = -1;

    @Before
    public void setUp() {
        final CustomUiDevice device = mock(CustomUiDevice.class);
        when(device.getDisplaySize(anyInt())).thenReturn(new Point(1080, 2400));
        Answer<Boolean> inject = call -> {
            MotionEvent event = call.getArgument(0);
            StringBuilder description = new StringBuilder(MotionEvent.actionToString(event.getAction()));
            for (int i = 0; i < event.getPointerCount(); i++) {
                description.append(" ").append(event.getPointerId(i)).append("@").append((int) event.getX(i));
            }
            pressures.add(event.getPressure());
            sizes.add(event.getSize());
            events.add(description.toString());
            return event.getActionMasked() != rejectedAction;
        };
        when(device.injectInputEvent(any(MotionEvent.class))).thenAnswer(inject);
        when(device.injectInputEventAsync(any(MotionEvent.class))).thenAnswer(inject);
        when(device.injectInputEvent(any(KeyEvent.class))).thenAnswer(call -> {
            KeyEvent key = call.getArgument(0);
            events.add(key.getAction() == KeyEvent.ACTION_DOWN ? "keyDown" : "keyUp");
            return true;
        });
        when(device.injectInputEventAsync(any(KeyEvent.class))).thenAnswer(call -> {
            KeyEvent key = call.getArgument(0);
            assertEquals(KeyEvent.ACTION_UP, key.getAction());
            assertEquals(KeyEvent.KEYCODE_ENTER, key.getKeyCode());
            events.add("asyncKeyUp");
            return true;
        });
        staticMocks.mock(CustomUiDevice.class).when(CustomUiDevice::getInstance).thenReturn(device);
    }

    private static final String DOWN = "{\"type\":\"pointerDown\",\"button\":0}";
    private static final String UP = "{\"type\":\"pointerUp\",\"button\":0}";
    private static final String PAUSE = "{\"type\":\"pause\",\"duration\":20}";

    private static String move(int x) {
        return move(x, 0);
    }

    private static String move(int x, int duration) {
        return "{\"type\":\"pointerMove\",\"duration\":" + duration + ",\"x\":" + x + ",\"y\":20}";
    }

    private static String finger(String id, String... actions) {
        return "{\"type\":\"pointer\",\"id\":\"" + id + "\",\"parameters\":{\"pointerType\":\"touch\"},"
                + "\"actions\":[" + String.join(",", actions) + "]}";
    }

    private boolean perform(String... fingers) {
        String json = "[" + String.join(",", fingers) + "]";
        List<W3CItemModel> models = new Gson().fromJson(json, new TypeToken<List<W3CItemModel>>() { }.getType());
        ActionTokens tokens = new ActionsTokenizer().tokenize(new ActionsPreprocessor().preprocess(models));
        return new ActionsExecutor(tokens).execute();
    }

    @Test
    public void failedDownCancelsTheContactAndReleasesEnter() {
        rejectedAction = MotionEvent.ACTION_DOWN;
        String keys = "{\"type\":\"key\",\"id\":\"keys\",\"actions\":["
                + "{\"type\":\"keyDown\",\"value\":\"\\uE007\"}]}";
        assertFalse(perform(keys, finger("a", move(10), DOWN, UP)));
        assertEquals(Arrays.asList("keyDown", "ACTION_DOWN 0@10", "asyncKeyUp", "ACTION_CANCEL 0@10"), events);
    }

    @Test
    public void failedMouseMoveCancelsTheButton() {
        rejectedAction = MotionEvent.ACTION_MOVE;
        assertFalse(perform(finger("m", move(10), DOWN, move(30, 50), UP).replace("touch", "mouse")));
        assertTrue(events.toString(), events.get(events.size() - 1).startsWith("ACTION_CANCEL"));
    }

    @Test
    public void stylusCancelKeepsTheFollowingPressAlignedWithEnter() {
        String keys = "{\"type\":\"key\",\"id\":\"keys\",\"actions\":["
                + PAUSE + "," + PAUSE + "," + PAUSE + ","
                + "{\"type\":\"keyDown\",\"value\":\"\\uE007\"},"
                + "{\"type\":\"keyUp\",\"value\":\"\\uE007\"}]}";
        assertTrue(perform(keys, finger("pen", move(10), DOWN, "{\"type\":\"pointerCancel\"}",
                move(30), DOWN, UP).replace("touch", "pen")));
        assertEquals(Arrays.asList("keyDown", "keyUp", "ACTION_DOWN 0@30", "ACTION_UP 0@30"), events);
    }

    @Test
    public void repeatedDownDoesNotInterruptTheOriginalContact() {
        assertTrue(perform(finger("a", move(10), DOWN, DOWN, move(20), UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_MOVE 0@20", "ACTION_UP 0@20"), events);
    }

    @Test
    public void defaultTouchCannotShareATickWithAMouse() {
        String mouse = finger("m", move(10), DOWN).replace("touch", "mouse");
        String implicitTouch = finger("a", move(20), DOWN).replace("\"pointerType\":\"touch\"", "");
        assertThrows(ActionsParseException.class, () -> perform(mouse, implicitTouch));
        assertTrue(events.isEmpty());
    }

    @Test
    public void simultaneousTapsWithoutPausesKeepBothFingersDown() {
        assertTrue(perform(finger("a", move(10), DOWN, UP), finger("b", move(20), DOWN, UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_POINTER_DOWN(1) 0@10 1@20",
                "ACTION_POINTER_UP(0) 0@10 1@20", "ACTION_UP 1@20"), events);
    }

    @Test
    public void separateTicksAtTheSameTimestampStaySeparate() {
        String pause = "{\"type\":\"pause\",\"duration\":0}";
        assertTrue(perform(finger("a", move(10), pause, pause, DOWN, UP),
                finger("b", move(20), DOWN, UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@20", "ACTION_UP 0@20",
                "ACTION_DOWN 0@10", "ACTION_UP 0@10"), events);
    }

    @Test
    public void interpolatedMovesAndReleaseKeepTouchProperties() {
        String drag = "{\"type\":\"pointerMove\",\"duration\":120,\"x\":60,\"y\":20,"
                + "\"pressure\":0.7,\"size\":0.4}";
        assertTrue(perform(finger("a", move(10), DOWN, PAUSE, drag, UP)));
        assertTrue(events.size() > 3);
        assertEquals("ACTION_UP 0@60", events.get(events.size() - 1));
        for (int i = 1; i < events.size(); i++) {
            assertEquals(0.7f, pressures.get(i), 0.0001f);
            assertEquals(0.4f, sizes.get(i), 0.0001f);
        }
    }

    @Test
    public void coalesceMovesOnlyWithinTheSameTick() {
        assertTrue(perform(finger("a", move(10), DOWN, move(12), move(14), UP),
                finger("b", move(20), DOWN, move(22), move(24), UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_POINTER_DOWN(1) 0@10 1@20",
                "ACTION_MOVE 0@12 1@22", "ACTION_MOVE 0@14 1@24",
                "ACTION_POINTER_UP(0) 0@14 1@24", "ACTION_UP 1@24"), events);
    }

    @Test
    public void liftFirstFingerWhileAnotherPauses() {
        assertTrue(perform(finger("a", move(10), DOWN, PAUSE, UP),
                finger("b", move(20), DOWN, PAUSE, PAUSE, UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_POINTER_DOWN(1) 0@10 1@20",
                "ACTION_POINTER_UP(0) 0@10 1@20", "ACTION_UP 1@20"), events);
    }

    @Test
    public void rejectedSecondFingerCancelsTheFirst() {
        rejectedAction = MotionEvent.ACTION_POINTER_DOWN;
        assertFalse(perform(finger("a", move(10), DOWN), finger("b", move(20), DOWN)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_POINTER_DOWN(1) 0@10 1@20", "ACTION_CANCEL 0@10"), events);
    }

    @Test
    public void unmatchedUpDoesNotInterruptAnInstantDrag() {
        String otherUp = "{\"type\":\"pointerUp\",\"button\":1}";
        assertTrue(perform(finger("a", move(10), DOWN, otherUp, move(30), UP, UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_MOVE 0@30", "ACTION_UP 0@30"), events);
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
