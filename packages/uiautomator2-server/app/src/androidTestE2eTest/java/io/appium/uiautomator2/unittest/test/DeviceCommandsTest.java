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

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Build;
import android.util.Base64;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

import org.junit.After;
import org.junit.Test;

import java.util.HashMap;
import java.util.Map;

import io.appium.uiautomator2.model.By;
import io.appium.uiautomator2.unittest.test.internal.BaseTest;
import io.appium.uiautomator2.unittest.test.internal.Response;
import io.appium.uiautomator2.unittest.test.internal.SkipHeadlessDevices;
import io.appium.uiautomator2.utils.Device;

import static android.os.SystemClock.elapsedRealtime;
import static io.appium.uiautomator2.unittest.test.Config.DEFAULT_POLLING_INTERVAL;
import static io.appium.uiautomator2.unittest.test.Config.EXPLICIT_TIMEOUT;
import static io.appium.uiautomator2.unittest.test.internal.TestUtils.getJsonObjectCountInJsonArray;
import static io.appium.uiautomator2.unittest.test.internal.TestUtils.waitForElement;
import static io.appium.uiautomator2.unittest.test.internal.TestUtils.waitForElementInvisibility;
import static io.appium.uiautomator2.unittest.test.internal.TestUtils.waitForMillis;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.findElement;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.findElements;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.getDeclaredOrientation;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.getDeviceSize;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.getInfo;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.getPackages;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.getScreenOrientation;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.getSettings;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.rotateScreen;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.screenshot;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.scrollToClassName;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.scrollBackTo;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.scrollTo;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.scrollToElement;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.scrollToText;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.setRotation;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.updateSetting;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.updateSettings;
import static io.appium.uiautomator2.unittest.test.internal.commands.ElementCommands.click;
import static io.appium.uiautomator2.unittest.test.internal.commands.ElementCommands.getAttribute;
import static io.appium.uiautomator2.unittest.test.internal.commands.ElementCommands.getText;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

@SuppressWarnings("JavaDoc")
public class DeviceCommandsTest extends BaseTest {
    private static JsonObject rotation(int z) {
        final JsonObject rotateMap = new JsonObject();
        rotateMap.addProperty("x", 0);
        rotateMap.addProperty("y", 0);
        rotateMap.addProperty("z", z);
        return rotateMap;
    }

    @After
    public void resetRotation() {
        assertTrue(setRotation(rotation(0)).isSuccessful());
    }

    /**
     * Test for findElement
     *
     * While working on PR #340 to: `appium:appium-uiautomator2-server` we were
     * seeing this test fail consistently on API-26. Ultimately we confirmed
     * that it was a test-ordering issue. By prefixing the test-case w/ `"zzz"`
     * we forced it to be run first which produced consistent result(s)
     *
     * TODO: Figure out test state ordering issue
     */
    @Test
    public void zzzFindElementTest() {
        By by = By.xpath("//*[@text='API Demos']");
        Response response = findElement(by);
        assertTrue(by + " should be found", response.isSuccessful());

        by = By.xpath("//hierarchy//*[@text='API Demos']");
        response = findElement(by);
        assertTrue(by + " should be found", response.isSuccessful());

        by = By.xpath("//hierarchy");
        response = findElement(by);
        assertFalse(by + " should not be found", response.isSuccessful());

        by = By.xpath("//*[@resource-id='android:id/action_bar']");
        response = findElement(by);
        assertTrue(response.isSuccessful());

        by = By.xpath("//*[@*='android:id/action_bar']");
        response = findElement(by);
        assertTrue(response.isSuccessful());

        by = By.xpath("(//*[@class='android.widget.TextView'])[3]");
        response = findElement(by);
        response = getAttribute(response.getElementId(), "text");
        assertEquals("Accessibility", response.getValue(String.class));

        by = By.xpath("//*[@resource-id='android:id/content']" +
                "//*[@resource-id='android:id/text1'][5]");
        response = findElement(by);
        response = getAttribute(response.getElementId(), "text");
        assertEquals("Content", response.getValue(String.class));

        // Xpath 2.0
        by = By.xpath("//*[@resource-id[matches(., 'action_bar$')]]");
        response = findElement(by);
        assertTrue(response.isSuccessful());
    }

