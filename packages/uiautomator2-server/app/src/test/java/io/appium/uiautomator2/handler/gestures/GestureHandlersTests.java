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

package io.appium.uiautomator2.handler.gestures;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.Mock;
import org.mockito.junit.MockitoJUnitRunner;

import io.appium.uiautomator2.http.IHttpRequest;
import io.appium.uiautomator2.model.api.gestures.LongClickModel;
import io.appium.uiautomator2.utils.ModelUtils;

import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.when;

/**
 * The checks of the missing gesture targets, which fail before the device is touched.
 */
@RunWith(MockitoJUnitRunner.Silent.class)
public class GestureHandlersTests {
    @Mock
    private IHttpRequest request;

    @Test
    public void dragFailsWithoutElementAndStartPoint() {
        when(request.body()).thenReturn("{\"end\": {\"x\": 1, \"y\": 1}}");
        IllegalArgumentException e = assertThrows(IllegalArgumentException.class,
                () -> new Drag("/drag").safeHandle(request));
        assertTrue(e.getMessage(), e.getMessage().contains("starting point"));
    }

    @Test
    public void flingFailsWithoutElementAndArea() {
        when(request.body()).thenReturn("{\"direction\": \"left\"}");
        assertThrows(IllegalArgumentException.class, () -> new Fling("/fling").safeHandle(request));
    }

    @Test
    public void swipeFailsWithoutElementAndArea() {
        when(request.body()).thenReturn("{\"direction\": \"left\", \"percent\": 0.5}");
        assertThrows(IllegalArgumentException.class, () -> new Swipe("/swipe").safeHandle(request));
    }

    @Test
    public void pinchCloseFailsWithoutElementAndArea() {
        when(request.body()).thenReturn("{\"percent\": 0.5}");
        assertThrows(IllegalArgumentException.class, () -> new PinchClose("/pinch_close").safeHandle(request));
    }

    @Test
    public void pinchOpenFailsWithoutElementAndArea() {
        when(request.body()).thenReturn("{\"percent\": 0.5}");
        assertThrows(IllegalArgumentException.class, () -> new PinchOpen("/pinch_open").safeHandle(request));
    }

    @Test
    public void longClickFailsWithoutElementAndOffset() {
        LongClickModel model = ModelUtils.toModel("{\"duration\": 2000}", LongClickModel.class);
        IllegalArgumentException e = assertThrows(IllegalArgumentException.class,
                () -> io.appium.uiautomator2.utils.gestures.LongClick.perform(model));
        assertTrue(e.getMessage(), e.getMessage().contains("offset"));
    }
}
