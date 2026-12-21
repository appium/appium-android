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

package io.appium.uiautomator2.model;

import android.view.accessibility.AccessibilityNodeInfo;

import androidx.test.uiautomator.UiObject;
import androidx.test.uiautomator.UiObject2;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.MockedStatic;
import org.mockito.Mock;
import org.mockito.junit.MockitoJUnitRunner;

import io.appium.uiautomator2.StaticMocks;
import io.appium.uiautomator2.common.exceptions.NoSuchAttributeException;
import io.appium.uiautomator2.core.AxNodeInfoExtractor;
import io.appium.uiautomator2.core.AxNodeInfoHelper;
import io.appium.uiautomator2.utils.Attribute;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Every attribute named in the "Only the following attributes are supported" error must be readable
 * with getAttribute, not only in the page source (appium/appium-uiautomator2-driver#893).
 * The values come from the page source reader {@link UiElementSnapshot#getAttributeValue}, which is
 * stubbed here because the unit test Android runtime predates these AccessibilityNodeInfo getters.
 */
@RunWith(MockitoJUnitRunner.Silent.class)
public class ElementAttributeTests {
    @Rule
    public final StaticMocks staticMocks = new StaticMocks();

    @Mock
    private AccessibilityNodeInfo node;
    @Mock
    private UiObject2 uiObject2;
    @Mock
    private UiObject uiObject;

    private MockedStatic<AxNodeInfoExtractor> extractor;
    private BaseElement uiObject2Element;
    private BaseElement uiObjectElement;

    @Before
    public void setup() {
        extractor = staticMocks.mock(AxNodeInfoExtractor.class);
        extractor.when(() -> AxNodeInfoExtractor.toAxNodeInfo(any())).thenReturn(node);
        MockedStatic<UiElementSnapshot> snapshot = staticMocks.mock(UiElementSnapshot.class);
        snapshot.when(() -> UiElementSnapshot.getAttributeValue(node, Attribute.ERROR_TEXT))
                .thenReturn("Enter a valid email");
        snapshot.when(() -> UiElementSnapshot.getAttributeValue(node, Attribute.PANE_TITLE))
                .thenReturn("Sign in");
        snapshot.when(() -> UiElementSnapshot.getAttributeValue(node, Attribute.HEADING))
                .thenReturn(true);
        snapshot.when(() -> UiElementSnapshot.getAttributeValue(node, Attribute.INPUT_TYPE))
                .thenReturn(33);
        uiObject2Element = new UiObject2Element(uiObject2, true, null, null);
        uiObjectElement = new UiObjectElement(uiObject, true, null, null);
    }

    private void assertAttributes(BaseElement element) throws Exception {
        assertEquals("Enter a valid email", element.getAttribute("error"));
        assertEquals("Enter a valid email", element.getAttribute("errorText"));
        assertEquals("Sign in", element.getAttribute("pane-title"));
        assertEquals("true", element.getAttribute("heading"));
        assertEquals("33", element.getAttribute("input-type"));
        // an attribute the node does not expose is null, the same as in the page source
        assertNull(element.getAttribute("tooltip-text"));
    }

    @Test
    public void uiObject2ElementReturnsPageSourceAttributes() throws Exception {
        assertAttributes(uiObject2Element);
    }

    @Test
    public void uiObjectElementReturnsPageSourceAttributes() throws Exception {
        assertAttributes(uiObjectElement);
    }

    @Test
    public void uiObject2ElementResolvesTheNodeOnceForContentDesc() throws Exception {
        staticMocks.mock(AxNodeInfoHelper.class)
                .when(() -> AxNodeInfoHelper.getContentDescription(node)).thenReturn("Close");
        assertEquals("Close", uiObject2Element.getAttribute("content-desc"));
        verify(uiObject2, never()).getContentDescription();
    }

    @Test
    public void uiObjectElementReportsMissingContentDescAsEmpty() throws Exception {
        extractor.when(() -> AxNodeInfoExtractor.toNullableAxNodeInfo(eq(uiObject), anyLong()))
                .thenReturn(node);
        staticMocks.mock(AxNodeInfoHelper.class);
        assertEquals("", uiObjectElement.getContentDesc());
        verify(uiObject, never()).getContentDescription();
    }

    @Test
    public void originalTextStillFails() {
        assertThrows(NoSuchAttributeException.class, () -> uiObject2Element.getAttribute("original-text"));
        assertThrows(NoSuchAttributeException.class, () -> uiObjectElement.getAttribute("original-text"));
    }

    @Test
    public void indexStillFails() {
        assertThrows(NoSuchAttributeException.class, () -> uiObject2Element.getAttribute("index"));
        assertThrows(NoSuchAttributeException.class, () -> uiObjectElement.getAttribute("index"));
    }

    @Test
    public void unknownAttributeStillFails() {
        assertThrows(NoSuchAttributeException.class, () -> uiObject2Element.getAttribute("no-such-attribute"));
        assertThrows(NoSuchAttributeException.class, () -> uiObjectElement.getAttribute("no-such-attribute"));
    }
}
