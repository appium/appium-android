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

package io.appium.uiautomator2.unittest.test;

import android.content.Intent;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.MotionEvent;

import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.uiautomator.Until;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import org.junit.After;
import org.junit.Test;

import java.io.IOException;

import io.appium.uiautomator2.model.By;
import io.appium.uiautomator2.unittest.test.internal.BaseTest;
import io.appium.uiautomator2.unittest.test.internal.Client;

import static io.appium.uiautomator2.unittest.test.internal.TestUtils.waitForElement;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.performActions;
import static io.appium.uiautomator2.unittest.test.internal.commands.ElementCommands.click;
import static io.appium.uiautomator2.unittest.test.internal.commands.ElementCommands.getAttribute;
import static io.appium.uiautomator2.unittest.test.internal.commands.ElementCommands.getText;
import static io.appium.uiautomator2.utils.Device.getUiDevice;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

public class InputEventsTest extends BaseTest {
    private static final String DOWN = "{\"type\":\"pointerDown\",\"button\":0}";
    private static final String UP = "{\"type\":\"pointerUp\",\"button\":0}";
    private static final String PAUSE = "{\"type\":\"pause\",\"duration\":0}";

    @Override
    public void launchAUT() {
        dismissSystemAlert();
        restartRecorder();
    }

    private void restartRecorder() {
        // BaseTest starts the Activity with NEW_TASK | CLEAR_TASK.
        startActivity(".view.InputEvents");
        element("input_pad");
    }

    @After
    public void release() {
        Client.delete("/actions");
    }

    private static String element(String name) {
        return waitForElement(By.id(Config.APP_PKG + ":id/" + name)).getElementId();
    }

    private static String move(String name) {
        JsonObject rect = Client.get("/element/" + element(name) + "/rect").getValue(JsonObject.class);
        int x = rect.get("x").getAsInt() + rect.get("width").getAsInt() / 2;
        int y = rect.get("y").getAsInt() + rect.get("height").getAsInt() / 2;
        return "{\"type\":\"pointerMove\",\"x\":" + x + ",\"y\":" + y + "}";
    }

    private static String moveToElement(String id) {
        return "{\"type\":\"pointerMove\",\"origin\":{\"element-6066-11e4-a52e-4f735466cecf\":\""
                + id + "\"},\"x\":0,\"y\":0,\"duration\":0}";
    }

    private static String finger(String id, String... actions) {
        return pointerSource("touch", id, actions);
    }

    private static String pointerSource(String type, String id, String... actions) {
        return "{\"type\":\"pointer\",\"id\":\"" + id + "\",\"parameters\":{\"pointerType\":\"" + type + "\"},"
                + "\"actions\":[" + String.join(",", actions) + "]}";
    }

    private static JsonArray sources(String... pointers) {
        return JsonParser.parseString("[" + String.join(",", pointers) + "]").getAsJsonArray();
    }

    private static void send(String... pointers) {
        assertTrue(performActions(sources(pointers)).isSuccessful());
    }

    private static JsonObject snapshot() {
        return JsonParser.parseString(getText(element("event_history")).getValue(String.class)).getAsJsonObject();
    }

    private static JsonObject read() {
        int revision = snapshot().get("revision").getAsInt();
        assertTrue(click(element("input_read")).isSuccessful());
        long deadline = SystemClock.elapsedRealtime() + Config.IMPLICIT_TIMEOUT;
        do {
            JsonObject report = snapshot();
            if (report.get("revision").getAsInt() > revision) {
                return report;
            }
            SystemClock.sleep(Config.DEFAULT_POLLING_INTERVAL);
        } while (SystemClock.elapsedRealtime() < deadline);
        throw new AssertionError("Read did not update the recorder");
    }

    private static JsonObject event(JsonArray events, int index) {
        return events.get(index).getAsJsonObject();
    }

    private static JsonObject pointer(JsonArray events, int index, int pointer) {
        return event(events, index).getAsJsonArray("pointers").get(pointer).getAsJsonObject();
    }

