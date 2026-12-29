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

import androidx.test.uiautomator.UiObject2;

import org.junit.After;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import io.appium.uiautomator2.common.exceptions.ElementNotFoundException;
import io.appium.uiautomator2.common.exceptions.InvalidArgumentException;
import io.appium.uiautomator2.model.api.ElementModel;
import io.appium.uiautomator2.model.settings.ElementsCacheOverflowPolicy;
import io.appium.uiautomator2.model.settings.Settings;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

// Robolectric provides the LinkedHashMap.eldest() LruCache needs for eviction
@RunWith(RobolectricTestRunner.class)
@Config(manifest = Config.NONE, sdk = 28)
public class ElementsCacheTests {
    private final ElementsCache cache = new ElementsCache(10);

    @After
    public void resetPolicy() {
        Settings.get(ElementsCacheOverflowPolicy.class).reset();
    }

    private AndroidElement element(String id, boolean isSingleMatch, String contextId) {
        AndroidElement result = mock(AndroidElement.class);
        when(result.getId()).thenReturn(id);
        when(result.getBy()).thenReturn(mock(By.class));
        when(result.isSingleMatch()).thenReturn(isSingleMatch);
        when(result.getContextId()).thenReturn(contextId);
        cache.put(result);
        return result;
    }

    private static void stale(AndroidElement element) {
        try {
            when(element.getName()).thenThrow(new IllegalStateException("stale"));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    @Test
    public void validateMembershipWithoutRestoringStaleElements() {
        stale(element("known", false, null));
        cache.requireCached("known");
        assertThrows(ElementNotFoundException.class, () -> cache.requireCached("missing"));
    }

    @Test
    public void singleMatchWithLocatorIsRestorable() {
        element("a", true, null);
        assertTrue(cache.isRestorable("a"));
    }

    @Test
    public void multiMatchIsNotRestorable() {
        element("a", false, null);
        assertFalse(cache.isRestorable("a"));
    }

    @Test
    public void elementWithoutLocatorIsNotRestorable() {
        AndroidElement element = element("a", true, null);
        when(element.getBy()).thenReturn(null);
        assertFalse(cache.isRestorable("a"));
    }

    @Test
    public void unknownElementIsNotRestorable() {
        assertFalse(cache.isRestorable("a"));
    }

    @Test
    public void childOfRestorableParentIsRestorable() {
        element("parent", true, null);
        element("child", true, "parent");
        assertTrue(cache.isRestorable("child"));
    }

    @Test
    public void childOfLiveMultiMatchParentIsRestorable() {
        element("parent", false, null);
        element("child", true, "parent");
        assertTrue(cache.isRestorable("child"));
    }

    @Test
    public void childOfStaleMultiMatchParentIsNotRestorable() {
        stale(element("parent", false, null));
        element("child", true, "parent");
        assertFalse(cache.isRestorable("child"));
    }

    @Test
    public void childOfStaleRestorableParentIsRestorable() {
        stale(element("parent", true, null));
        element("child", true, "parent");
        assertTrue(cache.isRestorable("child"));
    }

    @Test
    public void childOfStaleParentWithStaleMultiMatchGrandparentIsNotRestorable() {
        stale(element("grandparent", false, null));
        stale(element("parent", true, "grandparent"));
        element("child", true, "parent");
        assertFalse(cache.isRestorable("child"));
    }

    @Test
    public void childOfEvictedParentIsNotRestorable() {
        element("child", true, "parent");
        assertFalse(cache.isRestorable("child"));
    }

    private static List<AndroidElement> elements(String prefix, int count) {
        List<AndroidElement> result = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            AndroidElement element = mock(AndroidElement.class);
            when(element.getId()).thenReturn(prefix + i);
            result.add(element);
        }
        return result;
    }

    private void assertEvicted(String id) {
        assertThrows(ElementNotFoundException.class, () -> cache.get(id));
    }

    @Test
    public void batchExceedingLimitKeepsFirstElements() {
        List<AndroidElement> batch = elements("a", 25);
        cache.putAll(batch);
        for (int i = 0; i < 10; i++) {
            assertSame(batch.get(i), cache.get("a" + i));
        }
        assertEvicted("a10");
        assertEvicted("a24");
    }

    @Test
    public void lastElementsOfBatchAreEvictedFirst() {
        cache.putAll(elements("a", 10));
        cache.putAll(elements("b", 1));
        assertEvicted("a9");
        cache.get("a0");
        cache.get("b0");
    }

    @SuppressWarnings("unchecked")
    private static String idOf(Object model) {
        return (model instanceof ElementModel
                ? (ElementModel) model
                : new ElementModel((Map<String, Object>) model)).getUnifiedId();
    }

    private static List<AccessibleUiObject> matches(int count) {
        List<AccessibleUiObject> result = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            AccessibilityNodeInfo node = AccessibilityNodeInfo.obtain();
            UiObject2 object = mock(UiObject2.class);
            // The cache reads the node to tell if an element is still there
            when(object.getAccessibilityNodeInfo()).thenReturn(node);
            result.add(new AccessibleUiObject(object, node));
        }
        return result;
    }

    @Test
    public void addAllFailsOnLargeLookupIfConfiguredToThrow() {
        Settings.get(ElementsCacheOverflowPolicy.class).update(ElementsCacheOverflowPolicy.THROW);
        assertThrows(InvalidArgumentException.class, () -> cache.addAll(matches(11), null, null));
    }

    @Test
    public void addAllCachesLookupThatFitsIfConfiguredToThrow() throws Exception {
        Settings.get(ElementsCacheOverflowPolicy.class).update(ElementsCacheOverflowPolicy.THROW);
        assertEquals(10, cache.addAll(matches(10), null, null).size());
    }

    @Test
    public void addAllReturnsOnlyCachedElementsOfLargeLookup() throws Exception {
        List<Object> models = cache.addAll(matches(25), null, null);
        assertEquals(10, models.size());
        for (Object model : models) {
            String id = idOf(model);
            assertNotNull(id);
            assertNotNull(cache.get(id));
        }
    }

    @Test
    public void ownContextDoesNotLoop() {
        element("a", true, "a");
        assertTrue(cache.isRestorable("a"));
    }
}
