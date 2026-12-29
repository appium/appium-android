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


import android.content.Context;
import android.content.Intent;
import android.view.WindowManager;

import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.uiautomator.BySelector;
import androidx.test.uiautomator.UiObject2;
import androidx.test.uiautomator.Until;

import com.google.gson.JsonObject;

import org.junit.Test;

import io.appium.uiautomator2.model.By;
import io.appium.uiautomator2.test.R;
import io.appium.uiautomator2.unittest.fixture.AlertActivity;
import io.appium.uiautomator2.unittest.test.internal.BaseTest;
import io.appium.uiautomator2.unittest.test.internal.Response;
import io.netty.handler.codec.http.HttpResponseStatus;

import static io.appium.uiautomator2.unittest.test.internal.TestUtils.waitForElement;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.acceptAlert;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.dismissAlert;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.findElement;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.getAlertText;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.getSettings;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.source;
import static io.appium.uiautomator2.unittest.test.internal.commands.DeviceCommands.updateSettings;
import static io.appium.uiautomator2.unittest.test.internal.commands.ElementCommands.click;
import static io.appium.uiautomator2.unittest.test.internal.commands.ElementCommands.getText;
import static io.appium.uiautomator2.utils.Device.getUiDevice;
import static org.hamcrest.CoreMatchers.startsWith;
import static org.hamcrest.MatcherAssert.assertThat;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class AlertCommandsTest extends BaseTest {

    private void setupView() {
        startActivity(".app.AlertDialogSamples");
        waitForElement(By.accessibilityId("List dialog"));
    }

    @Test
    public void verifyAcceptingAnAlert() {
        setupView();

        Response response = findElement(By.accessibilityId("OK Cancel dialog with a long message"));
        clickAndWaitForStaleness(response.getElementId());

        response = acceptAlert(null);
        assertTrue(response.isSuccessful());
    }

    @Test
    public void verifyDismissingAnAlertWithButton() {
        setupView();

        Response response = findElement(By.accessibilityId("OK Cancel dialog with a long message"));
        clickAndWaitForStaleness(response.getElementId());

        // The button label case depends on the platform theme ("CANCEL" or "Cancel"),
        // so read the negative button label from the alert instead of guessing it
        // from the API level.
        response = waitForElement(By.id("android:id/button2"));
        String cancelLabel = getText(response.getElementId()).getValue(String.class);
        assertTrue("Cancel".equalsIgnoreCase(cancelLabel));

        response = dismissAlert(cancelLabel);
        assertTrue(response.isSuccessful());
    }

    @Test
    public void verifyGettingAlertText() {
        setupView();

        Response response = findElement(By.accessibilityId("OK Cancel dialog with a message"));
        clickAndWaitForStaleness(response.getElementId());

        response = getAlertText();
        assertTrue(response.isSuccessful());
        assertThat(response.getValue(String.class), startsWith("Lorem ipsum dolor"));
    }

    @Test
    public void verifyHandlingAnAlertWithoutTitle() {
        startActivity(".app.SecureDialogActivity");
        Response response = waitForElement(By.accessibilityId("Show secure dialog"));
        assertEquals(HttpResponseStatus.NOT_FOUND.code(), getAlertText().code());

        click(response.getElementId());
        waitForElement(By.id("android:id/button1"));
        assertEquals("I am a secure dialog!", getAlertText().getValue(String.class));

        assertTrue(acceptAlert(null).isSuccessful());
        waitForElement(By.accessibilityId("Show secure dialog"));
        assertEquals(HttpResponseStatus.NOT_FOUND.code(), getAlertText().code());
    }

    @Test
    public void verifyHandlingAnAlertIfUnimportantViewsAreIgnored() {
        startActivity(".app.SecureDialogActivity");
        click(waitForElement(By.accessibilityId("Show secure dialog")).getElementId());
        waitForElement(By.id("android:id/button1"));

        JsonObject settings = new JsonObject();
        settings.addProperty("ignoreUnimportantViews", true);
        settings.addProperty("enableMultiWindows", true);
        settings.addProperty("waitForIdleTimeout", 0);
        settings.addProperty("deferAccessibilityCacheReset", true);
        JsonObject defaultSettings = getSettings().getValue(JsonObject.class);
        defaultSettings.keySet().retainAll(settings.keySet());
        Response restoreResponse;
        try {
            assertTrue(updateSettings(settings).isSuccessful());
            // With these settings the second page source does not reset the accessibility cache
            for (int i = 0; i < 2; i++) {
                assertEquals("I am a secure dialog!", getAlertText().getValue(String.class));
                String source = source().getValue(String.class);
                assertTrue(source.contains("I am a secure dialog!"));
                assertFalse(source.contains("android:id/parentPanel"));
            }
            assertEquals(HttpResponseStatus.NOT_FOUND.code(),
                    findElement(By.id("android:id/parentPanel")).code());
            assertTrue(acceptAlert(null).isSuccessful());
            waitForElement(By.accessibilityId("Show secure dialog"));

            // A missing alert must also restore compression before the next page source.
            assertEquals(HttpResponseStatus.NOT_FOUND.code(), getAlertText().code());
            String activitySource = source().getValue(String.class);
            assertTrue(activitySource.contains("Show secure dialog"));
            assertFalse(activitySource.contains("resource-id=\"android:id/content\""));
        } finally {
            restoreResponse = updateSettings(defaultSettings);
        }
        assertTrue(restoreResponse.isSuccessful());
    }

    @Test
    public void verifyAlertWithoutTitleOverTheSameButtonIds() {
        verifyAlertOverTheSameButtonIds(null, "Delete this item?");
    }

    @Test
    public void verifyAlertWithTitleOverTheSameButtonIds() {
        verifyAlertOverTheSameButtonIds("Warning", "Warning\nDelete this item?");
    }

    @Test
    public void verifyCustomDialogWithAlertTitleOverAlert() {
        verifyTwoAlerts(R.id.alert_title, 0, true);
    }

    @Test
    public void verifyCustomDialogWithoutFocusOverAlert() {
        verifyTwoAlerts(R.id.alert_title, WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, true);
    }

    @Test
    public void verifyCustomDialogWithCustomViewOverAlert() {
        verifyTwoAlerts(android.R.id.custom, 0, true);
    }

    @Test
    public void verifyAlertOverCustomDialogWithAlertTitle() {
        verifyTwoAlerts(R.id.alert_title, 0, false);
    }

    @Test
    public void verifyAlertWithOnlyCustomViewOverAlert() {
        openAlertUnderCustomDialogWithoutButton(android.R.id.text1, true);
        assertEquals("Custom text", getAlertText().getValue(String.class));
        getUiDevice().pressBack();
        verifyTopmostOfTwoAlerts(false);
    }

    @Test
    public void verifyAlertUnderWindowWithCustomView() {
        openAlertUnderCustomDialogWithoutButton(android.R.id.custom, false);
        verifyTopmostOfTwoAlerts(false);
        getUiDevice().pressBack();
    }

    private void openAlertUnderCustomDialogWithoutButton(int textId, boolean hasPanels) {
        openAlerts(new Intent()
                .putExtra(AlertActivity.CUSTOM_DIALOG_TEXT_ID, textId)
                .putExtra(AlertActivity.HAS_CUSTOM_DIALOG_BUTTON, false)
                .putExtra(AlertActivity.HAS_CUSTOM_DIALOG_PANELS, hasPanels)
                .putExtra(AlertActivity.IS_CUSTOM_DIALOG_ON_TOP, true), 1);
        assertTrue(getUiDevice().wait(
                Until.hasObject(androidx.test.uiautomator.By.text("Custom text")), 5000));
    }

    private void verifyAlertOverTheSameButtonIds(String title, String expectedText) {
        openAlerts(new Intent().putExtra(AlertActivity.TITLE, title), 1);
        assertEquals(expectedText, getAlertText().getValue(String.class));
        assertButtonIsClicked("Alert", acceptAlert(null));
        getUiDevice().pressBack();

        openAlerts(new Intent().putExtra(AlertActivity.TITLE, title), 1);
        assertButtonIsClicked("Alert", dismissAlert(null));
        getUiDevice().pressBack();
    }

    private void verifyTwoAlerts(
            int customDialogTextId, int customDialogFlags, boolean isCustomDialogOnTop) {
        openAlerts(new Intent()
                .putExtra(AlertActivity.CUSTOM_DIALOG_TEXT_ID, customDialogTextId)
                .putExtra(AlertActivity.CUSTOM_DIALOG_FLAGS, customDialogFlags)
                .putExtra(AlertActivity.IS_CUSTOM_DIALOG_ON_TOP, isCustomDialogOnTop), 2);
        verifyTopmostOfTwoAlerts(isCustomDialogOnTop);
        waitForAlerts(1);
        verifyTopmostOfTwoAlerts(!isCustomDialogOnTop);
        getUiDevice().pressBack();
    }

    private void verifyTopmostOfTwoAlerts(boolean isCustomDialog) {
        assertEquals(isCustomDialog ? "Custom text" : "Delete this item?",
                getAlertText().getValue(String.class));
        assertButtonIsClicked(isCustomDialog ? "Custom" : "Alert", acceptAlert(null));
    }

    private void openAlerts(Intent intent, int count) {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        context.startActivity(intent.setClass(context, AlertActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
        waitForAlerts(count);
    }

    private void waitForAlerts(int count) {
        BySelector button = androidx.test.uiautomator.By.res("android:id/button1");
        assertTrue("The activity and all alerts must be visible",
                getUiDevice().wait(device -> device.findObjects(button).size() == count + 1, 5000));
    }

    private void assertButtonIsClicked(String expectedLabel, Response response) {
        assertTrue(response.isSuccessful());
        UiObject2 clicked = getUiDevice()
                .wait(Until.findObject(androidx.test.uiautomator.By.desc("clicked")), 5000);
        clicked.wait(Until.textEquals(expectedLabel), 5000);
        assertEquals(expectedLabel, clicked.getText());
    }

    @Test
    public void verifyExceptionIfNoAlertPresent() {
        setupView();

        Response response = getAlertText();
        assertEquals(response.code(), HttpResponseStatus.NOT_FOUND.code());
    }
}
