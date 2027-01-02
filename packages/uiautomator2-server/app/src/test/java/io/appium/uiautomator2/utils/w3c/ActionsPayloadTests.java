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

import org.junit.Test;

import java.util.Collections;
import java.util.List;

import io.appium.uiautomator2.model.api.actions.W3CGestureModel;

import static io.appium.uiautomator2.utils.w3c.ElementConstants.JWP_ELEMENT_ID_KEY_NAME;
import static io.appium.uiautomator2.utils.w3c.ElementConstants.W3C_ELEMENT_ID_KEY_NAME;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

public class ActionsPayloadTests {
    @Test
    public void rejectsInvalidWheelOriginsBeforeDispatch() {
        for (String origin : new String[]{"null", "true", "{}", "\"pointer\"", "\"invalid\"",
                "{\"" + W3C_ELEMENT_ID_KEY_NAME + "\":1}"}) {
            rejects("wheel", "{\"type\":\"scroll\",\"x\":1,\"y\":1,\"deltaX\":1,\"deltaY\":1,"
                    + "\"origin\":" + origin + "}");
        }
    }

    @Test
    public void rejectsMalformedListsAndNonStringIds() {
        for (String body : new String[]{"null", "{}", "{\"actions\":[null]}",
                "{\"actions\":[{\"id\":4,\"type\":\"key\",\"actions\":[]}]}",
                payload("key", "null")}) {
            assertThrows(ActionsParseException.class, () -> ActionsPayload.parse(body));
        }
    }

    @Test
    public void checksEveryKeyBeforeDispatch() {
        for (String value : new String[]{"1", "false", "null", "\"\"", "\"ab\""}) {
            String badKey = "{\"type\":\"keyUp\",\"value\":" + value + "}";
            rejects("key", "{\"type\":\"keyDown\",\"value\":\"a\"}," + badKey);
        }
        rejects("key", "{\"type\":\"keyDown\",\"value\":1}");
        for (String value : new String[]{"a", "\uE008", "\uD83D\uDE00", "a\u0301"}) {
            String item = "{\"type\":\"keyDown\",\"value\":\"" + value + "\"}";
            assertEquals(value, ActionsPayload.parse(payload("key", item))
                    .actions.get(0).actions.get(0).value);
        }
    }

    @Test
    public void checksPresentDurationsWithoutRequiringOne() {
        for (String value : new String[]{"null", "\"1\"", "false", "-1", "0.1", "9007199254740992"}) {
            rejects("none", "{\"type\":\"pause\",\"duration\":" + value + "}");
            rejects("wheel", "{\"type\":\"scroll\",\"x\":0,\"y\":0,\"deltaX\":0,\"deltaY\":1,\"duration\":" + value + "}");
        }
        ActionsPayload.parse(payload("none", "{\"type\":\"pause\"}"));
        for (String value : new String[]{"0", "1.0", "9007199254740991"}) {
            ActionsPayload.parse(payload("none", "{\"type\":\"pause\",\"duration\":" + value + "}"));
        }
    }

    @Test
    public void scrollRequiresIntegerCoordinatesAndDeltas() {
        String scroll = "{\"type\":\"scroll\",\"x\":1,\"y\":1,\"deltaX\":1,\"deltaY\":1}";
        for (String field : new String[]{"x", "y", "deltaX", "deltaY"}) {
            for (String value : new String[]{"null", "\"1\"", "true", "1.5", "-1.5", "0.49", "-9007199254740992"}) {
                rejects("wheel", scroll.replace(field + "\":1", field + "\":" + value));
            }
        }
        ActionsPayload.parse(payload("wheel", scroll.replace(":1", ":-1.0")));
        ActionsPayload.parse(payload("pointer", "{\"type\":\"pointerMove\",\"x\":1.5,\"y\":0}"));
    }

    @Test
    public void wheelDeltaLimitsAreInclusive() {
        String scroll = "{\"type\":\"scroll\",\"x\":1,\"y\":2,\"deltaX\":-2147483648.0,\"deltaY\":2147483647}";
        ActionTokens tokens = new ActionsTokenizer(new TouchState()).tokenize(
                new ActionsPreprocessor().preprocess(ActionsPayload.parse(payload("wheel", scroll)).actions));
        WheelInputEventParams wheel = (WheelInputEventParams) tokens.eventsAt(0).get(0);
        assertEquals(Integer.MIN_VALUE, wheel.deltaX);
        assertEquals(Integer.MAX_VALUE, wheel.deltaY);
        rejects("wheel", scroll.replace("-2147483648.0", "-2147483649"));
        rejects("wheel", scroll.replace("2147483647", "2147483648"));
    }

