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

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import io.appium.uiautomator2.model.api.actions.W3CGestureModel;
import io.appium.uiautomator2.model.api.actions.W3CItemModel;

/**
 * Validates a request against the session's held inputs and serializes access to them.
 * {@link ActionsExecutor} dispatches the resulting ticks for one request.
 */
public final class SessionActions {
    private final TouchState touches;

    public SessionActions(TouchState touches) {
        this.touches = touches;
    }

    /** Validate a complete request before changing any held pointers. */
    public boolean perform(List<W3CItemModel> actions) {
        List<W3CItemModel> items = new ActionsPreprocessor().preprocess(actions);
        synchronized (touches) {
            if (touches.isClosed()) {
                return false;
            }
            // A translucent Activity can hide a window that still owns the original stream.
            // Let Android deliver its final UP, but never reuse that stream for a new press.
            boolean ending = touches.hasPressedPointers() && onlyEndsGesture(items);
            boolean lost = touches.hasPressedPointers() && (touches.isInterrupted()
                    || (touches.hasActivityChanged() && !ending)
                    || (repeatsPress(items) && touches.windowDisappeared()));
            TouchState initial = lost ? touches.positionsOnly() : touches;
            ActionTokens tokens = new ActionsTokenizer(initial).tokenize(items);
            // Register only after the entire request parses, before any input is injected.
            Map<String, String> sources = new HashMap<>();
            for (W3CItemModel item : items) {
                String type = item.type;
                if (ActionsConstants.ACTION_TYPE_POINTER.equals(type)) {
                    type += ":" + (item.parameters == null || item.parameters.pointerType == null
                            ? ActionsConstants.POINTER_TYPE_TOUCH : item.parameters.pointerType);
                }
                sources.put(item.id, type);
            }
            touches.registerSources(sources);
            tokens.setCancelPreviousGesture(lost);
            tokens.setEndsPreviousGesture(!lost && ending);
            return new ActionsExecutor(tokens, touches).execute();
        }
    }

    private boolean repeatsPress(List<W3CItemModel> items) {
        return items.stream()
                .filter(item -> touches.isPressed(item.id) || touches.hasPressedSinglePointer())
                .flatMap(item -> item.actions.stream())
                .anyMatch(action -> ActionsConstants.ACTION_ITEM_TYPE_POINTER_DOWN.equals(action.type));
    }

    // A rejected drag or a mixed request must still fail. Only a final UP or CANCEL
    // (possibly preceded by moves) can be redundant after Android drops a gesture.
    private static boolean onlyEndsGesture(List<W3CItemModel> items) {
        for (W3CItemModel item : items) {
            boolean moved = false;
            boolean ended = false;
            for (W3CGestureModel action : item.actions) {
                switch (action.type) {
                    case ActionsConstants.ACTION_ITEM_TYPE_PAUSE:
                        continue;
                    case ActionsConstants.ACTION_ITEM_TYPE_POINTER_MOVE:
                        moved = true;
                        if (ended) {
                            return false;
                        }
                        break;
                    case ActionsConstants.ACTION_ITEM_TYPE_POINTER_UP:
                    case ActionsConstants.ACTION_ITEM_TYPE_POINTER_CANCEL:
                        ended = true;
                        break;
                    default:
                        return false;
                }
            }
            if (moved && !ended) {
                return false;
            }
        }
        return true;
    }
}