    /**
     * test to find element using "-android automator" property
     */
    @Test
    public void findElementUsingUiAutomatorTest() {
        scrollToText("Views"); // Due to 'Views' option not visible on small screen
        Response response = findElement(By.accessibilityId("Views"));
        clickAndWaitForStaleness(response.getElementId());

        By androidUiAutomator = By.androidUiAutomator("new UiSelector().text(\"Radio Group\");" +
                "new UiScrollable(new UiSelector().resourceId(\"android:id/list\"))" +
                ".scrollIntoView(new UiSelector().text(\"Radio Group\"));");
        response = findElement(androidUiAutomator);
        assertTrue(androidUiAutomator + " should be found", response.isSuccessful());
        click(response.getElementId());

        response = waitForElementInvisibility(response.getElementId());
        assertFalse(androidUiAutomator + " should not be found", response.isSuccessful());
    }

    /**
     * test to find elements using "-android automator" property
     */
    @Test
    public void findElementsUsingUiAutomatorTest() {
        By by = By.androidUiAutomator("resourceId(\"android:id/text1\")");
        Response response = findElements(by);
        assertTrue(by + " should be found", response.isSuccessful());

        JsonArray elements = response.getValue(JsonArray.class);
        int elementCount = getJsonObjectCountInJsonArray(elements);
        // Local exceeded 5, but CI was 5. This adding '=' is Android 16 emulator on CI related,
        // but it's ok for this test's purpose to get multiple elements.
        assertTrue("Elements Count in views screen should at least >= 5, " +
                "in all variants of screen sizes, but actual: " + elementCount, elementCount >= 5);
    }

    /**
     * Test for findElements
     */
    @Test
    public void findElementsTest() {
        By by = By.className("android.widget.TextView");
        Response response = findElements(by);
        assertTrue(by + " should be found", response.isSuccessful());
        JsonArray elements = response.getValue(JsonArray.class);
        int elementCount = getJsonObjectCountInJsonArray(elements);
        assertTrue("Elements Count in Home launch screen should at least > 5, " +
                "in all variants of screen sizes, but actual: " + elementCount, elementCount > 5);
    }

    /**
     * Test for Device size
     *
     */
    @Test
    public void getDeviceSizeTest() {
        JsonObject value = getDeviceSize().getValue(JsonObject.class);
        int height = value.get("height").getAsInt();
        int width = value.get("width").getAsInt();
        assertTrue("device window height is " + height + ", which is not expected", height > 200);
        assertTrue("device window width is " + width + ", which is not expected", width > 100);
    }

    /**
     * verifies manifest-declared screen orientation is exposed via dedicated endpoint
     */
    @Test
    public void getDeclaredOrientationTest() {
        final long start = elapsedRealtime();
        String declaredOrientation = null;
        do {
            Response response = getDeclaredOrientation();
            assertTrue(response.isSuccessful());
            declaredOrientation = response.getValue(String.class);
            if (declaredOrientation != null && declaredOrientation.matches("SCREEN_ORIENTATION_.+")) {
                return;
            }
            waitForMillis(DEFAULT_POLLING_INTERVAL);
        } while (elapsedRealtime() - start < EXPLICIT_TIMEOUT);
        assertNotNull("Declared orientation should be available after session start", declaredOrientation);
        assertTrue("Declared orientation should be a SCREEN_ORIENTATION_* constant",
                declaredOrientation.matches("SCREEN_ORIENTATION_.+"));
    }