    @Test
    public void rejectsMalformedPointerValuesBeforeModelBinding() {
        rejects("pointer", "{\"type\":\"pointerDown\",\"button\":\"0\"}");
        String move = "{\"type\":\"pointerMove\",\"x\":1.5,\"y\":2.5,";
        for (String property : new String[]{
                "\"width\":\"1\"", "\"tiltX\":null", "\"pressure\":true", "\"origin\":null",
                "\"origin\":{\"" + W3C_ELEMENT_ID_KEY_NAME + "\":42}", "\"duration\":0.5",
        }) {
            String item = move + property + "}";
            assertThrows(property, ActionsParseException.class,
                    () -> ActionsPayload.parse(payload("pointer", item)));
        }
    }

    @Test
    public void rejectsInvalidPointerInLaterSourceBeforeDispatch() {
        String body = "{\"actions\":["
                + "{\"type\":\"key\",\"id\":\"keyboard\",\"actions\":[{\"type\":\"keyDown\",\"value\":\"a\"}]},"
                + "{\"type\":\"pointer\",\"id\":\"mouse\",\"actions\":[{\"type\":\"pointerUp\",\"button\":null}]}]}";
        assertThrows(ActionsParseException.class, () -> ActionsPayload.parse(body));
    }

    @Test
    public void omittedCoordinatesOnlyDefaultForRelativeAndElementMoves() {
        String start = "{\"type\":\"pointerMove\",";
        for (String axis : new String[]{"x", "y"}) {
            String offset = "\"" + axis + "\":1}";
            rejects("pointer", start + offset);
            rejects("pointer", start + "\"origin\":\"viewport\"," + offset);
            for (String origin : new String[]{"\"pointer\"", "{\"" + W3C_ELEMENT_ID_KEY_NAME + "\":\"id\"}"}) {
                String relative = start + "\"origin\":" + origin + ",";
                ActionsPayload.parse(payload("pointer", relative + offset));
                rejects("pointer", relative + "\"" + axis + "\":null}");
                rejects("pointer", relative + "\"" + axis + "\":\"1\"}");
            }
        }
    }

    @Test
    public void acceptsPointerPropertyBoundsAndPreservesFractionalCoordinates() {
        // T-P-021 and T-P-022, with the upper angle bounds on the move.
        String down = "{\"type\":\"pointerDown\",\"button\":0,\"width\":0,\"height\":0.5,"
                + "\"pressure\":1,\"tangentialPressure\":-1,\"tiltX\":-90,\"tiltY\":90,"
                + "\"twist\":359,\"altitudeAngle\":0,\"azimuthAngle\":0}";
        String move = "{\"type\":\"pointerMove\",\"x\":1.5,\"y\":2.5,\"pressure\":0,"
                + "\"tangentialPressure\":1,\"twist\":0,\"altitudeAngle\":" + (Math.PI / 2)
                + ",\"azimuthAngle\":" + (2 * Math.PI) + "}";
        List<W3CGestureModel> items = ActionsPayload.parse(payload("pointer", down + "," + move))
                .actions.get(0).actions;
        assertEquals(Double.valueOf(1.5), items.get(1).x);
        assertEquals(Double.valueOf(2.5), items.get(1).y);
    }

    @Test
    public void acceptsSupportedPointerMoveOrigins() {
        String elementId = "123e4567-e89b-42d3-a456-426614174000";
        for (String origin : new String[]{"viewport", "pointer", elementId}) {
            assertEquals(origin, parsePointerMoveOrigin("\"" + origin + "\""));
        }
        for (String key : new String[]{W3C_ELEMENT_ID_KEY_NAME, JWP_ELEMENT_ID_KEY_NAME}) {
            assertEquals(Collections.singletonMap(key, elementId),
                    parsePointerMoveOrigin("{\"" + key + "\":\"" + elementId + "\"}"));
        }
    }

    private static Object parsePointerMoveOrigin(String origin) {
        String move = "{\"type\":\"pointerMove\",\"x\":1.5,\"y\":2.5,\"origin\":" + origin + "}";
        return ActionsPayload.parse(payload("pointer", move)).actions.get(0).actions.get(0).origin;
    }

    private static void rejects(String type, String items) {
        assertThrows(ActionsParseException.class, () -> ActionsPayload.parse(payload(type, items)));
    }

    private static String payload(String type, String items) {
        return "{\"actions\":[{\"type\":\"" + type + "\",\"id\":\"s\",\"actions\":[" + items + "]}]}";
    }
}
