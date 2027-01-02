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

package io.appium.uiautomator2.utils.w3c;

import android.graphics.Rect;
import android.view.accessibility.AccessibilityNodeInfo;

import io.appium.uiautomator2.common.exceptions.ElementNotInteractableException;
import io.appium.uiautomator2.core.AxNodeInfoExtractor;
import io.appium.uiautomator2.model.AndroidElement;
import io.appium.uiautomator2.model.AppiumUIA2Driver;

/** A none-source action resolved at its turn, after earlier sources and ticks. */
final class ScrollIntoView extends InputEventParams {
    private final String elementId;
    private final boolean onlyIfNecessary;

    ScrollIntoView(int tick, String elementId, boolean onlyIfNecessary) {
        this.tick = tick;
        this.elementId = elementId;
        this.onlyIfNecessary = onlyIfNecessary;
    }

    void dispatch() {
        AndroidElement element = AppiumUIA2Driver.getInstance().getSessionOrThrow()
                .getElementsCache().get(elementId);
        AccessibilityNodeInfo node = AxNodeInfoExtractor.toAxNodeInfo(element.getUiObject());
        Rect bounds = new Rect();
        node.getBoundsInScreen(bounds);
        if (bounds.isEmpty()) {
            throw new ElementNotInteractableException("Scroll target has no bounds");
        }
        boolean visible = node.isVisibleToUser();
        if (onlyIfNecessary && visible) {
            return;
        }
        // Android exposes a request to reveal the target. The view owns alignment and animation.
        int show = AccessibilityNodeInfo.AccessibilityAction.ACTION_SHOW_ON_SCREEN.getId();
        if (!node.performAction(show) && !visible) {
            throw new ElementNotInteractableException("Android could not reveal the scroll target");
        }
    }
}
