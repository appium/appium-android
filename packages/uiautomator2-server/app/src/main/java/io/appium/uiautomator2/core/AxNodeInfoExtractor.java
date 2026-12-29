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

package io.appium.uiautomator2.core;

import android.view.accessibility.AccessibilityNodeInfo;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.test.uiautomator.UiObject;
import androidx.test.uiautomator.UiObject2;

import java.util.Objects;

import io.appium.uiautomator2.common.exceptions.StaleElementReferenceException;
import io.appium.uiautomator2.model.NotificationListener;

import static io.appium.uiautomator2.utils.ReflectionUtils.getField;
import static io.appium.uiautomator2.utils.ReflectionUtils.getMethod;
import static io.appium.uiautomator2.utils.ReflectionUtils.invoke;
import static io.appium.uiautomator2.utils.StringHelpers.charSequenceToNullableString;

public abstract class AxNodeInfoExtractor {

    @Nullable
    public static AccessibilityNodeInfo toNullableAxNodeInfo(UiObject object) {
        return extractAxNodeInfo(object);
    }

    @Nullable
    public static AccessibilityNodeInfo toNullableAxNodeInfo(UiObject object, long timeoutMs) {
        return (AccessibilityNodeInfo) invoke(getMethod(UiObject.class,
                "findAccessibilityNodeInfo", long.class), object, timeoutMs);
    }

    @Nullable
    public static AccessibilityNodeInfo toNullableAxNodeInfo(UiObject2 object, boolean checkStaleness) {
        return checkStaleness
                ? extractAxNodeInfo(object)
                : (AccessibilityNodeInfo) getField("mCachedNode", object);
    }

    @NonNull
    public static AccessibilityNodeInfo toAxNodeInfo(Object object) {
        AccessibilityNodeInfo result = extractAxNodeInfo(object);
        if (result == null) {
            throw new StaleElementReferenceException();
        }
        return result;
    }

    /**
     * Same as {@link #toAxNodeInfo(Object)}, but also resolves toast elements. A toast node is
     * built from a notification text and is not a part of the accessibility tree, so it is
     * only good for reading its attributes while its message is still reported.
     */
    @NonNull
    public static AccessibilityNodeInfo toReadableAxNodeInfo(Object object) {
        if (object instanceof UiObject2) {
            AccessibilityNodeInfo cachedNode = (AccessibilityNodeInfo) getField(
                    UiObject2.class, "mCachedNode", object);
            if (AxNodeInfoHelper.isToast(cachedNode)) {
                return requireShownToast(cachedNode);
            }
        }
        return toAxNodeInfo(object);
    }

    @Nullable
    private static AccessibilityNodeInfo extractAxNodeInfo(Object object) {
        if (object instanceof AccessibilityNodeInfo) {
            return (AccessibilityNodeInfo) object;
        } else if (object instanceof UiObject2) {
            return ((UiObject2) object).getAccessibilityNodeInfo();
        } else if (object instanceof UiObject) {
            return toNullableAxNodeInfo((UiObject) object, 0L);
        }
        throw new IllegalArgumentException(String.format("Unknown object type '%s'",
                object == null ? null : object.getClass().getName()));
    }

    @NonNull
    private static AccessibilityNodeInfo requireShownToast(AccessibilityNodeInfo toastNode) {
        String text = charSequenceToNullableString(toastNode.getText());
        for (CharSequence message : NotificationListener.getInstance().getToastMessage()) {
            if (Objects.equals(text, charSequenceToNullableString(message))) {
                return toastNode;
            }
        }
        throw new StaleElementReferenceException();
    }
}
