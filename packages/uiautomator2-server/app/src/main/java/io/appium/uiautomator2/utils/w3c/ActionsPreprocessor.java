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

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import io.appium.uiautomator2.model.api.actions.W3CGestureModel;
import io.appium.uiautomator2.model.api.actions.W3CItemModel;

import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_KEY;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_ITEM_TYPE_POINTER_CANCEL;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_KEY_ID;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_KEY_TYPE;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_TYPES;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_TYPE_WHEEL;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_TYPE_KEY;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_TYPE_NONE;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.ACTION_TYPE_POINTER;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.KEY_ITEM_TYPES;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.NONE_ITEM_TYPES;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.PARAMETERS_KEY_POINTER_TYPE;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.POINTER_ITEM_TYPES;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.POINTER_TYPES;
import static io.appium.uiautomator2.utils.w3c.ActionsConstants.WHEEL_ITEM_TYPES;

public class ActionsPreprocessor {
    private static List<String> allowedGestures(String actionType) {
        switch (actionType) {
            case ACTION_TYPE_POINTER:
                return POINTER_ITEM_TYPES;
            case ACTION_TYPE_KEY:
                return KEY_ITEM_TYPES;
            case ACTION_TYPE_NONE:
                return NONE_ITEM_TYPES;
            case ACTION_TYPE_WHEEL:
                return WHEEL_ITEM_TYPES;
            default:
                throw new ActionsParseException("Unknown action type: " + actionType);
        }
    }

    private static boolean acceptsPressure(String type) {
        return ActionsConstants.ACTION_ITEM_TYPE_POINTER_DOWN.equals(type)
                || ActionsConstants.ACTION_ITEM_TYPE_POINTER_UP.equals(type)
                || ActionsConstants.ACTION_ITEM_TYPE_POINTER_MOVE.equals(type);
    }

    private static void validateGestures(String actionId, String actionType, List<W3CGestureModel> gestures) {
        List<String> allowedItemTypes = allowedGestures(actionType);
        for (W3CGestureModel gesture : gestures) {
            if (gesture.type == null) {
                throw new ActionsParseException(
                        String.format("All items of '%s' action must have the %s key set",
                                actionId, ACTION_ITEM_TYPE_KEY));
            }
            if (gesture.pressure != null && acceptsPressure(gesture.type)
                    && (!Double.isFinite(gesture.pressure) || gesture.pressure < 0 || gesture.pressure > 1)) {
                throw new ActionsParseException("Pointer pressure must be between 0 and 1 for '" + actionId + "'");
            }
            if (!allowedItemTypes.contains(gesture.type)) {
                throw new ActionsParseException(String.format(
                        "Only %s item type values are supported for action type '%s'. " +
                                "'%s' is passed instead for action '%s'",
                        allowedItemTypes, actionType, gesture.type, actionId));
            }
        }
    }

    // Only the stateless stylus path still drops a cancel and the preceding action.
    private static List<W3CGestureModel> preprocessPen(List<W3CGestureModel> gestures) {
        // Preserve the tick slots of suppressed actions so parallel sources stay aligned.
        List<W3CGestureModel> result = new ArrayList<>(gestures);
        boolean skipPrevious = false;
        for (int i = gestures.size() - 1; i >= 0; i--) {
            boolean cancel = ACTION_ITEM_TYPE_POINTER_CANCEL.equals(gestures.get(i).type);
            if (cancel || skipPrevious) {
                W3CGestureModel pause = new W3CGestureModel();
                pause.type = ActionsConstants.ACTION_ITEM_TYPE_PAUSE;
                pause.duration = 0L;
                result.set(i, pause);
            }
            skipPrevious = cancel;
        }
        return result;
    }

    public List<W3CItemModel> preprocess(List<W3CItemModel> items) {
        final Set<String> actionIds = new HashSet<>();
        final Set<String> pointerTypes = new HashSet<>();
        for (final W3CItemModel actionItem : items) {
            if (actionItem.id == null) {
                throw new ActionsParseException(
                        String.format("All actions must have the %s key set", ACTION_KEY_ID));
            }
            final String actionId = actionItem.id;
            if (!actionIds.add(actionId)) {
                throw new ActionsParseException(
                        String.format("The action %s '%s' has one or more duplicates",
                                ACTION_KEY_ID, actionId));
            }

            if (actionItem.type == null) {
                throw new ActionsParseException(
                        String.format("'%s' action must have the %s key set",
                                actionId, ACTION_KEY_TYPE));
            }
            final String actionType = actionItem.type;
            if (!ACTION_TYPES.contains(actionType)) {
                throw new ActionsParseException(String.format(
                        "The input source type '%s' of action '%s' is not supported. "
                                + "Only %s are supported.",
                        actionType, actionId, ACTION_TYPES));
            }

            if (actionItem.parameters != null && actionItem.parameters.pointerType != null) {
                if (!POINTER_TYPES.contains(actionItem.parameters.pointerType)) {
                    throw new ActionsParseException(String.format(
                            "Only %s values are supported for %s key. " +
                                    "'%s' is passed instead for action '%s'",
                            POINTER_TYPES, PARAMETERS_KEY_POINTER_TYPE,
                            actionItem.parameters.pointerType, actionId));
                }
                pointerTypes.add(actionItem.parameters.pointerType);
                if (!actionType.equals(ACTION_TYPE_POINTER)) {
                    throw new ActionsParseException(String.format(
                            "%s parameter is only supported for action type '%s' in '%s' action",
                            PARAMETERS_KEY_POINTER_TYPE, ACTION_TYPE_POINTER, actionId));
                }
            } else if (ACTION_TYPE_POINTER.equals(actionType)) {
                // Match the tokenizer's default before validating the whole pointer group.
                pointerTypes.add(ActionsConstants.POINTER_TYPE_TOUCH);
            }

            if (actionItem.actions == null) {
                throw new ActionsParseException(String.format(
                        "'%s' action should contain at least one item", actionId));
            }
            validateGestures(actionId, actionType, actionItem.actions);
            if (actionItem.parameters != null
                    && ActionsConstants.POINTER_TYPE_PEN.equals(actionItem.parameters.pointerType)) {
                actionItem.actions = preprocessPen(actionItem.actions);
            }
        }
        if (pointerTypes.size() > 1) {
            throw new ActionsParseException(String.format(
                    "It is only allowed to use one pointer type simultaneously. And you have %s: %s",
                    pointerTypes.size(), pointerTypes));
        }
        return items;
    }
}
