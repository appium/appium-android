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
import android.graphics.Rect;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;

import androidx.test.uiautomator.Configurator;

import com.google.gson.Gson;
import com.google.gson.reflect.TypeToken;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.stubbing.Answer;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.shadows.ShadowSystemClock;

import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import io.appium.uiautomator2.StaticMocks;
import io.appium.uiautomator2.common.exceptions.ElementNotFoundException;
import io.appium.uiautomator2.common.exceptions.ElementNotInteractableException;
import io.appium.uiautomator2.common.exceptions.InvalidArgumentException;
import io.appium.uiautomator2.common.exceptions.MoveTargetOutOfBoundsException;
import io.appium.uiautomator2.common.exceptions.NoSuchDriverException;
import io.appium.uiautomator2.handler.ReleaseActions;
import io.appium.uiautomator2.handler.W3CActions;
import io.appium.uiautomator2.http.AppiumResponse;
import io.appium.uiautomator2.http.IHttpRequest;
import io.appium.uiautomator2.model.AndroidElement;
import io.appium.uiautomator2.model.AppiumUIA2Driver;
import io.appium.uiautomator2.model.ElementsCache;
import io.appium.uiautomator2.model.Session;
import io.appium.uiautomator2.model.api.actions.W3CItemModel;
import io.appium.uiautomator2.model.internal.CustomUiDevice;
import io.appium.uiautomator2.server.AppiumServlet;
import io.appium.uiautomator2.utils.AXWindowHelpers;
import io.appium.uiautomator2.utils.Device;
import io.netty.handler.codec.http.HttpResponseStatus;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@RunWith(RobolectricTestRunner.class)
public class ActionsExecutorTests {
    @Rule
    public final StaticMocks staticMocks = new StaticMocks();

    private final List<String> events = new ArrayList<>();
    private final List<Long> motionDownTimes = new ArrayList<>();
    private final List<Integer> buttonStates = new ArrayList<>();
    private final List<Integer> motionModifiers = new ArrayList<>();
    private final List<KeyEvent> keyEvents = new ArrayList<>();
    private final List<Integer> motionSources = new ArrayList<>();
    private final List<MotionEvent.PointerCoords> samples = new ArrayList<>();
    private final List<Float> pressures = new ArrayList<>();
    private final List<Float> sizes = new ArrayList<>();
    private final TouchState touches = new TouchState();
    private int rejectedAction = -1;
    private boolean rejectKeys;
    private boolean closeOnKey;
    private long nowNs;
    private long earlyWakeNs;
    private long injectionDelayNs;
    private long liftDelayNs;
    private long pointerLiftDelayNs;
    private final List<Long> injectionStarts = new ArrayList<>();
    private Runnable onWait;

    @Before
    public void setUp() {
        final CustomUiDevice device = mock(CustomUiDevice.class);
        when(device.getDisplaySize(anyInt())).thenReturn(new Point(1080, 2400));
        Answer<Boolean> inject = call -> {
            MotionEvent event = call.getArgument(0);
            injectionStarts.add(nowNs);
            if (event.getActionMasked() == MotionEvent.ACTION_POINTER_UP) {
                nowNs += pointerLiftDelayNs;
            }
            if (event.getActionMasked() == MotionEvent.ACTION_UP) {
                nowNs += liftDelayNs;
            }
            if (event.getActionMasked() == MotionEvent.ACTION_POINTER_DOWN) {
                nowNs += injectionDelayNs;
            }
            StringBuilder description = new StringBuilder(MotionEvent.actionToString(event.getAction()));
            for (int i = 0; i < event.getPointerCount(); i++) {
                description.append(" ").append(event.getPointerId(i)).append("@").append((int) event.getX(i));
            }
            motionDownTimes.add(event.getDownTime());
            buttonStates.add(event.getButtonState());
            motionModifiers.add(event.getMetaState());
            motionSources.add(event.getSource());
            MotionEvent.PointerCoords sample = new MotionEvent.PointerCoords();
            event.getPointerCoords(0, sample);
            samples.add(sample);
            pressures.add(event.getPressure());
            sizes.add(event.getSize());
            events.add(description.toString());
            return event.getActionMasked() != rejectedAction;
        };
        when(device.injectInputEvent(any(MotionEvent.class))).thenAnswer(inject);
        when(device.injectInputEventAsync(any(MotionEvent.class))).thenAnswer(inject);
        when(device.injectInputEvent(any(KeyEvent.class))).thenAnswer(call -> {
            KeyEvent key = call.getArgument(0);
            keyEvents.add(key);
            if (key.getAction() == KeyEvent.ACTION_DOWN) {
                nowNs += injectionDelayNs;
            }
            events.add(key.getAction() == KeyEvent.ACTION_DOWN ? "keyDown" : "keyUp");
            if (closeOnKey) {
                touches.close();
            }
            return !rejectKeys;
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

    private static List<W3CItemModel> parseSources(String... fingers) {
        String json = "[" + String.join(",", fingers) + "]";
        return new Gson().fromJson(json, new TypeToken<List<W3CItemModel>>() { }.getType());
    }

    private boolean perform(String... fingers) {
        return new SessionActions(touches).perform(parseSources(fingers));
    }

    @Test
    public void emptyActionsSucceedWithoutDispatch() {
        String session = AppiumUIA2Driver.getInstance()
                .initializeSession(Collections.emptyMap());
        assertEquals(HttpResponseStatus.OK, postActions(session, "{\"actions\":[]}").getHttpStatus());
        assertTrue(events.isEmpty());
    }

    @Test
    public void invalidActionsAreRejectedBeforeDispatch() {
        String session = AppiumUIA2Driver.getInstance()
                .initializeSession(Collections.emptyMap());
        String valid = finger("mouse", move(10), DOWN, UP).replace("\"touch\"", "\"mouse\"");
        for (String invalidActions : new String[]{
                "null", "{}", "\"actions\"", "1", "[null]", "[false]", "[[]]", "[" + valid + ",null]"
        }) {
            assertInvalidActions(session, "{\"actions\":" + invalidActions + "}");
        }
        for (String invalidParameters : new String[]{
                "false", "null", "[]", "\"mouse\"", "{\"pointerType\":null}", "{\"pointerType\":\"stylus\"}",
                "{\"pointerType\":true}", "{\"pointerType\":1}", "{\"pointerType\":[]}", "{\"pointerType\":{}}"
        }) {
            String invalid = finger("invalid").replace("{\"pointerType\":\"touch\"}", invalidParameters);
            assertInvalidActions(session, "{\"actions\":[" + valid + "," + invalid + "]}");
        }
        assertTrue(events.isEmpty());
    }

    @Test
    public void fractionalWheelDeltaRejectsTheWholeRequestBeforeDispatch() {
        String session = AppiumUIA2Driver.getInstance()
                .initializeSession(Collections.emptyMap());
        String tap = finger("tap", move(10), DOWN, UP);
        String scroll = wheelSource("{\"type\":\"scroll\",\"x\":10,\"y\":20,\"deltaX\":1.1,\"deltaY\":-3}");
        assertInvalidActions(session, "{\"actions\":[" + tap + "," + scroll + "]}");
        assertTrue(events.isEmpty());
    }

    @Test
    public void honorsExplicitPointerTypesAndRejectsMixedTypes() {
        AppiumUIA2Driver driver = AppiumUIA2Driver.getInstance();
        String mouse = finger("m", move(10), DOWN, UP).replace("\"touch\"", "\"mouse\"");
        String pen = finger("p", move(20), DOWN, UP).replace("\"touch\"", "\"pen\"");
        String touch = finger("t", move(30), DOWN, UP);
        String noParameters = touch.replace("\"parameters\":{\"pointerType\":\"touch\"},", "");
        String noPointerType = touch.replace("{\"pointerType\":\"touch\"}", "{}");
        String mixedTypes = "[" + mouse + "," + pen + "," + noParameters + "]";
        String session = driver.initializeSession(Collections.emptyMap());
        assertPointerSource(session, mouse, InputDevice.SOURCE_MOUSE);
        assertPointerSource(session, pen, InputDevice.SOURCE_STYLUS);
        assertPointerSource(session, touch, InputDevice.SOURCE_TOUCHSCREEN);
        assertPointerSource(session, noParameters, InputDevice.SOURCE_TOUCHSCREEN);
        assertPointerSource(session, noPointerType, InputDevice.SOURCE_TOUCHSCREEN);
        int eventCount = events.size();
        assertInvalidActions(session, "{\"actions\":" + mixedTypes + "}");
        assertInvalidActions(session, "{\"actions\":[" + mouse + "," + noParameters + "]}");
        assertEquals(eventCount, events.size());
    }

    @Test
    public void rejectsAnActionsRequestWhenItsSessionIsReplacedDuringParsing() {
        AppiumUIA2Driver driver = AppiumUIA2Driver.getInstance();
        String sessionId = driver.initializeSession(Collections.emptyMap());
        String mouse = finger("m", move(10), DOWN, UP).replace("\"touch\"", "\"mouse\"");
        IHttpRequest request = mock(IHttpRequest.class);
        when(request.data()).thenReturn(Collections.singletonMap(AppiumServlet.SESSION_ID_KEY, sessionId));
        when(request.body()).thenAnswer(call -> {
            driver.initializeSession(Collections.emptyMap());
            return "{\"actions\":[" + mouse + "]}";
        });

        AppiumResponse response = new W3CActions("/session/:sessionId/actions").handle(request);
        assertTrue(events.toString(), events.isEmpty());
        assertEquals(HttpResponseStatus.NOT_FOUND, response.getHttpStatus());
        assertEquals("invalid session id", ((NoSuchDriverException) response.getValue()).getError());
    }

    @Test
    public void rejectsReleaseActionsForAReplacedSessionWithoutReleasingItsInput() {
        AppiumUIA2Driver driver = AppiumUIA2Driver.getInstance();
        String sessionId = driver.initializeSession(Collections.emptyMap());
        staticMocks.mock(AppiumUIA2Driver.class).when(AppiumUIA2Driver::getInstance)
                .thenReturn(driver)
                .thenAnswer(call -> {
                    // Replace the session after SafeRequestHandler's initial check.
                    driver.initializeSession(Collections.emptyMap());
                    TouchState replacementTouches = driver.getSessionOrThrow().getTouchState();
                    assertTrue(new SessionActions(replacementTouches).perform(parseSources(finger("p", move(10), DOWN))));
                    return driver;
                })
                .thenReturn(driver);
        IHttpRequest request = mock(IHttpRequest.class);
        when(request.data()).thenReturn(Collections.singletonMap(AppiumServlet.SESSION_ID_KEY, sessionId));
        ReleaseActions handler = new ReleaseActions("/session/:sessionId/actions");

        AppiumResponse response = handler.handle(request);
        Session replacement = driver.getSessionOrThrow();
        assertEquals(Collections.singletonList("ACTION_DOWN 0@10"), events);
        assertTrue(replacement.getTouchState().hasPressedPointers());
        assertEquals(HttpResponseStatus.NOT_FOUND, response.getHttpStatus());
        assertEquals("invalid session id", ((NoSuchDriverException) response.getValue()).getError());

        when(request.data()).thenReturn(Collections.singletonMap(AppiumServlet.SESSION_ID_KEY, replacement.getSessionId()));
        assertEquals(HttpResponseStatus.OK, handler.handle(request).getHttpStatus());
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10"), events);
        assertFalse(replacement.getTouchState().hasPressedPointers());
    }

    private void assertPointerSource(String session, String source, int expectedSource) {
        int eventCount = motionSources.size();
        AppiumResponse response = postActions(session, "{\"actions\":[" + source + "]}");
        assertEquals(HttpResponseStatus.OK, response.getHttpStatus());
        assertTrue(motionSources.size() > eventCount);
        assertTrue(motionSources.subList(eventCount, motionSources.size()).stream()
                .allMatch(value -> value == expectedSource));
    }

    private static void assertInvalidActions(String session, String body) {
        AppiumResponse response = postActions(session, body);
        assertEquals(body, HttpResponseStatus.BAD_REQUEST, response.getHttpStatus());
        assertEquals(body, "invalid argument", ((InvalidArgumentException) response.getValue()).getError());
    }

    private static AppiumResponse postActions(String session, String body) {
        IHttpRequest request = mock(IHttpRequest.class);
        when(request.data()).thenReturn(Collections.singletonMap(AppiumServlet.SESSION_ID_KEY, session));
        when(request.body()).thenReturn(body);
        return new W3CActions("/session/:sessionId/actions").handle(request);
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
    public void modifiersFollowTheirKeyboardAndSideAcrossRequests() {
        assertTrue(perform(keySource("left", SHIFT_DOWN), keySource("right", RIGHT_SHIFT_DOWN)));
        assertTrue(perform(keySource("right", SHIFT_UP), keySource("other", RIGHT_SHIFT_UP)));
        assertTrue(perform(keySource("left", SHIFT_UP)));
        assertTrue(perform(keySource("right", A_DOWN, A_UP)));
        assertTrue(perform(finger("p", move(10), DOWN)));
        assertTrue(touches.release());
        assertTrue(touches.release());
        assertEquals(6, keyEvents.size());
        assertEquals(KeyEvent.KEYCODE_SHIFT_RIGHT, keyEvents.get(1).getKeyCode());
        assertEquals(RIGHT_SHIFT, keyEvents.get(1).getMetaState());
        assertEquals(0, keyEvents.get(2).getMetaState());
        assertEquals(RIGHT_SHIFT, keyEvents.get(3).getMetaState());
        assertEquals(RIGHT_SHIFT, keyEvents.get(4).getMetaState());
        assertEquals(0, keyEvents.get(5).getMetaState());
        assertEquals(Arrays.asList(RIGHT_SHIFT, RIGHT_SHIFT), motionModifiers);
    }

    @Test
    public void pointerInputCombinesModifiersButKeyEventsUseTheirOwnSource() {
        assertTrue(perform(keySource("left", SHIFT_DOWN)));
        assertTrue(perform(keySource("right", RIGHT_SHIFT_DOWN)));
        assertTrue(perform(keySource("letter", A_DOWN)));
        assertTrue(perform(finger("p", move(10), DOWN)));
        assertTrue(touches.release());
        assertEquals(0, keyEvents.get(2).getMetaState());
        assertEquals(0, keyEvents.get(3).getMetaState());
        assertEquals(0, keyEvents.get(4).getMetaState());
        assertEquals(0, keyEvents.get(5).getMetaState());
        int both = LEFT_SHIFT | RIGHT_SHIFT;
        assertEquals(Arrays.asList(both, both), motionModifiers);
    }

    @Test
    public void metaModifiesInputWithoutOpeningTheSystemTaskbar() {
        assertTrue(perform(keySource("k", SHIFT_DOWN.replace("E008", "E03D"))));
        assertTrue(perform(keySource("k", SHIFT_DOWN.replace("E008", "E053"))));
        assertTrue(perform(keySource("k", SHIFT_UP.replace("E008", "E03D"))));
        assertTrue(perform(keySource("k", A_DOWN, A_UP)));
        assertTrue(perform(finger("p", move(10), DOWN)));
        assertTrue(touches.release());
        assertTrue(perform(finger("p", move(10), DOWN, UP)));
        int rightMeta = KeyEvent.META_META_ON | KeyEvent.META_META_RIGHT_ON;
        assertEquals(2, keyEvents.size());
        assertEquals(rightMeta, keyEvents.get(0).getMetaState());
        assertEquals(Arrays.asList(rightMeta, rightMeta, 0, 0), motionModifiers);
    }

    @Test
    public void wheelUsesModifiersHeldByAnotherSource() {
        assertTrue(perform(keySource("k", SHIFT_DOWN)));
        assertTrue(perform("{\"type\":\"wheel\",\"id\":\"w\",\"actions\":["
                + "{\"type\":\"scroll\",\"x\":10,\"y\":20,\"deltaX\":0,\"deltaY\":100}]}"));
        assertTrue(touches.release());
        assertEquals(Arrays.asList(LEFT_SHIFT), motionModifiers);
    }

    @Test
    public void elementPreparationsDoNotSplitTwoFingerMoves() {
        ElementsCache cache = mockElementCache();
        AndroidElement element = mock(AndroidElement.class);
        when(cache.get("target")).thenReturn(element);
        when(element.getBounds()).thenReturn(new Rect(50, 10, 70, 30));
        String first = move(0).replace("}", ",\"origin\":\"target\"}");
        String second = move(10).replace("}", ",\"origin\":\"target\"}");
        assertTrue(perform(finger("a", move(10), DOWN), finger("b", move(20), DOWN)));
        events.clear();
        assertTrue(perform(finger("a", first), finger("b", second)));
        assertEquals(Arrays.asList("ACTION_MOVE 0@60 1@70"), events);
    }

    @Test
    public void shiftedCharacterDoesNotLiftAnExplicitShift() {
        assertTrue(perform(keySource("k", SHIFT_DOWN)));
        // Replay the Shift pair generated by KeyCharacterMap for an uppercase letter.
        KeyboardState keyboard = touches.keyboard;
        KeyInputEventParams down = new KeyInputEventParams("k", 0, KeyEvent.ACTION_DOWN, 'A');
        KeyInputEventParams up = new KeyInputEventParams("k", 0, KeyEvent.ACTION_UP, 'A');
        assertTrue(keyboard.send(down, KeyEvent.KEYCODE_SHIFT_LEFT, 0));
        assertTrue(keyboard.send(down, KeyEvent.KEYCODE_A, LEFT_SHIFT));
        assertTrue(keyboard.send(up, KeyEvent.KEYCODE_A, LEFT_SHIFT));
        assertTrue(keyboard.send(up, KeyEvent.KEYCODE_SHIFT_LEFT, 0));
        assertEquals(Arrays.asList("keyDown", "keyDown", "keyUp"), events);
        assertEquals(KeyEvent.KEYCODE_A, keyEvents.get(2).getKeyCode());
        assertEquals(LEFT_SHIFT, keyboard.metaState());
        assertTrue(touches.release());
        assertEquals(KeyEvent.KEYCODE_SHIFT_LEFT, keyEvents.get(3).getKeyCode());
        assertEquals(4, keyEvents.size());
    }

    @Test
    public void matchingModifiersOnTwoKeyboardsAreIndependent() {
        assertTrue(perform(keySource("first", SHIFT_DOWN)));
        ShadowSystemClock.advanceBy(Duration.ofMillis(10));
        assertTrue(perform(keySource("second", SHIFT_DOWN)));
        assertTrue(perform(keySource("first", SHIFT_UP)));
        assertEquals(1, keyEvents.size());
        assertTrue(perform(finger("p", move(10), DOWN, UP)));
        assertTrue(touches.release());
        assertTrue(perform(finger("p", move(10), DOWN, UP)));
        assertEquals(Arrays.asList(LEFT_SHIFT, LEFT_SHIFT, 0, 0), motionModifiers);
        assertEquals(2, keyEvents.size());
        assertEquals(KeyEvent.ACTION_UP, keyEvents.get(1).getAction());
        assertEquals(keyEvents.get(0).getDownTime(), keyEvents.get(1).getDownTime());
    }

    @Test
    public void releaseInterleavesKeysAndFingersInReversePressOrder() {
        assertTrue(perform(keySource("k", SHIFT_DOWN)));
        assertTrue(perform(finger("p", move(10), DOWN)));
        assertTrue(perform(keySource("k", A_DOWN)));
        assertTrue(perform(finger("q", move(30), DOWN)));
        events.clear();
        assertTrue(touches.release());
        assertEquals(Arrays.asList("ACTION_POINTER_UP(1) 0@10 1@30", "keyUp", "ACTION_UP 0@10", "keyUp"), events);
        assertEquals(LEFT_SHIFT, keyEvents.get(2).getMetaState());
        assertEquals(0, keyEvents.get(3).getMetaState());
    }

    @Test
    public void releaseLiftsThePenBetweenTheKeysPressedAroundIt() {
        assertTrue(perform(keySource("k", SHIFT_DOWN)));
        assertTrue(perform(pen(move(10), DOWN)));
        assertTrue(perform(pen(move(30))));
        assertTrue(perform(keySource("k", A_DOWN)));
        events.clear();

        assertTrue(touches.release());
        assertTrue(touches.release());
        assertEquals(Arrays.asList("keyUp", "ACTION_UP 0@30", "keyUp"), events);
        assertEquals(Arrays.asList(LEFT_SHIFT, LEFT_SHIFT, LEFT_SHIFT), motionModifiers);
        assertEquals(InputDevice.SOURCE_STYLUS, (int) motionSources.get(2));
        assertEquals(0, keyEvents.get(3).getMetaState());
    }

    @Test
    public void releaseBetweenTwoModifiersUsesOnlyTheOneStillHeld() {
        assertTrue(perform(keySource("k", SHIFT_DOWN)));
        assertTrue(perform(finger("p", move(10), DOWN)));
        assertTrue(perform(keySource("k", RIGHT_SHIFT_DOWN)));
        events.clear();

        assertTrue(touches.release());
        assertTrue(touches.release());
        assertEquals(Arrays.asList("keyUp", "ACTION_UP 0@10", "keyUp"), events);
        assertEquals(Arrays.asList(LEFT_SHIFT, LEFT_SHIFT), motionModifiers);
        assertEquals(LEFT_SHIFT, keyEvents.get(2).getMetaState());
        assertEquals(0, keyEvents.get(3).getMetaState());
    }

    @Test
    public void sameTickUsesSourceOrderForPressAndRelease() {
        assertTrue(perform(finger("p", move(10))));
        assertTrue(perform(finger("p", DOWN), keySource("k", SHIFT_DOWN)));
        assertTrue(touches.release());
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "keyDown", "keyUp", "ACTION_UP 0@10"), events);
        assertEquals(Arrays.asList(0, 0), motionModifiers);
    }

    @Test
    public void mouseReleaseUsesTheModifiersStillHeldAtThatPoint() {
        assertTrue(perform(keySource("k", SHIFT_DOWN)));
        assertTrue(perform(mouse(move(10), DOWN)));
        assertTrue(perform(keySource("k", RIGHT_SHIFT_DOWN)));
        assertTrue(touches.release());
        assertEquals(LEFT_SHIFT, (int) motionModifiers.get(motionModifiers.size() - 1));
        assertEquals("keyUp", events.get(events.size() - 1));
    }

    @Test
    public void repeatChangesReleaseOrderWithoutAddingAnExtraUp() {
        assertTrue(perform(keySource("k", SHIFT_DOWN)));
        assertTrue(perform(finger("p", move(10), DOWN)));
        assertTrue(perform(keySource("k", SHIFT_DOWN)));
        events.clear();
        assertTrue(touches.release());
        assertEquals(Arrays.asList("keyUp", "ACTION_UP 0@10"), events);
        assertEquals(Arrays.asList(LEFT_SHIFT, 0), motionModifiers);
        assertEquals(1, keyEvents.get(1).getRepeatCount());
    }

    @Test
    public void closeDuringReleaseSkipsKeysAlreadyCancelledByTeardown() {
        String enter = "{\"type\":\"keyDown\",\"value\":\"\\uE007\"}";
        assertTrue(perform(keySource("first", enter), keySource("second", enter)));
        closeOnKey = true;
        assertTrue(touches.release());
        assertTrue(touches.release());
        assertEquals(Arrays.asList("keyDown", "keyDown", "keyUp", "asyncKeyUp"), events);
    }

    @Test
    public void rejectedKeyReleaseStillLiftsThePointerAndClearsModifiers() {
        assertTrue(perform(finger("p", move(10), DOWN)));
        assertTrue(perform(keySource("k", SHIFT_DOWN)));
        rejectKeys = true;
        assertFalse(touches.release());
        assertTrue(touches.release());
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "keyDown", "keyUp", "ACTION_UP 0@10"), events);
        assertEquals(Arrays.asList(0, 0), motionModifiers);
    }