    /**
     * performs screen rotation
     *
     */
    @Test
    public void screenRotationLandscapeTest() {
        Response response = rotateScreen("LANDSCAPE");
        assertTrue(response.isSuccessful());
        Device.waitForIdle();
        assertEquals("LANDSCAPE", getScreenOrientation());
    }

    /**
     * performs screen rotation
     *
     */
    @Test
    public void screenRotationPortraitTest() {
        Response response = rotateScreen("PORTRAIT");
        assertTrue(response.isSuccessful());
        Device.waitForIdle();
        assertEquals("PORTRAIT", getScreenOrientation());
    }

    @Test
    public void screenRotationAcceptsAllAngles() {
        for (int angle : new int[]{90, 180, 0}) {
            Response response = setRotation(rotation(angle));
            Device.waitForIdle();
            assertTrue("Rotation by " + angle + ": " + response, response.isSuccessful());
        }
    }

    /**
     * performs screen rotation
     *
     */
    @Test
    public void screenRotationInvalidTest() {
        /*
          INVALID MAP
         */
        JsonObject rotateMap = rotation(10);
        Response response = setRotation(rotateMap);
        assertFalse(response.isSuccessful());
    }

    private void assertFoundInContext(By parent, By child, String expectedText) {
        Response response = waitForElement(parent);
        assertTrue(parent + " should be found", response.isSuccessful());
        response = waitForElement(child, response.getElementId());
        assertTrue(child + " should be found in " + parent, response.isSuccessful());
        if (expectedText != null) {
            assertEquals(parent + " > " + child, expectedText,
                    getText(response.getElementId()).getValue(String.class));
        }
    }

    /**
     * Each locator strategy is used both for the context element and for the lookup inside of it.
     */
    @Test
    public void findsElementsWithinAContextElement() {
        By listByUiAutomator = By.androidUiAutomator("new UiSelector().resourceId(\"android:id/list\");");
        By listByClass = By.className("android.widget.ListView");
        By textViews = By.className("android.widget.TextView");
        By secondTextView = By.xpath("//*[@class='android.widget.TextView'][2]");
        By secondTextViewOfAll = By.xpath("(//*[@class='android.widget.TextView'])[2]");

        assertFoundInContext(listByUiAutomator, textViews, "Access'ibility");
        assertFoundInContext(listByClass, textViews, "Access'ibility");
        assertFoundInContext(listByClass, secondTextView, "Accessibility");
        assertFoundInContext(listByClass, secondTextViewOfAll, "Accessibility");
        assertFoundInContext(listByClass, By.androidUiAutomator("new UiSelector().text(\"Animation\");"),
                "Animation");
        assertFoundInContext(By.xpath("(//hierarchy//*[@class='android.widget.FrameLayout'])[3]"),
                secondTextViewOfAll, "Accessibility");
        assertFoundInContext(listByUiAutomator, secondTextView, "Accessibility");
        assertFoundInContext(By.xpath("//*[@class='android.widget.ListView']"),
                By.androidUiAutomator("new UiSelector().className(\"android.widget.TextView\")"),
                "Access'ibility");
        assertFoundInContext(listByUiAutomator, By.xpath("./*"), null);
    }

    @Test
    public void popupMenuItemsCanBeClickedAndTheirResultRead() {
        startActivity(".view.PopupMenu1");

        Response response = waitForElement(By.accessibilityId("Make a Popup!"));
        click(response.getElementId());
        // The menu stays open after an item is clicked
        for (String item : new String[]{"Edit", "Share"}) {
            response = waitForElement(By.xpath(".//*[@text='" + item + "']"));
            click(response.getElementId());

            String message = "Clicked popup menu item " + item;
            response = waitForElement(By.xpath("//*[@text='" + message + "']"));
            assertTrue(response.isSuccessful());
            assertEquals(message, getText(response.getElementId()).getValue(String.class));
        }
    }

