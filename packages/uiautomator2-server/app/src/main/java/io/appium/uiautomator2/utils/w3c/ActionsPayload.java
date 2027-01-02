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

import io.appium.uiautomator2.model.api.actions.W3CActionsModel;

import static io.appium.uiautomator2.utils.ModelUtils.toModel;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_KEY_DOWN;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_KEY_UP;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_PAUSE;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_SCROLL;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_TYPE_POINTER;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.PARAMETERS_KEY_POINTER_TYPE;

/** Checks wire values that would lose their original type during Gson model binding. */
public final class ActionsPayload {
    private static final long MAX_SAFE_INTEGER = 9007199254740991L;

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
        // Retain the existing streaming conversion rules for other fields (e.g. button).
        return toModel(body, W3CActionsModel.class);
    }

    private static JsonObject requireObject(JsonElement value) {
        return requireObject(value, "the actions payload");
    }

    private static JsonObject requireObject(JsonElement value, String field) {
        if (!value.isJsonObject()) {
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
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()) {
            throw new ActionsParseException("Expected a string for '" + key + "'");
        }
        return value.getAsString();
    }

    private static void validateItem(JsonObject item) {
        String type = requireString(item, "type");
        if (ACTION_ITEM_TYPE_KEY_DOWN.equals(type) || ACTION_ITEM_TYPE_KEY_UP.equals(type)) {
            String value = requireString(item, "value");
            BreakIterator characters = BreakIterator.getCharacterInstance(Locale.ROOT);
            characters.setText(value);
            if (characters.next() != value.length()) {
                throw new ActionsParseException("Expected one character for '" + type + "'");
            }
        }
        if (ACTION_ITEM_TYPE_SCROLL.equals(type)) {
            for (String field : new String[]{"x", "y", "deltaX", "deltaY"}) {
                requireInteger(item, field, -MAX_SAFE_INTEGER);
            }
        }
        if ((ACTION_ITEM_TYPE_PAUSE.equals(type) || ACTION_ITEM_TYPE_SCROLL.equals(type))
                && item.has("duration")) {
            requireInteger(item, "duration", 0);
        }
    }

    private static void requireInteger(JsonObject item, String key, long minimum) {
        JsonElement value = item.get(key);
        if (value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isNumber()) {
            try {
                long number = value.getAsBigDecimal().longValueExact();
                if (number >= minimum && number <= MAX_SAFE_INTEGER) {
                    return;
                }
            } catch (ArithmeticException | NumberFormatException ignored) {
                // Fractional or out of range.
            }
        }
        throw new ActionsParseException("Expected an integer in [" + minimum + ", "
                + MAX_SAFE_INTEGER + "] for '" + key + "'");
    }
}