    private static final int LEFT_SHIFT = KeyEvent.META_SHIFT_ON | KeyEvent.META_SHIFT_LEFT_ON;
    private static final int RIGHT_SHIFT = KeyEvent.META_SHIFT_ON | KeyEvent.META_SHIFT_RIGHT_ON;
    private static final String SHIFT_DOWN = "{\"type\":\"keyDown\",\"value\":\"\\uE008\"}";
    private static final String SHIFT_UP = SHIFT_DOWN.replace("Down", "Up");
    private static final String RIGHT_SHIFT_DOWN = SHIFT_DOWN.replace("E008", "E050");
    private static final String RIGHT_SHIFT_UP = RIGHT_SHIFT_DOWN.replace("Down", "Up");
    private static final String A_DOWN = "{\"type\":\"keyDown\",\"value\":\"a\"}";
    private static final String A_UP = A_DOWN.replace("Down", "Up");
    private static final String B_DOWN = "{\"type\":\"keyDown\",\"value\":\"b\"}";

    @Test
    public void repeatedKeysKeepTheirFirstDownTimeWithTouchAndAcrossRequests() {
        List<KeyEvent> keys = captureKeys();
        String down = "{\"type\":\"keyDown\",\"value\":\"a\"}";
        String up = down.replace("Down", "Up");
        String tap = finger("p", move(10), DOWN, UP);
        assertTrue(perform(keySource("k", down, down, up), tap));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10"), events);
        assertTrue(perform(tap, keySource("k", down, PAUSE, down)));
        assertTrue(perform(keySource("k", down)));
        assertTrue(touches.release());
        assertTrue(touches.release());
        assertEquals(7, keys.size());
        int[] repeats = {0, 1, 0, 0, 1, 2, 0};
        for (int i = 0; i < repeats.length; i++) {
            KeyEvent key = keys.get(i);
            assertEquals(i == 2 || i == 6 ? KeyEvent.ACTION_UP : KeyEvent.ACTION_DOWN, key.getAction());
            assertEquals(repeats[i], key.getRepeatCount());
            assertEquals(keys.get(i < 3 ? 0 : 3).getDownTime(), key.getDownTime());
        }
    }

    @Test
    public void failedTapDoesNotReleaseAnEarlierKey() {
        List<KeyEvent> keys = captureKeys();
        String down = "{\"type\":\"keyDown\",\"value\":\"a\"}";
        assertTrue(perform(keySource("k", down)));
        rejectedAction = MotionEvent.ACTION_DOWN;
        assertFalse(perform(finger("p", move(10), DOWN, UP)));
        assertTrue(perform(keySource("k", down, down.replace("Down", "Up"))));
        assertEquals(3, keys.size());
        assertEquals(1, keys.get(1).getRepeatCount());
        assertEquals(keys.get(0).getDownTime(), keys.get(2).getDownTime());
    }

    @Test
    public void keyUpFromAnotherSourceLeavesTheKeyHeldUntilReleaseActions() {
        List<KeyEvent> keys = captureKeys();
        assertTrue(perform(keySource("key1", "{\"type\":\"keyDown\",\"value\":\"a\"}")));
        assertTrue(perform(keySource("key2", "{\"type\":\"keyUp\",\"value\":\"a\"}")));
        assertEquals(1, keys.size());
        assertEquals(KeyEvent.ACTION_DOWN, keys.get(0).getAction());

        assertTrue(touches.release());
        assertEquals(2, keys.size());
        assertEquals(KeyEvent.ACTION_UP, keys.get(1).getAction());
        assertEquals(keys.get(0).getKeyCode(), keys.get(1).getKeyCode());
        assertEquals(keys.get(0).getDownTime(), keys.get(1).getDownTime());
    }

    @Test
    public void sameKeyOnAnotherSourceIsNotARepeat() {
        List<KeyEvent> keys = captureKeys();
        String down = "{\"type\":\"keyDown\",\"value\":\"a\"}";
        String up = down.replace("Down", "Up");
        assertTrue(perform(keySource("one", down)));
        assertTrue(perform(keySource("two", down, up)));
        assertTrue(perform(keySource("one", down, up)));
        assertEquals(5, keys.size());
        assertEquals(0, keys.get(1).getRepeatCount());
        assertEquals(1, keys.get(3).getRepeatCount());
        assertEquals(keys.get(0).getDownTime(), keys.get(4).getDownTime());
        assertEquals(keys.get(1).getDownTime(), keys.get(2).getDownTime());
    }

    private static String keySource(String id, String... actions) {
        return "{\"type\":\"key\",\"id\":\"" + id + "\",\"actions\":[" + String.join(",", actions) + "]}";
    }

    private List<KeyEvent> captureKeys() {
        List<KeyEvent> keys = new ArrayList<>();
        CustomUiDevice device = CustomUiDevice.getInstance();
        doAnswer(call -> {
            keys.add(call.getArgument(0));
            SystemClock.sleep(5);
            return !rejectKeys;
        }).when(device).injectInputEvent(any(KeyEvent.class));
        return keys;
    }

    @Test
    public void failedReleaseStillAttemptsEveryKeyInReverseOrderOnlyOnce() {
        List<KeyEvent> keys = captureKeys();
        String b = "{\"type\":\"keyDown\",\"value\":\"b\"}";
        assertTrue(perform(keySource("k", A_DOWN, b, A_DOWN)));

        rejectKeys = true;
        assertFalse(touches.release());
        assertTrue(touches.release());
        // The last DOWN was a repeat of A, so release A before B using its original downTime.
        assertEquals(5, keys.size());
        assertEquals(KeyEvent.ACTION_UP, keys.get(3).getAction());
        assertEquals(KeyEvent.KEYCODE_A, keys.get(3).getKeyCode());
        assertEquals(keys.get(0).getDownTime(), keys.get(3).getDownTime());
        assertEquals(KeyEvent.ACTION_UP, keys.get(4).getAction());
        assertEquals(KeyEvent.KEYCODE_B, keys.get(4).getKeyCode());
        assertEquals(keys.get(1).getDownTime(), keys.get(4).getDownTime());
    }

    @Test
    public void rejectedRepeatDoesNotAdvanceTheNextRepeatCount() {
        List<KeyEvent> keys = captureKeys();
        String down = "{\"type\":\"keyDown\",\"value\":\"a\"}";
        assertTrue(perform(keySource("k", down)));
        rejectKeys = true;
        assertFalse(perform(keySource("k", down)));
        rejectKeys = false;
        assertTrue(perform(keySource("k", down)));
        assertTrue(touches.release());
        assertEquals(4, keys.size());
        assertEquals(1, keys.get(1).getRepeatCount());
        assertEquals(1, keys.get(2).getRepeatCount());
        assertEquals(keys.get(0).getDownTime(), keys.get(2).getDownTime());
        assertEquals(KeyEvent.ACTION_UP, keys.get(3).getAction());
    }