    /**
     * Performs scrolling through a horizontal list to an element specified by its text.
     *
     */
    @Test
    public void scrollHorizontalListTest() {
        startActivity(".view.Tabs5"); // Page with horizontally-scrollable tabs
        waitForElement(By.id("android:id/tabs"));

        // Tab labels are displayed in all-caps on the supported Android versions,
        // and the arguments of findElement() and scrollToText() are case-sensitive.
        String[] items = new String[] { "TAB 13", "TAB 26", "TAB 5" };

        for (String item : items) {
            assertFalse(String.format(
                "Item '%s' should not be found in the horizontal list.", item),
                findElement(By.text(item)).isSuccessful());

            assertTrue(String.format(
                "Scroll-to-text should have succeeded for item '%s'.", item),
                scrollToText(item).isSuccessful());

            assertTrue(String.format(
                "Item '%s' should now be found in the horizontal list.", item),
                findElement(By.text(item)).isSuccessful());
        }
    }

    @Test
    public void scrollToElementWithoutUiScrollable() {
        assumeNotFlakyOnCi();
        startActivity(".view.List1");
        waitForElement(By.id("android:id/list"));
        String target = "//*[@text='Armenian String']";

        assertFalse(findElement(By.xpath(target)).isSuccessful());
        // The first scrollable element is scrolled
        assertTrue(scrollTo("xpath", target, null, null, null, null).isSuccessful());
        assertTrue(findElement(By.xpath(target)).isSuccessful());
        // The target is visible already
        assertTrue(scrollTo("xpath", target, null, null, null, null).isSuccessful());
        assertTrue(scrollTo("id", "android:id/list", null, null, null, null).isSuccessful());
    }

    @Test
    public void scrollToElementInContainerFoundByIdWithoutUiScrollable() {
        assumeNotFlakyOnCi();
        startActivity(".view.List1");
        String listId = waitForElement(By.id("android:id/list")).getElementId();
        String target = "//*[@text='Armenian String']";

        assertTrue(scrollTo("xpath", target, listId, "down", null, null).isSuccessful());
        assertTrue(findElement(By.xpath(target)).isSuccessful());
    }

    @Test
    public void scrollToElementWithoutUiScrollableFailsIfElementDoesNotExist() {
        startActivity(".view.List1");
        waitForElement(By.id("android:id/list"));
        assertFalse(scrollTo("xpath", "//*[@text='No such cheese']", null, null, null, 3).isSuccessful());
        assertFalse(scrollTo("xpath", "//*[@text='Armenian String']", null, null, null, 0).isSuccessful());
    }

    @Test
    public void scrollToElementWithoutUiScrollableCanStartFromTheBeginning() {
        assumeNotFlakyOnCi();
        startActivity(".view.List1");
        waitForElement(By.id("android:id/list"));
        String top = "//*[@text='Abbaye de Belloc']";
        assertTrue(scrollTo("xpath", "//*[@text='Armenian String']", null, null, null, null).isSuccessful());
        assertFalse(findElement(By.xpath(top)).isSuccessful());

        assertFalse(scrollTo("xpath", top, null, null, null, 3).isSuccessful());
        assertTrue(scrollTo("xpath", top, null, null, true, null).isSuccessful());
        assertTrue(findElement(By.xpath(top)).isSuccessful());
    }

    @Test
    public void scrollToElementWithoutUiScrollableUsesHorizontalDirectionForHorizontalScrollViews() {
        startActivity(".view.Tabs5");
        waitForElement(By.xpath("//*[@text='TAB 1']"));
        String target = "//*[@text='TAB 20']";
        assertFalse(findElement(By.xpath(target)).isSuccessful());
        assertTrue(scrollTo("xpath", target, null, null, null, null).isSuccessful());
        assertTrue(findElement(By.xpath(target)).isSuccessful());
    }

