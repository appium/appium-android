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

package io.appium.uiautomator2.model.internal;

import android.app.Instrumentation;
import android.app.Service;
import android.app.UiAutomation;
import android.graphics.Point;
import android.hardware.display.DisplayManager;
import android.os.SystemClock;
import android.util.SparseArray;
import android.view.Display;
import android.view.InputEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.uiautomator.BySelector;
import androidx.test.uiautomator.UiDevice;
import androidx.test.uiautomator.UiObject2;
import androidx.test.uiautomator.UiSelector;
import androidx.test.uiautomator.Configurator;

import java.lang.reflect.Constructor;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.List;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

import io.appium.uiautomator2.common.exceptions.InvalidElementStateException;
import io.appium.uiautomator2.common.exceptions.InvalidSelectorException;
import io.appium.uiautomator2.common.exceptions.UiAutomator2Exception;
import io.appium.uiautomator2.model.AccessibleUiObject;
import io.appium.uiautomator2.model.AndroidElement;
import io.appium.uiautomator2.model.ScreenRotation;
import io.appium.uiautomator2.utils.Device;
import io.appium.uiautomator2.utils.Logger;
import io.appium.uiautomator2.utils.NodeInfoList;
import io.appium.uiautomator2.utils.ReflectionUtils;

import static io.appium.uiautomator2.model.AccessibleUiObject.toAccessibleUiObject;
import static io.appium.uiautomator2.model.BySelectorHelper.applyCurrentDisplay;
import static io.appium.uiautomator2.model.BySelectorHelper.toBySelector;
import static io.appium.uiautomator2.utils.AXWindowHelpers.getCachedWindowRoots;
import static io.appium.uiautomator2.utils.Device.getUiDevice;
import static io.appium.uiautomator2.utils.ReflectionUtils.getConstructor;
import static io.appium.uiautomator2.utils.ReflectionUtils.getMethod;
import static io.appium.uiautomator2.utils.ReflectionUtils.invoke;

public class CustomUiDevice {
    private static final int CHANGE_ROTATION_TIMEOUT_MS = 2000;
    private static final int GET_UI_AUTOMATION_ATTEMPTS = 3;
    private static final long GET_UI_AUTOMATION_RETRY_DELAY_MS = 500;

    private static CustomUiDevice INSTANCE = null;
    private final Method METHOD_FIND_MATCH;
    private final Method METHOD_FIND_MATCHES;
    private final Class<?> ByMatcherClass;
    private final Constructor<?> uiObject2Constructor;
    private final Instrumentation mInstrumentation;
    private final Object nativeGestureController;

    private CustomUiDevice() {
        this.mInstrumentation = InstrumentationRegistry.getInstrumentation();
        this.ByMatcherClass = ReflectionUtils.getClass("androidx.test.uiautomator.ByMatcher");
        this.METHOD_FIND_MATCH = getMethod(
                ByMatcherClass, "findMatch",
                UiDevice.class, BySelector.class, AccessibilityNodeInfo[].class
        );
        this.METHOD_FIND_MATCHES = getMethod(
                ByMatcherClass, "findMatches",
                UiDevice.class, BySelector.class, AccessibilityNodeInfo[].class
        );
        this.uiObject2Constructor = getConstructor(
                UiObject2.class,
                UiDevice.class, BySelector.class, AccessibilityNodeInfo.class
        );
        this.nativeGestureController = getNativeGestureControllerInstance();
    }

    public static synchronized CustomUiDevice getInstance() {
        if (INSTANCE == null) {
            INSTANCE = new CustomUiDevice();
        }
        return INSTANCE;
    }

    public Instrumentation getInstrumentation() {
        return mInstrumentation;
    }

    public UiAutomation getUiAutomation() {
        int flags = Configurator.getInstance().getUiAutomationFlags();
        UiAutomation uiAutomation = null;
        // Mirrors the retry in UiDevice#getUiAutomation: instrumentation may transiently return null
        for (int attempt = 0; attempt < GET_UI_AUTOMATION_ATTEMPTS; attempt++) {
            uiAutomation = getInstrumentation().getUiAutomation(flags);
            if (uiAutomation != null) {
                break;
            }
            if (attempt < GET_UI_AUTOMATION_ATTEMPTS - 1) {
                Logger.warn("Got null UiAutomation from instrumentation. Retrying...");
                SystemClock.sleep(GET_UI_AUTOMATION_RETRY_DELAY_MS);
            }
        }
        return uiAutomation;
    }

    public boolean injectInputEventAsync(InputEvent event) {
        return getUiAutomation().injectInputEvent(event, false);
    }

    public boolean injectInputEvent(InputEvent event) {
        return getUiAutomation().injectInputEvent(event, true);
    }

    private UiObject2 toUiObject2(@NonNull BySelector selector, @Nullable AccessibilityNodeInfo node) {
        AccessibilityNodeInfo accessibilityNodeInfo;
        if (node == null) {
            accessibilityNodeInfo = (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R)
                ? new AccessibilityNodeInfo()
                : AccessibilityNodeInfo.obtain();
        } else {
            accessibilityNodeInfo = node;
        }
        Object[] constructorParams = {getUiDevice(), selector, accessibilityNodeInfo};
        try {
            return (UiObject2) uiObject2Constructor.newInstance(constructorParams);
        } catch (InvocationTargetException | InstantiationException | IllegalAccessException e) {
            String msg = String.format("Cannot create UiObject2 instance with '%s' selector", selector);
            Logger.error(msg, e);
            throw new UiAutomator2Exception(msg, e);
        }
    }

