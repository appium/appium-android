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

package io.appium.uiautomator2.model;

import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Toast;

import androidx.test.uiautomator.StaleObjectException;
import androidx.test.uiautomator.UiObject2;

import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;

import io.appium.uiautomator2.StaticMocks;
import io.appium.uiautomator2.common.exceptions.StaleElementReferenceException;
import io.appium.uiautomator2.core.AxNodeInfoHelper;
import io.appium.uiautomator2.model.internal.CustomUiDevice;
import io.appium.uiautomator2.model.settings.ElementResponseAttributes;
import io.appium.uiautomator2.model.settings.Settings;
import io.appium.uiautomator2.model.settings.ShouldUseCompactResponses;
import io.appium.uiautomator2.utils.Attribute;
import io.appium.uiautomator2.utils.ElementLocationHelpers;
import io.appium.uiautomator2.utils.NodeInfoList;

import static io.appium.uiautomator2.utils.ReflectionUtils.setField;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * Toast elements wrap the nodes the page source builds from toast messages. UiObject2 cannot
 * refresh such a node, so its attributes have to be readable without it while the toast is reported.
 */
@RunWith(RobolectricTestRunner.class)
@Config(manifest = Config.NONE, sdk = 28)
public class ToastElementTests {
    private static final By LOCATOR = By.xpath("//android.widget.Toast");

    @Rule
    public final StaticMocks staticMocks = new StaticMocks();

    private final List<CharSequence> shownToasts = new ArrayList<>(Arrays.asList("Saved", "My App"));
    private final ElementsCache cache = new ElementsCache(10);
    private final List<AccessibilityNodeInfo> toastNodes = new ArrayList<>();

    @Before
    public void setup() {
        NotificationListener listener = mock(NotificationListener.class);
        when(listener.getToastMessage()).thenReturn(shownToasts);
        when(listener.isToastShown(any())).thenCallRealMethod();
        staticMocks.mock(NotificationListener.class)
                .when(NotificationListener::getInstance).thenReturn(listener);
        UiElementSnapshot tree = UiElementSnapshot.take(new AccessibilityNodeInfo[0], shownToasts,
                EnumSet.noneOf(Attribute.class));
        for (UiElementSnapshot toast : tree.getChildren()) {
            toastNodes.add(toast.getNode());
        }
    }

    @After
    public void tearDown() {
        for (AccessibilityNodeInfo node : toastNodes) {
            AxNodeInfoHelper.recycleSafely(node);
        }
        Settings.get(ShouldUseCompactResponses.class).reset();
        Settings.get(ElementResponseAttributes.class).reset();
    }

    /** The same object as CustomUiDevice builds for a node matched by XPath */
    private static UiObject2 toUiObject2(AccessibilityNodeInfo node) throws Exception {
        // The real object fails like this on every call, because the node cannot be refreshed
        UiObject2 result = mock(UiObject2.class, invocation -> {
            throw new StaleObjectException();
        });
        Field cachedNode = UiObject2.class.getDeclaredField("mCachedNode");
        cachedNode.setAccessible(true);
        cachedNode.set(result, node);
        return result;
    }

    private AndroidElement cacheToast(int index, boolean isSingleMatch) throws Exception {
        AccessibilityNodeInfo node = toastNodes.get(index);
        AndroidElement element = ElementsCache.toAndroidElement(
                new AccessibleUiObject(toUiObject2(node), node), isSingleMatch, LOCATOR, null);
        cache.put(element);
        return element;
    }

    /** Makes the XPath lookup match the given toast node */
    private void matchByXPath(AccessibilityNodeInfo node) throws Exception {
        AccessibleUiObject match = new AccessibleUiObject(toUiObject2(node), node);
        NodeInfoList matches = new NodeInfoList();
        matches.add(node);
        staticMocks.mock(ElementLocationHelpers.class)
                .when(() -> ElementLocationHelpers.getXPathNodeMatch(any(), any(), anyBoolean()))
                .thenReturn(matches);
        CustomUiDevice device = mock(CustomUiDevice.class);
        when(device.findObject(any())).thenReturn(match);
        staticMocks.mock(CustomUiDevice.class)
                .when(CustomUiDevice::getInstance).thenReturn(device);
    }

    @Test
    public void toastFromMultipleMatchesStaysUsableWhileShown() throws Exception {
        AndroidElement first = cacheToast(0, false);
        AndroidElement second = cacheToast(1, false);
        assertSame(first, cache.get(first.getId()));
        assertSame(second, cache.get(second.getId()));
        assertEquals("Saved", first.getText());
        assertEquals("My App", second.getText());
    }