    private static JsonArray checkStream(JsonObject report, String... expected) {
        JsonArray events = report.getAsJsonArray("events");
        assertEquals(report.toString(), expected.length, events.size());
        assertEquals(0, report.get("activePointers").getAsInt());
        long downTime = event(events, 0).get("downTime").getAsLong();
        long previous = downTime;
        for (int i = 0; i < expected.length; i++) {
            JsonObject e = event(events, i);
            assertEquals(expected[i], e.get("action").getAsString());
            assertEquals(downTime, e.get("downTime").getAsLong());
            assertTrue(e.get("eventTime").getAsLong() >= previous);
            previous = e.get("eventTime").getAsLong();
        }
        return events;
    }

    @Test
    public void statusAdvertisesActionValidation() {
        JsonObject status = Client.getStatus().getValue(JsonObject.class);
        assertTrue(status.getAsJsonPrimitive("validatesActions").isBoolean());
        assertTrue(status.get("validatesActions").getAsBoolean());
    }

    @Test
    public void invalidPointerParametersDoNotTap() {
        String tap = finger("invalid", move("input_check"), DOWN, UP);
        for (String parameters : new String[]{"null", "{\"pointerType\":\"stylus\"}"}) {
            String invalid = tap.replace("{\"pointerType\":\"touch\"}", parameters);
            assertEquals(400, performActions(sources(invalid)).code());
        }
        JsonObject report = read();
        assertEquals(0, report.get("eventCount").getAsInt());
        assertEquals(0, report.get("clicks").getAsInt());
    }

    @Test
    public void liftingFirstFingerPreservesTheStationaryFinger() {
        send(finger("a", move("input_check"), DOWN, UP),
                finger("b", move("input_pad"), DOWN, PAUSE, UP));
        JsonObject report = read();
        JsonArray events = checkStream(report, "ACTION_DOWN", "ACTION_POINTER_DOWN",
                "ACTION_POINTER_UP", "ACTION_UP");
        assertEquals(1, event(events, 1).get("actionIndex").getAsInt());
        assertEquals(0, event(events, 2).get("actionIndex").getAsInt());
        assertEquals(2, event(events, 2).getAsJsonArray("pointers").size());
        assertEquals(pointer(events, 1, 1).get("id"), pointer(events, 3, 0).get("id"));
        assertEquals(InputDevice.SOURCE_TOUCHSCREEN, event(events, 0).get("source").getAsInt());
        assertEquals(MotionEvent.TOOL_TYPE_FINGER, pointer(events, 0, 0).get("toolType").getAsInt());
        assertEquals(2, report.get("clicks").getAsInt());
        assertEquals("true", getAttribute(element("input_check"), "checked").getValue(String.class));
    }

    @Test
    public void onlyTheOriginalSourceAndButtonCanReleaseThePress() {
        String position = move("input_check");
        send(finger("held", position, DOWN));
        send(finger("other", position, UP));
        send(finger("held", "{\"type\":\"pointerUp\",\"button\":1}"));
        assertEquals("false", getAttribute(element("input_check"), "checked").getValue(String.class));
        send(finger("held", UP));
        JsonObject report = read();
        checkStream(report, "ACTION_DOWN", "ACTION_UP");
        assertEquals(1, report.get("clicks").getAsInt());
    }

    @Test
    public void releaseActionsLiftsInReverseOrderOnlyOnce() {
        send(finger("a", move("input_check"), DOWN), finger("b", move("input_pad"), DOWN));
        assertTrue(Client.delete("/actions").isSuccessful());
        assertTrue(Client.delete("/actions").isSuccessful());
        JsonObject report = read();
        JsonArray events = checkStream(report, "ACTION_DOWN", "ACTION_POINTER_DOWN",
                "ACTION_POINTER_UP", "ACTION_UP");
        assertEquals(1, event(events, 2).get("actionIndex").getAsInt());
        assertEquals(pointer(events, 0, 0).get("id"), pointer(events, 3, 0).get("id"));
        assertEquals(2, report.get("clicks").getAsInt());
    }

    @Test
    public void cancelDoesNotClick() {
        send(finger("a", move("input_check"), DOWN));
        send(finger("a", "{\"type\":\"pointerCancel\"}"));
        assertTrue(Client.delete("/actions").isSuccessful());
        JsonObject report = read();
        checkStream(report, "ACTION_DOWN", "ACTION_CANCEL");
        assertEquals(0, report.get("clicks").getAsInt());
    }

