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

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.text.BreakIterator;
import java.util.Locale;
import java.util.regex.Pattern;

import io.appium.uiautomator2.model.api.actions.W3CActionsModel;

import static io.appium.uiautomator2.utils.ModelUtils.toModel;
import static io.appium.uiautomator2.utils.StringHelpers.isBlank;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_ORIGIN_POINTER;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_ORIGIN_VIEWPORT;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_KEY_DOWN;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_KEY_UP;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_PAUSE;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_POINTER_DOWN;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_POINTER_MOVE;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_POINTER_UP;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_SCROLL;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_TYPE_POINTER;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.PARAMETERS_KEY_POINTER_TYPE;
import static io.appium.uiautomator2.utils.w3c.ElementConstants.JWP_ELEMENT_ID_KEY_NAME;
import static io.appium.uiautomator2.utils.w3c.ElementConstants.W3C_ELEMENT_ID_KEY_NAME;

/** Checks wire values that would lose their original type during Gson model binding. */
public final class ActionsPayload {
    private static final long MAX_SAFE_INTEGER = 9007199254740991L;
    private static final Pattern ELEMENT_UUID = Pattern.compile(
            "[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}");

    private ActionsPayload() {}

    /** Validate the entire request before any source is dispatched. */
    public static W3CActionsModel parse(String body) {
        JsonObject payload = requireObject(JsonParser.parseString(body));
        for (JsonElement entry : actionsOf(payload)) {
            JsonObject source = requireObject(entry);
            requireString(source, "id");
            if (ACTION_TYPE_POINTER.equals(requireString(source, "type")) && source.has("parameters")) {
                JsonObject parameters = requireObject(source.get("parameters"), "'parameters'");
                if (parameters.has(PARAMETERS_KEY_POINTER_TYPE)) {
                    requireString(parameters, PARAMETERS_KEY_POINTER_TYPE);
                }
            }
            for (JsonElement item : actionsOf(source)) {
                validateItem(requireObject(item));
            }
        }
        // Retain the model's existing streaming conversion rules.
        return toModel(body, W3CActionsModel.class);
    }

    private static JsonObject requireObject(JsonElement value) {
        return requireObject(value, "the actions payload");
    }

    private static JsonObject requireObject(JsonElement value, String field) {
        if (value == null || !value.isJsonObject()) {
            throw new ActionsParseException("Expected an object for " + field);
        }
        return value.getAsJsonObject();
    }

    private static Iterable<JsonElement> actionsOf(JsonObject object) {
        JsonElement actions = object.get("actions");
        if (actions == null || !actions.isJsonArray()) {
            throw new ActionsParseException("Expected 'actions' to be an array");
        }
        return actions.getAsJsonArray();
    }

    private static String requireString(JsonObject object, String key) {
        JsonElement value = object.get(key);
        if (!isString(value)) {
            throw new ActionsParseException("Expected a string for '" + key + "'");
        }
        return value.getAsString();
    }

    private static void validateItem(JsonObject item) {
        String type = requireString(item, "type");
        switch (type) {
            case ACTION_ITEM_TYPE_KEY_DOWN:
            case ACTION_ITEM_TYPE_KEY_UP:
                validateKey(item, type);
                break;
            case ActionsConstants.ACTION_ITEM_TYPE_SCROLL_INTO_VIEW:
                validateScrollIntoView(item);
                break;
            case ACTION_ITEM_TYPE_SCROLL:
                validateOrigin(item.get("origin"), false);
                requireInteger(item, "x", -MAX_SAFE_INTEGER, MAX_SAFE_INTEGER);
                requireInteger(item, "y", -MAX_SAFE_INTEGER, MAX_SAFE_INTEGER);
                // Native clients can send fractional deltas. The tokenizer rounds each total once.
                requireNumber(item, "deltaX", -MAX_SAFE_INTEGER, MAX_SAFE_INTEGER);
                requireNumber(item, "deltaY", -MAX_SAFE_INTEGER, MAX_SAFE_INTEGER);
                validateDuration(item);
                break;
            case ACTION_ITEM_TYPE_PAUSE:
                validateDuration(item);
                break;
            case ACTION_ITEM_TYPE_POINTER_MOVE:
                validateDuration(item);
                JsonElement origin = item.get("origin");
                validateOrigin(origin, true);
                if (origin == null || (isString(origin) && ACTION_ITEM_ORIGIN_VIEWPORT.equals(origin.getAsString()))) {
                    requireNumber(item, "x", -Double.MAX_VALUE, Double.MAX_VALUE);
                    requireNumber(item, "y", -Double.MAX_VALUE, Double.MAX_VALUE);
                } else {
                    // Native element and pointer offsets default to zero when absent.
                    validateOptionalNumber(item, "x", -Double.MAX_VALUE, Double.MAX_VALUE);
                    validateOptionalNumber(item, "y", -Double.MAX_VALUE, Double.MAX_VALUE);
                }
                validatePointerProperties(item);
                break;
            case ACTION_ITEM_TYPE_POINTER_DOWN:
            case ACTION_ITEM_TYPE_POINTER_UP:
                validateOptionalInteger(item, "button", 0, Integer.MAX_VALUE);
                validatePointerProperties(item);
                break;
            default:
                // The preprocessor checks which action types each source supports.
                break;
        }
    }