    @Test
    public void toastReportsItsPageSourceAttributes() throws Exception {
        AndroidElement toast = cache.get(cacheToast(0, true).getId());
        assertEquals("true", toast.getAttribute("displayed"));
        assertEquals("android.widget.Toast", toast.getAttribute("class"));
        assertEquals("com.android.settings", toast.getAttribute("package"));
        assertEquals("Saved", toast.getAttribute("text"));
    }

    @Test
    public void toastHasNoContentDescription() throws Exception {
        AndroidElement toast = cache.get(cacheToast(0, true).getId());
        assertNull(toast.getContentDesc());
        assertNull(toast.getAttribute("content-desc"));
    }

    @Test
    public void toastIsFoundWithFullResponses() throws Exception {
        Settings.get(ShouldUseCompactResponses.class).update(false);
        Map<?, ?> model = (Map<?, ?>) cacheToast(0, true).toModel();
        assertEquals("Saved", model.get("text"));
        assertTrue(model.containsKey("name"));
        assertNull(model.get("name"));
    }

    @Test
    public void toastThatExpiresRightAfterLookupDoesNotFailIt() throws Exception {
        Settings.get(ShouldUseCompactResponses.class).update(false);
        Settings.get(ElementResponseAttributes.class).update("text,name");
        AndroidElement toast = cacheToast(0, false);
        shownToasts.clear();
        Map<?, ?> model = (Map<?, ?>) toast.toModel();
        assertEquals("Saved", model.get("text"));
        assertTrue(model.containsKey("name"));
        assertThrows(StaleElementReferenceException.class, () -> cache.get(toast.getId()));
    }

    @Test
    public void toastStaysOutOfReachForActions() throws Exception {
        AndroidElement toast = cacheToast(0, true);
        assertThrows(StaleObjectException.class, toast::getBounds);
        assertThrows(StaleObjectException.class, toast::click);
        assertThrows(StaleObjectException.class, () -> toast.getAttribute("bounds"));
        assertThrows(StaleObjectException.class, () -> toast.getAttribute("enabled"));
    }

    @Test
    public void viewWithToastClassIsNotTakenForToast() throws Exception {
        AccessibilityNodeInfo node = AccessibilityNodeInfo.obtain();
        toastNodes.add(node);
        node.setClassName(Toast.class.getName());
        node.setText("Not a toast");
        // A view has a place in a window, unlike the nodes built from toast messages
        setField("mSourceNodeId", 1L, node);
        setField("mWindowId", 1, node);
        UiObject2 view = mock(UiObject2.class);
        Field cachedNode = UiObject2.class.getDeclaredField("mCachedNode");
        cachedNode.setAccessible(true);
        cachedNode.set(view, node);
        when(view.getAccessibilityNodeInfo()).thenReturn(node);
        AndroidElement element = ElementsCache.toAndroidElement(
                new AccessibleUiObject(view, node), false, LOCATOR, null);
        cache.put(element);

        assertSame(element, cache.get(element.getId()));
        assertEquals("Not a toast", element.getText());
    }

    @Test
    public void toastGetsStaleAfterItsMessageIsCleared() throws Exception {
        AndroidElement toast = cacheToast(0, false);
        shownToasts.clear();
        assertThrows(StaleElementReferenceException.class, () -> cache.get(toast.getId()));
    }

    @Test
    public void expiredToastIsNotReplacedByAnotherOne() throws Exception {
        AndroidElement first = cacheToast(0, true);
        shownToasts.remove("Saved");
        matchByXPath(toastNodes.get(1));

        assertThrows(StaleElementReferenceException.class, () -> cache.get(first.getId()));
        assertFalse(cache.isRestorable(first.getId()));
    }

    @Test
    public void goneViewIsNotReplacedByToast() throws Exception {
        UiObject2 goneView = mock(UiObject2.class, invocation -> {
            throw new StaleObjectException();
        });
        AndroidElement view = new UiObject2Element(goneView, true, LOCATOR, null);
        cache.put(view);
        matchByXPath(toastNodes.get(0));

        assertThrows(StaleElementReferenceException.class, () -> cache.get(view.getId()));
        // The view can still come back after the toast
        assertTrue(cache.isRestorable(view.getId()));
    }
}