    @Test
    public void keyTimesFollowActualPressAfterLagAndOverlappingKeys() {
        List<KeyEvent> keys = new ArrayList<>();
        CustomUiDevice device = CustomUiDevice.getInstance();
        doAnswer(call -> {
            keys.add(call.getArgument(0));
            // Advance the Robolectric clock without waiting on the host.
            SystemClock.sleep(100);
            return true;
        }).when(device).injectInputEvent(any(KeyEvent.class));

        String enter = "{\"type\":\"keyDown\",\"value\":\"\\uE007\"}";
        String tab = "{\"type\":\"keyDown\",\"value\":\"\\uE004\"}";
        String actions = String.join(",", enter, PAUSE, tab,
                enter.replace("Down", "Up"), tab.replace("Down", "Up"));
        assertTrue(perform("{\"type\":\"key\",\"id\":\"keys\",\"actions\":[" + actions + "]}"));
        assertEquals(4, keys.size());
        for (int i = 0; i < 2; i++) {
            KeyEvent down = keys.get(i);
            KeyEvent up = keys.get(i + 2);
            assertEquals(down.getKeyCode(), up.getKeyCode());
            assertEquals(down.getEventTime(), down.getDownTime());
            assertEquals(down.getDownTime(), up.getDownTime());
        }
    }

    private static String pen(String... actions) {
        return finger("stylus", actions).replace("touch", "pen");
    }

