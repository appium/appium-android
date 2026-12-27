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

package io.appium.uiautomator2.utils;

import android.util.Log;
import android.view.accessibility.AccessibilityWindowInfo;

import androidx.annotation.Nullable;
import androidx.test.uiautomator.By;
import androidx.test.uiautomator.BySelector;
import androidx.test.uiautomator.StaleObjectException;
import androidx.test.uiautomator.UiObject2;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.NavigableSet;
import java.util.Objects;
import java.util.Optional;
import java.util.TreeSet;
import java.util.regex.Pattern;

import io.appium.uiautomator2.common.exceptions.InvalidElementStateException;
import io.appium.uiautomator2.common.exceptions.NoAlertOpenException;

import static android.text.TextUtils.join;
import static io.appium.uiautomator2.utils.Device.getUiDevice;

public class AlertHelpers {
    private static final String TAG = AlertHelpers.class.getSimpleName();

    private static final String regularAlertButtonResIdPrefix = "android:id/button";
    private static final Pattern regularAlertButtonResIdPattern =
            Pattern.compile("^" + regularAlertButtonResIdPrefix + "\\d+$");
    private static final String alertContentResId = "android:id/content";
    private static final String regularAlertTitleIds = "alertTitle|alert_title";
    private static final String permissionAlertTitleIds = "permission_message";
    private static final String alertPanelIds = "contentPanel|buttonPanel|customPanel";
    private static final String customViewId = "custom";
    private static final Pattern regularAlertTitleResIdPattern =
            resIdPattern(regularAlertTitleIds, customViewId);
    private static final Pattern permissionAlertTitleResIdPattern = resIdPattern(permissionAlertTitleIds);
    // One search for all ids, because clients poll for alerts
    private static final BySelector possibleAlertWindowSelector = By.depth(0).hasDescendant(By.res(
            resIdPattern(regularAlertTitleIds, permissionAlertTitleIds, alertPanelIds, customViewId)));
    private static final BySelector customViewSelector = By.res(resIdPattern(customViewId));
    private static final BySelector[] alertSelectors = {
            // One id is not enough: the soft keyboard has a parentPanel, the share sheet has a contentPanel
            By.res(resIdPattern("parentPanel")).hasDescendant(By.res(resIdPattern(alertPanelIds))),
            By.res(resIdPattern(regularAlertTitleIds, permissionAlertTitleIds)),
            By.depth(0).hasDescendant(customViewSelector).hasDescendant(By.res(regularAlertButtonResIdPattern))
    };
    private static final Pattern permissionAlertButtonResIdPattern =
            Pattern.compile(".+:id/permission_\\w+_button$");
    private static final Pattern alertElementsResIdPattern = Pattern.compile(".+:id/.+");
    private static final Pattern allowButtonResIdPattern =
            Pattern.compile("^(.*[^a-z])allow([^a-z].*)$", Pattern.CASE_INSENSITIVE);
    private static final Pattern denyButtonResIdPattern =
            Pattern.compile("^(.*[^a-z])deny([^a-z].*)$", Pattern.CASE_INSENSITIVE);

    private static Pattern resIdPattern(String... ids) {
        return Pattern.compile(".+:id/(" + String.join("|", ids) + ")$");
    }

    private static String buttonResIdByIdx(int index) {
        return String.format("%s%s", regularAlertButtonResIdPrefix, index);
    }

    /**
     * Finds the topmost window with an alert, because other windows can have the same ids.
     */
    private static Alert getAlert() {
        Device.waitForIdle();

        final List<UiObject2> windows = getUiDevice().findObjects(possibleAlertWindowSelector);
        final UiObject2 window = findTopmostWindow(windows, alertSelectors)
                // A view of an activity can have the id "custom" too, so this id alone is the last choice
                .orElseGet(() -> findTopmostWindow(windows, customViewSelector)
                        .orElseThrow(NoAlertOpenException::new));
        final AlertType type = getAlertType(window);
        Log.d(TAG, String.format("%s alert has been detected", type));
        return new Alert(type, window);
    }

    private static Optional<UiObject2> findTopmostWindow(List<UiObject2> windows, BySelector... selectors) {
        return windows.stream()
                .filter(window -> Arrays.stream(selectors).anyMatch(window::hasObject))
                .max(Comparator.comparingInt(AlertHelpers::getLayer));
    }

    private static int getLayer(UiObject2 window) {
        final AccessibilityWindowInfo info = window.getAccessibilityNodeInfo().getWindow();
        return info == null ? -1 : info.getLayer();
    }

    private static AlertType getAlertType(UiObject2 window) {
        return window.hasObject(By.res(permissionAlertTitleResIdPattern))
                && !window.hasObject(By.res(regularAlertTitleResIdPattern))
                ? AlertType.PERMISSION
                : AlertType.REGULAR;
    }

    @Nullable
    private static UiObject2 filterButtonByLabel(Collection<UiObject2> buttons, String label) {
        return buttons.stream()
                .filter(button -> Objects.equals(button.getText(), label))
                .findFirst()
                .orElse(null);
    }

