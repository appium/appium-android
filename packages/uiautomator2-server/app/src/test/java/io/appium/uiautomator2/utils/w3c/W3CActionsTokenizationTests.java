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

import android.view.KeyEvent;
import android.view.MotionEvent;

import com.google.gson.Gson;
import com.google.gson.reflect.TypeToken;

import org.junit.Test;

import java.util.List;

import io.appium.uiautomator2.model.api.actions.W3CItemModel;

import static org.hamcrest.CoreMatchers.equalTo;
import static org.hamcrest.CoreMatchers.instanceOf;
import static org.hamcrest.CoreMatchers.is;
import static org.hamcrest.MatcherAssert.assertThat;
import static org.junit.Assert.assertEquals;

public class W3CActionsTokenizationTests {
    private static final ActionsPreprocessor actionsPreprocessor = new ActionsPreprocessor();
    private static final ActionsTokenizer actionsTokenizer = new ActionsTokenizer(new TouchState());

    private static List<W3CItemModel> toActionItems(String json) {
        //noinspection unchecked
        return (List<W3CItemModel>) new Gson().fromJson(json, new TypeToken<List<W3CItemModel>>() { }.getType());
    }

    @Test
    public void verifyValidInputEventsChainIsCompiledForNoneAction() {
        final String actionJson = "[ {" +
                "\"type\": \"none\"," +
                "\"id\": \"none1\"," +
                "\"actions\": [" +
                "{\"type\": \"pause\", \"duration\": 200}," +
                "{\"type\": \"pause\", \"duration\": 20}]" +
                "} ]";
        final ActionTokens eventsChain = actionsTokenizer.tokenize(
                actionsPreprocessor.preprocess(toActionItems(actionJson))
        );
        assertThat(eventsChain.size(), equalTo(2));

        assertThat(eventsChain.timeDeltaAt(0), equalTo(200L));
        assertThat(eventsChain.eventsAtIndex(0).size(), equalTo(0));

        assertThat(eventsChain.timeDeltaAt(1), equalTo(220L));
        assertThat(eventsChain.eventsAtIndex(1).size(), equalTo(0));
    }

    @Test
    public void verifyValidInputEventsChainIsCompiledForSingleKeysGesture() {
        final int keyCode = 0xE019;
        final int metaCode = 0xE009;
        final String actionJson = "[ {" +
                "\"type\": \"key\"," +
                "\"id\": \"keyboard\"," +
                "\"actions\": [" +
                "{\"type\": \"keyDown\", \"value\": \"\uE009\"}," +
                "{\"type\": \"keyDown\", \"value\": \"\uE019\"}," +
                "{\"type\": \"keyUp\", \"value\": \"\uE019\"}," +
                "{\"type\": \"keyUp\", \"value\": \"\uE009\"}]" +
                "} ]";
        final ActionTokens eventsChain = actionsTokenizer.tokenize(
                actionsPreprocessor.preprocess(toActionItems(actionJson))
        );
        assertThat(eventsChain.size(), equalTo(1));
        final List<InputEventParams> generatedParams = eventsChain.eventsAtIndex(0);
        assertThat(generatedParams.size(), equalTo(4));

        for (final InputEventParams params : generatedParams) {
            assertThat(params.startDelta, equalTo(0L));
            assertThat(params, is(instanceOf(KeyInputEventParams.class)));
        }

        assertThat(((KeyInputEventParams) generatedParams.get(0)).keyAction,
                equalTo(KeyEvent.ACTION_DOWN));
        assertThat(((KeyInputEventParams) generatedParams.get(0)).keyCode, equalTo(metaCode));

        assertThat(((KeyInputEventParams) generatedParams.get(1)).keyAction,
                equalTo(KeyEvent.ACTION_DOWN));
        assertThat(((KeyInputEventParams) generatedParams.get(1)).keyCode, equalTo(keyCode));

        assertThat(((KeyInputEventParams) generatedParams.get(2)).keyAction,
                equalTo(KeyEvent.ACTION_UP));
        assertThat(((KeyInputEventParams) generatedParams.get(2)).keyCode, equalTo(keyCode));

        assertThat(((KeyInputEventParams) generatedParams.get(3)).keyAction,
                equalTo(KeyEvent.ACTION_UP));
        assertThat(((KeyInputEventParams) generatedParams.get(3)).keyCode, equalTo(metaCode));
    }

    @Test
    public void verifyValidInputEventsChainIsCompiledForSingleKeysGestureWithPause() {
        final String actionJson = "[ {" +
                "\"type\": \"key\"," +
                "\"id\": \"keyboard\"," +
                "\"actions\": [" +
                "{\"type\": \"keyDown\", \"value\": \"A\"}," +
                "{\"type\": \"pause\", \"duration\": 500}," +
                "{\"type\": \"keyUp\", \"value\": \"A\"}]" +
                "} ]";
        final ActionTokens eventsChain = actionsTokenizer.tokenize(
                actionsPreprocessor.preprocess(toActionItems(actionJson))
        );
        assertThat(eventsChain.size(), equalTo(2));

        final List<InputEventParams> paramSet1 = eventsChain.eventsAtIndex(0);
        assertThat(paramSet1.size(), equalTo(1));
        final KeyInputEventParams downParams = (KeyInputEventParams) paramSet1.get(0);
        assertThat(downParams.startDelta, equalTo(0L));
        assertThat(downParams.keyAction, equalTo(KeyEvent.ACTION_DOWN));
        assertThat(downParams.keyCode, equalTo(65));


        assertThat(eventsChain.timeDeltaAt(1), equalTo(500L));
        final List<InputEventParams> paramSet2 = eventsChain.eventsAtIndex(1);
        assertThat(paramSet2.size(), equalTo(1));
        final KeyInputEventParams upParams = (KeyInputEventParams) paramSet2.get(0);
        assertThat(upParams.startDelta, equalTo(0L));
        assertThat(upParams.keyAction, equalTo(KeyEvent.ACTION_UP));
        assertThat(upParams.keyCode, equalTo(65));
    }

    @Test
    public void verifyValidInputEventsChainIsCompiledForSingleFingerGestureWithKeys() {
        final String actionJson = "[ {" +
                "\"type\": \"pointer\"," +
                "\"id\": \"finger1\"," +
                "\"parameters\": {\"pointerType\": \"touch\"}," +
                "\"actions\": [" +
                "{\"type\": \"pointerMove\", \"duration\": 0, \"x\": 100, \"y\": 100}," +
                "{\"type\": \"pointerDown\"}," +
                "{\"type\": \"pause\", \"duration\": 10}," +
                "{\"type\": \"pointerMove\", \"duration\": 10, \"origin\": \"pointer\", \"x\": -50, \"y\": 0}," +
                "{\"type\": \"pointerUp\"}]" +
                "}, {" +
                "\"type\": \"key\"," +
                "\"id\": \"keyboard\"," +
                "\"actions\": [" +
                "{\"type\": \"pause\", \"duration\": 10}," +
                "{\"type\": \"keyDown\", \"value\": \"\u2000\"}," +
                "{\"type\": \"pause\", \"duration\": 20}," +
                "{\"type\": \"keyUp\", \"value\": \"\u2000\"}]" +
                "} ]";
        final ActionTokens eventsChain = actionsTokenizer.tokenize(
                actionsPreprocessor.preprocess(toActionItems(actionJson))
        );
        assertThat(eventsChain.size(), equalTo(3));

        final List<InputEventParams> paramSet1 = eventsChain.eventsAtIndex(0);
        assertThat(eventsChain.timeDeltaAt(0), equalTo(20L));
        assertThat(paramSet1.size(), equalTo(2));

        final MotionInputEventParams downParams = (MotionInputEventParams) paramSet1.get(1);
        assertThat(downParams.startDelta, equalTo(20L));
        assertThat(downParams.actionCode, equalTo(MotionEvent.ACTION_DOWN));
        assertThat(downParams.button, equalTo(0));
        assertEquals(downParams.coordinates.x, 100.0, Math.ulp(1.0));
        assertEquals(downParams.coordinates.y, 100.0, Math.ulp(1.0));
        assertThat(downParams.properties.id, is(equalTo(0)));
        assertThat(downParams.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_FINGER));