    @Test
    public void penDragContinuesAcrossCommandsAndOnlyItsOwnerCanLiftIt() {
        assertTrue(perform(pen(move(10))));
        assertTrue(perform(pen(DOWN)));
        assertTrue(perform(finger("other", UP).replace("touch", "pen")));
        ShadowSystemClock.advanceBy(Duration.ofMillis(50));
        assertTrue(perform(pen(DOWN, move(30))));
        assertTrue(perform(pen(UP, UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_MOVE 0@30", "ACTION_UP 0@30"), events);
        long downTime = motionDownTimes.get(0);
        assertEquals(Arrays.asList(downTime, downTime, downTime), motionDownTimes);
        assertEquals(Arrays.asList(0, 0, 0), buttonStates);
    }

    @Test
    public void penBarrelButtonStaysPressedAcrossCommandsUntilUp() {
        assertTrue(perform(pen(move(10), "{\"type\":\"pointerDown\",\"button\":2}")));
        assertTrue(perform(pen(move(30), "{\"type\":\"pointerUp\",\"button\":2}")));
        assertEquals(Arrays.asList(MotionEvent.BUTTON_STYLUS_PRIMARY,
                MotionEvent.BUTTON_STYLUS_PRIMARY, 0), buttonStates);
    }

    @Test
    public void mouseOnlyButtonsDoNotSetStylusBits() {
        for (int button : new int[]{1, 3, 4}) {
            assertTrue(perform(pen(move(10), "{\"type\":\"pointerDown\",\"button\":" + button + "}",
                    "{\"type\":\"pointerUp\",\"button\":" + button + "}")));
        }
        assertEquals(Arrays.asList(0, 0, 0, 0, 0, 0), buttonStates);
    }

    @Test
    public void rejectedKeyReleaseStillLiftsHeldPenOnce() {
        List<KeyEvent> keys = captureKeys();
        String down = "{\"type\":\"keyDown\",\"value\":\"a\"}";
        assertTrue(perform(pen(move(10), DOWN)));
        assertTrue(perform(keySource("k", down, down)));
        rejectKeys = true;
        assertFalse(touches.release());
        assertTrue(touches.release());
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10"), events);
        assertEquals(3, keys.size());
        assertEquals(KeyEvent.ACTION_UP, keys.get(2).getAction());
        assertEquals(keys.get(0).getDownTime(), keys.get(2).getDownTime());
    }

    @Test
    public void penReleaseLiftsOnceAtLastPositionAndClearsTheSource() {
        assertTrue(perform(pen(move(10), DOWN)));
        assertTrue(perform(pen(move(30))));
        assertTrue(touches.release());
        assertTrue(touches.release());
        assertThrows(ActionsParseException.class, () -> perform(pen(DOWN)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_MOVE 0@30", "ACTION_UP 0@30"), events);
    }

    @Test
    public void failedPenMoveCancelsThePressAndAllowsAnotherStroke() {
        assertTrue(perform(pen(move(10), DOWN)));
        rejectedAction = MotionEvent.ACTION_MOVE;
        assertFalse(perform(pen(move(20))));
        assertTrue(perform(pen(move(30), DOWN, UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_MOVE 0@20", "ACTION_CANCEL 0@10",
                "ACTION_DOWN 0@30", "ACTION_UP 0@30"), events);
        assertEquals(0, (int) buttonStates.get(2));
    }

    @Test
    public void stationaryTimedMovesKeepSamplingAfterAnExplicitDownPressure() {
        String down = "{\"type\":\"pointerDown\",\"button\":0,\"pressure\":0.5}";
        String samePressure = move(10, 100).replace("}", ",\"pressure\":0.5}");
        assertTrue(performWithClock(finger("a", move(10), down, samePressure, move(10, 100), UP)));
        assertEquals(12, pressures.size());
        for (int i = 0; i < pressures.size(); i++) {
            assertEquals(i < 6 ? 0.5f : 1f, pressures.get(i), 0f);
        }
    }

    @Test
    public void downPressureDoesNotCarryOverToTheNextStrokeWithoutAMove() {
        String position = move(10).replace("}", ",\"pressure\":0.25}");
        String down = "{\"type\":\"pointerDown\",\"button\":0,\"pressure\":0.5}";
        assertTrue(perform(pen(position, down, UP, DOWN, UP)));
        assertTrue(perform(mouse(position, down)));
        assertTrue(perform(mouse(UP, DOWN, UP)));
        assertTrue(perform(finger("a", position, down, UP, DOWN, UP)));
        assertEquals(Arrays.asList(0.5f, 0.5f, 0.25f, 0.25f,
                0.5f, 0.5f, 0.25f, 0.25f,
                0.5f, 0.5f, 0.25f, 0.25f), pressures);
    }

    @Test
    public void repeatedTouchDownAcrossRequestsKeepsTheOriginalPressure() {
        String position = move(10).replace("}", ",\"pressure\":0.25}");
        String down = DOWN.replace("}", ",\"pressure\":0.5}");
        for (String repeat : new String[]{DOWN, DOWN.replace("}", ",\"pressure\":0.75}")}) {
            assertTrue(perform(finger("a", position, down)));
            assertTrue(perform(finger("a", repeat, UP, DOWN, UP)));
        }
        assertEquals(Arrays.asList(0.5f, 0.5f, 0.25f, 0.25f, 0.5f, 0.5f, 0.25f, 0.25f), pressures);
    }

    @Test
    public void timedPenHoverUsesStylusSourceAndZeroPressureUntilContact() {
        String hover = move(40, 60).replace("}", ",\"pressure\":0.25}");
        String drag = move(70, 60).replace("}", ",\"pressure\":0.5}");
        assertTrue(perform(pen(move(10), hover)));
        assertEquals(Arrays.asList("ACTION_HOVER_ENTER 0@10", "ACTION_HOVER_MOVE 0@30",
                "ACTION_HOVER_EXIT 0@40"), events);
        assertEquals(Arrays.asList(InputDevice.SOURCE_STYLUS, InputDevice.SOURCE_STYLUS,
                InputDevice.SOURCE_STYLUS), motionSources);
        assertTrue(perform(pen(DOWN, drag, UP)));
        assertEquals(Arrays.asList(0f, 0f, 0f, 0.25f, 0.5f, 0.5f, 0.5f), pressures);
    }

    @Test
    public void mouseHoverDoesNotSendDefaultContactPressure() {
        assertTrue(perform(mouse(move(10), move(40, 60), DOWN, UP)));
        assertEquals(Arrays.asList(0f, 0f, 0f, 1f, 1f), pressures);
    }

    @Test
    public void explicitPressureOverridesTheMoveForEachButtonAction() {
        String position = "{\"type\":\"pointerMove\",\"duration\":0,\"x\":10,\"y\":20,\"pressure\":0.25}";
        String down = "{\"type\":\"pointerDown\",\"button\":0,\"pressure\":0.5}";
        String up = "{\"type\":\"pointerUp\",\"button\":0,\"pressure\":0}";
        assertTrue(perform(finger("a", position, down, up)));
        assertTrue(perform(pen(position, down, up)));
        assertTrue(perform(mouse(position, down, up)));
        assertEquals(Arrays.asList(0.5f, 0f, 0.5f, 0f, 0.5f, 0f), pressures);
    }

    @Test
    public void invalidPressureDoesNotDispatchOrChangeAPreviousPosition() {
        assertTrue(perform(pen(move(10))));
        assertThrows(ActionsParseException.class, () -> perform(pen(
                "{\"type\":\"pointerDown\",\"button\":0,\"pressure\":1.1}")));
        assertTrue(perform(pen(DOWN, UP)));
        assertEquals(Arrays.asList(1f, 1f), pressures);
    }

    @Test
    public void penPressureUsesTheResolvedElementPositionWithoutChangingTheStoredMove() {
        ElementsCache cache = mockElementCache();
        AndroidElement element = mock(AndroidElement.class);
        when(cache.get("target")).thenReturn(element);
        when(element.getBounds()).thenReturn(new Rect(50, 10, 70, 30));
        String target = move(0).replace("}", ",\"origin\":\"target\",\"pressure\":0.25}");
        assertTrue(perform(pen(target, "{\"type\":\"pointerDown\",\"button\":0,\"pressure\":0.5}",
                "{\"type\":\"pointerUp\",\"button\":0,\"pressure\":0}")));
        assertTrue(perform(pen(DOWN, UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@60", "ACTION_UP 0@60",
                "ACTION_DOWN 0@60", "ACTION_UP 0@60"), events);
        assertEquals(Arrays.asList(0.5f, 0f, 0.25f, 0.25f), pressures);
    }

    @Test
    public void penCancelAfterAnUnrelatedReleaseClearsTheButtonAndPreventsAnUp() {
        assertTrue(perform(pen(move(10), "{\"type\":\"pointerDown\",\"button\":2}")));
        assertTrue(perform(pen(UP)));
        assertTrue(perform(pen("{\"type\":\"pointerCancel\"}")));
        assertTrue(touches.release());
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_CANCEL 0@10"), events);
        assertEquals(Arrays.asList(MotionEvent.BUTTON_STYLUS_PRIMARY, 0), buttonStates);
    }

    @Test
    public void rejectedPointerUpUsesExplicitPressureButCancelsOnlyTheRemainingFinger() {
        String down = "{\"type\":\"pointerDown\",\"button\":0,\"pressure\":0.25}";
        assertTrue(perform(finger("a", move(10), DOWN), finger("b", move(20), down)));
        rejectedAction = MotionEvent.ACTION_POINTER_UP;
        events.clear();
        pressures.clear();
        assertFalse(perform(finger("a", "{\"type\":\"pointerUp\",\"button\":0,\"pressure\":0}")));
        assertEquals(Arrays.asList("ACTION_POINTER_UP(0) 0@10 1@20", "ACTION_CANCEL 1@20"), events);
        assertEquals(Arrays.asList(0f, 0.25f), pressures);
        assertFalse(touches.hasPressedPointers());
    }

    @Test
    public void rejectedLiftDoesNotLeakUpPressureIntoCancel() {
        assertTrue(perform(finger("a", move(10), DOWN)));
        rejectedAction = MotionEvent.ACTION_UP;
        assertFalse(perform(finger("a", "{\"type\":\"pointerUp\",\"button\":0,\"pressure\":0}")));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10", "ACTION_CANCEL 0@10"), events);
        assertEquals(Arrays.asList(1f, 0f, 1f), pressures);
    }

    @Test
    public void stylusUsesActualDownTimeForEachStrokeAfterInjectionLag() {
        List<Long> downTimes = new ArrayList<>();
        CustomUiDevice device = CustomUiDevice.getInstance();
        doAnswer(call -> {
            MotionEvent event = call.getArgument(0);
            if (event.getActionMasked() == MotionEvent.ACTION_DOWN) {
                assertEquals(event.getEventTime(), event.getDownTime());
                downTimes.add(event.getDownTime());
            } else {
                assertEquals((long) downTimes.get(downTimes.size() - 1), event.getDownTime());
            }
            if (event.getActionMasked() == MotionEvent.ACTION_UP) {
                SystemClock.sleep(600);
            }
            return true;
        }).when(device).injectInputEvent(any(MotionEvent.class));
        assertTrue(perform(finger("pen", move(10), DOWN, UP, PAUSE, move(20), DOWN, UP)
                .replace("touch", "pen")));
        assertEquals(2, downTimes.size());
        assertTrue(downTimes.get(1) >= downTimes.get(0) + 600);
    }

    @Test
    public void stylusCancelKeepsTheFollowingPressAlignedWithEnter() {
        String keys = "{\"type\":\"key\",\"id\":\"keys\",\"actions\":["
                + PAUSE + "," + PAUSE + "," + PAUSE + ","
                + "{\"type\":\"keyDown\",\"value\":\"\\uE007\"},"
                + "{\"type\":\"keyUp\",\"value\":\"\\uE007\"}]}";
        assertTrue(perform(keys, finger("pen", move(10), DOWN, "{\"type\":\"pointerCancel\"}",
                move(30), DOWN, UP).replace("touch", "pen")));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_CANCEL 0@10", "keyDown", "keyUp",
                "ACTION_DOWN 0@30", "ACTION_UP 0@30"), events);
    }

    @Test
    public void pauseAlongsideAMoveDoesNotRestartTheClock() {
        String json = "[" + finger("a", PAUSE, PAUSE) + "," + finger("b", move(10, 60)) + "]";
        List<W3CItemModel> models = new Gson().fromJson(json, new TypeToken<List<W3CItemModel>>() { }.getType());
        ActionTokens tokens = new ActionsTokenizer(touches).tokenize(new ActionsPreprocessor().preprocess(models));
        assertFalse(tokens.startsPauseAt(0));
        assertTrue(tokens.startsPauseAt(60));
    }

    @Test
    public void pauseAfterTimedMoveStartsWhenTheLastMoveReturns() {
        List<Long> times = new ArrayList<>();
        CustomUiDevice device = CustomUiDevice.getInstance();
        doAnswer(call -> {
            MotionEvent event = call.getArgument(0);
            if (event.getActionMasked() == MotionEvent.ACTION_MOVE && event.getX() == 50) {
                nowNs += 40_000_000L;
                times.add(nowNs);
            } else if (event.getActionMasked() == MotionEvent.ACTION_UP) {
                times.add(nowNs);
            }
            return true;
        }).when(device).injectInputEvent(any(MotionEvent.class));

        assertTrue(performWithClock(finger("a", move(10), DOWN, move(50, 60), PAUSE, UP)));
        assertEquals(2, times.size());
        assertEquals(20_000_000L, times.get(1) - times.get(0));
    }

    private static String taps(String id, int x, int count, int gap) {
        List<String> actions = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            if (i > 0) {
                actions.add("{\"type\":\"pause\",\"duration\":" + gap + "}");
            }
            actions.add(move(x));
            actions.add(DOWN);
            actions.add("{\"type\":\"pause\",\"duration\":70}");
            actions.add(UP);
        }
        return finger(id, actions.toArray(new String[0]));
    }

    private ActionTokens plan(String... fingers) {
        return new ActionsTokenizer(touches).tokenize(new ActionsPreprocessor().preprocess(parseSources(fingers)));
    }

    @Test
    public void synchronousInjectionDoesNotAccumulateAcrossTaps() {
        injectionDelayNs = 12_000_000L;
        assertTrue(performWithClock(taps("a", 10, 3, 55), taps("b", 20, 3, 55)));
        assertEquals(12, events.size());
        assertEquals(320_000_000L, nowNs);
    }

    @Test
    public void aStallKeepsTheGapBeforeTheNextTap() {
        injectionDelayNs = 100_000_000L;
        assertTrue(performWithClock(taps("a", 10, 2, 55), taps("b", 20, 2, 55)));
        // Each 100 ms press still gets 20 ms of overlap and a full 55 ms gap.
        assertEquals(295_000_000L, nowNs);
    }

    @Test
    public void slowPressStillLeavesTimeWithAllFingersDown() {
        // Two secondary fingers cost 42 ms each, 14 ms beyond the requested hold.
        injectionDelayNs = 42_000_000L;
        assertTrue(performWithClock(taps("a", 10, 2, 55), taps("b", 20, 2, 55), taps("c", 30, 2, 55)));
        assertEquals(104_000_000L, injectionStarts.get(3).longValue());
    }

    @Test
    public void minimumGapStartsAfterTheLastLiftReturns() {
        liftDelayNs = 1_000_000L;
        assertTrue(performWithClock(taps("a", 10, 2, 40), taps("b", 20, 2, 40)));
        assertEquals(111_000_000L, injectionStarts.get(4).longValue());
    }

    @Test
    public void reserveOnlyTheMissingPartOfTheGapForDispatch() {
        injectionDelayNs = 20_000_000L;
        liftDelayNs = 20_000_000L;
        assertTrue(performWithClock(taps("a", 10, 3, 55), taps("b", 20, 3, 55)));
        // Budget 25 ms for a 20 ms dispatch. Only 15 ms fits in the 55 ms gap.
        assertEquals(60_000_000L, injectionStarts.get(2).longValue());
        assertEquals(125_000_000L, injectionStarts.get(4).longValue());
        assertEquals(250_000_000L, injectionStarts.get(8).longValue());
        // The final lift has no following gap.
        assertEquals(320_000_000L, injectionStarts.get(10).longValue());
    }

    @Test
    public void unexpectedLiftCostStillGetsTheFullMinimumGap() {
        liftDelayNs = 45_000_000L;
        assertTrue(performWithClock(taps("a", 10, 3, 55)));
        assertEquals(70_000_000L, injectionStarts.get(1).longValue());
        assertEquals(155_000_000L, injectionStarts.get(2).longValue());
        // Even after a stall, do not advance a scheduled lift by more than 20 ms.
        assertEquals(205_000_000L, injectionStarts.get(3).longValue());
        assertEquals(290_000_000L, injectionStarts.get(4).longValue());
    }

    @Test
    public void recoverSmallDelaysAcrossSeveralTaps() {
        liftDelayNs = 22_000_000L;
        assertTrue(performWithClock(taps("a", 10, 6, 55)));
        // The first lift runs 7 ms over budget. Recover at most 2 ms per interval.
        assertEquals(132_000_000L, injectionStarts.get(2).longValue());
        assertEquals(255_000_000L, injectionStarts.get(4).longValue());
        assertEquals(378_000_000L, injectionStarts.get(6).longValue());
        assertEquals(501_000_000L, injectionStarts.get(8).longValue());
        assertEquals(625_000_000L, injectionStarts.get(10).longValue());
    }

    @Test
    public void anIsolatedSlowPressDoesNotShortenEveryHold() {
        injectionDelayNs = 20_000_000L;
        onWait = () -> injectionDelayNs = 0;
        assertTrue(performWithClock(taps("a", 10, 10, 55), taps("b", 20, 10, 55)));
        assertEquals(60_000_000L, injectionStarts.get(2).longValue());
        // After eight taps the estimate fits in the gap, even with headroom.
        assertEquals(1_070_000_000L, injectionStarts.get(8 * 4 + 2).longValue());
    }

    @Test
    public void aLongGapDoesNotShortenTheHold() {
        injectionDelayNs = 32_000_000L;
        assertTrue(performWithClock(taps("a", 10, 2, 90), taps("b", 20, 2, 90)));
        assertEquals(70_000_000L, injectionStarts.get(2).longValue());
        assertEquals(160_000_000L, injectionStarts.get(4).longValue());
    }

    @Test
    public void closingWhileWaitingCancelsThePress() {
        onWait = touches::close;
        assertFalse(performWithClock(taps("a", 10, 2, 55)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_CANCEL 0@10"), events);
        assertFalse(touches.hasPressedPointers());
    }

    @Test
    public void interruptionWhileWaitingCancelsWithoutSwallowingTheInterrupt() {
        onWait = Thread.currentThread()::interrupt;
        try {
            assertFalse(performWithClock(taps("a", 10, 2, 55)));
            assertTrue(Thread.currentThread().isInterrupted());
        } finally {
            Thread.interrupted();
        }
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_CANCEL 0@10"), events);
        assertFalse(touches.hasPressedPointers());
    }

    @Test
    public void aHeldPointerRequiresOrdinaryDispatch() {
        assertTrue(perform(finger("held", move(20), DOWN)));
        assertFalse(plan(taps("a", 10, 2, 55)).usesExactOffsets());
        assertTrue(perform(finger("held", UP)));
    }

    @Test
    public void exactOffsetsRequireOnlyPrimaryViewportTouchTaps() {
        String series = taps("a", 10, 2, 55);
        assertFalse(plan(series.replace("touch", "mouse")).usesExactOffsets());
        assertFalse(plan(series.replace("touch", "pen")).usesExactOffsets());
        assertFalse(plan(series.replace("\"button\":0", "\"button\":1")).usesExactOffsets());
        assertFalse(plan(series.replace("\"duration\":0,", "")).usesExactOffsets());
        assertFalse(plan(series, "{\"type\":\"key\",\"id\":\"k\",\"actions\":[" + PAUSE + "]}").usesExactOffsets());
        assertFalse(plan(series, "{\"type\":\"wheel\",\"id\":\"w\",\"actions\":[" + PAUSE + "]}").usesExactOffsets());
        String element = series.replace("\"x\":10", "\"origin\":{\"element-6066-11e4-a52e-4f735466cecf\":\"e\"},\"x\":10");
        // Check eligibility before tokenization needs a live element.
        assertFalse(RepeatedTaps.matches(parseSources(element), touches));
    }

    @Test
    public void repeatedTapsWithAStationaryContactUseOneTimeline() {
        String wait = "{\"type\":\"pause\"}";
        String hold = "{\"type\":\"pause\",\"duration\":60}";
        String gap = "{\"type\":\"pause\",\"duration\":40}";
        String anchor = finger("held", move(10), DOWN, wait, wait, wait, wait, wait, wait,
                wait, wait, wait, wait, wait, UP);
        String tap = finger("tap", wait, wait, hold, move(20), DOWN, hold, UP, gap,
                move(30), DOWN, hold, UP, gap, wait);
        assertTrue(plan(tap, anchor).usesExactOffsets());
        assertFalse(plan(tap).usesExactOffsets());
        assertFalse(RepeatedTaps.matches(parseSources(anchor.replaceFirst("pause", "pointerUp"), tap), touches));
        assertFalse(plan(anchor, tap.replace(move(30), move(30, 20))).usesExactOffsets());

        injectionDelayNs = 6_000_000L;
        assertTrue(performWithClock(anchor, tap));
        assertEquals(6, events.size());
        assertEquals(100_000_000L, injectionStarts.get(3) - injectionStarts.get(1));
        // The final pause precedes the stationary release, not another tap.
        assertEquals(60_000_000L, injectionStarts.get(4) - injectionStarts.get(3));
        assertTrue(events.get(3).contains("0@10"));
        assertFalse(touches.hasPressedPointers());

        // A 40 ms hold can absorb the 5 ms press. The gap starts after the lift returns.
        injectionStarts.clear();
        injectionDelayNs = 5_000_000L;
        pointerLiftDelayNs = 5_000_000L;
        assertTrue(performWithClock(anchor, tap.replace(hold, gap)));
        assertEquals(40_000_000L, injectionStarts.get(2) - injectionStarts.get(1));
        assertEquals(85_000_000L, injectionStarts.get(3) - injectionStarts.get(1));

        injectionStarts.clear();
        injectionDelayNs = 32_000_000L;
        assertTrue(performWithClock(anchor, tap.replace(hold, gap)));
        assertEquals(52_000_000L, injectionStarts.get(2) - injectionStarts.get(1));
    }

    @Test
    public void stationaryPausesCanOnlyMirrorActualTapPauses() {
        String wait = "{\"type\":\"pause\"}";
        String gap = "{\"type\":\"pause\",\"duration\":40}";
        String huge = ",\"duration\":1000000000000}";
        String tap = finger("tap", wait, wait, gap, move(20), DOWN.replace("}", huge),
                gap, UP.replace("}", huge), gap, move(30), DOWN, gap, UP, gap, wait);
        String anchor = finger("held", move(10), DOWN, gap, wait, wait, gap, wait, gap,
                wait, wait, wait, wait, wait, UP);
        assertTrue(RepeatedTaps.matches(parseSources(anchor, tap), touches));
        for (int tick : new int[]{4, 6}) {
            List<W3CItemModel> sources = parseSources(anchor, tap);
            sources.get(0).actions.get(tick).duration = 1_000_000_000_000L;
            assertFalse(RepeatedTaps.matches(sources, touches));
        }
    }

    @Test
    public void repeatedTapsInheritModifiersHeldAcrossRequests() {
        assertTrue(perform(keySource("keyboard", SHIFT_DOWN)));
        assertTrue(perform(taps("p", 10, 2, 55)));
        assertTrue(touches.release());
        assertTrue(perform(taps("p", 10, 2, 55)));
        assertEquals(Arrays.asList(LEFT_SHIFT, LEFT_SHIFT, LEFT_SHIFT, LEFT_SHIFT,
                0, 0, 0, 0), motionModifiers);
    }

    @Test
    public void movePlansDoNotGrowWithTheNumberOfSamplingIntervals() {
        for (String tool : new String[]{"touch", "mouse", "pen"}) {
            String drag = finger("p", move(10), DOWN, move(610, 61_000), UP).replace("touch", tool);
            ActionTokens shortPlan = plan(drag);
            ActionTokens longPlan = plan(drag.replace("61000", "610000"));
            assertEquals(shortPlan.size(), longPlan.size());
            assertEquals(610_000L, longPlan.dispatchEnd());
            assertEquals(1, longPlan.eventsAt(305_000).size());
            assertNull(longPlan.eventsAt(305_001));
        }
    }

    @Test
    public void longDragReachesItsTargetBeforeRelease() {
        String drag = finger("a", move(10), DOWN, move(610, 61_000), UP);
        assertTrue(performWithClock(drag));
        assertEquals("ACTION_DOWN 0@10", events.get(0));
        assertTrue(events.contains("ACTION_MOVE 0@310"));
        assertEquals("ACTION_MOVE 0@610", events.get(events.size() - 2));
        assertEquals("ACTION_UP 0@610", events.get(events.size() - 1));
        assertTrue(nowNs >= 61_000_000_000L);
    }

    @Test
    public void longHoverCanInheritItsDurationFromAnotherSource() {
        String hover = mouse(move(10), move(610).replace("\"duration\":0,", ""));
        String wait = "{\"type\":\"none\",\"id\":\"wait\",\"actions\":["
                + "{\"type\":\"pause\"},{\"type\":\"pause\",\"duration\":61000}]}";
        assertTrue(performWithClock(hover, wait));
        assertEquals("ACTION_HOVER_ENTER 0@10", events.get(0));
        assertTrue(events.contains("ACTION_HOVER_MOVE 0@310"));
        assertEquals("ACTION_HOVER_EXIT 0@610", events.get(events.size() - 1));
        assertTrue(nowNs >= 61_000_000_000L);
    }

    @Test
    public void unpressedMoveFailureLeavesTheOtherFingerHeld() {
        assertTrue(perform(finger("held", move(10), DOWN)));
        assertThrows(MoveTargetOutOfBoundsException.class, () ->
                perform(finger("other", move(20, 20), move(1100))));
        assertEquals(Collections.singletonList("ACTION_DOWN 0@10"), events);
        assertTrue(touches.release());
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10"), events);
    }

    @Test
    public void rejectsAnOutOfBoundsTapWithoutSuppressingThePreviousTap() {
        String series = taps("a", 1100, 2, 55).replaceFirst("1100", "10");
        ActionTokens tokens = plan(series);
        assertTrue(tokens.usesExactOffsets());

        assertThrows(MoveTargetOutOfBoundsException.class, new ActionsExecutor(tokens, touches)::execute);

        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10"), events);
    }

    @Test
    public void repeatedTapsKeepExactDeadlinesAcrossAllSources() {
        ActionTokens tokens = plan(taps("a", 10, 101, 55), taps("b", 20, 101, 55), taps("c", 30, 101, 55));
        assertTrue(tokens.usesExactOffsets());
        assertEquals(202, tokens.size());
        for (int i = 0; i < tokens.size(); i++) {
            assertEquals(i / 2 * 125L + i % 2 * 70L, tokens.timeDeltaAt(i));
            assertEquals(3, tokens.eventsAtIndex(i).size());
        }
    }

    @Test
    public void unrelatedTicksKeepTheNormalDispatcher() {
        assertFalse(plan(taps("a", 10, 1, 55)).usesExactOffsets());
        assertFalse(plan(taps("a", 10, 2, 55), taps("b", 20, 2, 60)).usesExactOffsets());
        assertFalse(plan(taps("a", 10, 2, 0)).usesExactOffsets());
        assertFalse(plan(taps("a", 10, 2, 39)).usesExactOffsets());
        assertTrue(plan(taps("a", 10, 2, 40)).usesExactOffsets());
        assertTrue(plan(taps("a", 10, 2, 250)).usesExactOffsets());
        assertFalse(plan(taps("a", 10, 2, 251)).usesExactOffsets());
        assertFalse(plan(taps("a", 10, 2, 55).replace(move(10), move(10, 20))).usesExactOffsets());
    }

    @Test
    public void failedTimedTapCancelsWithoutReplaying() {
        rejectedAction = MotionEvent.ACTION_DOWN;
        assertFalse(perform(taps("a", 10, 2, 55)));
        assertEquals(2, events.size());
        assertTrue(events.get(1).startsWith("ACTION_CANCEL"));
        assertFalse(touches.hasPressedPointers());
    }

    @Test
    public void pauseStartsAfterThePreviousReleaseReturns() {
        List<Long> times = new ArrayList<>();
        CustomUiDevice device = CustomUiDevice.getInstance();
        doAnswer(call -> {
            if (times.size() == 1) {
                nowNs += 40_000_000L;
                // The first wait after UP returns 1 ms before the requested deadline.
                earlyWakeNs = 1_000_000L;
            }
            times.add(nowNs);
            return true;
        }).when(device).injectInputEvent(any(MotionEvent.class));

        assertTrue(performWithClock(finger("a", move(10), DOWN, UP, PAUSE, DOWN, UP)));
        assertEquals(4, times.size());
        assertEquals(20_000_000L, times.get(2) - times.get(1));
    }

    @Test
    public void interruptedPauseDoesNotSendAnotherPress() {
        List<Integer> actions = new ArrayList<>();
        CustomUiDevice device = CustomUiDevice.getInstance();
        doAnswer(call -> {
            MotionEvent event = call.getArgument(0);
            actions.add(event.getActionMasked());
            if (event.getActionMasked() == MotionEvent.ACTION_UP) {
                Thread.currentThread().interrupt();
            }
            return true;
        }).when(device).injectInputEvent(any(MotionEvent.class));

        try {
            assertFalse(performWithClock(finger("a", move(10), DOWN, UP, PAUSE, DOWN, UP)));
            assertTrue(Thread.currentThread().isInterrupted());
            assertEquals(Arrays.asList(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP), actions);
        } finally {
            Thread.interrupted();
        }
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
    public void validatePressureBeforeInjectingAnyEvents() {
        for (String action : Arrays.asList(DOWN, move(30), UP)) {
            for (String pressure : Arrays.asList("-0.01", "1.01", "1e400")) {
                String invalid = action.replace("}", ",\"pressure\":" + pressure + "}");
                assertThrows(ActionsParseException.class, () -> perform(finger("a", move(10), DOWN, invalid)));
                assertTrue(events.isEmpty());
            }
        }
        assertTrue(perform(finger("a", move(10), DOWN,
                move(20).replace("}", ",\"pressure\":0}"), move(30).replace("}", ",\"pressure\":1}"), UP)));
        assertEquals(Arrays.asList(1f, 0f, 1f, 1f), pressures);
    }

    @Test
    public void interpolatedMovesAndReleaseKeepTouchProperties() {
        String drag = "{\"type\":\"pointerMove\",\"duration\":120,\"x\":60,\"y\":20,"
                + "\"pressure\":0.7,\"size\":0.4}";
        assertTrue(perform(finger("a", move(10), DOWN, PAUSE, drag)));
        assertTrue(touches.release());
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
    public void unpressedPointerDoesNotSplitSimultaneousFingerMoves() {
        assertTrue(perform(finger("a", move(10), DOWN), finger("c", move(30), DOWN)));
        events.clear();

        assertTrue(perform(finger("a", move(12)), finger("b", move(50)), finger("c", move(32))));

        assertEquals(Collections.singletonList("ACTION_MOVE 0@12 1@32"), events);
    }

    @Test
    public void secondPointerBoundsFailureDispatchesTheFirstMoveBeforeCancel() {
        assertTrue(perform(finger("a", move(10), DOWN), finger("b", move(20), DOWN)));
        events.clear();

        assertThrows(MoveTargetOutOfBoundsException.class, () -> perform(
                finger("a", move(12)), finger("b", move(-1)), keySource("later", A_DOWN)));

        assertEquals(Arrays.asList("ACTION_MOVE 0@12 1@20", "ACTION_CANCEL 0@12 1@20"), events);
        assertFalse(touches.hasPressedPointers());
    }

    @Test
    public void failedMoveDoesNotChangeTheLastAcceptedPressure() {
        assertTrue(perform(finger("a", move(10), DOWN)));
        rejectedAction = MotionEvent.ACTION_MOVE;
        assertFalse(perform(finger("a", "{\"type\":\"pointerMove\",\"duration\":120,"
                + "\"x\":60,\"y\":20,\"pressure\":0.7}")));
        assertEquals(Arrays.asList(1f, 0.7f, 1f), pressures);
        assertEquals("ACTION_CANCEL 0@10", events.get(2));
    }

    @Test
    public void liftFirstFingerWhileAnotherPauses() {
        assertTrue(perform(finger("a", move(10), DOWN, PAUSE, UP),
                finger("b", move(20), DOWN, PAUSE, PAUSE, UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_POINTER_DOWN(1) 0@10 1@20",
                "ACTION_POINTER_UP(0) 0@10 1@20", "ACTION_UP 1@20"), events);
    }

    @Test
    public void useCurrentIndexAfterFirstFingerLifts() {
        assertTrue(perform(finger("a", move(10), DOWN), finger("b", move(20), DOWN),
                finger("c", move(30), DOWN)));
        events.clear();
        assertTrue(perform(finger("a", UP)));
        assertTrue(perform(finger("c", UP)));
        assertTrue(perform(finger("b", move(40))));
        assertTrue(perform(finger("b", UP)));
        assertEquals(Arrays.asList("ACTION_POINTER_UP(0) 0@10 1@20 2@30",
                "ACTION_POINTER_UP(1) 1@20 2@30", "ACTION_MOVE 1@40", "ACTION_UP 1@40"), events);
    }

    @Test
    public void relativeMoveAndUpCanShareATimestampInALaterRequest() {
        assertTrue(perform(finger("a", move(10), DOWN)));
        assertTrue(perform(finger("a",
                "{\"type\":\"pointerMove\",\"duration\":0,\"origin\":\"pointer\",\"x\":5,\"y\":0}", UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_MOVE 0@15", "ACTION_UP 0@15"), events);
    }

    @Test
    public void cancelResetsEveryFinger() {
        assertTrue(perform(finger("a", move(10), DOWN), finger("b", move(20), DOWN)));
        events.clear();
        assertTrue(perform(finger("a", "{\"type\":\"pointerCancel\"}")));
        assertTrue(perform(finger("b", move(30), DOWN, PAUSE, UP)));
        assertEquals(Arrays.asList("ACTION_CANCEL 0@10 1@20", "ACTION_DOWN 0@30", "ACTION_UP 0@30"), events);
    }

    @Test
    public void releaseRemainingTouchesInReverseOrderOnlyOnce() {
        assertTrue(perform(finger("a", move(10), DOWN), finger("b", move(20), DOWN)));
        events.clear();
        assertTrue(touches.release());
        assertTrue(touches.release());
        assertEquals(Arrays.asList("ACTION_POINTER_UP(1) 0@10 1@20", "ACTION_UP 0@10"), events);
    }

    @Test
    public void rejectedUpCancelsWithoutRetrying() {
        assertTrue(perform(finger("a", move(10), DOWN)));
        rejectedAction = MotionEvent.ACTION_UP;
        assertFalse(perform(finger("a", UP)));
        rejectedAction = -1;
        assertTrue(touches.release());
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10", "ACTION_CANCEL 0@10"), events);
    }

    @Test
    public void releaseAfterWindowLossCancelsOnlyTheRemainingFinger() {
        removeWindowAfter(finger("a", move(10), DOWN), finger("b", move(20), DOWN));
        rejectedAction = MotionEvent.ACTION_POINTER_UP;
        events.clear();
        assertTrue(touches.release());
        assertTrue(touches.release());
        assertEquals(Arrays.asList("ACTION_POINTER_UP(1) 0@10 1@20", "ACTION_CANCEL 0@10"), events);
        assertFalse(touches.hasPressedPointers());
    }

    @Test
    public void rejectedPointerUpPreservesOtherIdsAndStillFailsInALiveWindow() {
        assertTrue(perform(finger("a", move(10), DOWN), finger("b", move(20), DOWN),
                finger("c", move(30), DOWN)));
        events.clear();
        rejectedAction = MotionEvent.ACTION_POINTER_UP;
        assertFalse(perform(finger("b", UP)));
        assertEquals(Arrays.asList("ACTION_POINTER_UP(1) 0@10 1@20 2@30", "ACTION_CANCEL 0@10 2@30"), events);
        assertFalse(touches.hasPressedPointers());
    }

    @Test
    public void rejectedCancelFallsBackToTheOriginalFingers() {
        assertTrue(perform(finger("a", move(10), DOWN), finger("b", move(20), DOWN)));
        rejectedAction = MotionEvent.ACTION_POINTER_UP;
        List<Integer> cancelled = new ArrayList<>();
        CustomUiDevice device = CustomUiDevice.getInstance();
        doAnswer(call -> {
            MotionEvent event = call.getArgument(0);
            assertEquals(MotionEvent.ACTION_CANCEL, event.getActionMasked());
            cancelled.add(event.getPointerCount());
            return event.getPointerCount() == 2;
        }).when(device).injectInputEventAsync(any(MotionEvent.class));
        assertFalse(touches.release());
        assertTrue(touches.release());
        assertEquals(Arrays.asList(1, 2), cancelled);
    }

    @Test
    public void rejectedSecondFingerCancelsTheFirst() {
        rejectedAction = MotionEvent.ACTION_POINTER_DOWN;
        assertFalse(perform(finger("a", move(10), DOWN), finger("b", move(20), DOWN)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_POINTER_DOWN(1) 0@10 1@20", "ACTION_CANCEL 0@10"), events);
    }

    @Test
    public void invalidInputLeavesPressedFingerAlone() {
        assertTrue(perform(finger("a", move(10), DOWN)));
        assertThrows(ActionsParseException.class, () -> perform(finger("a", PAUSE.replace("20", "-1"))));
        assertThrows(ActionsParseException.class, () -> perform(finger("a", UP.replace("0", "-1"))));
        assertTrue(perform(finger("a", move(12), UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_MOVE 0@12", "ACTION_UP 0@12"), events);
    }

    @Test
    public void failedReleaseClearsContactsEvenWhenCancelFails() {
        assertTrue(perform(finger("a", move(10), DOWN)));
        rejectedAction = MotionEvent.ACTION_UP;
        CustomUiDevice device = CustomUiDevice.getInstance();
        doThrow(new IllegalStateException()).when(device)
                .injectInputEventAsync(any(MotionEvent.class));
        assertFalse(touches.release());
        assertTrue(touches.release());
        rejectedAction = -1;
        assertTrue(perform(finger("b", move(30), DOWN, UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10", "ACTION_DOWN 0@30", "ACTION_UP 0@30"), events);
    }

    @Test
    public void unpressedSourceCannotLiftAnotherFingerAtTheSamePosition() {
        assertTrue(perform(finger("a", move(10), DOWN)));
        assertTrue(perform(finger("b", UP)));
        assertTrue(perform(finger("b", move(10), UP)));
        assertTrue(perform(finger("a", move(14), UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_MOVE 0@14", "ACTION_UP 0@14"), events);
    }

    @Test
    public void releaseStillLiftsOriginalFingerAfterUnmatchedUp() {
        assertTrue(perform(finger("a", move(10), DOWN)));
        assertTrue(perform(finger("b", move(10), UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10"), events);
        assertTrue(touches.release());
        assertTrue(touches.release());
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10"), events);
    }

    @Test
    public void lateTouchSamplesKeepTheEndpointAndContactProperties() {
        MotionEvent.PointerCoords from = new MotionEvent.PointerCoords();
        from.x = 100;
        from.y = 50;
        MotionEvent.PointerCoords to = new MotionEvent.PointerCoords();
        to.x = 0;
        to.y = 250;
        to.pressure = 0.6f;
        to.size = 0.4f;
        MotionInputEventParams target = new MotionInputEventParams(0, MotionEvent.ACTION_MOVE,
                to, 0, new MotionEvent.PointerProperties(), 3);
        TimedTouchMove move = new TimedTouchMove(20, 100, from, target);
        assertNull(move.sample(0, 0));
        MotionInputEventParams mid = move.sample(20, 50);
        assertNull(move.sample(40, 50));
        assertEquals(50f, mid.coordinates.x, 0f);
        assertEquals(150f, mid.coordinates.y, 0f);
        assertEquals(0.6f, mid.coordinates.pressure, 0f);
        assertEquals(0.4f, mid.coordinates.size, 0f);
        assertEquals(3, mid.tick);
        assertEquals(target, move.sample(80, 134));
        assertNull(move.sample(100, 134));
        assertEquals(100f, from.x, 0f);
        assertEquals(0f, to.x, 0f);
    }

    @Test
    public void aDelayedSampleFinishesOnlyTheShorterFinger() {
        MotionEvent.PointerCoords start = new MotionEvent.PointerCoords();
        MotionEvent.PointerCoords end = new MotionEvent.PointerCoords();
        end.x = 300;
        MotionInputEventParams target = new MotionInputEventParams(0, MotionEvent.ACTION_MOVE,
                end, 0, new MotionEvent.PointerProperties(), 2);
        TimedTouchMove fast = new TimedTouchMove(0, 140, start, target);
        TimedTouchMove slow = new TimedTouchMove(0, 300, start, target);
        assertEquals(target, fast.sample(80, 152));
        assertEquals(152f, slow.sample(80, 152).coordinates.x, 0.001f);
        assertNull(fast.sample(100, 187));
        assertEquals(187f, slow.sample(100, 187).coordinates.x, 0.001f);
        assertEquals(280f, slow.sample(160, 280).coordinates.x, 0.001f);
        assertEquals(target, slow.sample(180, 290));
        assertNull(slow.sample(300, 320));
    }

    @Test
    public void endpointToleranceIsCappedForShortMoves() {
        MotionEvent.PointerCoords end = new MotionEvent.PointerCoords();
        end.x = 100;
        MotionInputEventParams target = new MotionInputEventParams(0, MotionEvent.ACTION_MOVE,
                end, 0, new MotionEvent.PointerProperties(), 1);
        TimedTouchMove move = new TimedTouchMove(0, 100, new MotionEvent.PointerCoords(), target);
        assertEquals(90f, move.sample(60, 90).coordinates.x, 0.001f);
        assertEquals(target, move.sample(80, 96));
        assertNull(move.sample(100, 110));
    }

    @Test
    public void aHoldKeepsSamplingTheSamePositionUntilTheEnd() {
        MotionEvent.PointerCoords point = new MotionEvent.PointerCoords();
        MotionInputEventParams target = new MotionInputEventParams(0, MotionEvent.ACTION_MOVE,
                point, 0, new MotionEvent.PointerProperties(), 1);
        TimedTouchMove move = new TimedTouchMove(0, 300, point, target);
        assertNull(move.sample(0, 0));
        assertEquals(0f, move.sample(20, 20).coordinates.x, 0f);
        assertEquals(0f, move.sample(140, 158).coordinates.x, 0f);
        assertNull(move.sample(160, 158));
        assertEquals(target, move.sample(300, 305));
        assertNull(move.sample(320, 325));
    }

    private boolean performWithClock(String... sources) {
        return new ActionsExecutor(plan(sources), touches) {
            @Override
            long nanoTime() {
                return nowNs;
            }

            @Override
            void sleepTillNextEvent(long deadlineNs) {
                deadlineNs -= earlyWakeNs;
                earlyWakeNs = 0;
                nowNs = Math.max(nowNs, deadlineNs);
                if (onWait != null) {
                    onWait.run();
                }
            }
        }.execute();
    }

    @Test
    public void slowKeyDownInTheSameTickDoesNotConsumeTheMove() {
        injectionDelayNs = 150_000_000L;
        String keys = "{\"type\":\"key\",\"id\":\"keys\",\"actions\":[" + PAUSE + "," + PAUSE
                + ",{\"type\":\"keyDown\",\"value\":\"\\uE007\"},{\"type\":\"keyUp\",\"value\":\"\\uE007\"}]}";
        assertTrue(performWithClock(keys, finger("a", move(10), DOWN, move(110, 100), UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "keyDown", "ACTION_MOVE 0@30", "ACTION_MOVE 0@50",
                "ACTION_MOVE 0@70", "ACTION_MOVE 0@90", "ACTION_MOVE 0@110", "keyUp", "ACTION_UP 0@110"), events);
    }

    @Test
    public void slowSecondFingerDownDoesNotSkipTheFirstFingersPath() {
        injectionDelayNs = 150_000_000L;
        assertTrue(performWithClock(finger("a", move(10), DOWN, move(110, 100), UP),
                finger("b", move(200), PAUSE, DOWN, UP)));
        assertEquals("ACTION_MOVE 0@30 1@200", events.get(2));
        assertEquals("ACTION_MOVE 0@110 1@200", events.get(6));
    }

    @Test
    public void stationaryTimedMovesKeepSamplingWithTheRequestedPressureAndSize() {
        String pressure = move(10, 100).replace("}", ",\"pressure\":0.5}");
        String size = pressure.replace("}", ",\"size\":0.25}");
        assertTrue(performWithClock(finger("a", move(10), DOWN, pressure, size, size, UP)));
        assertEquals(17, events.size());
        assertEquals("ACTION_DOWN 0@10", events.get(0));
        assertEquals("ACTION_UP 0@10", events.get(16));
        for (int i = 1; i <= 15; i++) {
            assertEquals("ACTION_MOVE 0@10", events.get(i));
            assertEquals(0.5f, pressures.get(i), 0f);
            assertEquals(i <= 5 ? 1f : 0.25f, sizes.get(i), 0f);
        }
    }

    @Test
    public void consecutiveTimedMovesReachEachCornerBeforeRelease() {
        assertTrue(perform(finger("a", move(10), DOWN, move(90, 83), move(20, 60), UP)));
        assertEquals("ACTION_DOWN 0@10", events.get(0));
        assertTrue(events.contains("ACTION_MOVE 0@90"));
        assertEquals("ACTION_MOVE 0@20", events.get(events.size() - 2));
        assertEquals("ACTION_UP 0@20", events.get(events.size() - 1));
    }

    @Test
    public void timedDragCanStartAtAPositionSetByAnEarlierRequest() {
        assertTrue(perform(finger("a", move(10))));
        assertTrue(perform(finger("a", DOWN, move(50, 40), UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_MOVE 0@50", "ACTION_UP 0@50"), events);
    }

    @Test
    public void cancelFromAnUnpressedSourceLeavesOtherFingersAlone() {
        assertTrue(perform(finger("a", move(10), DOWN)));
        assertTrue(perform(finger("b", "{\"type\":\"pointerCancel\"}")));
        assertTrue(perform(finger("a", UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10"), events);
    }

    @Test
    public void moveOnlySetsPositionForLaterTapsUntilRelease() {
        assertTrue(perform(finger("a", move(10))));
        assertTrue(events.isEmpty());
        assertTrue(perform(finger("a", DOWN, UP, DOWN, UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10", "ACTION_DOWN 0@10", "ACTION_UP 0@10"), events);
        assertTrue(touches.release());
        assertThrows(ActionsParseException.class, () -> perform(finger("a", DOWN)));
    }

    @Test
    public void newWindowReceivesFirstTapAfterOldWindowDisappears() {
        AccessibilityWindowInfo oldWindow = mock(AccessibilityWindowInfo.class);
        when(oldWindow.isActive()).thenReturn(true);
        when(oldWindow.getId()).thenReturn(7);
        AccessibilityWindowInfo newWindow = mock(AccessibilityWindowInfo.class);
        when(newWindow.getId()).thenReturn(8);
        List<AccessibilityWindowInfo> windows = new ArrayList<>();
        windows.add(oldWindow);
        staticMocks.mock(AXWindowHelpers.class).when(AXWindowHelpers::getWindows).thenReturn(windows);
        assertTrue(perform(finger("a", move(10), DOWN)));
        windows.set(0, newWindow);
        assertTrue(perform(finger("a", move(30), DOWN, UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_CANCEL 0@10",
                "ACTION_DOWN 0@30", "ACTION_UP 0@30"), events);
    }

    @Test
    public void interruptedPointersKeepTheirLastPositionsUntilRelease() {
        assertTrue(perform(finger("a", move(10), DOWN), finger("b", move(30))));
        touches.markInterrupted();
        assertTrue(perform(finger("a", DOWN, UP)));
        assertTrue(perform(finger("b",
                "{\"type\":\"pointerMove\",\"duration\":0,\"origin\":\"pointer\",\"x\":5,\"y\":0}", DOWN, UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_CANCEL 0@10",
                "ACTION_DOWN 0@10", "ACTION_UP 0@10", "ACTION_DOWN 0@35", "ACTION_UP 0@35"), events);
        assertTrue(touches.release());
        assertThrows(ActionsParseException.class, () -> perform(finger("a", DOWN)));
    }

    private void removeWindowWithHeldFinger() {
        removeWindowAfter(finger("a", move(10), DOWN));
    }

    private void removeWindowAfter(String... sources) {
        AccessibilityWindowInfo window = mock(AccessibilityWindowInfo.class);
        when(window.isActive()).thenReturn(true);
        when(window.getId()).thenReturn(7);
        staticMocks.mock(AXWindowHelpers.class).when(AXWindowHelpers::getWindows)
                .thenReturn(Arrays.asList(window));
        assertTrue(perform(sources));
        when(window.getId()).thenReturn(8);
    }

    @Test
    public void rejectedMoveBeforeUpEndsTouchWhenWindowIsGone() {
        removeWindowWithHeldFinger();
        rejectedAction = MotionEvent.ACTION_MOVE;
        assertTrue(perform(finger("a", move(12), UP)));
        assertFalse(touches.hasPressedPointers());
        assertTrue(perform(finger("a", DOWN, UP)));
        assertEquals("ACTION_UP 0@12", events.get(events.size() - 1));
    }

    @Test
    public void paddingInAKeySourceDoesNotPreventRedundantRelease() {
        removeWindowWithHeldFinger();
        rejectedAction = MotionEvent.ACTION_UP;
        String padding = "{\"type\":\"key\",\"id\":\"keyboard\",\"actions\":[" + PAUSE + "]}";
        assertTrue(perform(finger("a", UP), padding));
        assertFalse(touches.hasPressedPointers());
    }

    @Test
    public void aSecondFingerCanJoinWhileADialogHidesTheFirst() {
        removeWindowWithHeldFinger();
        assertTrue(perform(finger("b", move(30), DOWN)));
        assertEquals("ACTION_POINTER_DOWN(1) 0@10 1@30", events.get(1));
    }

    @Test
    public void failedSessionReplacementLeavesTheOldInputStateUsable() {
        AppiumUIA2Driver driver = AppiumUIA2Driver.getInstance();
        String id = driver.initializeSession(Collections.emptyMap());
        TouchState original = driver.getSessionOrThrow().getTouchState();
        assertThrows(InvalidArgumentException.class, () ->
                driver.initializeSession(Collections.singletonMap("waitForIdleTimeout", "invalid")));
        assertEquals(id, driver.getSessionOrThrow().getSessionId());
        assertFalse(original.isClosed());
        driver.initializeSession(Collections.emptyMap());
        assertTrue(original.isClosed());
    }

    @Test
    public void closeDuringKeyUpDoesNotRemoveAnAlreadyClearedKey() {
        String down = "{\"type\":\"keyDown\",\"value\":\"\\uE007\"}";
        assertTrue(perform(keySource("k", down)));
        closeOnKey = true;
        assertFalse(perform(keySource("k", down.replace("Down", "Up"))));
        assertTrue(touches.release());
        assertEquals(Arrays.asList("keyDown", "keyUp", "asyncKeyUp"), events);
    }

    @Test
    public void closeStopsTheNextKeyTickAtTheSameTimestamp() {
        closeOnKey = true;
        String keys = "{\"type\":\"key\",\"id\":\"keys\",\"actions\":["
                + "{\"type\":\"keyDown\",\"value\":\"\\uE007\"},"
                + "{\"type\":\"keyUp\",\"value\":\"\\uE007\"}]}";
        assertFalse(perform(keys));
        assertEquals(Arrays.asList("keyDown", "asyncKeyUp"), events);
    }

    @Test
    public void aPressInTheOtherPaneSurvivesTheFocusChange() {
        AccessibilityWindowInfo focused = mock(AccessibilityWindowInfo.class);
        when(focused.isActive()).thenReturn(true);
        when(focused.getId()).thenReturn(7);
        AccessibilityWindowInfo target = mock(AccessibilityWindowInfo.class);
        when(target.getId()).thenReturn(8);
        when(target.getType()).thenReturn(AccessibilityWindowInfo.TYPE_APPLICATION);
        doAnswer(call -> {
            call.<Rect>getArgument(0).set(0, 0, 100, 100);
            return null;
        }).when(target).getBoundsInScreen(any(Rect.class));
        staticMocks.mock(AXWindowHelpers.class).when(AXWindowHelpers::getWindows)
                .thenReturn(Arrays.asList(focused, target)).thenReturn(Collections.singletonList(target));
        assertTrue(perform(finger("a", move(10), DOWN)));
        touches.onActivityChanged(8, android.os.SystemClock.uptimeMillis() + 1);
        assertTrue(perform(finger("a", UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10"), events);
    }

    @Test
    public void activityOverlayDoesNotInterruptAVisibleTarget() {
        AccessibilityWindowInfo target = mock(AccessibilityWindowInfo.class);
        when(target.isActive()).thenReturn(true);
        when(target.getId()).thenReturn(7);
        staticMocks.mock(AXWindowHelpers.class).when(AXWindowHelpers::getWindows)
                .thenReturn(Collections.singletonList(target));
        assertTrue(perform(finger("a", move(10), DOWN)));
        touches.onActivityChanged(8, android.os.SystemClock.uptimeMillis() + 1);
        assertTrue(perform(finger("a", UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10"), events);
    }

    @Test
    public void translucentActivityCanHideTheWindowThatStillOwnsThePress() {
        removeWindowWithHeldFinger();
        touches.onActivityChanged(8, android.os.SystemClock.uptimeMillis() + 1);
        assertTrue(perform(finger("a", UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10"), events);
    }

    private AccessibilityWindowInfo startTransitionWithOldWindowVisible(long time) {
        AccessibilityWindowInfo window = mock(AccessibilityWindowInfo.class);
        when(window.isActive()).thenReturn(true);
        when(window.getId()).thenReturn(7);
        staticMocks.mock(AXWindowHelpers.class).when(AXWindowHelpers::getWindows)
                .thenReturn(Collections.singletonList(window));
        assertTrue(perform(finger("a", move(10), DOWN)));
        touches.onActivityChanged(8, time);
        assertFalse(touches.hasActivityChanged());
        return window;
    }

    @Test
    public void delayedWindowLossDoesNotSwallowTheFirstTapAfterReturn() {
        long time = android.os.SystemClock.uptimeMillis() + 1000;
        AccessibilityWindowInfo window = startTransitionWithOldWindowVisible(time);
        touches.onWindowsChanged(null, time + 1);
        when(window.getId()).thenReturn(8);
        touches.onWindowsChanged(null, time + 2);
        when(window.getId()).thenReturn(7);
        touches.onActivityChanged(7, time + 3);
        assertTrue(perform(finger("a", DOWN, UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_CANCEL 0@10",
                "ACTION_DOWN 0@10", "ACTION_UP 0@10"), events);
    }

    @Test
    public void removalNotificationSurvivesAWindowListThatAlreadyShowsTheTargetAgain() {
        long time = android.os.SystemClock.uptimeMillis() + 1000;
        startTransitionWithOldWindowVisible(time);
        touches.onWindowsChanged(7, time + 1);
        touches.onActivityChanged(7, time + 2);
        assertTrue(touches.isInterrupted());
        assertTrue(perform(finger("a", DOWN, UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_CANCEL 0@10",
                "ACTION_DOWN 0@10", "ACTION_UP 0@10"), events);
    }

    @Test
    public void staleAndUnrelatedWindowEventsDoNotCancelAVisiblePane() {
        long time = android.os.SystemClock.uptimeMillis() + 1000;
        startTransitionWithOldWindowVisible(time);
        touches.onWindowsChanged(7, time - 1);
        touches.onWindowsChanged(9, time + 1);
        touches.onActivityChanged(7, time + 2);
        touches.onWindowsChanged(7, time + 3);
        assertFalse(touches.hasActivityChanged());
        assertTrue(perform(finger("a", move(20), UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_MOVE 0@20", "ACTION_UP 0@20"), events);
    }

    @Test
    public void delayedWindowLossStillAllowsTheFinalUpUnderATranslucentActivity() {
        long time = android.os.SystemClock.uptimeMillis() + 1000;
        AccessibilityWindowInfo window = startTransitionWithOldWindowVisible(time);
        when(window.getId()).thenReturn(8);
        touches.onWindowsChanged(null, time + 1);
        assertTrue(touches.hasActivityChanged());
        assertTrue(perform(finger("a", UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10"), events);
    }

    @Test
    public void switchingAwayAndBackResetsOnlyTheOldGesture() {
        AccessibilityWindowInfo window = mock(AccessibilityWindowInfo.class);
        when(window.isActive()).thenReturn(true);
        when(window.getId()).thenReturn(7);
        staticMocks.mock(AXWindowHelpers.class).when(AXWindowHelpers::getWindows)
                .thenReturn(Arrays.asList(window));
        assertTrue(perform(finger("a", move(10), DOWN)));
        when(window.getId()).thenReturn(8);
        touches.onActivityChanged(8, android.os.SystemClock.uptimeMillis() + 1);
        when(window.getId()).thenReturn(7);
        touches.onActivityChanged(7, android.os.SystemClock.uptimeMillis() + 2);
        assertTrue(perform(finger("a", DOWN)));
        touches.onActivityChanged(8, 0);
        assertTrue(perform(finger("a", UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_CANCEL 0@10",
                "ACTION_DOWN 0@10", "ACTION_UP 0@10"), events);
    }

    @Test
    public void failedKeyOnlyRequestKeepsTheHeldTouch() {
        assertTrue(perform(finger("a", move(10), DOWN)));
        rejectKeys = true;
        assertFalse(perform("{\"type\":\"key\",\"id\":\"keyboard\",\"actions\":["
                + "{\"type\":\"keyDown\",\"value\":\"\\uE007\"}]}"));
        assertTrue(perform(finger("a", UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "keyDown", "asyncKeyUp", "ACTION_UP 0@10"), events);
    }

    @Test
    public void closedSessionCannotStartAnotherGesture() {
        assertTrue(perform(finger("a", move(10), DOWN)));
        touches.close();
        assertFalse(perform(finger("a", move(10), DOWN)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_CANCEL 0@10"), events);
    }

    @Test
    public void rejectedDragStillFailsWhenWindowIsGone() {
        removeWindowWithHeldFinger();
        rejectedAction = MotionEvent.ACTION_MOVE;
        assertFalse(perform(finger("a", move(12))));
    }

    @Test
    public void rejectedDeleteAfterWindowLossIsIdempotent() {
        removeWindowWithHeldFinger();
        rejectedAction = MotionEvent.ACTION_UP;
        assertTrue(touches.release());
        assertTrue(touches.release());
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10", "ACTION_CANCEL 0@10"), events);
    }

    private ElementsCache mockElementCache() {
        staticMocks.mock(Device.class);
        AppiumUIA2Driver driver = mock(AppiumUIA2Driver.class);
        staticMocks.mock(AppiumUIA2Driver.class).when(AppiumUIA2Driver::getInstance).thenReturn(driver);
        Session session = mock(Session.class);
        ElementsCache cache = mock(ElementsCache.class);
        when(driver.getSessionOrThrow()).thenReturn(session);
        when(session.getElementsCache()).thenReturn(cache);
        return cache;
    }

    @Test
    public void unknownOriginPreventsEarlierTapsAndPreservesHeldContact() {
        ElementsCache cache = mockElementCache();
        doThrow(new ElementNotFoundException("missing")).when(cache).requireCached("missing");
        String missing = move(0).replace("}", ",\"origin\":\"missing\"}");
        assertThrows(ElementNotFoundException.class,
                () -> perform(finger("a", move(10), DOWN, UP, missing, DOWN, UP)));
        assertTrue(events.isEmpty());

        assertTrue(perform(finger("a", move(20), DOWN)));
        touches.markInterrupted();
        assertThrows(ElementNotFoundException.class, () -> perform(finger("a", missing, UP)));
        assertEquals(Collections.singletonList("ACTION_DOWN 0@20"), events);
        assertTrue(touches.isPressed("a"));
    }

    @Test
    public void droppedReleaseDoesNotCommitUnresolvedPositions() {
        ElementsCache cache = mockElementCache();
        AndroidElement element = mock(AndroidElement.class);
        when(cache.get("target")).thenReturn(element);
        when(element.getBounds()).thenReturn(new Rect(50, 10, 70, 30));
        removeWindowWithHeldFinger();
        rejectedAction = MotionEvent.ACTION_MOVE;
        String target = move(0).replace("}", ",\"origin\":\"target\"}");
        String relative = move(10).replace("}", ",\"origin\":\"pointer\"}");
        assertTrue(perform(finger("a", target, relative, UP)));
        assertFalse(touches.isPressed("a"));
        assertTrue(perform(finger("a", DOWN, UP)));
        assertEquals("ACTION_UP 0@60", events.get(events.size() - 1));
    }

    @Test
    public void resolveElementOnceAfterPreviousTapAndReuseForRelativeMove() {
        ElementsCache cache = mockElementCache();
        AndroidElement element = mock(AndroidElement.class);
        when(cache.get("target")).thenReturn(element);
        when(element.getBounds()).thenAnswer(call -> {
            assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10"), events);
            return new Rect(70, 10, 90, 30);
        });

        String target = move(5).replace("}", ",\"origin\":\"target\"}");
        String relative = move(10).replace("}", ",\"origin\":\"pointer\"}");
        assertTrue(perform(finger("a", move(10), DOWN, UP, target, DOWN, relative, UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10",
                "ACTION_DOWN 0@85", "ACTION_MOVE 0@95", "ACTION_UP 0@95"), events);
    }

    @Test
    public void interruptedTouchStartsFreshEvenWhenTheSameWindowReturns() {
        assertTrue(perform(finger("a", move(10), DOWN)));
        touches.markInterrupted();
        assertTrue(perform(finger("a", move(30), DOWN, UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_CANCEL 0@10",
                "ACTION_DOWN 0@30", "ACTION_UP 0@30"), events);
    }

    @Test
    public void releasingInterruptedTouchCannotClick() {
        assertTrue(perform(finger("a", move(10), DOWN)));
        touches.markInterrupted();
        assertTrue(touches.release());
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_CANCEL 0@10"), events);
    }

    @Test
    public void aDialogHidingTheOriginalWindowDoesNotCancelAnOngoingTouch() {
        AccessibilityWindowInfo activity = mock(AccessibilityWindowInfo.class);
        when(activity.isActive()).thenReturn(true);
        when(activity.getId()).thenReturn(7);
        List<AccessibilityWindowInfo> windows = new ArrayList<>();
        windows.add(activity);
        staticMocks.mock(AXWindowHelpers.class).when(AXWindowHelpers::getWindows).thenReturn(windows);
        assertTrue(perform(finger("a", move(10), DOWN)));
        windows.set(0, mock(AccessibilityWindowInfo.class));
        assertTrue(perform(finger("a", move(12), UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_MOVE 0@12", "ACTION_UP 0@12"), events);
    }

    @Test
    public void onlySkipSelectorWaitWhileAPointerIsHeld() {
        ElementsCache cache = mockElementCache();
        AndroidElement element = mock(AndroidElement.class);
        Configurator config = Configurator.getInstance();
        long original = config.getWaitForSelectorTimeout();
        List<Long> waits = new ArrayList<>();
        when(cache.get("target")).thenAnswer(call -> {
            waits.add(config.getWaitForSelectorTimeout());
            return element;
        });
        when(element.getBounds()).thenReturn(new Rect(50, 10, 70, 30));
        String target = move(0).replace("}", ",\"origin\":\"target\"}");
        try {
            config.setWaitForSelectorTimeout(1234);
            assertTrue(perform(finger("a", target, DOWN, target, UP, target)));
            assertEquals(Arrays.asList(1234L, 0L, 1234L), waits);
        } finally {
            config.setWaitForSelectorTimeout(original);
        }
    }

    @Test
    public void elementLookupRestoresTimeoutsAfterFailure() {
        Configurator config = Configurator.getInstance();
        long timeout = config.getWaitForIdleTimeout();
        long selectorTimeout = config.getWaitForSelectorTimeout();
        PointerPreparation lookup = new PointerPreparation(0, true);
        lookup.add(() -> {
            assertEquals(0L, config.getWaitForIdleTimeout());
            assertEquals(0L, config.getWaitForSelectorTimeout());
            throw new IllegalStateException("missing target");
        });
        assertThrows(IllegalStateException.class, () -> lookup.resolve(true));
        assertEquals(timeout, config.getWaitForIdleTimeout());
        assertEquals(selectorTimeout, config.getWaitForSelectorTimeout());
    }

    @Test
    public void onlyThePressedButtonCanReleaseATouch() {
        assertTrue(perform(finger("a", move(10), DOWN)));
        assertTrue(perform(finger("a", "{\"type\":\"pointerUp\",\"button\":1}", move(20))));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_MOVE 0@20"), events);
        assertTrue(perform(finger("a", UP)));
        assertEquals("ACTION_UP 0@20", events.get(2));
    }

    @Test
    public void forwardButtonCannotReleaseTheMiddleButton() {
        String middleDown = "{\"type\":\"pointerDown\",\"button\":1}";
        String forwardUp = "{\"type\":\"pointerUp\",\"button\":4}";
        String middleUp = "{\"type\":\"pointerUp\",\"button\":1}";
        assertTrue(perform(mouse(move(10), middleDown)));
        assertTrue(perform(mouse(forwardUp)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10"), events);
        assertTrue(perform(mouse(middleUp)));
        assertEquals("ACTION_UP 0@10", events.get(1));
    }

    @Test
    public void mouseButtonsUseAndroidMasksOnlyDuringPressAndDrag() {
        int[] masks = {MotionEvent.BUTTON_PRIMARY, MotionEvent.BUTTON_TERTIARY,
                MotionEvent.BUTTON_SECONDARY, MotionEvent.BUTTON_BACK, MotionEvent.BUTTON_FORWARD};
        for (int button = 0; button < masks.length; button++) {
            String down = "{\"type\":\"pointerDown\",\"button\":" + button + "}";
            String up = "{\"type\":\"pointerUp\",\"button\":" + button + "}";
            buttonStates.clear();
            assertTrue(perform(mouse(move(10), down, move(20), up)));
            assertEquals(Arrays.asList(masks[button], masks[button], 0), buttonStates);
        }
    }

    @Test
    public void pressingAHeldMouseButtonAgainIsANoOp() {
        assertTrue(perform(mouse(move(10), DOWN)));
        assertTrue(perform(mouse(DOWN, UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10"), events);
    }

    @Test
    public void mouseClicksInAdjacentTicksKeepBothReleases() {
        assertTrue(perform(mouse(move(10), DOWN, UP, DOWN, UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10",
                "ACTION_DOWN 0@10", "ACTION_UP 0@10"), events);
    }

    @Test
    public void mouseCancelUsesLastPositionAndClearsThePress() {
        assertTrue(perform(mouse(move(10), DOWN)));
        assertTrue(perform(mouse("{\"type\":\"pointerCancel\"}")));
        assertTrue(touches.release());
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_CANCEL 0@10"), events);
    }

    @Test
    public void anotherMouseCannotReleaseTheHeldMouse() {
        assertTrue(perform(mouse(move(10), DOWN)));
        assertTrue(perform(mouseSource("other", move(10), UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10"), events);
        assertTrue(perform(mouse(UP)));
        assertEquals("ACTION_UP 0@10", events.get(1));
    }

    @Test
    public void mouseDragIncludesInstantMove() {
        assertTrue(perform(mouse(move(10), DOWN, move(40), UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_MOVE 0@40", "ACTION_UP 0@40"), events);
    }

    @Test
    public void unmatchedUpDoesNotInterruptAnInstantDrag() {
        String otherUp = "{\"type\":\"pointerUp\",\"button\":1}";
        assertTrue(perform(finger("a", move(10), DOWN, otherUp, move(30), UP, UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_MOVE 0@30", "ACTION_UP 0@30"), events);
    }

    @Test
    public void mouseCanDragAfterAnUnmatchedRelease() {
        assertTrue(perform(mouse(move(10), DOWN)));
        assertTrue(perform(mouse("{\"type\":\"pointerUp\",\"button\":1}", move(30), UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_MOVE 0@30", "ACTION_UP 0@30"), events);
    }

    @Test
    public void mouseClickAfterWindowReplacementAcceptsSameAndDifferentSources() {
        AccessibilityWindowInfo window = mock(AccessibilityWindowInfo.class);
        when(window.isActive()).thenReturn(true);
        when(window.getId()).thenReturn(7);
        staticMocks.mock(AXWindowHelpers.class).when(AXWindowHelpers::getWindows)
                .thenReturn(Arrays.asList(window));

        for (String id : Arrays.asList("m", "other")) {
            events.clear();
            when(window.getId()).thenReturn(7);
            assertTrue(perform(mouse(move(10), DOWN)));
            when(window.getId()).thenReturn(8);
            assertTrue(perform(mouseSource(id, move(30), DOWN, UP)));
            assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_CANCEL 0@10",
                    "ACTION_DOWN 0@30", "ACTION_UP 0@30"), events);
        }
    }

    @Test
    public void interruptedMouseCanClickAtItsLastPositionOrMoveRelativeToIt() {
        assertTrue(perform(mouse(move(10), DOWN)));
        touches.markInterrupted();
        assertTrue(perform(mouse(DOWN, UP)));
        assertTrue(perform(mouse(move(20), DOWN)));
        touches.markInterrupted();
        assertTrue(perform(mouse(
                "{\"type\":\"pointerMove\",\"duration\":0,\"origin\":\"pointer\",\"x\":5,\"y\":0}", DOWN, UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_CANCEL 0@10",
                "ACTION_DOWN 0@10", "ACTION_UP 0@10", "ACTION_DOWN 0@20", "ACTION_CANCEL 0@20",
                "ACTION_DOWN 0@25", "ACTION_UP 0@25"), events);
    }

    @Test
    public void mouseReleaseOnlyIgnoresRejectionAfterWindowLoss() {
        AccessibilityWindowInfo window = mock(AccessibilityWindowInfo.class);
        when(window.isActive()).thenReturn(true);
        when(window.getId()).thenReturn(7);
        staticMocks.mock(AXWindowHelpers.class).when(AXWindowHelpers::getWindows)
                .thenReturn(Arrays.asList(window));
        rejectedAction = MotionEvent.ACTION_UP;
        assertTrue(perform(mouse(move(10), DOWN)));
        assertFalse(touches.release());
        assertTrue(perform(mouse(move(10), DOWN)));
        when(window.getId()).thenReturn(8);
        assertTrue(touches.release());
        assertFalse(touches.hasPressedPointers());
        assertThrows(ActionsParseException.class, () -> perform(mouse(DOWN)));
    }

    @Test
    public void competingMouseCannotCancelAnExistingDrag() {
        assertTrue(perform(mouse(move(10), DOWN)));
        assertTrue(perform(mouseSource("other", move(10), move(20, 60), UP)));
        assertThrows(ActionsParseException.class, () -> perform(mouseSource("other", move(10), DOWN)));
        assertTrue(perform(mouse(UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10"), events);
    }

    @Test
    public void suppressedHoverStillUpdatesTheOtherMousePosition() {
        assertTrue(perform(mouseSource("other", move(5))));
        assertTrue(perform(mouse(move(10), DOWN)));
        assertTrue(perform(mouseSource("other", move(30, 60))));
        assertTrue(perform(mouse(UP)));
        assertTrue(perform(mouseSource("other",
                "{\"type\":\"pointerMove\",\"duration\":0,\"origin\":\"pointer\",\"x\":5,\"y\":0}", DOWN, UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10",
                "ACTION_DOWN 0@35", "ACTION_UP 0@35"), events);
    }

    @Test
    public void releasingADraggedMouseLiftsItOnceAtItsLastPosition() {
        assertTrue(perform(mouse(move(10), DOWN)));
        assertTrue(perform(mouse(move(30))));
        assertTrue(touches.release());
        assertTrue(touches.release());
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_MOVE 0@30", "ACTION_UP 0@30"), events);
    }

    @Test
    public void pauseDoesNotAllowAnotherButtonOnAHeldFinger() {
        String down = DOWN.replace("}", ",\"pressure\":0.5}");
        assertTrue(perform(finger("a", move(10), down)));

        ActionsParseException error = assertThrows(ActionsParseException.class,
                () -> perform(finger("a", PAUSE, "{\"type\":\"pointerDown\",\"button\":1}")));
        assertTrue(error.getMessage().contains("button 1 while button 0 is already held by 'a'"));

        assertTrue(perform(finger("a", UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10"), events);
        assertEquals(Arrays.asList(0.5f, 0.5f), pressures);
    }

    @Test
    public void rejectingASecondMouseButtonPreservesTheFirstPress() {
        assertTrue(perform(mouse(move(10), DOWN)));
        ActionsParseException error = assertThrows(ActionsParseException.class,
                () -> perform(mouse("{\"type\":\"pointerDown\",\"button\":1}")));
        assertTrue(error.getMessage().contains("button 0 is already held"));
        assertTrue(perform(mouse(UP)));
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_UP 0@10"), events);
    }

    @Test
    public void tappingWithAnotherInputStreamKeepsTheFirstWindowInBothOrders() {
        AccessibilityWindowInfo first = mock(AccessibilityWindowInfo.class);
        AccessibilityWindowInfo second = mock(AccessibilityWindowInfo.class);
        when(first.getId()).thenReturn(7);
        when(second.getId()).thenReturn(8);
        List<AccessibilityWindowInfo> windows = new ArrayList<>();
        staticMocks.mock(AXWindowHelpers.class).when(AXWindowHelpers::getWindows).thenReturn(windows);
        for (boolean mouseFirst : new boolean[]{true, false}) {
            windows.clear();
            windows.add(first);
            when(first.isActive()).thenReturn(true);
            assertTrue(perform(mouseFirst ? mouse(move(10), DOWN) : finger("a", move(10), DOWN)));
            windows.add(second);
            when(first.isActive()).thenReturn(false);
            when(second.isActive()).thenReturn(true);
            assertTrue(perform(mouseFirst ? finger("a", move(30), DOWN, UP) : mouse(move(30), DOWN, UP)));
            windows.remove(second);
            assertFalse(touches.windowDisappeared());
            windows.set(0, second);
            assertTrue(touches.windowDisappeared());
            assertTrue(touches.release());
        }
    }

    private static String mouseSource(String id, String... actions) {
        return finger(id, actions).replace("touch", "mouse");
    }

    private static String mouse(String... actions) {
        return mouseSource("m", actions);
    }

    @Test
    public void aHeldMouseDragsAcrossRequestsAndCanHoverAfterRelease() {
        assertTrue(perform(mouse(move(10), DOWN)));
        assertTrue(perform(mouse(move(20), move(40, 40))));
        assertTrue(perform(mouse(move(50), UP)));
        assertEquals("ACTION_DOWN 0@10", events.get(0));
        assertEquals("ACTION_UP 0@50", events.get(events.size() - 1));
        assertTrue(events.subList(1, events.size() - 1).stream().allMatch(e -> e.startsWith("ACTION_MOVE")));
        events.clear();
        assertTrue(perform(mouse(move(50), move(60, 60))));
        assertEquals("ACTION_HOVER_ENTER 0@50", events.get(0));
        assertEquals("ACTION_HOVER_EXIT 0@60", events.get(events.size() - 1));
    }

    @Test
    public void shortMouseHoverKeepsTheNextTickInSourceOrder() {
        assertTrue(perform(mouse(move(10))));
        CustomUiDevice device = CustomUiDevice.getInstance();
        doAnswer(call -> {
            keyEvents.add(call.getArgument(0));
            return true;
        }).when(device).injectInputEventAsync(any(KeyEvent.class));

        assertThrows(MoveTargetOutOfBoundsException.class, () -> perform(
                mouse(move(30, 20), move(-1)), keySource("later", PAUSE, B_DOWN)));

        assertEquals(Arrays.asList("ACTION_HOVER_ENTER 0@10", "ACTION_HOVER_MOVE 0@23",
                "ACTION_HOVER_EXIT 0@30"), events);
        assertTrue(keyEvents.isEmpty());
    }

    @Test
    public void aHeldMouseIsCancelledOnSessionTeardown() {
        assertTrue(perform(mouse(move(10), DOWN)));
        touches.close();
        assertTrue(touches.release());
        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_CANCEL 0@10"), events);
    }

    @Test
    public void relativeMoveRequiresAPositionBeforeAndAfterRelease() {
        String relative = move(5).replace("}", ",\"origin\":\"pointer\"}");
        assertThrows(ActionsParseException.class, () -> perform(finger("p", relative)));
        assertTrue(perform(finger("p", move(30), relative)));
        assertEquals(35f, touches.lastMove("p").x, 0f);
        assertTrue(touches.release());
        assertThrows(ActionsParseException.class, () -> perform(finger("p", relative)));
        assertTrue(events.isEmpty());
    }

    @Test
    public void omittedButtonAndOffsetsUsePrimaryContactAndElementCenter() {
        ElementsCache cache = mockElementCache();
        AndroidElement element = mock(AndroidElement.class);
        when(cache.get("target")).thenReturn(element);
        when(element.getBounds()).thenReturn(new Rect(50, 10, 70, 30));
        String center = "{\"type\":\"pointerMove\",\"origin\":{\"element-6066-11e4-a52e-4f735466cecf\":\"target\"}}";
        String relative = "{\"type\":\"pointerMove\",\"origin\":\"pointer\"}";
        String source = finger("p", center, relative, "{\"type\":\"pointerDown\"}", "{\"type\":\"pointerUp\"}");
        assertTrue(new SessionActions(touches).perform(ActionsPayload.parse("{\"actions\":[" + source + "]}").actions));
        assertEquals(Arrays.asList("ACTION_DOWN 0@60", "ACTION_UP 0@60"), events);
        assertEquals(20f, touches.lastMove("p").y, 0f);
    }

    @Test
    public void sourceIdentitySurvivesRequestsUntilRelease() {
        assertTrue(perform(finger("p", move(10))));
        assertThrows(ActionsParseException.class, () -> perform(keySource("p", A_DOWN)));
        assertThrows(ActionsParseException.class, () -> perform(mouseSource("p", move(20))));
        assertTrue(events.isEmpty());
        assertTrue(perform(finger("p", DOWN, UP)));
        assertEquals("ACTION_DOWN 0@10", events.get(0));
        assertTrue(touches.release());
        assertTrue(perform(keySource("p", A_DOWN, A_UP)));
        assertThrows(ActionsParseException.class, () -> perform(finger("p", move(30))));
    }

    @Test
    public void stylusAnglesAndContactDimensionsReachInjectedSamples() {
        String contact = move(10).replace("}", ",\"width\":6,\"height\":4,\"tiltX\":45,\"tiltY\":0}");
        String drag = move(40, 80).replace("}", ",\"altitudeAngle\":0.5,\"azimuthAngle\":1.0}");
        String lift = UP.replace("}", ",\"tiltY\":-90,\"twist\":270,\"tangentialPressure\":0.4}");
        assertTrue(perform(pen(contact, DOWN, PAUSE, drag, lift)));
        MotionEvent.PointerCoords down = samples.get(0);
        assertEquals(6f, down.touchMajor, 0.01f);
        assertEquals(4f, down.touchMinor, 0.01f);
        assertEquals(Math.PI / 4, down.getAxisValue(MotionEvent.AXIS_TILT), 0.01);
        assertEquals(Math.PI / 2, down.orientation, 0.01);
        assertTrue(samples.size() > 3);
        for (int i = 1; i < samples.size() - 1; i++) {
            assertEquals(Math.PI / 2 - 0.5, samples.get(i).getAxisValue(MotionEvent.AXIS_TILT), 0.01);
            assertEquals(Math.PI / 2 + 1, samples.get(i).orientation, 0.01);
        }
        MotionEvent.PointerCoords up = samples.get(samples.size() - 1);
        assertEquals(Math.PI / 2, up.getAxisValue(MotionEvent.AXIS_TILT), 0.01);
        assertEquals(0, up.orientation, 0.01);
    }

    @Test
    public void scrollIntoViewSkipsVisibleTargetsUnlessRequested() {
        AccessibilityNodeInfo node = scrollTarget();
        when(node.isVisibleToUser()).thenReturn(true);
        int show = AccessibilityNodeInfo.AccessibilityAction.ACTION_SHOW_ON_SCREEN.getId();
        assertTrue(perform(scrollIntoView("")));
        verify(node, never()).performAction(anyInt());
        assertTrue(perform(scrollIntoView(",\"onlyIfNecessary\":false,\"block\":\"center\"")));
        verify(node).performAction(show);
    }

    @Test
    public void failedRevealSkipsLaterActionsInTheTick() {
        AccessibilityNodeInfo node = scrollTarget();
        assertThrows(ElementNotInteractableException.class, () ->
                perform(scrollIntoView(""), keySource("later", A_DOWN)));
        assertTrue(events.isEmpty());
        when(node.performAction(anyInt())).thenReturn(true);
        assertTrue(perform(scrollIntoView("")));
    }

    private AccessibilityNodeInfo scrollTarget() {
        ElementsCache cache = mockElementCache();
        AndroidElement element = mock(AndroidElement.class);
        AccessibilityNodeInfo node = mock(AccessibilityNodeInfo.class);
        when(cache.get("target")).thenReturn(element);
        when(element.getUiObject()).thenReturn(node);
        doAnswer(call -> {
            Rect bounds = call.getArgument(0);
            bounds.set(10, 10, 20, 20);
            return null;
        }).when(node).getBoundsInScreen(any(Rect.class));
        return node;
    }

    private static String scrollIntoView(String options) {
        return "{\"type\":\"none\",\"id\":\"n\",\"actions\":[{\"type\":\"scrollIntoView\","
                + "\"element\":{\"element-6066-11e4-a52e-4f735466cecf\":\"target\"}" + options + "}]}";
    }

    @Test
    public void rejectsMissingOrInvalidScrollTargets() {
        for (String bad : new String[]{"", ",\"element\":null", ",\"element\":{}",
                ",\"element\":{\"element-6066-11e4-a52e-4f735466cecf\":1}"}) {
            String source = "{\"type\":\"none\",\"id\":\"n\",\"actions\":["
                    + "{\"type\":\"scrollIntoView\"" + bad + "}]}";
            assertThrows(ActionsParseException.class, () ->
                    ActionsPayload.parse("{\"actions\":[" + source + "]}"));
        }
        AccessibilityNodeInfo node = scrollTarget();
        doAnswer(invocation -> {
            ((Rect) invocation.getArgument(0)).setEmpty();
            return null;
        }).when(node).getBoundsInScreen(any(Rect.class));
        assertThrows(ElementNotInteractableException.class, () -> perform(scrollIntoView("")));
        verify(node, never()).performAction(anyInt());
    }

    @Test
    public void validatesScrollOptionsBeforeProcessingAnySources() {
        for (String bad : new String[]{"\"inline\":false", "\"block\":\"left\"", "\"inline\":null",
                "\"onlyIfNecessary\":\"true\"", "\"onlyIfNecessary\":null"}) {
            assertThrows(ActionsParseException.class, () ->
                    ActionsPayload.parse("{\"actions\":[" + scrollIntoView("," + bad) + "]}"));
        }
        for (String alignment : new String[]{"start", "end", "center", "nearest"}) {
            String options = ",\"inline\":\"" + alignment + "\",\"block\":\"" + alignment + "\"";
            ActionsPayload.parse("{\"actions\":[" + scrollIntoView(options) + "]}");
        }
    }

    @Test
    public void wheelScrollMapsExactDisplayLimitsToTheLastPixel() {
        String right = scrollAt(1080, 0);
        String bottom = scrollAt(30, 0).replace("\"y\":20", "\"y\":2400");
        String corner = right.replace("\"y\":20", "\"y\":2400");
        assertTrue(perform(wheelSource(right, bottom, corner)));
        assertEquals(3, samples.size());
        assertEquals(1079f, samples.get(0).x, 0f);
        assertEquals(20f, samples.get(0).y, 0f);
        assertEquals(30f, samples.get(1).x, 0f);
        assertEquals(2399f, samples.get(1).y, 0f);
        assertEquals(1079f, samples.get(2).x, 0f);
        assertEquals(2399f, samples.get(2).y, 0f);
    }

    @Test
    public void insertsAnEntireGraphemeExactlyOnce() {
        AccessibilityWindowInfo window = mock(AccessibilityWindowInfo.class);
        AccessibilityNodeInfo root = mock(AccessibilityNodeInfo.class);
        AccessibilityNodeInfo field = mock(AccessibilityNodeInfo.class);
        when(window.getRoot()).thenReturn(root);
        when(root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)).thenReturn(field);
        when(field.isEditable()).thenReturn(true);
        when(field.refresh()).thenReturn(true);
        staticMocks.mock(AXWindowHelpers.class).when(AXWindowHelpers::getWindows)
                .thenReturn(Collections.singletonList(window));
        List<String> updates = new ArrayList<>();
        when(field.getText()).thenAnswer(call -> updates.isEmpty() ? "" : updates.get(0));
        when(field.performAction(anyInt(), any(Bundle.class))).thenAnswer(call -> {
            Bundle args = call.getArgument(1);
            updates.add(args.getString(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE));
            return true;
        });
        String cluster = "e\u0301";
        assertTrue(perform(keySource("k", A_DOWN.replace("\"a\"", "\"" + cluster + "\""),
                A_UP.replace("\"a\"", "\"" + cluster + "\""))));
        assertEquals(Collections.singletonList(cluster), updates);
        assertTrue(keyEvents.isEmpty());
    }

    @Test
    public void wheelScrollRejectsPositionsOutsideTheDisplay() {
        for (String position : new String[]{"\"x\": -1, \"y\": 300", "\"x\": 300, \"y\": -1",
                "\"x\": 1081, \"y\": 300", "\"x\": 300, \"y\": 2401"}) {
            String scroll = "{\"type\":\"scroll\", " + position + ", \"deltaX\":0, \"deltaY\":100}";
            assertThrows(position, MoveTargetOutOfBoundsException.class, () -> perform(wheelSource(scroll)));
            assertTrue(position, events.isEmpty());
        }
    }

    @Test
    public void zeroWheelScrollOutsideOfDisplayStillFails() {
        String scroll = "{\"type\":\"scroll\",\"x\":-1,\"y\":300,\"deltaX\":0,\"deltaY\":0}";
        assertThrows(MoveTargetOutOfBoundsException.class, () -> perform(wheelSource(scroll)));
        assertTrue(events.isEmpty());
    }

    @Test
    public void wheelBoundsFailureKeepsEarlierKeyDispatchAndSkipsLaterKey() {
        assertBoundsFailureAfterA(keySource("earlier", A_DOWN), wheelSource(scrollAt(-1, 0)),
                keySource("later", B_DOWN));
    }

    @Test
    public void wheelBoundsFailureSkipsFollowingKey() {
        assertThrows(MoveTargetOutOfBoundsException.class,
                () -> perform(wheelSource(scrollAt(-1, 0)), keySource("later", A_DOWN)));

        assertTrue(events.isEmpty());
    }

    @Test
    public void wheelBoundsFailureKeepsEarlierTicksAndSkipsLaterTicks() {
        assertThrows(MoveTargetOutOfBoundsException.class, () -> perform(
                wheelSource(PAUSE, PAUSE, scrollAt(-1, 0)),
                keySource("keys", A_DOWN, A_UP, B_DOWN, A_DOWN)));

        assertEquals(Arrays.asList("keyDown", "keyUp"), events);
        assertEquals(KeyEvent.KEYCODE_A, keyEvents.get(0).getKeyCode());
        assertEquals(KeyEvent.KEYCODE_A, keyEvents.get(1).getKeyCode());
    }

    @Test
    public void pointerBoundsFailureKeepsEarlierKeyDispatchAndSkipsLaterKey() {
        assertBoundsFailureAfterA(keySource("earlier", A_DOWN), finger("p", move(-1)),
                keySource("later", B_DOWN));
    }

    @Test
    public void timedWheelBoundsFailureKeepsEarlierKeyDispatchAndSkipsLaterKey() {
        assertBoundsFailureAfterA(keySource("earlier", A_DOWN), wheelSource(scrollAt(-1, 60)),
                keySource("later", B_DOWN));
    }

    @Test
    public void wheelBoundsFailureCancelsAnEarlierSameTickPointerPress() {
        assertTrue(perform(finger("p", move(10))));

        assertThrows(MoveTargetOutOfBoundsException.class,
                () -> perform(finger("p", DOWN), wheelSource(scrollAt(-1, 0))));

        assertEquals(Arrays.asList("ACTION_DOWN 0@10", "ACTION_CANCEL 0@10"), events);
        assertFalse(touches.hasPressedPointers());
    }

    @Test
    public void wheelBoundsFailureSkipsAFollowingSameTickMousePress() {
        assertTrue(perform(mouse(move(10))));

        assertThrows(MoveTargetOutOfBoundsException.class,
                () -> perform(wheelSource(scrollAt(-1, 0)), mouse(DOWN)));

        assertTrue(events.isEmpty());
        assertFalse(touches.hasPressedPointers());
    }

    @Test
    public void wheelAxisValueKeepsTheDirectionOfTheDelta() {
        assertEquals(0f, ActionsExecutor.toAxisValue(0, 16f), 0f);
        assertTrue(ActionsExecutor.toAxisValue(Integer.MIN_VALUE, 16f) < 0);
        assertTrue(ActionsExecutor.toAxisValue(Integer.MAX_VALUE, 16f) > 0);
        assertTrue(ActionsExecutor.toAxisValue(-1, 16f) < 0);
        assertTrue(ActionsExecutor.toAxisValue(1, 16f) > 0);
    }

    private static String wheelSource(String... actions) {
        return "{\"type\":\"wheel\",\"id\":\"w\",\"actions\":[" + String.join(",", actions) + "]}";
    }

    private static String scrollAt(int x, int duration) {
        return "{\"type\":\"scroll\",\"x\":" + x
                + ",\"y\":20,\"deltaX\":0,\"deltaY\":100,\"duration\":" + duration + "}";
    }

    private void assertBoundsFailureAfterA(String... sources) {
        List<KeyEvent> cancelledKeys = new ArrayList<>();
        CustomUiDevice device = CustomUiDevice.getInstance();
        doAnswer(call -> {
            cancelledKeys.add(call.getArgument(0));
            events.add("asyncKeyUp");
            return true;
        }).when(device).injectInputEventAsync(any(KeyEvent.class));

        assertThrows(MoveTargetOutOfBoundsException.class, () -> perform(sources));

        assertEquals(Arrays.asList("keyDown", "asyncKeyUp"), events);
        assertEquals(KeyEvent.ACTION_DOWN, keyEvents.get(0).getAction());
        assertEquals(KeyEvent.KEYCODE_A, keyEvents.get(0).getKeyCode());
        assertEquals(1, cancelledKeys.size());
        KeyEvent cancelled = cancelledKeys.get(0);
        assertEquals(KeyEvent.ACTION_UP, cancelled.getAction());
        assertEquals(KeyEvent.KEYCODE_A, cancelled.getKeyCode());
        assertTrue(cancelled.isCanceled());
    }
}