    @Test
    public void releasingTwoLostFingersTwiceDoesNotClickTheNewWindow() {
        send(finger("a", move("input_check"), DOWN), finger("b", move("input_pad"), DOWN));
        restartRecorder();
        assertTrue(Client.delete("/actions").isSuccessful());
        assertTrue(Client.delete("/actions").isSuccessful());
        assertEmptyThenTap("touch");
    }

    @Test
    public void liftingTheFirstLostFingerLeavesTheNewWindowReadyForInput() {
        send(finger("a", move("input_check"), DOWN), finger("b", move("input_pad"), DOWN));
        restartRecorder();
        send(finger("a", UP), finger("b", UP));
        assertEmptyThenTap("touch");
    }

    @Test
    public void moveAndUpAfterWindowLossDoNotClickTheNewWindow() {
        String position = move("input_check");
        send(finger("a", position, DOWN));
        restartRecorder();
        send(finger("a", position, UP));
        assertEmptyThenTap("touch");
    }

    @Test
    public void cancelAfterWindowLossDoesNotClickTheNewWindow() {
        send(finger("a", move("input_check"), DOWN));
        restartRecorder();
        send(finger("a", "{\"type\":\"pointerCancel\"}"));
        assertEmptyThenTap("touch");
    }

    @Test
    public void mouseReleaseAfterWindowLossDoesNotClickTheNewWindow() {
        send(pointerSource("mouse", "a", move("input_check"), DOWN));
        restartRecorder();
        assertTrue(Client.delete("/actions").isSuccessful());
        assertEmptyThenTap("mouse");
    }

    private static void assertEmptyThenTap(String type) {
        JsonObject empty = read();
        assertEquals(0, empty.get("eventCount").getAsInt());
        assertEquals(0, empty.get("activePointers").getAsInt());
        assertEquals(0, empty.get("clicks").getAsInt());
        assertEquals("false", getAttribute(element("input_check"), "checked").getValue(String.class));
        send(pointerSource(type, "a", move("input_check"), DOWN, UP));
        JsonObject report = read();
        checkStream(report, "ACTION_DOWN", "ACTION_UP");
        assertSingleClick(report);
    }

    private static void assertSingleClick(JsonObject report) {
        assertEquals(1, report.get("clicks").getAsInt());
        assertEquals("input_check", report.get("lastClicked").getAsString());
        assertEquals(0, report.get("activePointers").getAsInt());
        assertEquals("true", getAttribute(element("input_check"), "checked").getValue(String.class));
    }

    @Test
    public void touchRetainsItsPositionAfterWindowLoss() {
        checkRelativeTapAfterRestart("touch", InputDevice.SOURCE_TOUCHSCREEN, MotionEvent.TOOL_TYPE_FINGER);
    }

    @Test
    public void mouseRetainsItsPositionAfterWindowLoss() {
        checkRelativeTapAfterRestart("mouse", InputDevice.SOURCE_MOUSE, MotionEvent.TOOL_TYPE_MOUSE);
    }

    private void checkRelativeTapAfterRestart(String type, int source, int tool) {
        String position = move("input_check");
        send(pointerSource(type, "a", position, DOWN));
        restartRecorder();
        String relative = "{\"type\":\"pointerMove\",\"origin\":\"pointer\",\"x\":12,\"y\":0,\"duration\":0}";
        send(pointerSource(type, "a", relative, DOWN, UP));
        JsonObject report = read();
        JsonArray events = checkStream(report, "ACTION_DOWN", "ACTION_UP");
        JsonObject start = JsonParser.parseString(position).getAsJsonObject();
        for (int i = 0; i < events.size(); i++) {
            assertEquals(source, event(events, i).get("source").getAsInt());
            JsonObject point = pointer(events, i, 0);
            assertEquals(tool, point.get("toolType").getAsInt());
            assertEquals(start.get("x").getAsInt() + 12, point.get("x").getAsFloat(), 1);
            assertEquals(start.get("y").getAsInt(), point.get("y").getAsFloat(), 1);
        }
        assertSingleClick(report);
    }

    @Test
    public void homeCancelsTheOldTouchButKeepsItsPosition() throws IOException {
        assertTouchResumesAfter("input keyevent KEYCODE_HOME");
    }