    @Nullable
    private static UiObject2 getRegularAlertButton(
            UiObject2 window, AlertAction action, @Nullable String buttonLabel) {
        final Map<String, UiObject2> alertButtonsMapping = new HashMap<>();
        final NavigableSet<Integer> buttonIndexes = new TreeSet<>();
        for (final UiObject2 button : window.findObjects(By.res(regularAlertButtonResIdPattern))) {
            final String resId = button.getResourceName();
            alertButtonsMapping.put(resId, button);
            buttonIndexes.add(Integer.parseInt(resId.substring(regularAlertButtonResIdPrefix.length())));
        }
        if (alertButtonsMapping.isEmpty()) {
            return null;
        }
        Log.d(TAG, String.format("Found %d buttons on the alert", alertButtonsMapping.size()));

        if (buttonLabel != null) {
            return filterButtonByLabel(alertButtonsMapping.values(), buttonLabel);
        }

        final int firstIdx = buttonIndexes.first();
        // There is no button2 if the alert only has positive and neutral buttons
        final Integer nextIdx = buttonIndexes.higher(firstIdx);
        return alertButtonsMapping.get(buttonResIdByIdx(
                action == AlertAction.ACCEPT || nextIdx == null ? firstIdx : nextIdx));
    }

    @Nullable
    private static UiObject2 getPermissionAlertButton(
            UiObject2 window, AlertAction action, @Nullable String buttonLabel) {
        final List<UiObject2> buttons = window.findObjects(By.res(permissionAlertButtonResIdPattern));
        if (buttons.isEmpty()) {
            return null;
        }
        Log.d(TAG, String.format("Found %d buttons on the alert", buttons.size()));

        if (buttonLabel != null) {
            return filterButtonByLabel(buttons, buttonLabel);
        }

        if (action == AlertAction.ACCEPT) {
            if (buttons.size() > 1) {
                return buttons.stream()
                        .filter(button -> allowButtonResIdPattern.matcher(button.getResourceName()).matches())
                        .peek(button -> Log.d(
                                TAG, String.format("Matched the button with resource id '%s' for ACCEPT action",
                                button.getResourceName()))
                        )
                        .findFirst()
                        .orElseGet(() -> buttons.get(1));
            }
            return buttons.get(0);
        }
        if (action == AlertAction.DISMISS) {
            if (buttons.size() > 1) {
                return buttons.stream()
                        .filter(button -> denyButtonResIdPattern.matcher(button.getResourceName()).matches())
                        .peek(button -> Log.d(
                                TAG, String.format("Matched the button with resource id '%s' for DISMISS action",
                                button.getResourceName()))
                        )
                        .findFirst()
                        .orElseGet(() -> buttons.get(0));
            }
            return buttons.get(0);
        }
        return null;
    }

    /**
     * Accept or dismiss on-screen alert.
     *
     * @param action      either ACCEPT or DISMISS
     * @param buttonLabel if this parameter is set then the method
     *                    will look for the dialog button with this particular
     *                    text instead of the default one (usually it is the first button
     *                    for ACCEPT and the last one for DISMISS action)
     * @return the actual label of the clicked button
     * @throws NoAlertOpenException         if no dialog is present on the screen
     * @throws InvalidElementStateException if no matching button can be found
     */
    public static String handle(AlertAction action, @Nullable String buttonLabel) {
        try {
            return handleAlert(getAlert(), action, buttonLabel);
        } catch (StaleObjectException e) {
            throw new NoAlertOpenException();
        }
    }

    private static String handleAlert(Alert alert, AlertAction action, @Nullable String buttonLabel) {
        final UiObject2 dstButton = alert.type == AlertType.REGULAR
                ? getRegularAlertButton(alert.window, action, buttonLabel)
                : getPermissionAlertButton(alert.window, action, buttonLabel);
        if (dstButton == null) {
            throw new InvalidElementStateException("The expected button cannot be detected on the alert");
        }

        final String actualLabel = dstButton.getText();
        Logger.info(String.format("Clicking alert button '%s' in order to %s it",
                actualLabel, action.name().toLowerCase()));
        dstButton.click();
        return actualLabel;
    }

    /**
     * @return The actual text of the on-screen dialog. An empty
     * string is going to be returned if the dialog contains no text.
     * @throws NoAlertOpenException if no dialog is present on the screen
     */
    public static String getText() {
        try {
            return getAlertText(getAlert());
        } catch (StaleObjectException e) {
            throw new NoAlertOpenException();
        }
    }

    private static String getAlertText(Alert alert) {
        final UiObject2 alertRoot = alert.window.findObject(By.res(alertContentResId));
        if (alertRoot == null) {
            Log.w(TAG, "Alert content container is missing");
            throw new NoAlertOpenException();
        }

        final List<String> result = new ArrayList<>();
        final List<UiObject2> alertElements = alertRoot.findObjects(By.res(alertElementsResIdPattern));
        Log.d(TAG, String.format("Detected %d alert elements", alertElements.size()));
        final String alertButtonsResIdPattern = alert.type == AlertType.REGULAR
                ? regularAlertButtonResIdPattern.toString()
                : permissionAlertButtonResIdPattern.toString();
        for (final UiObject2 element : alertElements) {
            final String resName = element.getResourceName();
            if (resName == null || resName.matches(alertButtonsResIdPattern)) {
                continue;
            }

            final String text = element.getText();
            if (StringHelpers.isBlank(text)) {
                continue;
            }

            result.add(text);
        }
        return join("\n", result);
    }

    private static class Alert {
        final AlertType type;
        final UiObject2 window;

        Alert(AlertType type, UiObject2 window) {
            this.type = type;
            this.window = window;
        }
    }

    public enum AlertAction {
        ACCEPT, DISMISS
    }

    public enum AlertType {
        REGULAR, PERMISSION
    }
}
