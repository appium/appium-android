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
import org.junit.runner.RunWith;
import org.junit.runners.Parameterized;

import static org.junit.Assert.assertThrows;

@RunWith(Parameterized.class)
public class PointerActionsPayloadTests {
    private final String item;

    public PointerActionsPayloadTests(String vectorId, String item) {
        this.item = item;
    }

    @Parameterized.Parameters(name = "{0}")
    public static Object[][] cases() {
        return new Object[][]{
                {"T-P-002", "{\"type\":\"pointerUp\"}"},
                {"T-P-005", "{\"type\":\"pointerDown\",\"button\":0,\"width\":-1}"},
                {"T-P-006", "{\"type\":\"pointerUp\",\"button\":0,\"height\":-1}"},
                {"T-P-008", "{\"type\":\"pointerDown\",\"button\":0,\"tangentialPressure\":-1.01}"},
                {"T-P-009", "{\"type\":\"pointerDown\",\"button\":0,\"tiltX\":-91}"},
                {"T-P-010", "{\"type\":\"pointerDown\",\"button\":0,\"tiltY\":0.5}"},
                {"T-P-011", "{\"type\":\"pointerDown\",\"button\":0,\"twist\":360}"},
                {"T-P-012", "{\"type\":\"pointerDown\",\"button\":0,\"altitudeAngle\":1.6}"},
                {"T-P-013", "{\"type\":\"pointerDown\",\"button\":0,\"azimuthAngle\":6.3}"},
                {"T-P-015", "{\"type\":\"pointerMove\",\"x\":10,\"y\":20,\"origin\":\"screen\"}"},
                {"T-P-017", "{\"type\":\"pointerMove\",\"x\":10,\"y\":\"1\"}"},
                {"T-P-019", "{\"type\":\"pointerMove\",\"x\":10,\"y\":20,\"tiltY\":91}"},
                {"T-P-020", "{\"type\":\"pointerMove\",\"x\":10,\"y\":20,\"azimuthAngle\":-0.1}"},
        };
    }

    @Test
    public void rejectsInvalidPointerItemBeforeDispatch() {
        String body = "{\"actions\":[{\"type\":\"pointer\",\"id\":\"p\","
                + "\"parameters\":{\"pointerType\":\"mouse\"},\"actions\":[" + item + "]}]}";
        assertThrows(ActionsParseException.class, () -> ActionsPayload.parse(body));
    }
}
