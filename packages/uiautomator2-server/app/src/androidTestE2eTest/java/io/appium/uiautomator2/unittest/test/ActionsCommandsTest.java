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

import android.graphics.Rect;
import android.os.Build;
import android.os.SystemClock;

import androidx.test.platform.app.InstrumentationRegistry;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import org.junit.Assume;
import org.junit.Test;

import io.appium.uiautomator2.model.By;
import io.appium.uiautomator2.unittest.test.internal.BaseTest;
import io.appium.uiautomator2.unittest.test.internal.Response;

import static io.appium.uiautomator2.unittest.test.internal.TestUtils.waitForElement;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.findElement;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.performActions;
import static io.appium.uiautomator2.unittest.test.internal.commands.ElementCommands.click;
import static io.appium.uiautomator2.unittest.test.internal.commands.ElementCommands.fling;
import static io.appium.uiautomator2.unittest.test.internal.commands.ElementCommands.getText;
import static io.appium.uiautomator2.unittest.test.internal.commands.ElementCommands.scroll;
import static io.appium.uiautomator2.unittest.test.internal.commands.ElementCommands.swipe;
import static org.hamcrest.CoreMatchers.equalTo;
import static org.hamcrest.MatcherAssert.assertThat;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class ActionsCommandsTest extends BaseTest {
    private static String dotIdByIdx(int idx) {
        return String.format("io.appium.android.apis:id/drag_dot_%d", idx);
    }

    private void setupDragDropView() {
        startActivity(".view.DragAndDropDemo");
        waitForElement(By.id("io.appium.android.apis:id/drag_explanation"));
    }

    private void setupEditView() {
        startActivity(".app.AlertDialogSamples");
        Response response = waitForElement(By.accessibilityId("Text Entry dialog"));
        clickAndWaitForStaleness(response.getElementId());
    }

    @Override
    public void launchAUT() {
        // Skip some setup to avoid redundant setup.
        dismissSystemAlert();
    }

    private static JsonArray toJsonArray(String json) {
        return JsonParser.parseString(json).getAsJsonArray();
    }

    private static JsonObject keyAction(String type, String key) {
        final JsonObject action = new JsonObject();
        action.addProperty("type", type);
        action.addProperty("value", key);
        return action;
    }

    private static JsonArray keySequence(boolean releaseAfterAllPressed, String... keys) {
        final JsonArray actions = new JsonArray();
        for (String key : keys) {
            actions.add(keyAction("keyDown", key));
            if (!releaseAfterAllPressed) {
                actions.add(keyAction("keyUp", key));
            }
        }
        if (releaseAfterAllPressed) {
            for (String key : keys) {
                actions.add(keyAction("keyUp", key));
            }
        }
        final JsonObject keyboard = new JsonObject();
        keyboard.addProperty("type", "key");
        keyboard.addProperty("id", "keyboard");
        keyboard.add("actions", actions);
        final JsonArray result = new JsonArray();
        result.add(keyboard);
        return result;
    }

    private String typeIntoUsernameField(String... keys) {
        return typeIntoUsernameField(false, keys);
    }

    private Response openUsernameField() {
        // The dialog is not always shown right after the first attempt
        for (int attempt = 0; attempt < 3; attempt++) {
            setupEditView();
            try {
                return waitForElement(By.id("io.appium.android.apis:id/username_edit"), null, 5000L);
            } catch (Exception e) {
                // try again
            }
        }
        throw new AssertionError("The username field has not been shown");
    }

    private String typeIntoUsernameField(boolean releaseAfterAllPressed, String... keys) {
        Response edit = openUsernameField();
        assertTrue(click(edit.getElementId()).isSuccessful());
        assertTrue(performActions(keySequence(releaseAfterAllPressed, keys)).isSuccessful());
        return getText(edit.getElementId()).getValue(String.class);
    }

    @Test
    public void verifyTypingNonAsciiText() {
        assertThat(typeIntoUsernameField("П", "р", "и", "в", "і", "т"), equalTo("Привіт"));
    }

    /**
     * The keyboard of the old emulators on CI, which are slow, may re-commit the text it has cached
     * after the text is changed directly, so the tests mixing both kinds of input are unstable there.
     */
    private static void assumeStableKeyboard() {
        final boolean isCi = Boolean.parseBoolean(InstrumentationRegistry.getArguments().getString("isCi"));
        Assume.assumeFalse(isCi && Build.VERSION.SDK_INT < Build.VERSION_CODES.Q);
    }

    @Test
    public void verifyTypingNonAsciiTextMixedWithAscii() {
        assumeStableKeyboard();
        assertThat(typeIntoUsernameField("a", "-", "ж", "-", "b"), equalTo("a-ж-b"));
    }

    @Test
    public void verifyTypingNonAsciiTextWhenKeysAreReleasedAfterAllPressed() {
        assumeStableKeyboard();
        // This is how WebdriverIO sends keys: the ASCII key events are still pending
        // when the non-ASCII character is typed, but the order must be preserved
        assertThat(typeIntoUsernameField(true, "a", "Ж", "b"), equalTo("aЖb"));
    }

    @Test
    public void verifyTypingNonAsciiTextAtCursorPosition() {
        assumeStableKeyboard();
        // \uE012 is the W3C code of the left arrow key
        assertThat(typeIntoUsernameField("a", "c", "\uE012", "Ж"), equalTo("aЖc"));
    }

    @Test
    public void verifyTypingUnknownSpecialKeyFails() {
        Response edit = openUsernameField();
        assertTrue(click(edit.getElementId()).isSuccessful());
        // A private use code point that is not a known W3C special key must not be typed as text
        assertFalse(performActions(keySequence(false, "\uE0FF")).isSuccessful());
    }

    // The argument validation of these gestures is covered by the unit tests
    @Test
    public void verifyFlingScrollAndSwipeGestures() {
        setupDragDropView();

        String dot1Id = findElement(By.id(dotIdByIdx(1))).getElementId();
        Rect area = new Rect(200, 200, 300, 300);
        assertTrue(fling(dot1Id, null, "down", null).isSuccessful());
        assertTrue(fling(null, area, "left", 1000).isSuccessful());
        assertTrue(scroll(dot1Id, null, 0.5f, "left", null).isSuccessful());
        assertTrue(scroll(null, area, 0.5f, "left", 1000).isSuccessful());
        // more than one page is allowed
        assertTrue(scroll(dot1Id, null, 2.5f, "left", null).isSuccessful());
        assertTrue(swipe(dot1Id, null, 0.5f, "left", null).isSuccessful());
        assertTrue(swipe(null, area, 0.5f, "left", 1000).isSuccessful());
    }

    // The activity may keep the scroll position of the previous test
    private void scrollWheelListToTop(String listId) {
        assertTrue(performActions(toJsonArray(String.format("[ {" +
                "\"type\": \"wheel\"," +
                "\"id\": \"wheel\"," +
                "\"actions\": [" +
                "{\"type\": \"scroll\", \"origin\": \"%s\", \"x\": 0, \"y\": 0, \"deltaX\": 0, " +
                "\"deltaY\": -100000, \"duration\": 200}]" +
                "} ]", listId))).isSuccessful());
        SystemClock.sleep(500);
    }

    @Test
    public void verifyWheelScroll() {
        startActivity(".view.List1");
        Response list = waitForElement(By.id("android:id/list"));
        By firstItem = By.xpath("//*[@text='Abbaye de Belloc']");
        scrollWheelListToTop(list.getElementId());
        assertTrue(findElement(firstItem).isSuccessful());

        // Positive deltaY scrolls down
        assertTrue(performActions(toJsonArray(String.format("[ {" +
                "\"type\": \"wheel\"," +
                "\"id\": \"wheel\"," +
                "\"actions\": [" +
                "{\"type\": \"scroll\", \"origin\": \"%s\", \"x\": 0, \"y\": 0, \"deltaX\": 0, " +
                "\"deltaY\": 1500, \"duration\": 200}]" +
                "} ]", list.getElementId()))).isSuccessful());
        SystemClock.sleep(500);
        assertFalse("The list should have been scrolled down", findElement(firstItem).isSuccessful());

        // Negative deltaY scrolls back up
        assertTrue(performActions(toJsonArray(String.format("[ {" +
                "\"type\": \"wheel\"," +
                "\"id\": \"wheel\"," +
                "\"actions\": [" +
                "{\"type\": \"scroll\", \"origin\": \"%s\", \"x\": 0, \"y\": 0, \"deltaX\": 0, " +
                "\"deltaY\": -5000, \"duration\": 200}]" +
                "} ]", list.getElementId()))).isSuccessful());
        SystemClock.sleep(500);
        assertTrue("The list should have been scrolled up", findElement(firstItem).isSuccessful());
    }

    @Test
    public void verifyScrollGestureWithoutElementAndArea() {
        startActivity(".view.List1");
        waitForElement(By.id("android:id/list"));
        By firstItem = By.xpath("//*[@text='Abbaye de Belloc']");
        assertTrue(findElement(firstItem).isSuccessful());

        // The first scrollable element is used
        Response scrollResponse = scroll(null, null, 0.5f, "down", null);
        assertTrue(scrollResponse.isSuccessful());
        assertFalse("The list should have been scrolled", findElement(firstItem).isSuccessful());

        // There is nothing to scroll
        setupDragDropView();
        assertFalse(scroll(null, null, 0.5f, "down", null).isSuccessful());
    }

    @Test
    public void verifyScrollGestureWithoutElementAndAreaAfterScreenChange() {
        startActivity(".view.List1");
        waitForElement(By.id("android:id/list"));
        // The previous screen must not be used to look up the scrollable element
        startActivity(".view.Tabs5");
        SystemClock.sleep(1500);
        assertTrue(scroll(null, null, 0.5f, "right", null).isSuccessful());
        assertFalse("The tab strip should have been scrolled",
                findElement(By.xpath("//*[@text='TAB 1']")).isSuccessful());
    }

    @Test
    public void verifyTypingNonAsciiTextIntoPasswordFieldFails() {
        startActivity(".view.TextFields");
        Response password = waitForElement(By.id("io.appium.android.apis:id/edit1"));
        click(password.getElementId());
        assertTrue(performActions(keySequence(false, "a", "b")).isSuccessful());
        // The content of the field is masked, so it cannot be safely modified
        assertFalse(performActions(keySequence(false, "Ж")).isSuccessful());
        Response mirror = findElement(By.id("io.appium.android.apis:id/edit1Text"));
        assertThat(getText(mirror.getElementId()).getValue(String.class), equalTo("ab"));
    }
}