    @Test
    public void switchingAppsAllowsTheFirstTapWithTheSameSource() throws IOException {
        assertTouchResumesAfter("am start -W -a android.settings.SETTINGS");
    }

    private void assertTouchResumesAfter(String command) throws IOException {
        send(finger("a", move("input_check"), DOWN));
        getUiDevice().executeShellCommand(command);
        assertTrue(getUiDevice().wait(Until.gone(androidx.test.uiautomator.By.res(Config.APP_PKG, "input_check")),
                Config.APP_LAUNCH_TIMEOUT));
        Intent resume = new Intent().setClassName(Config.APP_PKG, Config.APP_PKG + ".view.InputEvents")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        InstrumentationRegistry.getInstrumentation().getTargetContext().startActivity(resume);
        element("input_check");
        send(finger("a", DOWN, UP));
        JsonObject report = read();
        JsonArray events = report.getAsJsonArray("events");
        assertEquals(report.toString(), 4, events.size());
        assertEquals("ACTION_DOWN", event(events, 0).get("action").getAsString());
        assertEquals("ACTION_CANCEL", event(events, 1).get("action").getAsString());
        assertEquals("ACTION_DOWN", event(events, 2).get("action").getAsString());
        assertEquals("ACTION_UP", event(events, 3).get("action").getAsString());
        assertTrue(event(events, 2).get("downTime").getAsLong() > event(events, 0).get("downTime").getAsLong());
        assertEquals(event(events, 2).get("downTime"), event(events, 3).get("downTime"));
        assertSingleClick(report);
    }

    @Test
    public void unknownElementOriginRejectsTheRequestBeforeTheFirstTap() {
        String sequence = finger("a", move("input_check"), DOWN, UP, moveToElement("missing"), DOWN, UP);
        assertEquals(404, performActions(sources(sequence)).code());
        JsonObject report = read();
        assertEquals(0, report.get("eventCount").getAsInt());
        assertEquals(0, report.get("clicks").getAsInt());
        assertEquals("false", getAttribute(element("input_check"), "checked").getValue(String.class));
    }

    @Test
    public void invalidPressureRejectsTheWholeSequence() {
        String invalid = "{\"type\":\"pointerUp\",\"button\":0,\"pressure\":1.1}";
        assertEquals(400, performActions(sources(finger("a", move("input_check"), DOWN, invalid))).code());
        assertEquals(0, read().get("eventCount").getAsInt());
    }

    @Test
    public void repeatedTouchDownPreservesPressureAndClicksOnce() {
        String position = move("input_check").replace("}", ",\"pressure\":0.25}");
        String down = "{\"type\":\"pointerDown\",\"button\":0,\"pressure\":0.5}";
        send(finger("a", position, down));
        send(finger("a", DOWN, UP));

        JsonObject report = read();
        assertSingleClick(report);
        JsonArray events = report.getAsJsonArray("events");
        assertEquals(report.toString(), 2, events.size());
        assertEquals("ACTION_DOWN", event(events, 0).get("action").getAsString());
        assertEquals("ACTION_UP", event(events, 1).get("action").getAsString());
        assertEquals(event(events, 0).get("downTime"), event(events, 1).get("downTime"));
        assertEquals(0.5, pointer(events, 0, 0).get("pressure").getAsDouble(), 0.001);
        assertEquals(0.5, pointer(events, 1, 0).get("pressure").getAsDouble(), 0.001);
    }

    @Test
    public void secondPenStrokeUsesLastMovePressureAcrossRequests() {
        String position = move("input_pad").replace("}", ",\"pressure\":0.25}");
        String down = "{\"type\":\"pointerDown\",\"button\":0,\"pressure\":0.5}";
        send(pointerSource("pen", "pen", position, down));
        send(pointerSource("pen", "pen", UP, DOWN, UP));

        JsonObject report = read();
        JsonArray events = report.getAsJsonArray("events");
        assertEquals(report.toString(), 4, events.size());
        assertEquals(0, report.get("activePointers").getAsInt());
        assertEquals(event(events, 0).get("downTime"), event(events, 1).get("downTime"));
        assertEquals(event(events, 2).get("downTime"), event(events, 3).get("downTime"));
        for (int i = 0; i < 4; i++) {
            JsonObject e = event(events, i);
            assertEquals(i % 2 == 0 ? "ACTION_DOWN" : "ACTION_UP", e.get("action").getAsString());
            assertEquals(InputDevice.SOURCE_STYLUS, e.get("source").getAsInt());
            assertEquals(0, e.get("buttonState").getAsInt());
            assertEquals(MotionEvent.TOOL_TYPE_STYLUS, pointer(events, i, 0).get("toolType").getAsInt());
            assertEquals(i < 2 ? 0.5 : 0.25, pointer(events, i, 0).get("pressure").getAsDouble(), 0.001);
        }
    }

