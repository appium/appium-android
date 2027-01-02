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

import androidx.annotation.Nullable;
import androidx.test.uiautomator.UiObject2;
import androidx.test.uiautomator.UiObjectNotFoundException;

import io.appium.uiautomator2.common.exceptions.StaleElementReferenceException;
import io.appium.uiautomator2.core.AxNodeInfoHelper;
import io.appium.uiautomator2.utils.Attribute;

import static io.appium.uiautomator2.utils.StringHelpers.charSequenceToNullableString;

/**
 * A toast of the page source. Its node is built from a toast message and is not a part of
 * the accessibility tree, so {@link UiObject2} cannot refresh it. The attributes the page source
 * shows for a toast are read from that node, and its content description is null.
 * Anything else fails like on a stale element.
 */
class ToastElement extends UiObject2Element {
    private final AccessibilityNodeInfo node;

    ToastElement(UiObject2 element, AccessibilityNodeInfo node, boolean isSingleMatch, By by,
                 @Nullable String contextId) {
        super(element, isSingleMatch, by, contextId);
        this.node = node;
    }

    /**
     * @return true if the node was built from a toast message for the page source.
     * Such a node has no place in a window, unlike a view that reports the toast class.
     */
    static boolean isToast(AccessibilityNodeInfo node) {
        return Toast.class.getName().equals(charSequenceToNullableString(node.getClassName()))
                && AxNodeInfoHelper.toUuid(node) == null;
    }

    /**
     * A toast has no UUID, so a later match cannot be told to be the same toast.
     */
    @Override
    public boolean isRestorable() {
        return false;
    }

    /**
     * {@link ElementsCache} calls this on each lookup of a cached element to tell if it is
     * still there. The other reads do not repeat the check, so a toast that expires right
     * after it was found does not fail its own lookup.
     *
     * @throws StaleElementReferenceException if the toast message is not reported anymore
     */
    @Override
    public String getName() {
        if (!NotificationListener.getInstance().isToastShown(node.getText())) {
            throw new StaleElementReferenceException();
        }
        return getContentDesc();
    }

    @Override
    public String getContentDesc() {
        return AxNodeInfoHelper.getContentDescription(node);
    }

    @Override
    public String getText() {
        return AxNodeInfoHelper.getText(node, true);
    }

    @Nullable
    @Override
    public String getAttribute(String attr) throws UiObjectNotFoundException {
        final Attribute dstAttribute = Attribute.fromString(attr);
        if (dstAttribute == null) {
            return super.getAttribute(attr);
        }

        switch (dstAttribute) {
            case TEXT:
                return getText();
            case CONTENT_DESC:
                return getContentDesc();
            case CLASS:
                return charSequenceToNullableString(node.getClassName());
            case PACKAGE:
                return AxNodeInfoHelper.getPackageName(node);
            case DISPLAYED:
                return String.valueOf(AxNodeInfoHelper.isVisible(node));
            default:
                return super.getAttribute(attr);
        }
    }
}