    @Test
    public void scrollBackToElementWithoutUiScrollable() {
        startActivity(".view.Tabs5");
        waitForElement(By.xpath("//*[@text='TAB 1']"));
        String stripId = findElement(By.androidUiAutomator("new UiSelector().scrollable(true).instance(0)"))
                .getElementId();
        String tabId = findElement(By.xpath("//*[@text='TAB 3']")).getElementId();
        // Scroll the tab away, but keep the reference to it
        assertTrue(io.appium.uiautomator2.unittest.test.internal.commands.ElementCommands
                .scroll(stripId, null, 2f, "right", null).isSuccessful());

        // Neither the strip nor the tab have been located by the strategy UiScrollable supports
        String xpathStripId = findElement(By.xpath("(//*[@scrollable='true'])[1]")).getElementId();
        assertTrue(scrollBackTo(xpathStripId, tabId).isSuccessful());
        assertTrue(findElement(By.xpath("//*[@text='TAB 3']")).isSuccessful());
    }

    /**
     * Attempts scrolling through a very long list with a limited number of swipes.
     *
     */
    @Test
    public void scrollVeryLongListUnsuccessfully() {
        startActivity(".view.List1"); // A very long list (500+ items).
        waitForElement(By.id("android:id/list"));

        // Attempt to scroll to the item that is at the end of the very long list.
        // This cannot be done with 10 swipes, hence it should fail.
        assertFalse(
            "Scroll-to-text should not have succeeded.",
            scrollToText("Zanetti Parmigiano Reggiano", 10).isSuccessful());

        // Attempt to scroll back to the item that is at the beginning of the list.
        // This will need at least 10 swipes, but now we allow only 5. Thus, it should fail.
        assertFalse(
            "Scroll-to-text should not have succeeded.",
            scrollToText("Abbaye de Belloc", 5).isSuccessful());
    }

    /**
     * Performs scrolling to an element specified by its class name.
     *
     */
    @Test
    public void scrollByClassNameTest() {
        startActivity(".preference.PreferencesFromCode");
        waitForElement(By.id("android:id/list"));

        // This page contains GUI elements of different classes (text, checkbox, switch).
        // However, in the portrait mode, all elements fit on one page. We need to rotate
        // the screen to the landscape mode to shorten the visible part of the list.
        String defaultOrientation = getScreenOrientation();
        rotateScreen("LANDSCAPE");

        try {
            String badClassName = "non.existent.ClassName";

            assertFalse(
                "Scroll-by-class-name should fail for non-existent element.",
                scrollToClassName(badClassName).isSuccessful());

            // At this point, we are at the end of the list, and the Switch element is off the screen.

            String goodClassName = android.widget.Switch.class.getName();

            assertFalse(
            "Element of type '" + goodClassName + "' should not be found in the list.",
            findElement(By.className(goodClassName)).isSuccessful());

            assertTrue(
                "Scroll-to-class-name should have succeeded.",
                scrollToClassName(goodClassName).isSuccessful());

            assertTrue(
                "Element of type '" + goodClassName + "' should now be found in the list.",
                findElement(By.className(goodClassName)).isSuccessful());
        } finally {
            rotateScreen(defaultOrientation);
        }
    }

    /**
     * Performs scrolling to an element identified by a UiSelector specification.
     *
     */
    @Test
    public void scrollByUiSelectorTest() {
        scrollToText("Views"); // Due to 'Views' option not visible on small screen
        Response response = findElement(By.accessibilityId("Views"));
        clickAndWaitForStaleness(response.getElementId());

        String uiSelectorSpec = "new UiSelector().textStartsWith(\"WebView\")";

        By by = By.androidUiAutomator(uiSelectorSpec);

        assertTrue(
            "Scroll-to-element should have succeeded.",
            scrollToElement(uiSelectorSpec).isSuccessful());

        assertTrue(
            by + " should be found in the list.",
            findElement(by).isSuccessful());
    }

