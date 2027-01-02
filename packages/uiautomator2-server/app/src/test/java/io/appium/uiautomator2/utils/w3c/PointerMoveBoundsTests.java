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
import android.view.MotionEvent;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.stubbing.Answer;
import org.robolectric.RobolectricTestRunner;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import io.appium.uiautomator2.StaticMocks;
import io.appium.uiautomator2.common.exceptions.MoveTargetOutOfBoundsException;
import io.appium.uiautomator2.handler.W3CActions;
import io.appium.uiautomator2.http.AppiumResponse;
import io.appium.uiautomator2.http.IHttpRequest;
import io.appium.uiautomator2.model.AndroidElement;
import io.appium.uiautomator2.model.AppiumUIA2Driver;
import io.appium.uiautomator2.model.ElementsCache;
import io.appium.uiautomator2.model.Session;
import io.appium.uiautomator2.model.internal.CustomUiDevice;
import io.appium.uiautomator2.server.AppiumServlet;
import io.appium.uiautomator2.utils.AXWindowHelpers;
import io.appium.uiautomator2.utils.Device;
import io.netty.handler.codec.http.HttpResponseStatus;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

@RunWith(RobolectricTestRunner.class)
public class PointerMoveBoundsTests {
    @Rule
    public final StaticMocks staticMocks = new StaticMocks();

    private static final String SESSION_ID = "pointer-bounds";
    private static final String POINTER_ID = "p";
    private static final String DOWN = "{\"type\":\"pointerDown\",\"button\":0}";
    private static final String UP = "{\"type\":\"pointerUp\",\"button\":0}";
    private static final String ELEMENT_ORIGIN = "{\"element-6066-11e4-a52e-4f735466cecf\":\"target\"}";

    private final List<String> events = new ArrayList<>();
    private final TouchState touches = new TouchState();
    private final CustomUiDevice device = mock(CustomUiDevice.class);
    private final ElementsCache elements = mock(ElementsCache.class);

    @Before
    public void setUp() {
        when(device.getDisplaySize(anyInt())).thenReturn(new Point(100, 80));
        Answer<Boolean> inject = call -> {
            MotionEvent event = call.getArgument(0);
            events.add(MotionEvent.actionToString(event.getActionMasked()) + " " + event.getX() + "," + event.getY());
            return true;
        };
        when(device.injectInputEvent(any(MotionEvent.class))).thenAnswer(inject);
        when(device.injectInputEventAsync(any(MotionEvent.class))).thenAnswer(inject);
        staticMocks.mock(CustomUiDevice.class).when(CustomUiDevice::getInstance).thenReturn(device);
        staticMocks.mock(AXWindowHelpers.class).when(AXWindowHelpers::getWindows).thenReturn(Collections.emptyList());

        AppiumUIA2Driver driver = mock(AppiumUIA2Driver.class);
        Session session = mock(Session.class);
        when(session.getSessionId()).thenReturn(SESSION_ID);
        when(session.getTouchState()).thenReturn(touches);
        when(session.usesNativePointerTypes()).thenReturn(true);
        when(session.getElementsCache()).thenReturn(elements);
        when(driver.getSession()).thenReturn(session);
        when(driver.getSessionOrThrow()).thenReturn(session);
        when(driver.getSessionOrThrow(SESSION_ID)).thenReturn(session);
        staticMocks.mock(AppiumUIA2Driver.class).when(AppiumUIA2Driver::getInstance).thenReturn(driver);
    }

    /** T-P-027 */
    @Test
    public void acceptsExactViewportLimits() {
        seedUnpressedPointer(0, 0);

        assertSuccess(postActions(move(100, 80)));

        assertPosition(100, 80);
    }

    /** T-P-029 */
    @Test
    public void rejectsMovePastLeftEdge() {
        assertRejectedViewportMove(-1, 0);
    }

    /** T-P-030 */
    @Test
    public void rejectsMovePastTopEdge() {
        assertRejectedViewportMove(0, -1);
    }

    /** T-P-031 */
    @Test
    public void rejectsMovePastRightEdge() {
        assertRejectedViewportMove(101, 10);
    }

    /** T-P-032 */
    @Test
    public void rejectsMovePastBottomEdge() {
        assertRejectedViewportMove(0, 81);
    }

