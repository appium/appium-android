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

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

public class ActionsPayloadTests {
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
    public void checksScrollCoordinatesAndDeltasWithoutRounding() {
        String scroll = "{\"type\":\"scroll\",\"x\":1,\"y\":1,\"deltaX\":1,\"deltaY\":1}";
        for (String field : new String[]{"x", "y", "deltaX", "deltaY"}) {
            for (String value : new String[]{"null", "\"1\"", "1.1", "-9007199254740992"}) {
                rejects("wheel", scroll.replace(field + "\":1", field + "\":" + value));
            }
        }
        ActionsPayload.parse(payload("wheel", scroll.replace(":1", ":-1.0")));
        ActionsPayload.parse(payload("pointer", "{\"type\":\"pointerMove\",\"x\":1.5,\"y\":0}"));
    }

    private static void rejects(String type, String items) {
        assertThrows(ActionsParseException.class, () -> ActionsPayload.parse(payload(type, items)));
    }

    private static String payload(String type, String items) {
        return "{\"actions\":[{\"type\":\"" + type + "\",\"id\":\"s\",\"actions\":[" + items + "]}]}";
    }
}