    @Test
    @SkipHeadlessDevices
    public void screenshotTest() {
        Response response = findElement(By.accessibilityId("Accessibility"));
        clickAndWaitForStaleness(response.getElementId());
        waitForElement(By.accessibilityId("Custom View"));

        response = screenshot();
        String value = response.getValue(String.class);
        byte[] bytes = Base64.decode(value, Base64.NO_WRAP);
        Bitmap bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
        assertNotNull(bitmap);
    }

    @Test
    public void shouldBeAbleToUpdateSettings() {
        Response response = getSettings();
        JsonObject defaultSettings = response.getValue(JsonObject.class);
        Map<String, Object> settings = new HashMap<>();
        settings.put("actionAcknowledgmentTimeout", 123);
        settings.put("allowInvisibleElements", true);
        settings.put("ignoreUnimportantViews", true);
        settings.put("elementResponseAttributes", "text");
        settings.put("enableNotificationListener", false);
        settings.put("keyInjectionDelay", 10);
        settings.put("scrollAcknowledgmentTimeout", 300);
        settings.put("shouldUseCompactResponses", false);
        settings.put("waitForIdleTimeout", 50001);
        settings.put("waitForSelectorTimeout", 10);
        settings.put("shutdownOnPowerDisconnect", false);
        try {
            for (Map.Entry<String, Object> entry : settings.entrySet()) {
                updateSetting(entry.getKey(), entry.getValue());
            }
            response = getSettings();
            JsonObject jsonObject = response.getValue(JsonObject.class);
            for (Map.Entry<String, Object> entry : settings.entrySet()) {
                assertEquals(new Gson().toJsonTree(entry.getValue()), jsonObject.get(entry.getKey()));
            }
        } finally {
            updateSettings(defaultSettings);
        }
    }

    @Test
    public void shouldBeAbleToFindElementViaUiScrollableScrollIntoView() {
        startActivity(".view.List1");
        waitForElement(By.id("android:id/list"));
        for (String method : new String[]{
                ".scrollIntoView(new UiSelector().text(\"Beer Cheese\"))",
                ".scrollTextIntoView(\"Beer Cheese\")"}) {
            By androidUiAutomator = By.androidUiAutomator(
                    "new UiScrollable(new UiSelector().resourceId(\"android:id/list\"))" + method + ";");
            Response response = findElement(androidUiAutomator);
            assertTrue(androidUiAutomator + " should be found", response.isSuccessful());
        }
    }

    @Test
    public void uiScrollableFindsChildByDescriptionAndToleratesMissingScrollable() {
        startActivity(".view.ScrollBar1");
        waitForElement(By.accessibilityId("Lorem ipsum dolor sit amet."));
        for (String expression : new String[]{
                " new UiScrollable (new UiSelector().className (android.widget.ScrollView))"
                        + ".getChildByDescription ( new UiSelector() "
                        + ".className( android.widget.TextView ),\"Lorem ipsum dolor sit amet.\","
                        + "true ) ; ",
                // a missing scrollable must not throw
                "new UiScrollable(new UiSelector().text(\"test\"))"
                        + ".scrollIntoView(new UiSelector().text(\"Lorem ipsum dolor sit amet.\"))"}) {
            By androidUiAutomator = By.androidUiAutomator(expression);
            Response response = findElement(androidUiAutomator);
            assertTrue(androidUiAutomator + " should be found", response.isSuccessful());
        }
    }

    @Test
    public void shouldExtractDeviceInformation() {
        JsonObject info = getInfo().getValue(JsonObject.class);
        assertEquals(Build.MANUFACTURER, info.get("manufacturer").getAsString());
        assertEquals(Build.VERSION.RELEASE, info.get("platformVersion").getAsString());
        assertTrue(info.getAsJsonArray("networks").size() > 0);
    }

    @Test
    public void shouldExtractPackages() {
        JsonArray apps = getPackages().getValue(JsonArray.class);
        assertTrue(apps.size() > 0);
    }

}
