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

import androidx.annotation.Nullable;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/**
 * Where Chrome and WebView had the names of web elements up to version 149.
 * The {@code name} arguments are the supplemental description, which 150+ uses instead.
 */
final class LegacyWebNames {
    // Controls which show a value in their text, so the name belongs to their hint
    private static final Set<String> VALUE_CONTROL_ROLES = new HashSet<>(Arrays.asList(
            "textField", "textFieldWithComboBox", "searchBox", "comboBoxSelect",
            "comboBoxMenuButton", "comboBoxGrouping", "date", "dateTime", "inputTime"));
    // The text of these is reported as their content description
    private static final Set<String> LINK_ROLES = new HashSet<>(Arrays.asList(
            "link", "docBackLink", "docBiblioRef", "docGlossref", "docNoteRef"));

    private LegacyWebNames() {
    }

    @Nullable
    static CharSequence mapText(String role, boolean isEditable, @Nullable CharSequence text,
                                @Nullable String name, @Nullable String containerTitle) {
        // Color inputs never exposed their name: the text is the color value
        if ("colorWell".equals(role) || LINK_ROLES.contains(role)
                || isValueControl(role, isEditable, text, name)) {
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
    static String mapHint(String role, boolean isEditable, @Nullable CharSequence text,
                          @Nullable String hint, @Nullable String name) {
        if (isNullOrEmpty(name) || !isValueControl(role, isEditable, text, name)) {
            return hint;
        }
        // Chrome joined the name, the placeholder and the description with spaces
        return isNullOrEmpty(hint) ? name : name + " " + hint;
    }

    /**
     * @return the content description which replaces the node's one, or null to keep it
     */
    @Nullable
    static String mapContentDescription(String role, @Nullable String name) {
        return LINK_ROLES.contains(role) && !isNullOrEmpty(name) ? name : null;
    }

    private static boolean isValueControl(String role, boolean isEditable,
                                          @Nullable CharSequence text, @Nullable String name) {
        // 149 put the name of an empty number field to its text; with a value it is a value control
        if ("spinButton".equals(role)) {
            return !isNullOrEmpty(text);
        }
        return isEditable || VALUE_CONTROL_ROLES.contains(role) || isFileInput(role, text, name);
    }

    // A file input has the role of a button: only its "<label>: <value>" name tells it apart,
    // so a button labelled by another element as "...: <its text>" matches too
    private static boolean isFileInput(String role, @Nullable CharSequence value,
                                       @Nullable String name) {
        if (!"button".equals(role) || isNullOrEmpty(value) || name == null) {
            return false;
        }
        // The colon is on the other side of the space in right-to-left documents
        return name.endsWith(": " + value) || name.endsWith(" :" + value);
    }

    private static boolean isNullOrEmpty(@Nullable CharSequence value) {
        return value == null || value.length() == 0;
    }
}