    /**
     * Returns the first object to match the {@code selector} criteria.
     *
     * @throws InvalidSelectorException if given selector is unsupported/unknown
     */
    @Nullable
    public AccessibleUiObject findObject(Object selector) throws UiAutomator2Exception {
        final AccessibilityNodeInfo node;
        final BySelector realSelector;
        if (selector instanceof BySelector) {
            realSelector = applyCurrentDisplay((BySelector) selector);
            node = (AccessibilityNodeInfo) invoke(
                    METHOD_FIND_MATCH,
                    ByMatcherClass,
                    Device.getUiDevice(),
                    realSelector,
                    getCachedWindowRoots()
            );
        } else if (selector instanceof NodeInfoList) {
            node = ((NodeInfoList) selector).getFirst();
            realSelector = toBySelector(node);
        } else if (selector instanceof AccessibilityNodeInfo) {
            node = (AccessibilityNodeInfo) selector;
            realSelector = toBySelector(node);
        } else if (selector instanceof UiSelector) {
            return toAccessibleUiObject(getUiDevice().findObject((UiSelector) selector));
        } else {
            throw new InvalidSelectorException(String.format(
                    "Selector of type %s not supported",
                    selector == null ? null : selector.getClass().getName()
            ));
        }
        return node == null ? null : new AccessibleUiObject(toUiObject2(realSelector, node), node);
    }

    private Object getNativeGestureControllerInstance() {
        Class <?> gestureControllerClass = ReflectionUtils.getClass("androidx.test.uiautomator.GestureController");
        Method gestureControllerFactory = ReflectionUtils.getMethod(gestureControllerClass, "getInstance", UiDevice.class);
        try {
            return gestureControllerFactory.invoke(gestureControllerClass, getUiDevice());
        } catch (InvocationTargetException | IllegalAccessException e) {
            throw new UiAutomator2Exception("Cannot get an instance of the GestureController class", e);
        }
    }

    public GestureController getGestureController(int displayId) {
        return new GestureController(nativeGestureController, displayId);
    }

    public GestureController getGestureController() {
        return new GestureController(nativeGestureController);
    }

    public GestureController getGestureController(AndroidElement element) {
        return getGestureController(element.getDisplayId());
    }

    /**
     * Returns List<object> to match the {@code selector} criteria.
     */
    public List<AccessibleUiObject> findObjects(Object selector) throws UiAutomator2Exception {
        final List<AccessibilityNodeInfo> axNodesList;
        if (selector instanceof BySelector) {
            //noinspection unchecked
            axNodesList = (List<AccessibilityNodeInfo>) invoke(
                    METHOD_FIND_MATCHES,
                    ByMatcherClass,
                    getUiDevice(),
                    applyCurrentDisplay((BySelector) selector),
                    getCachedWindowRoots()
            );
        } else if (selector instanceof NodeInfoList) {
            axNodesList = ((NodeInfoList) selector).getAll();
        } else {
            throw new InvalidSelectorException(String.format(
                    "Selector of type %s not supported",
                    selector == null ? null : selector.getClass().getName()
            ));
        }
        return axNodesList.stream()
                .map(node -> new AccessibleUiObject(toUiObject2(toBySelector(node), node), node))
                .collect(Collectors.toList());
    }

    public ScreenRotation setRotationSync(ScreenRotation desired) {
        if (ScreenRotation.current() == desired) {
            return desired;
        }

        getUiAutomation().setRotation(desired.ordinal());
        long start = System.currentTimeMillis();
        do {
            if (ScreenRotation.current() == desired) {
                return desired;
            }
            SystemClock.sleep(100);
        } while (System.currentTimeMillis() - start < CHANGE_ROTATION_TIMEOUT_MS);
        throw new InvalidElementStateException(String.format("Screen rotation cannot be changed to %s after %sms. " +
                "Is it locked programmatically?", desired, CHANGE_ROTATION_TIMEOUT_MS));
    }

    @Nullable
    public Display getDisplayById(int displayId) {
        DisplayManager displayManager = (DisplayManager) getInstrumentation().getTargetContext()
                .getSystemService(Service.DISPLAY_SERVICE);
        return displayManager.getDisplay(displayId);
    }

    public Point getDisplaySize(int displayId) {
        Display display = getDisplayById(displayId);
        if (display == null) {
            throw new IllegalArgumentException(String.format("Display %d not found or not accessible", displayId));
        }
        Point size = new Point();
        display.getRealSize(size);
        return size;
    }

    public int getTopmostWindowDisplayId() {
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
            SparseArray<List<AccessibilityWindowInfo>> windowsMap = getUiAutomation().getWindowsOnAllDisplays();
            return IntStream.range(0, windowsMap.size())
                    .mapToObj(windowsMap::keyAt)
                    .filter(displayId -> displayId >= 0)
                    .findFirst()
                    .orElse(Display.DEFAULT_DISPLAY);
        }
        return Display.DEFAULT_DISPLAY;
    }
}
