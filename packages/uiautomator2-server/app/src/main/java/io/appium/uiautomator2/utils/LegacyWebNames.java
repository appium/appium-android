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

import android.os.Bundle;
import android.view.accessibility.AccessibilityNodeInfo;

import androidx.annotation.Nullable;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

import io.appium.uiautomator2.core.AxNodeInfoHelper;
import io.appium.uiautomator2.model.settings.EmulateLegacyWebNames;
import io.appium.uiautomator2.model.settings.Settings;

/**
 * Puts the names of web elements back into text/hint, where Chrome and WebView had them
 * up to version 149. Native elements are never changed.
 */
public abstract class LegacyWebNames {
    private static final String CHROME_ROLE_EXTRA_KEY = "AccessibilityNodeInfo.chromeRole";
    // Controls which show a value in their text, so the name belongs to their hint
    private static final Set<String> VALUE_CONTROL_ROLES = new HashSet<>(Arrays.asList(
            "textField", "textFieldWithComboBox", "searchBox", "comboBoxSelect",
            "comboBoxMenuButton", "comboBoxGrouping", "date", "dateTime", "inputTime"));

    @Nullable
    public static CharSequence getText(AccessibilityNodeInfo node) {
        CharSequence text = node.getText();
        String role = getEmulatedRole(node);
        return role == null ? text : mapText(role, node.isEditable(), text,
                AxNodeInfoHelper.getSupplementalDescription(node),
                AxNodeInfoHelper.getContainerTitle(node));
    }

    @Nullable
    public static String getHint(AccessibilityNodeInfo node) {
        String hint = StringHelpers.charSequenceToNullableString(node.getHintText());
        String role = getEmulatedRole(node);
        return role == null ? hint : mapHint(role, node.isEditable(), hint,
                AxNodeInfoHelper.getSupplementalDescription(node));
    }

    @Nullable
    static CharSequence mapText(String role, boolean isEditable, @Nullable CharSequence text,
                                @Nullable String name, @Nullable String containerTitle) {
        // Color inputs never exposed their name: the text is the color value
        if ("colorWell".equals(role) || isValueControl(role, isEditable)) {
            return text;
        }
        if (!isNullOrEmpty(name)) {
            return name;
        }
        // Chrome moved list names to the container title after version 149
        if ("list".equals(role) && isNullOrEmpty(text) && !isNullOrEmpty(containerTitle)) {
            return containerTitle;
        }
        return text;
    }

    @Nullable
    static String mapHint(String role, boolean isEditable, @Nullable String hint,
                          @Nullable String name) {
        if (!isValueControl(role, isEditable) || isNullOrEmpty(name)) {
            return hint;
        }
        // Chrome joined the name, the placeholder and the description with spaces
        return isNullOrEmpty(hint) ? name : name + " " + hint;
    }

    /**
     * @return the Chrome role of a web node, or null if the node must not be changed
     */
    @Nullable
    private static String getEmulatedRole(AccessibilityNodeInfo node) {
        if (!Settings.get(EmulateLegacyWebNames.class).getValue()) {
            return null;
        }
        Bundle extras = node.getExtras();
        CharSequence role = extras == null ? null : extras.getCharSequence(CHROME_ROLE_EXTRA_KEY);
        return role == null ? null : role.toString();
    }

    private static boolean isValueControl(String role, boolean isEditable) {
        return isEditable || VALUE_CONTROL_ROLES.contains(role);
    }

    private static boolean isNullOrEmpty(@Nullable CharSequence value) {
        return value == null || value.length() == 0;
    }
}