    private static void validateScrollIntoView(JsonObject item) {
        JsonObject element = requireObject(item.get("element"), "'element'");
        if (!isElementId(element.get(W3C_ELEMENT_ID_KEY_NAME))) {
            throw new ActionsParseException("Expected a WebDriver element reference for 'element'");
        }
        JsonElement flag = item.get("onlyIfNecessary");
        if (flag != null && !(flag.isJsonPrimitive() && flag.getAsJsonPrimitive().isBoolean())) {
            throw new ActionsParseException("Expected a boolean for 'onlyIfNecessary'");
        }
        for (String key : new String[]{"block", "inline"}) {
            if (item.has(key)) {
                switch (requireString(item, key)) {
                    case "start":
                    case "center":
                    case "end":
                    case "nearest":
                        break;
                    default:
                        throw new ActionsParseException("Invalid scroll alignment for '" + key + "'");
                }
            }
        }
    }

    private static void validateKey(JsonObject item, String type) {
        String value = requireString(item, "value");
        BreakIterator characters = BreakIterator.getCharacterInstance(Locale.ROOT);
        characters.setText(value);
        if (characters.next() != value.length()) {
            throw new ActionsParseException("Expected one character for '" + type + "'");
        }
    }

    private static void validateDuration(JsonObject item) {
        validateOptionalInteger(item, "duration", 0, MAX_SAFE_INTEGER);
    }

    private static void validatePointerProperties(JsonObject item) {
        validateOptionalNumber(item, "width", 0, Double.MAX_VALUE);
        validateOptionalNumber(item, "height", 0, Double.MAX_VALUE);
        validateOptionalNumber(item, "pressure", 0, 1);
        validateOptionalNumber(item, "tangentialPressure", -1, 1);
        validateOptionalInteger(item, "tiltX", -90, 90);
        validateOptionalInteger(item, "tiltY", -90, 90);
        validateOptionalInteger(item, "twist", 0, 359);
        validateOptionalNumber(item, "altitudeAngle", 0, Math.PI / 2);
        validateOptionalNumber(item, "azimuthAngle", 0, 2 * Math.PI);
    }

    private static void validateOrigin(JsonElement origin, boolean allowPointer) {
        if (origin == null) {
            return;
        }
        if (isString(origin)) {
            String value = origin.getAsString();
            // The native server also accepts a bare element ID.
            if (ACTION_ITEM_ORIGIN_VIEWPORT.equals(value) || (allowPointer && ACTION_ITEM_ORIGIN_POINTER.equals(value))
                    || ELEMENT_UUID.matcher(value).matches()) {
                return;
            }
        } else if (origin.isJsonObject()) {
            JsonObject element = origin.getAsJsonObject();
            if (isElementId(element.get(W3C_ELEMENT_ID_KEY_NAME))
                    || isElementId(element.get(JWP_ELEMENT_ID_KEY_NAME))) {
                return;
            }
        }
        throw new ActionsParseException(allowPointer
                ? "Expected 'viewport', 'pointer' or an element for 'origin'"
                : "Expected 'viewport' or an element for wheel 'origin'");
    }

    private static boolean isElementId(JsonElement value) {
        return isString(value) && !isBlank(value.getAsString());
    }

    private static boolean isString(JsonElement value) {
        return value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isString();
    }

    private static boolean isNumber(JsonElement value) {
        return value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isNumber();
    }

    private static void validateOptionalNumber(JsonObject item, String key, double minimum, double maximum) {
        if (item.has(key)) {
            requireNumber(item, key, minimum, maximum);
        }
    }

    private static void requireNumber(JsonObject item, String key, double minimum, double maximum) {
        JsonElement value = item.get(key);
        if (isNumber(value)) {
            double number = value.getAsDouble();
            if (number >= minimum && number <= maximum) {
                return;
            }
        }
        throw new ActionsParseException("Expected a number in [" + minimum + ", "
                + maximum + "] for '" + key + "'");
    }

    private static void validateOptionalInteger(JsonObject item, String key, long minimum, long maximum) {
        if (item.has(key)) {
            requireInteger(item, key, minimum, maximum);
        }
    }

    private static void requireInteger(JsonObject item, String key, long minimum, long maximum) {
        JsonElement value = item.get(key);
        if (isNumber(value)) {
            try {
                long number = value.getAsBigDecimal().longValueExact();
                if (number >= minimum && number <= maximum) {
                    return;
                }
            } catch (ArithmeticException | NumberFormatException ignored) {
                // Fractional or out of range.
            }
        }
        throw new ActionsParseException("Expected an integer in [" + minimum + ", "
                + maximum + "] for '" + key + "'");
    }
}
