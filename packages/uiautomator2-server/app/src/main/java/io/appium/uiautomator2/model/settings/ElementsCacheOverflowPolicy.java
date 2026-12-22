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

package io.appium.uiautomator2.model.settings;

import java.util.Locale;

import io.appium.uiautomator2.common.exceptions.InvalidArgumentException;

/**
 * What a find does if it has more matches than the elements cache holds:
 * {@code truncate} logs a warning and returns only the first matches that fit,
 * {@code throw} fails the find.
 */
public class ElementsCacheOverflowPolicy extends AbstractSetting<String> {
    public static final String TRUNCATE = "truncate";
    public static final String THROW = "throw";
    private static final String SETTING_NAME = "elementsCacheOverflowPolicy";
    private String value = TRUNCATE;

    public ElementsCacheOverflowPolicy() {
        super(String.class, SETTING_NAME);
    }

    @Override
    public String getValue() {
        return value;
    }

    @Override
    public String getDefaultValue() {
        return TRUNCATE;
    }

    public boolean isThrow() {
        return THROW.equals(value);
    }

    @Override
    public void update(Object newValue) {
        // apply() errors are only logged, so an unknown value must be rejected here
        if (!(newValue instanceof String) || !isKnown((String) newValue)) {
            throw new InvalidArgumentException(String.format(
                    "The '%s' setting must be either '%s' or '%s'. Got: '%s'",
                    SETTING_NAME, TRUNCATE, THROW, newValue));
        }
        super.update(newValue);
    }

    @Override
    protected void apply(String newValue) {
        value = newValue.toLowerCase(Locale.ROOT);
    }

    private static boolean isKnown(String candidate) {
        return TRUNCATE.equalsIgnoreCase(candidate) || THROW.equalsIgnoreCase(candidate);
    }
}