    @Test
    public void rejectsBeyondLimitBeforeRoundingToAndroidCoordinates() {
        seedUnpressedPointer(0, 0);

        assertOutOfBounds(postActions("{\"type\":\"pointerMove\",\"x\":100.000001,\"y\":0}"));

        assertUnchangedPointer(0, 0);
    }

    @Test
    public void checksTheCurrentDisplaySizeForEachMoveTick() {
        when(device.getDisplaySize(anyInt())).thenReturn(new Point(100, 80), new Point(80, 100));

        assertOutOfBounds(postActions(move(50, 50), move(90, 50)));
    }

    /** T-P-036 */
    @Test
    public void stopsAfterOutOfBoundsMoveInSecondTick() {
        seedUnpressedPointer(0, 0);

        assertOutOfBounds(postActions(DOWN, move(-1, 20), UP));

        assertFalse(events.toString(), events.isEmpty());
        assertEquals("ACTION_DOWN 0.0,0.0", events.get(0));
        // The executor may safely cancel the contact created by the first tick.
        assertTrue(events.toString(), events.size() == 1
                || (events.size() == 2 && events.get(1).startsWith("ACTION_CANCEL ")));
    }

    @Test
    public void validatesResolvedRelativeTargetBeforeInterpolating() {
        seedUnpressedPointer(95, 40);

        assertOutOfBounds(postActions(move(6, 0, "\"pointer\"", 100)));

        assertUnchangedPointer(95, 40);
        assertSuccess(postActions(move(-10, 0, "\"pointer\"", 0)));
        assertPosition(85, 40);
    }

    @Test
    public void validatesResolvedElementTarget() {
        staticMocks.mock(Device.class);
        seedUnpressedPointer(10, 20);
        AndroidElement element = mock(AndroidElement.class);
        when(elements.get("target")).thenReturn(element);
        when(element.getBounds()).thenReturn(new Rect(80, 30, 100, 50));

        assertOutOfBounds(postActions(move(11, 0, ELEMENT_ORIGIN, 0)));

        assertUnchangedPointer(10, 20);
        assertSuccess(postActions(move(10, 0, ELEMENT_ORIGIN, 0)));
        assertPosition(100, 40);
    }

    private void seedUnpressedPointer(int x, int y) {
        assertSuccess(postActions(move(x, y)));
        assertUnchangedPointer(x, y);
    }

    private void assertRejectedViewportMove(int x, int y) {
        seedUnpressedPointer(0, 0);

        assertOutOfBounds(postActions(move(x, y)));

        assertUnchangedPointer(0, 0);
    }

    private void assertUnchangedPointer(int x, int y) {
        assertTrue(events.toString(), events.isEmpty());
        assertFalse(touches.hasPressedPointers());
        assertPosition(x, y);
    }

    private void assertPosition(int x, int y) {
        MotionEvent.PointerCoords position = touches.lastMove(POINTER_ID);
        assertNotNull(position);
        assertEquals(x, position.x, 0f);
        assertEquals(y, position.y, 0f);
    }

    private static void assertSuccess(AppiumResponse response) {
        assertEquals(String.valueOf(response.getValue()), HttpResponseStatus.OK, response.getHttpStatus());
    }

    private static void assertOutOfBounds(AppiumResponse response) {
        Object error = response.getValue();
        assertTrue(String.valueOf(error), error instanceof MoveTargetOutOfBoundsException);
        assertEquals(HttpResponseStatus.INTERNAL_SERVER_ERROR, response.getHttpStatus());
        assertEquals("move target out of bounds", ((MoveTargetOutOfBoundsException) error).getError());
    }

    private AppiumResponse postActions(String... actions) {
        String body = "{\"actions\":[{\"type\":\"pointer\",\"id\":\"" + POINTER_ID + "\","
                + "\"parameters\":{\"pointerType\":\"mouse\"},\"actions\":[" + String.join(",", actions) + "]}]}";
        IHttpRequest request = mock(IHttpRequest.class);
        when(request.data()).thenReturn(Collections.singletonMap(AppiumServlet.SESSION_ID_KEY, SESSION_ID));
        when(request.body()).thenReturn(body);
        return new W3CActions("/session/:sessionId/actions").handle(request);
    }

    private static String move(int x, int y) {
        return move(x, y, "\"viewport\"", 0);
    }

    private static String move(int x, int y, String origin, int duration) {
        return "{\"type\":\"pointerMove\",\"x\":" + x + ",\"y\":" + y
                + ",\"origin\":" + origin + ",\"duration\":" + duration + "}";
    }
}