    @Test
    public void omittedDurationsAndSplitDragPreservePressureAndCoordinates() {
        send(finger("a", move("input_pad"), DOWN, "{\"type\":\"pause\"}"));
        send(finger("a", "{\"type\":\"pointerMove\",\"origin\":\"pointer\","
                + "\"x\":40,\"y\":0,\"pressure\":0.5,\"size\":0.25}", UP));
        JsonArray events = checkStream(read(), "ACTION_DOWN", "ACTION_MOVE", "ACTION_UP");
        JsonObject moved = pointer(events, 1, 0);
        assertEquals(pointer(events, 0, 0).get("x").getAsFloat() + 40, moved.get("x").getAsFloat(), 1);
        assertEquals(0.5, moved.get("pressure").getAsDouble(), 0.001);
        assertEquals(0.25, moved.get("size").getAsDouble(), 0.001);
    }

    @Test
    public void holdFiresOneLongClick() {
        int duration = android.view.ViewConfiguration.getLongPressTimeout() + 300;
        send(finger("a", move("input_hold"), DOWN, "{\"type\":\"pause\",\"duration\":" + duration + "}", UP));
        JsonObject report = read();
        checkStream(report, "ACTION_DOWN", "ACTION_UP");
        assertEquals(1, report.get("longClicks").getAsInt());
        assertEquals(0, report.get("clicks").getAsInt());
    }

    @Test
    public void explicitPauseSeparatesTwoTaps() {
        send(finger("a", move("input_check"), DOWN, UP, "{\"type\":\"pause\",\"duration\":80}", DOWN, UP));
        JsonObject report = read();
        JsonArray events = report.getAsJsonArray("events");
        assertEquals(4, events.size());
        assertEquals("ACTION_UP", event(events, 1).get("action").getAsString());
        assertEquals("ACTION_DOWN", event(events, 2).get("action").getAsString());
        assertTrue(event(events, 2).get("eventTime").getAsLong() - event(events, 1).get("eventTime").getAsLong() >= 80);
        assertEquals(2, report.get("clicks").getAsInt());
    }

    @Test
    public void mouseCancelEndsASplitDragWithoutClicking() {
        send(pointerSource("mouse", "m", move("input_pad"), DOWN));
        send(pointerSource("mouse", "m", "{\"type\":\"pointerMove\",\"origin\":\"pointer\","
                + "\"duration\":0,\"x\":60,\"y\":0}", "{\"type\":\"pointerCancel\"}"));
        JsonObject report = read();
        JsonArray events = checkStream(report, "ACTION_DOWN", "ACTION_MOVE", "ACTION_CANCEL");
        assertEquals(InputDevice.SOURCE_MOUSE, event(events, 0).get("source").getAsInt());
        assertEquals(MotionEvent.TOOL_TYPE_MOUSE, pointer(events, 0, 0).get("toolType").getAsInt());
        assertEquals(pointer(events, 1, 0).get("x"), pointer(events, 2, 0).get("x"));
        assertEquals(0, report.get("clicks").getAsInt());
    }

    @Test
    public void elementMovesAfterTheFirstTap() {
        startActivity(".view.GestureTiming");
        String target = moveToElement(element("input_target"));
        send(finger("a", move("input_shift"), DOWN, UP,
                "{\"type\":\"pause\",\"duration\":500}", target, DOWN, UP));
        JsonObject report = read();
        assertEquals("input_target", report.get("lastClicked").getAsString());
        assertEquals(2, report.get("clicks").getAsInt());
    }
}
