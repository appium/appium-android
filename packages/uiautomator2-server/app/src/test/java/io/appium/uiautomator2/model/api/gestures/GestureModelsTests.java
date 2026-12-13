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

package io.appium.uiautomator2.model.api.gestures;

import android.graphics.Point;
import android.graphics.Rect;

import androidx.test.uiautomator.Direction;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;

import static io.appium.uiautomator2.utils.ModelUtils.toModel;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

@RunWith(RobolectricTestRunner.class)
public class GestureModelsTests {
    private static final String AREA = "{\"left\": 200, \"top\": 100, \"width\": 100, \"height\": 50}";

    private static void assertInvalid(String json, Class<? extends io.appium.uiautomator2.model.api.BaseModel> cls) {
        assertThrows(IllegalArgumentException.class, () -> toModel(json, cls));
    }

    @Test
    public void dragRequiresTheEndPoint() {
        assertInvalid("{\"start\": {\"x\": 1, \"y\": 2}}", DragModel.class);
        assertInvalid("{\"end\": {\"x\": 1}}", DragModel.class);
    }

    @Test
    public void dragAcceptsOptionalFields() {
        DragModel model = toModel("{\"end\": {\"x\": 1, \"y\": 2}, \"speed\": 200}", DragModel.class);
        assertNull(model.start);
        assertNull(model.origin);
        assertEquals(Integer.valueOf(200), model.speed);
        assertEquals(new Point(1, 2), model.end.toNativePoint());
    }

    @Test
    public void flingRequiresTheDirection() {
        assertInvalid("{\"area\": " + AREA + "}", FlingModel.class);
    }

    @Test
    public void swipeAndScrollRequireDirectionAndPercent() {
        assertInvalid("{\"area\": " + AREA + ", \"percent\": 0.5}", SwipeModel.class);
        assertInvalid("{\"area\": " + AREA + ", \"direction\": \"up\"}", SwipeModel.class);
        assertInvalid("{\"area\": " + AREA + ", \"percent\": 0.5}", ScrollModel.class);
        assertInvalid("{\"area\": " + AREA + ", \"direction\": \"up\"}", ScrollModel.class);
    }

    @Test
    public void pinchRequiresThePercent() {
        assertInvalid("{\"area\": " + AREA + "}", PinchModel.class);
    }

    @Test
    public void directionIsCaseInsensitive() {
        assertEquals(Direction.LEFT,
                toModel("{\"direction\": \"Left\"}", FlingModel.class).getDirection());
        assertEquals(Direction.UP,
                toModel("{\"direction\": \"UP\", \"percent\": 1}", SwipeModel.class).getDirection());
        assertEquals(Direction.DOWN,
                toModel("{\"direction\": \"down\", \"percent\": 1}", ScrollModel.class).getDirection());
    }

    @Test
    public void unknownDirectionIsRejected() {
        FlingModel fling = toModel("{\"direction\": \"foo\"}", FlingModel.class);
        SwipeModel swipe = toModel("{\"direction\": \"foo\", \"percent\": 1}", SwipeModel.class);
        ScrollModel scroll = toModel("{\"direction\": \"foo\", \"percent\": 1}", ScrollModel.class);
        for (Throwable e : new Throwable[]{
                assertThrows(IllegalArgumentException.class, fling::getDirection),
                assertThrows(IllegalArgumentException.class, swipe::getDirection),
                assertThrows(IllegalArgumentException.class, scroll::getDirection)}) {
            assertTrue(e.getMessage(), e.getMessage().contains("must be one of"));
        }
    }

    @Test
    public void areaIsConvertedToANativeRect() {
        RectModel area = toModel(AREA, RectModel.class);
        assertEquals(new Rect(200, 100, 300, 150), area.toNativeRect());
    }

    @Test
    public void areaWithNegativeSizeIsRejected() {
        assertThrows(IllegalArgumentException.class,
                () -> toModel("{\"left\": 1, \"top\": 1, \"width\": -1, \"height\": 5}", RectModel.class)
                        .toNativeRect());
        assertThrows(IllegalArgumentException.class,
                () -> toModel("{\"left\": 1, \"top\": 1, \"width\": 5, \"height\": -1}", RectModel.class)
                        .toNativeRect());
    }

    @Test
    public void areaRequiresAllCoordinates() {
        assertInvalid("{\"left\": 1, \"top\": 1, \"width\": 5}", RectModel.class);
        assertInvalid("{\"area\": {\"left\": 1}, \"direction\": \"up\"}", FlingModel.class);
    }

    @Test
    public void pointCoordinatesAreTruncated() {
        assertEquals(new Point(1, 2), toModel("{\"x\": 1.9, \"y\": 2.5}", PointModel.class).toNativePoint());
        assertInvalid("{\"x\": 1}", PointModel.class);
    }
}
