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

import android.util.LruCache;

import androidx.annotation.NonNull;
import androidx.annotation.VisibleForTesting;
import androidx.annotation.Nullable;
import androidx.test.uiautomator.UiObject;
import androidx.test.uiautomator.UiObjectNotFoundException;
import androidx.test.uiautomator.UiObject2;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;

import io.appium.uiautomator2.common.exceptions.ElementNotFoundException;
import io.appium.uiautomator2.common.exceptions.InvalidArgumentException;
import io.appium.uiautomator2.common.exceptions.StaleElementReferenceException;
import io.appium.uiautomator2.core.AxNodeInfoHelper;
import io.appium.uiautomator2.model.internal.CustomUiDevice;
import io.appium.uiautomator2.model.settings.ElementsCacheOverflowPolicy;
import io.appium.uiautomator2.model.settings.Settings;
import io.appium.uiautomator2.utils.ByUiAutomatorFinder;
import io.appium.uiautomator2.utils.Logger;
import io.appium.uiautomator2.utils.NodeInfoList;

import static io.appium.uiautomator2.utils.ElementLocationHelpers.findElementById;
import static io.appium.uiautomator2.utils.ElementLocationHelpers.getTreeQueryNodeMatch;
import static io.appium.uiautomator2.utils.ElementLocationHelpers.getXPathNodeMatch;

public class ElementsCache {
    private final LruCache<String, AndroidElement> cache;

    ElementsCache(int maxSize) {
        this.cache = new LruCache<>(maxSize);
    }

    public static AndroidElement toAndroidElement(AccessibleUiObject element, boolean isSingleMatch,
                                                   @Nullable By by, @Nullable String contextId) {
        return toAndroidElement(element, isSingleMatch, by, contextId, null);
    }

    @NonNull
    private static AndroidElement toAndroidElement(AccessibleUiObject element, boolean isSingleMatch,
                                                   @Nullable By by, @Nullable String contextId,
                                                   @Nullable String id) {
        String cacheId = id == null ? AxNodeInfoHelper.toUuid(element.getInfo()) : id;
        if (element.getValue() instanceof UiObject2) {
            UiObject2 uiObject2 = (UiObject2) element.getValue();
            UiObject2Element result = ToastElement.isToast(element.getInfo())
                    ? new ToastElement(uiObject2, element.getInfo(), isSingleMatch, by, contextId)
                    : new UiObject2Element(uiObject2, isSingleMatch, by, contextId);
            return cacheId == null ? result : result.withId(cacheId);
        } else if (element.getValue() instanceof UiObject) {
            UiObjectElement result = new UiObjectElement(
                    (UiObject) element.getValue(), isSingleMatch, by, contextId);
            return cacheId == null ? result : result.withId(cacheId);
        }
        throw new IllegalStateException(
                String.format("Unknown element type: %s", element.getClass().getName()));
    }

    private AndroidElement restore(AndroidElement element) {
        final By by = element.getBy();
        if (by == null) {
            throw new StaleElementReferenceException(String.format(
                    "The element '%s' does not exist in DOM anymore", element.getId()));
        }

        // We cannot restore a single element from a locator that matches multiple items
        if (!element.isSingleMatch()) {
            throw new StaleElementReferenceException(String.format(
                    "Cached elements '%s' do not exist in DOM anymore", by));
        }

        // A toast has no UUID, so another toast matched by the same locator would pass for this one
        if (element instanceof ToastElement) {
            throw new StaleElementReferenceException(String.format(
                    "The toast '%s' is not shown anymore", by));
        }

        Logger.debug(String.format("Trying to restore the cached element '%s'", by));
        // Avoid infinite recursion: if context is the same as this element, do not resolve it
        final String contextId = element.getContextId();
        final AndroidElement searchRoot = contextId == null || contextId.equals(element.getId())
                ? null
                : get(contextId);
        AccessibleUiObject accessibleUiObject = null;
        try {
            if (by instanceof By.ById) {
                accessibleUiObject = findElementById((By.ById) by, searchRoot);
            } else if (by instanceof By.ByAccessibilityId) {
                accessibleUiObject = searchRoot == null
                        ? CustomUiDevice.getInstance().findObject(
                        androidx.test.uiautomator.By.desc(by.getElementLocator()))
                        : searchRoot.getChild(androidx.test.uiautomator.By.desc(by.getElementLocator()));
            } else if (by instanceof By.ByClass) {
                accessibleUiObject = searchRoot == null
                        ? CustomUiDevice.getInstance().findObject(
                        androidx.test.uiautomator.By.clazz(by.getElementLocator()))
                        : searchRoot.getChild(androidx.test.uiautomator.By.clazz(by.getElementLocator()));
            } else if (by instanceof By.ByXPath) {
                final NodeInfoList matchedNodes = getXPathNodeMatch(
                        by.getElementLocator(), searchRoot, false);
                if (!matchedNodes.isEmpty()) {
                    accessibleUiObject = CustomUiDevice.getInstance().findObject(matchedNodes);
                }
            } else if (by instanceof By.ByAndroidUiAutomator) {
                accessibleUiObject = new ByUiAutomatorFinder().findOne((By.ByAndroidUiAutomator) by, searchRoot);
            } else if (by instanceof By.ByTreeQuery) {
                final NodeInfoList matchedNodes = getTreeQueryNodeMatch(
                        (By.ByTreeQuery) by, searchRoot, false);
                if (!matchedNodes.isEmpty()) {
                    accessibleUiObject = CustomUiDevice.getInstance().findObject(matchedNodes);
                }
            }
        } catch (Exception e) {
            Logger.warn(String.format(
                    "An exception happened while restoring the cached element '%s'", by), e);
        }
        if (accessibleUiObject == null) {
            throw new StaleElementReferenceException(String.format(
                    "The element '%s' does not exist in DOM anymore", by));
        } else {
            String uuid = AxNodeInfoHelper.toUuid(accessibleUiObject.getInfo());
            if (uuid != null && !Objects.equals(uuid, element.getId())) {
                throw new StaleElementReferenceException(String.format(
                        "The element '%s' is not linked to the same object in DOM anymore", by));
            }
        }

        AndroidElement restoredElement = toAndroidElement(accessibleUiObject,
                element.isSingleMatch(), element.getBy(), element.getContextId(), element.getId());
        cache.put(restoredElement.getId(), restoredElement);
        return restoredElement;
    }

