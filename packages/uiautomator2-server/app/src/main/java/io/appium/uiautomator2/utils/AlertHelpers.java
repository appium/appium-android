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
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;

import androidx.annotation.Nullable;
import androidx.test.uiautomator.By;
import androidx.test.uiautomator.BySelector;
import androidx.test.uiautomator.StaleObjectException;
import androidx.test.uiautomator.UiObject2;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.NavigableSet;
import java.util.Objects;
import java.util.TreeSet;
import java.util.function.Supplier;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import io.appium.uiautomator2.common.exceptions.InvalidElementStateException;
import io.appium.uiautomator2.common.exceptions.NoAlertOpenException;
import io.appium.uiautomator2.core.UiAutomatorBridge;
import io.appium.uiautomator2.model.AccessibleUiObject;
import io.appium.uiautomator2.model.internal.CustomUiDevice;
import io.appium.uiautomator2.model.settings.CompressedLayoutHierarchy;
import io.appium.uiautomator2.model.settings.Settings;

import static android.text.TextUtils.join;
import static io.appium.uiautomator2.model.AccessibleUiObject.toAccessibleUiObjects;
import static io.appium.uiautomator2.model.BySelectorHelper.applyCurrentDisplay;
import static io.appium.uiautomator2.utils.Device.getUiDevice;

public class AlertHelpers {
    private static final String TAG = AlertHelpers.class.getSimpleName();

    private static final String regularAlertButtonResIdPrefix = "android:id/button";
    private static final Pattern regularAlertButtonResIdPattern =
            Pattern.compile("^" + regularAlertButtonResIdPrefix + "\\d+$");
    private static final String alertContentResId = "android:id/content";
    private static final String regularAlertTitleIds = "alertTitle|alert_title";
    private static final String permissionAlertTitleIds = "permission_message";
    private static final String alertParentPanelId = "parentPanel";
    private static final String alertPanelIds = "contentPanel|buttonPanel|customPanel";
    private static final String customViewId = "custom";
    private static final Pattern regularAlertTitleResIdPattern =
            resIdPattern(regularAlertTitleIds, customViewId);
    private static final Pattern permissionAlertTitleResIdPattern = resIdPattern(permissionAlertTitleIds);
    private static final Pattern alertTitleResIdPattern =
            resIdPattern(regularAlertTitleIds, permissionAlertTitleIds);
    private static final Pattern alertParentPanelResIdPattern = resIdPattern(alertParentPanelId);
    private static final Pattern alertPanelResIdPattern = resIdPattern(alertPanelIds);
    private static final Pattern customViewResIdPattern = resIdPattern(customViewId);
    private static final BySelector alertIdsSelector = By.res(resIdPattern(regularAlertTitleIds,
            permissionAlertTitleIds, alertParentPanelId, alertPanelIds, customViewId, "button\\d+"));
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
     * The content and the parent panel of an alert are not in the hierarchy if unimportant views are ignored.
     */
    private static <T> T withFullHierarchy(Supplier<T> action) {
        if (!Settings.get(CompressedLayoutHierarchy.class).getValue()) {
            return action.get();
        }
        getUiDevice().setCompressedLayoutHierarchy(false);
        try {
            return action.get();
        } finally {
            getUiDevice().setCompressedLayoutHierarchy(true);
            // The setter only stores the value, and AXWindowHelpers#getWindows does not apply it
            UiAutomatorBridge.getInstance().getUiAutomation();
        }
    }

    /**
     * Finds the topmost window with an alert, because other windows can have the same ids.
     */
    private static Alert getAlert() {
        Device.waitForIdle();

        final List<PossibleAlert> windows = findPossibleAlerts();
        final Alert alert = Stream.concat(
                        windows.stream().filter(PossibleAlert::isAlert),
                        // A view of an activity can have the id "custom" too, so this id alone is the last choice
                        windows.stream().filter(PossibleAlert::hasCustomView))
                .map(PossibleAlert::toAlert)
                .filter(Objects::nonNull)
                .findFirst()
                .orElseThrow(NoAlertOpenException::new);
        Log.d(TAG, String.format("%s alert has been detected", alert.type));
        return alert;
    }

    /**
     * Finds the windows with ids of an alert, the topmost one first. The ids are read from the nodes
     * of one search, because each call of a UiObject2 waits for idle and fails if its window is closed.
     */
    private static List<PossibleAlert> findPossibleAlerts() {
        // Layers are numbered per display. A selector accepts a display id only once, so it is copied
        final BySelector selector = applyCurrentDisplay(By.copy(alertIdsSelector));
        return toAccessibleUiObjects(getUiDevice().findObjects(selector)).stream()
                .map(AccessibleUiObject::getInfo)
                .collect(Collectors.groupingBy(AccessibilityNodeInfo::getWindowId))
                .values().stream()
                .map(PossibleAlert::new)
                .sorted(Comparator.comparingInt((PossibleAlert window) -> window.layer).reversed())
                .collect(Collectors.toList());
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
            return withFullHierarchy(() -> handleAlert(getAlert(), action, buttonLabel));
        } catch (StaleObjectException e) {
            throw new NoAlertOpenException();
        }
    }

    /**
     * @return The actual text of the on-screen dialog. An empty
     * string is going to be returned if the dialog contains no text.
     * @throws NoAlertOpenException if no dialog is present on the screen
     */
    public static String getText() {
        try {
            return withFullHierarchy(() -> getAlertText(getAlert()));
        } catch (StaleObjectException e) {
            throw new NoAlertOpenException();
        }
    }

    private static class PossibleAlert {
        final AccessibilityNodeInfo node;
        final int layer;
        final List<String> resIds;

        PossibleAlert(List<AccessibilityNodeInfo> nodes) {
            this.node = nodes.get(0);
            // The active window can be missing in the list of windows, for example during a rotation
            final AccessibilityWindowInfo window = node.getWindow();
            this.layer = window == null ? -1 : window.getLayer();
            this.resIds = nodes.stream()
                    .map(AccessibilityNodeInfo::getViewIdResourceName)
                    .collect(Collectors.toList());
        }

        boolean isAlert() {
            // One of the panels is not enough: the soft keyboard has a parentPanel, the share sheet a contentPanel
            return hasId(alertParentPanelResIdPattern) && hasId(alertPanelResIdPattern)
                    || hasId(alertTitleResIdPattern)
                    || hasCustomView() && hasId(regularAlertButtonResIdPattern);
        }

        boolean hasCustomView() {
            return hasId(customViewResIdPattern);
        }

        private boolean hasId(Pattern resIdPattern) {
            return resIds.stream().anyMatch(resId -> resIdPattern.matcher(resId).matches());
        }

        /**
         * @return null if the window is closed
         */
        @Nullable
        Alert toAlert() {
            final AccessibilityNodeInfo root = getRoot(node);
            if (!root.refresh()) {
                return null;
            }
            final AlertType type = hasId(permissionAlertTitleResIdPattern) && !hasId(regularAlertTitleResIdPattern)
                    ? AlertType.PERMISSION
                    : AlertType.REGULAR;
            return new Alert(type, (UiObject2) CustomUiDevice.getInstance().findObject(root).getValue());
        }

        private static AccessibilityNodeInfo getRoot(AccessibilityNodeInfo node) {
            final AccessibilityNodeInfo parent = node.getParent();
            return parent == null ? node : getRoot(parent);
        }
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