        final KeyInputEventParams keyDownParams = (KeyInputEventParams) paramSet1.get(0);
        assertThat(keyDownParams.startDelta, equalTo(20L));
        assertThat(keyDownParams.keyAction, equalTo(KeyEvent.ACTION_DOWN));
        assertThat(keyDownParams.keyCode, equalTo(0x2000));

        final List<InputEventParams> paramSet2 = eventsChain.eventsAtIndex(1);
        assertThat(eventsChain.timeDeltaAt(1), equalTo(40L));
        assertThat(paramSet2.size(), equalTo(2));

        final MotionInputEventParams move1Params = (MotionInputEventParams) paramSet2.get(1);
        assertThat(move1Params.startDelta, equalTo(20L));
        assertThat(move1Params.actionCode, equalTo(MotionEvent.ACTION_MOVE));
        assertThat(move1Params.button, equalTo(0));
        assertEquals(move1Params.coordinates.x, 50.0, Math.ulp(1.0));
        assertEquals(move1Params.coordinates.y, 100.0, Math.ulp(1.0));
        assertThat(move1Params.properties.id, is(equalTo(0)));
        assertThat(move1Params.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_FINGER));

        final KeyInputEventParams keyUpParams = (KeyInputEventParams) paramSet2.get(0);
        assertThat(keyUpParams.startDelta, equalTo(20L));
        assertThat(keyUpParams.keyAction, equalTo(KeyEvent.ACTION_UP));
        assertThat(keyUpParams.keyCode, equalTo(0x2000));

        assertThat(eventsChain.timeDeltaAt(2), equalTo(60L));
        assertThat(eventsChain.eventsAtIndex(2).size(), equalTo(1));
        final MotionInputEventParams upParams = (MotionInputEventParams) eventsChain.eventsAtIndex(2).get(0);
        assertThat(upParams.startDelta, equalTo(20L));
        assertThat(upParams.actionCode, equalTo(MotionEvent.ACTION_UP));
        assertThat(upParams.button, equalTo(0));
        assertEquals(upParams.coordinates.x, 50.0, Math.ulp(1.0));
        assertEquals(upParams.coordinates.y, 100.0, Math.ulp(1.0));
        assertThat(upParams.properties.id, is(equalTo(0)));
        assertThat(upParams.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_FINGER));
    }

    @Test
    public void verifyValidInputEventsChainIsCompiledForSingleFingerGesture() {
        final String actionJson = "[ {" +
                "\"type\": \"pointer\"," +
                "\"id\": \"finger1\"," +
                "\"parameters\": {\"pointerType\": \"touch\"}," +
                "\"actions\": [" +
                "{\"type\": \"pointerMove\", \"duration\": 0, \"x\": 100, \"y\": 100}," +
                "{\"type\": \"pointerDown\"}," +
                "{\"type\": \"pause\", \"duration\": 7}," +
                "{\"type\": \"pointerMove\", \"duration\": 10, \"origin\": \"pointer\", \"x\": -50, \"y\": 0}," +
                "{\"type\": \"pointerUp\"}]" +
                "} ]";
        final ActionTokens eventsChain = actionsTokenizer.tokenize(
                actionsPreprocessor.preprocess(toActionItems(actionJson))
        );
        assertThat(eventsChain.size(), equalTo(3));

        final List<InputEventParams> paramSet1 = eventsChain.eventsAtIndex(0);
        assertThat(eventsChain.timeDeltaAt(0), equalTo(0L));
        assertThat(paramSet1.size(), equalTo(1));

        final MotionInputEventParams downParams = (MotionInputEventParams) paramSet1.get(0);
        assertThat(downParams.startDelta, equalTo(0L));
        assertThat(downParams.actionCode, equalTo(MotionEvent.ACTION_DOWN));
        assertThat(downParams.button, equalTo(0));
        assertEquals(downParams.coordinates.x, 100.0, Math.ulp(1.0));
        assertEquals(downParams.coordinates.y, 100.0, Math.ulp(1.0));
        assertThat(downParams.properties.id, is(equalTo(0)));
        assertThat(downParams.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_FINGER));

        final List<InputEventParams> paramSet2 = eventsChain.eventsAtIndex(1);
        assertThat(eventsChain.timeDeltaAt(1), equalTo(20L));
        assertThat(paramSet2.size(), equalTo(1));

        final MotionInputEventParams move2Params = (MotionInputEventParams) paramSet2.get(0);
        assertThat(move2Params.startDelta, equalTo(0L));
        assertThat(move2Params.actionCode, equalTo(MotionEvent.ACTION_MOVE));
        assertThat(move2Params.button, equalTo(0));
        assertEquals(move2Params.coordinates.x, 50.0, Math.ulp(1.0));
        assertEquals(move2Params.coordinates.y, 100.0, Math.ulp(1.0));
        assertThat(move2Params.properties.id, is(equalTo(0)));
        assertThat(move2Params.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_FINGER));

        final List<InputEventParams> paramSet3 = eventsChain.eventsAtIndex(2);
        assertThat(eventsChain.timeDeltaAt(2), equalTo(40L));
        assertThat(paramSet3.size(), equalTo(1));

        final MotionInputEventParams upParams = (MotionInputEventParams) paramSet3.get(0);
        assertThat(upParams.startDelta, equalTo(0L));
        assertThat(upParams.actionCode, equalTo(MotionEvent.ACTION_UP));
        assertThat(upParams.button, equalTo(0));
        assertEquals(upParams.coordinates.x, 50.0, Math.ulp(1.0));
        assertEquals(upParams.coordinates.y, 100.0, Math.ulp(1.0));
        assertThat(upParams.properties.id, is(equalTo(0)));
        assertThat(upParams.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_FINGER));
    }

    @Test
    public void verifyValidInputEventsChainIsCompiledForSingleFingerTapGesture() {
        final String actionJson = "[ {" +
                "\"type\": \"pointer\"," +
                "\"id\": \"finger1\"," +
                "\"parameters\": {\"pointerType\": \"touch\"}," +
                "\"actions\": [" +
                "{\"type\": \"pointerMove\", \"duration\": 0, \"x\": 100, \"y\": 100}," +
                "{\"type\": \"pointerDown\"}," +
                "{\"type\": \"pointerUp\"}]" +
                "} ]";
        final ActionTokens eventsChain = actionsTokenizer.tokenize(
                actionsPreprocessor.preprocess(toActionItems(actionJson))
        );
        assertThat(eventsChain.size(), equalTo(1));

        final List<InputEventParams> paramSet1 = eventsChain.eventsAtIndex(0);
        assertThat(eventsChain.timeDeltaAt(0), equalTo(0L));
        assertThat(paramSet1.size(), equalTo(2));

        final MotionInputEventParams downParams = (MotionInputEventParams) paramSet1.get(0);
        assertThat(downParams.startDelta, equalTo(0L));
        assertThat(downParams.actionCode, equalTo(MotionEvent.ACTION_DOWN));
        assertThat(downParams.button, equalTo(0));
        assertEquals(downParams.coordinates.x, 100.0, Math.ulp(1.0));
        assertEquals(downParams.coordinates.y, 100.0, Math.ulp(1.0));
        assertThat(downParams.properties.id, is(equalTo(0)));
        assertThat(downParams.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_FINGER));

        final MotionInputEventParams upParams = (MotionInputEventParams) paramSet1.get(1);
        assertThat(upParams.startDelta, equalTo(0L));
        assertThat(upParams.actionCode, equalTo(MotionEvent.ACTION_UP));
        assertThat(upParams.button, equalTo(0));
        assertEquals(upParams.coordinates.x, 100.0, Math.ulp(1.0));
        assertEquals(upParams.coordinates.y, 100.0, Math.ulp(1.0));
        assertThat(upParams.properties.id, is(equalTo(0)));
        assertThat(upParams.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_FINGER));
    }

    @Test
    public void verifyValidInputEventsChainIsCompiledForDoubleTapGesture() {
        final String actionJson = "[ {" +
                "\"type\": \"pointer\"," +
                "\"id\": \"finger1\"," +
                "\"parameters\": {\"pointerType\": \"touch\"}," +
                "\"actions\": [" +
                "{\"type\": \"pointerMove\", \"duration\": 0, \"x\": 100, \"y\": 100}," +
                "{\"type\": \"pointerDown\"}," +
                "{\"type\": \"pause\", \"duration\": 100}," +
                "{\"type\": \"pointerUp\"}," +
                "{\"type\": \"pause\", \"duration\": 40}," +
                "{\"type\": \"pointerDown\"}," +
                "{\"type\": \"pause\", \"duration\": 100}," +
                "{\"type\": \"pointerUp\"}]" +
                "} ]";
        final ActionTokens eventsChain = actionsTokenizer.tokenize(
                actionsPreprocessor.preprocess(toActionItems(actionJson))
        );
        assertThat(eventsChain.size(), equalTo(4));

        final List<InputEventParams> paramSet1 = eventsChain.eventsAtIndex(0);
        assertThat(eventsChain.timeDeltaAt(0), equalTo(0L));
        assertThat(paramSet1.size(), equalTo(1));

        final MotionInputEventParams down1Params = (MotionInputEventParams) paramSet1.get(0);
        assertThat(down1Params.startDelta, equalTo(0L));
        assertThat(down1Params.actionCode, equalTo(MotionEvent.ACTION_DOWN));
        assertThat(down1Params.button, equalTo(0));
        assertEquals(down1Params.coordinates.x, 100.0, Math.ulp(1.0));
        assertEquals(down1Params.coordinates.y, 100.0, Math.ulp(1.0));
        assertThat(down1Params.properties.id, is(equalTo(0)));
        assertThat(down1Params.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_FINGER));

        final List<InputEventParams> paramSet2 = eventsChain.eventsAtIndex(1);
        assertThat(eventsChain.timeDeltaAt(1), equalTo(100L));
        assertThat(paramSet2.size(), equalTo(1));

        final MotionInputEventParams up1Params = (MotionInputEventParams) paramSet2.get(0);
        assertThat(up1Params.startDelta, equalTo(0L));
        assertThat(up1Params.actionCode, equalTo(MotionEvent.ACTION_UP));
        assertThat(up1Params.button, equalTo(0));
        assertEquals(up1Params.coordinates.x, 100.0, Math.ulp(1.0));
        assertEquals(up1Params.coordinates.y, 100.0, Math.ulp(1.0));
        assertThat(up1Params.properties.id, is(equalTo(0)));
        assertThat(up1Params.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_FINGER));

        final List<InputEventParams> paramSet3 = eventsChain.eventsAtIndex(2);
        assertThat(eventsChain.timeDeltaAt(2), equalTo(140L));
        assertThat(paramSet3.size(), equalTo(1));

        final MotionInputEventParams down2Params = (MotionInputEventParams) paramSet3.get(0);
        assertThat(down2Params.startDelta, equalTo(140L));
        assertThat(down2Params.actionCode, equalTo(MotionEvent.ACTION_DOWN));
        assertThat(down2Params.button, equalTo(0));
        assertEquals(down2Params.coordinates.x, 100.0, Math.ulp(1.0));
        assertEquals(down2Params.coordinates.y, 100.0, Math.ulp(1.0));
        assertThat(down2Params.properties.id, is(equalTo(0)));
        assertThat(down2Params.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_FINGER));

        final List<InputEventParams> paramSet4 = eventsChain.eventsAtIndex(3);
        assertThat(eventsChain.timeDeltaAt(3), equalTo(240L));
        assertThat(paramSet4.size(), equalTo(1));

        final MotionInputEventParams up2Params = (MotionInputEventParams) paramSet4.get(0);
        assertThat(up2Params.startDelta, equalTo(140L));
        assertThat(up2Params.actionCode, equalTo(MotionEvent.ACTION_UP));
        assertThat(up2Params.button, equalTo(0));
        assertEquals(up2Params.coordinates.x, 100.0, Math.ulp(1.0));
        assertEquals(up2Params.coordinates.y, 100.0, Math.ulp(1.0));
        assertThat(up2Params.properties.id, is(equalTo(0)));
        assertThat(up2Params.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_FINGER));
    }

    @Test
    public void verifyValidInputEventsChainIsCompiledForMouseGestureWithMultipleMoves()
            {
        final String actionJson = "[ {" +
                "\"type\": \"pointer\"," +
                "\"id\": \"mouse1\"," +
                "\"actions\": [" +
                "{\"type\": \"pointerMove\", \"duration\": 0, \"x\": 100, \"y\": 100}," +
                "{\"type\": \"pointerDown\", \"button\": 2}," +
                "{\"type\": \"pointerMove\", \"duration\": 10, \"origin\": \"pointer\", \"x\": -50, \"y\": 0}," +
                "{\"type\": \"pointerMove\", \"duration\": 10, \"origin\": \"pointer\", \"x\": 100, \"y\": 0}," +
                "{\"type\": \"pointerMove\", \"duration\": 10, \"x\": 0, \"y\": 0}," +
                "{\"type\": \"pointerUp\", \"button\": 2}]" +
                "} ]";
        final ActionTokens eventsChain = actionsTokenizer.tokenize(
                actionsPreprocessor.preprocess(toActionItems(actionJson))
        );
        assertThat(eventsChain.size(), equalTo(4));

        final List<InputEventParams> paramSet1 = eventsChain.eventsAtIndex(0);
        assertThat(eventsChain.timeDeltaAt(0), equalTo(0L));
        assertThat(paramSet1.size(), equalTo(1));

        final MotionInputEventParams downParams = (MotionInputEventParams) paramSet1.get(0);
        assertThat(downParams.startDelta, equalTo(0L));
        assertThat(downParams.actionCode, equalTo(MotionEvent.ACTION_DOWN));
        assertThat(downParams.button, equalTo(MotionEvent.BUTTON_SECONDARY));
        assertEquals(downParams.coordinates.x, 100.0, Math.ulp(1.0));
        assertEquals(downParams.coordinates.y, 100.0, Math.ulp(1.0));
        assertThat(downParams.properties.id, is(equalTo(0)));
        assertThat(downParams.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_FINGER));

        final List<InputEventParams> paramSet2 = eventsChain.eventsAtIndex(1);
        assertThat(eventsChain.timeDeltaAt(1), equalTo(20L));
        assertThat(paramSet2.size(), equalTo(2));

        final MotionInputEventParams move1Params = (MotionInputEventParams) paramSet2.get(0);
        assertThat(move1Params.startDelta, equalTo(0L));
        assertThat(move1Params.actionCode, equalTo(MotionEvent.ACTION_MOVE));
        assertThat(move1Params.button, equalTo(MotionEvent.BUTTON_SECONDARY));
        assertEquals(move1Params.coordinates.x, 50.0, Math.ulp(1.0));
        assertEquals(move1Params.coordinates.y, 100.0, Math.ulp(1.0));
        assertThat(move1Params.properties.id, is(equalTo(0)));
        assertThat(move1Params.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_FINGER));

        final List<InputEventParams> paramSet3 = eventsChain.eventsAtIndex(2);
        assertThat(eventsChain.timeDeltaAt(2), equalTo(40L));

        final MotionInputEventParams move2Params = (MotionInputEventParams) paramSet3.get(0);
        assertThat(move2Params.startDelta, equalTo(0L));
        assertThat(move2Params.actionCode, equalTo(MotionEvent.ACTION_MOVE));
        assertThat(move2Params.button, equalTo(MotionEvent.BUTTON_SECONDARY));
        assertEquals(move2Params.coordinates.x, 0.0, Math.ulp(1.0));
        assertEquals(move2Params.coordinates.y, 0, Math.ulp(1.0));
        assertThat(move2Params.properties.id, is(equalTo(0)));
        assertThat(move2Params.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_FINGER));

        final List<InputEventParams> paramSet4 = eventsChain.eventsAtIndex(3);
        assertThat(eventsChain.timeDeltaAt(3), equalTo(60L));
        assertThat(paramSet4.size(), equalTo(1));

        final MotionInputEventParams upParams = (MotionInputEventParams) paramSet4.get(0);
        assertThat(upParams.startDelta, equalTo(0L));
        assertThat(upParams.actionCode, equalTo(MotionEvent.ACTION_UP));
        assertThat(upParams.button, equalTo(MotionEvent.BUTTON_SECONDARY));
        assertEquals(upParams.coordinates.x, 0.0, Math.ulp(1.0));
        assertEquals(upParams.coordinates.y, 0.0, Math.ulp(1.0));
        assertThat(upParams.properties.id, is(equalTo(0)));
        assertThat(upParams.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_FINGER));
    }

    @Test
    public void verifyValidInputEventsChainIsCompiledForMouseGestureWithHoverGesture()
            {
        final String actionJson = "[ {" +
                "\"type\": \"pointer\"," +
                "\"parameters\": {\"pointerType\": \"mouse\"}," +
                "\"id\": \"mouse1\"," +
                "\"actions\": [" +
                "{\"type\": \"pointerMove\", \"duration\": 0, \"x\": 100, \"y\": 100}," +
                "{\"type\": \"pointerMove\", \"duration\": 30, \"x\": 0, \"y\": 0}]" +
                "} ]";
        final ActionTokens eventsChain = actionsTokenizer.tokenize(
                actionsPreprocessor.preprocess(toActionItems(actionJson))
        );
        assertThat(eventsChain.size(), equalTo(3));

        final List<InputEventParams> paramSet1 = eventsChain.eventsAtIndex(0);
        assertThat(eventsChain.timeDeltaAt(0), equalTo(0L));
        assertThat(paramSet1.size(), equalTo(1));

        final MotionInputEventParams enterParams = (MotionInputEventParams) paramSet1.get(0);
        assertThat(enterParams.startDelta, equalTo(0L));
        assertThat(enterParams.actionCode, equalTo(MotionEvent.ACTION_HOVER_ENTER));
        assertThat(enterParams.button, equalTo(0));
        assertEquals(enterParams.coordinates.x, 100.0, Math.ulp(1.0));
        assertEquals(enterParams.coordinates.y, 100.0, Math.ulp(1.0));
        assertThat(enterParams.properties.id, is(equalTo(0)));
        assertThat(enterParams.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_MOUSE));

        final List<InputEventParams> paramSet2 = eventsChain.eventsAtIndex(1);
        assertThat(eventsChain.timeDeltaAt(1), equalTo(20L));
        assertThat(paramSet2.size(), equalTo(1));

        final MotionInputEventParams move1Params = (MotionInputEventParams) paramSet2.get(0);
        assertThat(move1Params.startDelta, equalTo(0L));
        assertThat(move1Params.actionCode, equalTo(MotionEvent.ACTION_HOVER_MOVE));
        assertThat(move1Params.button, equalTo(0));
        assertEquals(move1Params.coordinates.x, 33.3, .1);
        assertEquals(move1Params.coordinates.y, 33.3, .1);
        assertThat(move1Params.properties.id, is(equalTo(0)));
        assertThat(move1Params.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_MOUSE));

        final List<InputEventParams> paramSet3 = eventsChain.eventsAtIndex(2);
        assertThat(eventsChain.timeDeltaAt(2), equalTo(40L));
        assertThat(paramSet3.size(), equalTo(1));

        final MotionInputEventParams exitParams = (MotionInputEventParams) paramSet3.get(0);
        assertThat(exitParams.startDelta, equalTo(0L));
        assertThat(exitParams.actionCode, equalTo(MotionEvent.ACTION_HOVER_EXIT));
        assertThat(exitParams.button, equalTo(0));
        assertEquals(exitParams.coordinates.x, 0.0, Math.ulp(1.0));
        assertEquals(exitParams.coordinates.y, 0.0, Math.ulp(1.0));
        assertThat(exitParams.properties.id, is(equalTo(0)));
        assertThat(exitParams.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_MOUSE));
    }

    @Test
    public void verifyValidInputEventsChainIsCompiledForMultipleFingersGesture() {
        final String actionJson = "[ {" +
                "\"type\": \"pointer\"," +
                "\"id\": \"finger1\"," +
                "\"parameters\": {\"pointerType\": \"touch\"}," +
                "\"actions\": [" +
                "{\"type\": \"pointerMove\", \"duration\": 0, \"x\": 0, \"y\": 0}," +
                "{\"type\": \"pointerDown\"}," +
                "{\"type\": \"pause\", \"duration\": 10}," +
                "{\"type\": \"pointerMove\", \"duration\": 10, \"origin\": \"pointer\", \"x\": 50, \"y\": 50}," +
                "{\"type\": \"pointerUp\"}]" +
                "}, { " +
                "\"type\": \"pointer\"," +
                "\"id\": \"finger2\"," +
                "\"parameters\": {\"pointerType\": \"touch\"}," +
                "\"actions\": [" +
                "{\"type\": \"pointerMove\", \"duration\": 0, \"x\": 100, \"y\": 100}," +
                "{\"type\": \"pointerDown\"}," +
                "{\"type\": \"pause\", \"duration\": 10}," +
                "{\"type\": \"pointerMove\", \"duration\": 10, \"origin\": \"pointer\", \"x\": -50, \"y\": -50}," +
                "{\"type\": \"pointerUp\"}]" +
                "} ]";
        final ActionTokens eventsChain = actionsTokenizer.tokenize(
                actionsPreprocessor.preprocess(toActionItems(actionJson))
        );
        assertThat(eventsChain.size(), equalTo(3));

        final List<InputEventParams> paramSet1 = eventsChain.eventsAtIndex(0);
        assertThat(eventsChain.timeDeltaAt(0), equalTo(0L));
        assertThat(paramSet1.size(), equalTo(2));

        final MotionInputEventParams down1Params = (MotionInputEventParams) paramSet1.get(0);
        assertThat(down1Params.startDelta, equalTo(0L));
        assertThat(down1Params.actionCode, equalTo(MotionEvent.ACTION_DOWN));
        assertThat(down1Params.button, equalTo(0));
        assertEquals(down1Params.coordinates.x, 0.0, Math.ulp(1.0));
        assertEquals(down1Params.coordinates.y, 0.0, Math.ulp(1.0));
        assertThat(down1Params.properties.id, is(equalTo(0)));
        assertThat(down1Params.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_FINGER));

        final MotionInputEventParams down2Params = (MotionInputEventParams) paramSet1.get(1);
        assertThat(down2Params.startDelta, equalTo(0L));
        assertThat(down2Params.actionCode, equalTo(MotionEvent.ACTION_DOWN));
        assertThat(down2Params.button, equalTo(0));
        assertEquals(down2Params.coordinates.x, 100.0, Math.ulp(1.0));
        assertEquals(down2Params.coordinates.y, 100.0, Math.ulp(1.0));
        assertThat(down2Params.properties.id, is(equalTo(1)));
        assertThat(down2Params.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_FINGER));

        final List<InputEventParams> paramSet2 = eventsChain.eventsAtIndex(1);
        assertThat(eventsChain.timeDeltaAt(1), equalTo(20L));
        assertThat(paramSet2.size(), equalTo(2));

        final MotionInputEventParams move1Params = (MotionInputEventParams) paramSet2.get(0);
        assertThat(move1Params.startDelta, equalTo(0L));
        assertThat(move1Params.actionCode, equalTo(MotionEvent.ACTION_MOVE));
        assertThat(move1Params.button, equalTo(0));
        assertEquals(move1Params.coordinates.x, 50.0, Math.ulp(1.0));
        assertEquals(move1Params.coordinates.y, 50.0, Math.ulp(1.0));
        assertThat(move1Params.properties.id, is(equalTo(0)));
        assertThat(move1Params.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_FINGER));

        final MotionInputEventParams move2Params = (MotionInputEventParams) paramSet2.get(1);
        assertThat(move2Params.startDelta, equalTo(0L));
        assertThat(move2Params.actionCode, equalTo(MotionEvent.ACTION_MOVE));
        assertThat(move2Params.button, equalTo(0));
        assertEquals(move2Params.coordinates.x, 50.0, Math.ulp(1.0));
        assertEquals(move2Params.coordinates.y, 50.0, Math.ulp(1.0));
        assertThat(move2Params.properties.id, is(equalTo(1)));
        assertThat(move2Params.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_FINGER));

        final List<InputEventParams> paramSet3 = eventsChain.eventsAtIndex(2);
        assertThat(eventsChain.timeDeltaAt(2), equalTo(40L));
        assertThat(paramSet3.size(), equalTo(2));

        final MotionInputEventParams up1Params = (MotionInputEventParams) paramSet3.get(0);
        assertThat(up1Params.startDelta, equalTo(0L));
        assertThat(up1Params.actionCode, equalTo(MotionEvent.ACTION_UP));
        assertThat(up1Params.button, equalTo(0));
        assertEquals(up1Params.coordinates.x, 50.0, Math.ulp(1.0));
        assertEquals(up1Params.coordinates.y, 50.0, Math.ulp(1.0));
        assertThat(up1Params.properties.id, is(equalTo(0)));
        assertThat(up1Params.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_FINGER));

        final MotionInputEventParams up2Params = (MotionInputEventParams) paramSet3.get(1);
        assertThat(up2Params.startDelta, equalTo(0L));
        assertThat(up2Params.actionCode, equalTo(MotionEvent.ACTION_UP));
        assertThat(up2Params.button, equalTo(0));
        assertEquals(up2Params.coordinates.x, 50.0, Math.ulp(1.0));
        assertEquals(up2Params.coordinates.y, 50.0, Math.ulp(1.0));
        assertThat(up2Params.properties.id, is(equalTo(1)));
        assertThat(up2Params.properties.toolType, equalTo(MotionEvent.TOOL_TYPE_FINGER));
    }

    @Test(expected = ActionsParseException.class)
    public void verifyChainCompilationFailsIfDurationIsNegative() {
        final String actionJson = "[ {" +
                "\"type\": \"pointer\"," +
                "\"id\": \"mouse1\"," +
                "\"actions\": [" +
                "{\"type\": \"pointerMove\", \"duration\": 0, \"x\": 100, \"y\": 100}," +
                "{\"type\": \"pointerDown\", \"button\": 1}," +
                "{\"type\": \"pointerMove\", \"duration\": -1, \"origin\": \"pointer\", \"x\": -50, \"y\": 0}," +
                "{\"type\": \"pointerUp\", \"button\": 1}]" +
                "} ]";
        actionsTokenizer.tokenize(actionsPreprocessor.preprocess(toActionItems(actionJson)));
    }

    @Test(expected = ActionsParseException.class)
    public void verifyChainCompilationFailsIfNoStaringCoordinatesAreProvided() {
        final String actionJson = "[ {" +
                "\"type\": \"pointer\"," +
                "\"id\": \"mouse1\"," +
                "\"actions\": [" +
                "{\"type\": \"pointerDown\", \"button\": 1}," +
                "{\"type\": \"pointerMove\", \"duration\": 10, \"x\": -50, \"y\": 0}," +
                "{\"type\": \"pointerUp\", \"button\": 1}]" +
                "} ]";
        actionsTokenizer.tokenize(actionsPreprocessor.preprocess(toActionItems(actionJson)));
    }

    @Test(expected = ActionsParseException.class)
    public void verifyChainCompilationFailsIfInvalidPointerActionTypeIsProvided()
            {
        final String actionJson = "[ {" +
                "\"type\": \"pointer\"," +
                "\"id\": \"mouse1\"," +
                "\"actions\": [" +
                "{\"type\": \"pointerMove\", \"duration\": 0, \"x\": 0, \"y\": 0}," +
                "{\"type\": \"pointerBla\", \"button\": 1}," +
                "{\"type\": \"pointerMove\", \"duration\": 10, \"x\": -50, \"y\": 0}," +
                "{\"type\": \"pointerUp\", \"button\": 1}]" +
                "} ]";
        actionsTokenizer.tokenize(actionsPreprocessor.preprocess(toActionItems(actionJson)));
    }

    @Test(expected = ActionsParseException.class)
    public void verifyChainCompilationFailsIfInvalidKeyActionTypeIsProvided()
            {
        final String actionJson = "[ {" +
                "\"type\": \"key\"," +
                "\"id\": \"keyboard\"," +
                "\"actions\": [" +
                "{\"type\": \"keyDown\", \"value\": \"\u2000\"}," +
                "{\"type\": \"keyBla\", \"value\": \"A\"}," +
                "{\"type\": \"keyUp\", \"value\": \"A\"}," +
                "{\"type\": \"keyUp\", \"value\": \"\u2000\"}]" +
                "} ]";
        actionsTokenizer.tokenize(actionsPreprocessor.preprocess(toActionItems(actionJson)));
    }

    @Test(expected = ActionsParseException.class)
    public void verifyChainCompilationFailsIfKeyValueIsMissing() {
        final String actionJson = "[ {" +
                "\"type\": \"key\"," +
                "\"id\": \"keyboard\"," +
                "\"actions\": [" +
                "{\"type\": \"keyDown\", \"value\": \"\u2000\"}," +
                "{\"type\": \"keyUp\"}," +
                "{\"type\": \"keyUp\", \"value\": \"A\"}," +
                "{\"type\": \"keyUp\", \"value\": \"\u2000\"}]" +
                "} ]";
        actionsTokenizer.tokenize(actionsPreprocessor.preprocess(toActionItems(actionJson)));
    }

    @Test(expected = ActionsParseException.class)
    public void verifyChainCompilationFailsIfKeyValueIsEmpty() {
        final String actionJson = "[ {" +
                "\"type\": \"key\"," +
                "\"id\": \"keyboard\"," +
                "\"actions\": [" +
                "{\"type\": \"keyDown\", \"value\": \"\u2000\"}," +
                "{\"type\": \"keyUp\", \"value\": \"\"}," +
                "{\"type\": \"keyUp\", \"value\": \"A\"}," +
                "{\"type\": \"keyUp\", \"value\": \"\u2000\"}]" +
                "} ]";
        actionsTokenizer.tokenize(actionsPreprocessor.preprocess(toActionItems(actionJson)));
    }

    @Test(expected = ActionsParseException.class)
    public void verifyChainCompilationFailsIfInvalidNoneActionTypeIsProvided()
            {
        final String actionJson = "[ {" +
                "\"type\": \"none\"," +
                "\"id\": \"none1\"," +
                "\"actions\": [" +
                "{\"type\": \"pause\", \"duration\": 200}," +
                "{\"type\": \"bla\", \"duration\": 20}]" +
                "} ]";
        actionsTokenizer.tokenize(actionsPreprocessor.preprocess(toActionItems(actionJson)));
    }

    @Test
    public void omittedDurationUsesTheSharedTickDuration() {
        String json = "[{\"type\":\"pointer\",\"id\":\"finger\",\"actions\":["
                + "{\"type\":\"pointerMove\",\"x\":100,\"y\":100},"
                + "{\"type\":\"pointerDown\",\"button\":0},"
                + "{\"type\":\"pointerMove\",\"x\":160,\"y\":100},"
                + "{\"type\":\"pointerUp\",\"button\":0}]},"
                + "{\"type\":\"none\",\"id\":\"clock\",\"actions\":["
                + "{\"type\":\"pause\"},{\"type\":\"pause\"},{\"type\":\"pause\",\"duration\":50}]}]";
        ActionTokens tokens = actionsTokenizer.tokenize(actionsPreprocessor.preprocess(toActionItems(json)));
        // Only the scheduler rounds 50 ms up to 60 ms. Progress at 25 ms must be 50%.
        assertEquals(60L, tokens.maxTimeDelta());
        TimedTouchMove path = (TimedTouchMove) tokens.eventsAt(20).get(0);
        MotionInputEventParams sample = path.sample(20, 25);
        assertEquals(MotionEvent.ACTION_MOVE, sample.actionCode);
        assertEquals(130f, sample.coordinates.x, 0.001f);
        assertEquals(160f, path.sample(60, 75).coordinates.x, 0.001f);
    }

    @Test(expected = ActionsParseException.class)
    public void verifyChainCompilationFailsIfCoordinateIsMissing() {
        final String actionJson = "[ {" +
                "\"type\": \"pointer\"," +
                "\"id\": \"mouse1\"," +
                "\"actions\": [" +
                "{\"type\": \"pointerMove\", \"duration\": 0, \"y\": 100}," +
                "{\"type\": \"pointerDown\", \"button\": 1}," +
                "{\"type\": \"pointerMove\", \"duration\": 10, \"origin\": \"pointer\", \"x\": -50, \"y\": 0}," +
                "{\"type\": \"pointerUp\", \"button\": 1}]" +
                "} ]";
        actionsTokenizer.tokenize(actionsPreprocessor.preprocess(toActionItems(actionJson)));
    }

    @Test(expected = ActionsParseException.class)
    public void rejectSimultaneousDifferentButtonsOnOneFinger() {
        final String actionJson = "[ {" +
                "\"type\": \"pointer\"," +
                "\"id\": \"mouse1\"," +
                "\"actions\": [" +
                "{\"type\": \"pointerMove\", \"duration\": 0, \"x\": 100, \"y\": 100}," +
                "{\"type\": \"pointerDown\", \"button\": 0}," +
                "{\"type\": \"pointerDown\", \"button\": 1}," +
                "{\"type\": \"pointerUp\", \"button\": 1}]" +
                "} ]";
        actionsTokenizer.tokenize(actionsPreprocessor.preprocess(toActionItems(actionJson)));
    }

    @Test(expected = ActionsParseException.class)
    public void verifyChainCompilationFailsIfTwoOrMoreUpActionsExistAtTheSameTime() {
        final String actionJson = "[ {" +
                "\"type\": \"pointer\"," +
                "\"id\": \"mouse1\"," +
                "\"actions\": [" +
                "{\"type\": \"pointerMove\", \"duration\": 0, \"y\": 100}," +
                "{\"type\": \"pointerUp\", \"button\": 1}," +
                "{\"type\": \"pointerUp\", \"button\": 1}]" +
                "} ]";
        actionsTokenizer.tokenize(actionsPreprocessor.preprocess(toActionItems(actionJson)));
    }

    private static ActionTokens tokenizeWheelItems(String items) {
        final String actionJson = "[ {\"type\": \"wheel\", \"id\": \"wheel\", \"actions\": [" + items + "]} ]";
        return actionsTokenizer.tokenize(actionsPreprocessor.preprocess(toActionItems(actionJson)));
    }

    @Test
    public void verifyScrollWithoutDurationIsCompiledToSingleEvent() {
        final ActionTokens eventsChain = tokenizeWheelItems(
                "{\"type\": \"scroll\", \"x\": 100, \"y\": 200, \"deltaX\": -30, \"deltaY\": 120}");
        assertThat(eventsChain.size(), equalTo(1));
        assertThat(eventsChain.timeDeltaAt(0), equalTo(0L));
        final List<InputEventParams> events = eventsChain.eventsAtIndex(0);
        assertThat(events.size(), equalTo(1));
        assertThat(events.get(0), is(instanceOf(WheelInputEventParams.class)));
        final WheelInputEventParams wheel = (WheelInputEventParams) events.get(0);
        assertThat(wheel.target.isViewport(), is(true));
        assertThat(wheel.target.resolve()[0], equalTo(100f));
        assertThat(wheel.target.resolve()[1], equalTo(200f));
        assertThat(wheel.deltaX, equalTo(-30));
        assertThat(wheel.deltaY, equalTo(120));
    }

    @Test
    public void verifyScrollIsSpreadOverDuration() {
        final ActionTokens eventsChain = tokenizeWheelItems(
                "{\"type\": \"scroll\", \"x\": 10, \"y\": 10, \"deltaX\": 0, \"deltaY\": 100, \"duration\": 100}," +
                "{\"type\": \"pause\", \"duration\": 40}," +
                "{\"type\": \"scroll\", \"x\": 10, \"y\": 10, \"deltaX\": 5, \"deltaY\": 0}");
        int totalDeltaY = 0;
        int scrollsCount = 0;
        for (int i = 0; i < eventsChain.size(); i++) {
            for (InputEventParams params : eventsChain.eventsAtIndex(i)) {
                final WheelInputEventParams wheel = (WheelInputEventParams) params;
                if (wheel.deltaY != 0) {
                    assertThat(wheel.startDelta < 100, is(true));
                    totalDeltaY += wheel.deltaY;
                    scrollsCount++;
                } else {
                    // The second scroll starts after the first one and the pause
                    assertThat(wheel.startDelta, equalTo(140L));
                    assertThat(wheel.deltaX, equalTo(5));
                }
            }
        }
        assertThat(totalDeltaY, equalTo(100));
        assertThat(scrollsCount, equalTo(5));
        assertThat(eventsChain.maxTimeDelta(), equalTo(140L));
    }

    @Test
    public void verifyWheelScrollsAreAlignedToTicksOfOtherSources() {
        final String actionJson = "[ {" +
                "\"type\": \"none\"," +
                "\"id\": \"none1\"," +
                "\"actions\": [{\"type\": \"pause\", \"duration\": 200}]" +
                "}, {" +
                "\"type\": \"wheel\"," +
                "\"id\": \"wheel\"," +
                "\"actions\": [" +
                "{\"type\": \"scroll\", \"x\": 10, \"y\": 10, \"deltaX\": 0, \"deltaY\": 10}," +
                "{\"type\": \"scroll\", \"x\": 10, \"y\": 10, \"deltaX\": 0, \"deltaY\": 20}]" +
                "} ]";
        final ActionTokens eventsChain = actionsTokenizer.tokenize(
                actionsPreprocessor.preprocess(toActionItems(actionJson)));
        int firstScrollTotal = 0;
        int firstScrollEvents = 0;
        int secondScrollEvents = 0;
        for (int i = 0; i < eventsChain.size(); i++) {
            for (InputEventParams params : eventsChain.eventsAtIndex(i)) {
                final WheelInputEventParams wheel = (WheelInputEventParams) params;
                if (wheel.deltaY == 20) {
                    // The second scroll starts after the 200ms tick
                    assertThat(wheel.startDelta, equalTo(200L));
                    secondScrollEvents++;
                } else {
                    // The first scroll has no duration, so it lasts as long as the tick does
                    assertThat(wheel.startDelta < 200, is(true));
                    firstScrollTotal += wheel.deltaY;
                    firstScrollEvents++;
                }
            }
        }
        assertThat(firstScrollTotal, equalTo(10));
        assertThat(firstScrollEvents > 1, is(true));
        assertThat(secondScrollEvents, equalTo(1));
    }

    @Test
    public void verifyWheelPauseWithoutDurationSitsOutTheTick() {
        final String actionJson = "[ {" +
                "\"type\": \"none\"," +
                "\"id\": \"none1\"," +
                "\"actions\": [{\"type\": \"pause\", \"duration\": 100}, {\"type\": \"pause\", \"duration\": 0}]" +
                "}, {" +
                "\"type\": \"wheel\"," +
                "\"id\": \"wheel\"," +
                "\"actions\": [" +
                "{\"type\": \"pause\"}," +
                "{\"type\": \"scroll\", \"x\": 10, \"y\": 10, \"deltaX\": 0, \"deltaY\": 10, \"duration\": 0}]" +
                "} ]";
        final ActionTokens eventsChain = actionsTokenizer.tokenize(
                actionsPreprocessor.preprocess(toActionItems(actionJson)));
        final List<InputEventParams> scrolls = eventsChain.eventsAt(100L);
        assertThat(scrolls.size(), equalTo(1));
        assertThat(scrolls.get(0), is(instanceOf(WheelInputEventParams.class)));
    }

    @Test
    public void verifyKeyActionsAreAlignedToTicksOfWheel() {
        final String actionJson = "[ {" +
                "\"type\": \"key\"," +
                "\"id\": \"kb\"," +
                "\"actions\": [{\"type\": \"keyDown\", \"value\": \"a\"}, {\"type\": \"keyUp\", \"value\": \"a\"}]" +
                "}, {" +
                "\"type\": \"wheel\"," +
                "\"id\": \"wheel\"," +
                "\"actions\": [" +
                "{\"type\": \"scroll\", \"x\": 10, \"y\": 10, \"deltaX\": 0, \"deltaY\": 10, \"duration\": 200}," +
                "{\"type\": \"pause\", \"duration\": 0}]" +
                "} ]";
        final ActionTokens eventsChain = actionsTokenizer.tokenize(
                actionsPreprocessor.preprocess(toActionItems(actionJson)));
        // The modifier must be released after the scroll is finished
        final List<InputEventParams> atStart = eventsChain.eventsAt(0L);
        assertThat(atStart.stream().filter(e -> e instanceof KeyInputEventParams).count(), equalTo(1L));
        final List<InputEventParams> atEnd = eventsChain.eventsAt(200L);
        assertThat(atEnd.stream().filter(e -> e instanceof KeyInputEventParams).count(), equalTo(1L));
    }

    @Test
    public void verifyPointerActionsAreAlignedToTicksOfWheel() {
        final String actionJson = "[ {" +
                "\"type\": \"pointer\"," +
                "\"id\": \"mouse1\"," +
                "\"parameters\": {\"pointerType\": \"mouse\"}," +
                "\"actions\": [" +
                "{\"type\": \"pointerMove\", \"duration\": 0, \"x\": 10, \"y\": 10}," +
                "{\"type\": \"pointerDown\", \"button\": 0}]" +
                "}, {" +
                "\"type\": \"wheel\"," +
                "\"id\": \"wheel\"," +
                "\"actions\": [" +
                "{\"type\": \"scroll\", \"x\": 10, \"y\": 10, \"deltaX\": 0, \"deltaY\": 10, \"duration\": 200}," +
                "{\"type\": \"pause\", \"duration\": 0}]" +
                "} ]";
        final ActionTokens eventsChain = actionsTokenizer.tokenize(
                actionsPreprocessor.preprocess(toActionItems(actionJson)));
        final long downs = eventsChain.eventsAt(200L).stream()
                .filter(e -> e instanceof MotionInputEventParams).count();
        assertThat(downs, equalTo(1L));
    }

    @Test
    public void verifyScrollWithLateFirstPixelStartsWithTargetResolution() {
        final ActionTokens eventsChain = tokenizeWheelItems(
                "{\"type\": \"scroll\", \"x\": 10, \"y\": 10, \"deltaX\": 0, \"deltaY\": 1, \"duration\": 1000}");
        final List<InputEventParams> first = eventsChain.eventsAt(0L);
        assertThat(first.size(), equalTo(1));
        final WheelInputEventParams wheel = (WheelInputEventParams) first.get(0);
        assertThat(wheel.deltaX, equalTo(0));
        assertThat(wheel.deltaY, equalTo(0));
    }

    @Test
    public void verifyZeroScrollStillHasTargetResolutionEvent() {
        final ActionTokens eventsChain = tokenizeWheelItems(
                "{\"type\": \"scroll\", \"x\": 10, \"y\": 10, \"deltaX\": 0, \"deltaY\": 0}");
        assertThat(eventsChain.eventsAt(0L).size(), equalTo(1));
        assertThat(eventsChain.eventsAt(0L).get(0), is(instanceOf(WheelInputEventParams.class)));
    }

    @Test
    public void verifyKeyItemDurationDoesNotAffectTickDuration() {
        final String actionJson = "[ {" +
                "\"type\": \"key\"," +
                "\"id\": \"kb\"," +
                "\"actions\": [{\"type\": \"keyDown\", \"value\": \"a\", \"duration\": 61000}]" +
                "}, {" +
                "\"type\": \"wheel\"," +
                "\"id\": \"wheel\"," +
                "\"actions\": [{\"type\": \"scroll\", \"x\": 1, \"y\": 1, \"deltaX\": 0, \"deltaY\": 10}]" +
                "} ]";
        final ActionTokens eventsChain = actionsTokenizer.tokenize(
                actionsPreprocessor.preprocess(toActionItems(actionJson)));
        assertThat(eventsChain.maxTimeDelta(), equalTo(0L));
    }

    @Test(expected = ActionsParseException.class)
    public void verifyWheelScrollFailsWithTooLongInheritedDuration() {
        final String actionJson = "[ {" +
                "\"type\": \"none\"," +
                "\"id\": \"none1\"," +
                "\"actions\": [{\"type\": \"pause\", \"duration\": 61000}]" +
                "}, {" +
                "\"type\": \"wheel\"," +
                "\"id\": \"wheel\"," +
                "\"actions\": [{\"type\": \"scroll\", \"x\": 1, \"y\": 1, \"deltaX\": 0, \"deltaY\": 10}]" +
                "} ]";
        actionsTokenizer.tokenize(actionsPreprocessor.preprocess(toActionItems(actionJson)));
    }

    @Test
    public void verifyScrollDeltasAreRounded() {
        final ActionTokens eventsChain = tokenizeWheelItems(
                "{\"type\": \"scroll\", \"x\": 1.5, \"y\": 2, \"deltaX\": 10.4, \"deltaY\": -10.6}");
        final WheelInputEventParams wheel = (WheelInputEventParams) eventsChain.eventsAtIndex(0).get(0);
        assertThat(wheel.deltaX, equalTo(10));
        assertThat(wheel.deltaY, equalTo(-11));
    }

    @Test(expected = ActionsParseException.class)
    public void verifyWheelScrollFailsWithoutDeltas() {
        tokenizeWheelItems("{\"type\": \"scroll\", \"x\": 1, \"y\": 1, \"deltaY\": 10}");
    }

    @Test(expected = ActionsParseException.class)
    public void verifyWheelScrollFailsWithoutCoordinates() {
        tokenizeWheelItems("{\"type\": \"scroll\", \"deltaX\": 0, \"deltaY\": 10}");
    }

    @Test(expected = ActionsParseException.class)
    public void verifyWheelScrollFailsWithElementOriginWithoutOffsets() {
        tokenizeWheelItems("{\"type\": \"scroll\", \"origin\": "
                + "{\"element-6066-11e4-a52e-4f735466cecf\": \"el1\"}, \"deltaX\": 0, \"deltaY\": 100}");
    }

    @Test
    public void verifyWheelScrollWithMinIntegerDeltaKeepsDirection() {
        for (String duration : new String[]{"", ", \"duration\": 200"}) {
            final ActionTokens eventsChain = tokenizeWheelItems(
                    "{\"type\": \"scroll\", \"x\": 1, \"y\": 1, \"deltaX\": 0, \"deltaY\": -2147483648"
                            + duration + "}");
            long total = 0;
            for (int i = 0; i < eventsChain.size(); i++) {
                for (InputEventParams params : eventsChain.eventsAtIndex(i)) {
                    final int deltaY = ((WheelInputEventParams) params).deltaY;
                    assertThat(deltaY <= 0, is(true));
                    total += deltaY;
                }
            }
            assertThat(total, equalTo((long) Integer.MIN_VALUE));
        }
    }

    @Test(expected = ActionsParseException.class)
    public void verifyWheelScrollFailsWithPointerOrigin() {
        tokenizeWheelItems(
                "{\"type\": \"scroll\", \"origin\": \"pointer\", \"x\": 1, \"y\": 1, \"deltaX\": 0, \"deltaY\": 10}");
    }

    @Test(expected = ActionsParseException.class)
    public void verifyWheelScrollFailsWithOutOfRangeDelta() {
        tokenizeWheelItems(
                "{\"type\": \"scroll\", \"x\": 1, \"y\": 1, \"deltaX\": 0, \"deltaY\": 3000000000}");
    }

    @Test(expected = ActionsParseException.class)
    public void verifyWheelScrollFailsWithTooLongDuration() {
        tokenizeWheelItems(
                "{\"type\": \"scroll\", \"x\": 1, \"y\": 1, \"deltaX\": 0, \"deltaY\": 10, \"duration\": 2000000000}");
    }

    @Test(expected = ActionsParseException.class)
    public void verifyWheelPauseFailsWithNegativeDuration() {
        tokenizeWheelItems("{\"type\": \"pause\", \"duration\": -1}");
    }

    @Test(expected = ActionsParseException.class)
    public void verifyWheelScrollFailsWithNegativeDuration() {
        tokenizeWheelItems(
                "{\"type\": \"scroll\", \"x\": 1, \"y\": 1, \"deltaX\": 0, \"deltaY\": 10, \"duration\": -1}");
    }

    @Test(expected = ActionsParseException.class)
    public void verifyChainCompilationFailsIfUpActionPreceedsDownAtTheSameTime() {
        final String actionJson = "[ {" +
                "\"type\": \"pointer\"," +
                "\"id\": \"mouse1\"," +
                "\"actions\": [" +
                "{\"type\": \"pointerMove\", \"duration\": 0, \"y\": 100}," +
                "{\"type\": \"pointerUp\", \"button\": 1}," +
                "{\"type\": \"pointerDown\", \"button\": 1}]" +
                "} ]";
        actionsTokenizer.tokenize(actionsPreprocessor.preprocess(toActionItems(actionJson)));
    }
}