    /**
     * @return true if a stale element with this id can be looked up again by its locator.
     * A live search context is used as is, while a stale one must be restorable itself.
     */
    public boolean isRestorable(String id) {
        synchronized (cache) {
            final Set<String> visited = new HashSet<>();
            String currentId = id;
            while (currentId != null && visited.add(currentId)) {
                AndroidElement element = cache.get(currentId);
                if (element == null || element.getBy() == null || !element.isSingleMatch()
                        || element instanceof ToastElement) {
                    return false;
                }
                currentId = element.getContextId();
                AndroidElement context = currentId == null ? null : cache.get(currentId);
                if (context != null && isLive(context)) {
                    return true;
                }
            }
            return true;
        }
    }

    private static boolean isLive(AndroidElement element) {
        try {
            element.getName();
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    @VisibleForTesting
    void put(AndroidElement element) {
        synchronized (cache) {
            cache.put(element.getId(), element);
        }
    }

    @VisibleForTesting
    void putAll(List<AndroidElement> elements) {
        synchronized (cache) {
            // Reverse order, so the last matches are evicted first
            for (int i = elements.size() - 1; i >= 0; i--) {
                put(elements.get(i));
            }
        }
    }

    /** Fails unless the id is cached. Does not check liveness or restore the element. */
    public void requireCached(String id) {
        lookup(id, false);
    }

    @NonNull
    public AndroidElement get(String id) {
        return lookup(id, true);
    }

    @NonNull
    private AndroidElement lookup(String id, boolean checkLiveness) {
        if (id == null) {
            throw new IllegalArgumentException(
                    "A valid cached element identifier must be provided. Got null instead");
        }

        AndroidElement resultElement;
        synchronized (cache) {
            resultElement = cache.get(id);
            if (checkLiveness && resultElement != null) {
                // It might be that cached UI object has been invalidated
                // after AX cache reset has been performed. So we try to recreate
                // the cached object automatically
                // in order to avoid an unexpected StaleElementReferenceException
                if (!isLive(resultElement)) {
                    Logger.info(String.format("The element identified by '%s' has been reported as stale. " +
                            "Trying to restore it", id));
                    resultElement = restore(resultElement);
                }
            }
        }

        if (resultElement == null) {
            throw new ElementNotFoundException(
                    String.format("The element identified by '%s' is not present in the cache " +
                            "or has expired. Try to find it again", id));
        }
        return resultElement;
    }

    public AndroidElement add(AccessibleUiObject element, boolean isSingleMatch) {
        return add(element, isSingleMatch, null, null);
    }

    public AndroidElement add(AccessibleUiObject element, boolean isSingleMatch, @Nullable By by) {
        return add(element, isSingleMatch, by, null);
    }

    public AndroidElement add(AccessibleUiObject element, boolean isSingleMatch, @Nullable By by,
                              @Nullable String contextId) {
        AndroidElement androidElement = toAndroidElement(element, isSingleMatch, by, contextId);
        put(androidElement);
        return androidElement;
    }

    /**
     * Caches matches of a single lookup. Only as many as the cache limit allows are taken,
     * so that every returned model refers to a cached element. Depending on
     * {@link ElementsCacheOverflowPolicy}, more matches are either cut or fail the lookup.
     *
     * @return models of the cached matches
     * @throws InvalidArgumentException if there are more matches than the cache holds and the policy
     *                                  is to throw
     */
    public List<Object> addAll(List<AccessibleUiObject> elements, @Nullable By by,
                               @Nullable String contextId) throws UiObjectNotFoundException {
        final int count = Math.min(elements.size(), cache.maxSize());
        if (count < elements.size()) {
            if (Settings.get(ElementsCacheOverflowPolicy.class).isThrow()) {
                throw new InvalidArgumentException(String.format(
                        "Found %s elements, but the cache holds only %s. Use a narrower selector " +
                        "or set the elementsCacheOverflowPolicy setting to '%s'",
                        elements.size(), count, ElementsCacheOverflowPolicy.TRUNCATE));
            }
            Logger.warn(String.format("Found %s elements, but the cache holds only %s. " +
                    "Returning the first %s of them. Consider a narrower selector",
                    elements.size(), count, count));
        }
        List<Object> models = new ArrayList<>(count);
        List<AndroidElement> toCache = new ArrayList<>(count);
        for (AccessibleUiObject element : elements.subList(0, count)) {
            AndroidElement androidElement = toAndroidElement(element, false, by, contextId);
            models.add(androidElement.toModel());
            toCache.add(androidElement);
        }
        putAll(toCache);
        return models;
    }
}
