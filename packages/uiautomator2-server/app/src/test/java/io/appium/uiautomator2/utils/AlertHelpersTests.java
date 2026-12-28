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

import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;

import androidx.annotation.Nullable;
import androidx.test.uiautomator.BySelector;
import androidx.test.uiautomator.UiDevice;
import androidx.test.uiautomator.UiObject2;

import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;

import java.lang.reflect.Field;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import io.appium.uiautomator2.StaticMocks;
import io.appium.uiautomator2.model.AccessibleUiObject;
import io.appium.uiautomator2.model.internal.CustomUiDevice;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@RunWith(RobolectricTestRunner.class)
public class AlertHelpersTests {
    @Rule
    public final StaticMocks staticMocks = new StaticMocks();

    private static Pattern regularAlertTitleResIdPattern() {
        try {
            Field field = AlertHelpers.class.getDeclaredField("regularAlertTitleResIdPattern");
            field.setAccessible(true);
            return (Pattern) field.get(null);
        } catch (ReflectiveOperationException e) {
            throw new AssertionError("Unable to read regularAlertTitleResIdPattern", e);
        }
    }

    @Test
    public void shouldMatchAllKnownRegularAlertTitleIds() {
        Pattern pattern = regularAlertTitleResIdPattern();
        String[] matchingIds = {
                "android:id/alertTitle",
                "android:id/alert_title",
                "android:id/custom",
                "com.example.app:id/alertTitle",
                "com.example.app:id/alert_title",
                "com.example.app:id/custom"
        };
        for (String resId : matchingIds) {
            assertTrue(resId, pattern.matcher(resId).matches());
        }
    }

    @Test
    public void shouldNotMatchUnrelatedIds() {
        Pattern pattern = regularAlertTitleResIdPattern();
        String[] nonMatchingIds = {
                "alertTitle",
                "android:id/alertTitles",
                "android:id/alert_titles",
                "android:id/customView",
                "android:id/message",
                "android:id/permission_message"
        };
        for (String resId : nonMatchingIds) {
            assertFalse(resId, pattern.matcher(resId).matches());
        }
    }

    @Test
    public void shouldDismissAlertWithoutNegativeButton() {
        UiObject2 positive = button("android:id/button1");
        UiObject2 neutral = button("android:id/button3");
        AccessibilityNodeInfo alert = windowNode(windowInfo(1), true);
        mockWindows(alert);
        mockAlertButtons(alert, positive, neutral);

        AlertHelpers.handle(AlertHelpers.AlertAction.DISMISS, null);

        verify(neutral).click();
        verify(positive, never()).click();
    }

    @Test
    public void shouldSkipClosedWindowAboveAlert() {
        UiObject2 positive = button("android:id/button1");
        AccessibilityNodeInfo alert = windowNode(windowInfo(1), true);
        mockWindows(windowNode(windowInfo(2), false), alert);
        mockAlertButtons(alert, positive);

        AlertHelpers.handle(AlertHelpers.AlertAction.ACCEPT, null);

        verify(positive).click();
    }

    @Test
    public void shouldAcceptAlertThatIsNotInListOfWindows() {
        UiObject2 positive = button("android:id/button1");
        AccessibilityNodeInfo alert = windowNode(null, true);
        mockWindows(alert);
        mockAlertButtons(alert, positive);

        AlertHelpers.handle(AlertHelpers.AlertAction.ACCEPT, null);

        verify(positive).click();
    }

    private void mockWindows(AccessibilityNodeInfo... nodes) {
        UiDevice device = mock(UiDevice.class);
        when(device.findObjects(any(BySelector.class))).thenReturn(Collections.emptyList());
        staticMocks.mock(Device.class).when(Device::getUiDevice).thenReturn(device);
        List<AccessibleUiObject> objects = Arrays.stream(nodes)
                .map(node -> new AccessibleUiObject(mock(UiObject2.class), node))
                .collect(Collectors.toList());
        staticMocks.mock(AccessibleUiObject.class)
                .when(() -> AccessibleUiObject.toAccessibleUiObjects(any())).thenReturn(objects);
    }

    private void mockAlertButtons(AccessibilityNodeInfo alert, UiObject2... buttons) {
        UiObject2 window = mock(UiObject2.class);
        when(window.findObjects(any())).thenReturn(Arrays.asList(buttons));
        CustomUiDevice device = mock(CustomUiDevice.class);
        when(device.findObject(alert)).thenReturn(new AccessibleUiObject(window, alert));
        staticMocks.mock(CustomUiDevice.class).when(CustomUiDevice::getInstance).thenReturn(device);
    }

    private static AccessibilityWindowInfo windowInfo(int layer) {
        AccessibilityWindowInfo window = mock(AccessibilityWindowInfo.class);
        when(window.getLayer()).thenReturn(layer);
        return window;
    }

    private static AccessibilityNodeInfo windowNode(@Nullable AccessibilityWindowInfo window, boolean isOpen) {
        AccessibilityNodeInfo node = mock(AccessibilityNodeInfo.class);
        when(node.getWindowId()).thenReturn(System.identityHashCode(node));
        when(node.getWindow()).thenReturn(window);
        when(node.getViewIdResourceName()).thenReturn("android:id/alertTitle");
        when(node.refresh()).thenReturn(isOpen);
        return node;
    }

    private static UiObject2 button(String resourceId) {
        UiObject2 button = mock(UiObject2.class);
        when(button.getResourceName()).thenReturn(resourceId);
        return button;
    }
}
