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

package io.appium.uiautomator2.handler;

import android.os.SystemClock;
import android.text.TextUtils;

import androidx.test.uiautomator.UiDevice;
import androidx.test.uiautomator.UiObjectNotFoundException;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.Mock;
import org.mockito.MockedStatic;
import org.mockito.junit.MockitoJUnitRunner;

import java.util.Arrays;
import java.util.Iterator;

import io.appium.uiautomator2.StaticMocks;
import io.appium.uiautomator2.model.AndroidElement;
import io.appium.uiautomator2.model.api.SendKeysModel;
import io.appium.uiautomator2.utils.Device;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@RunWith(MockitoJUnitRunner.Silent.class)
public class SendKeysToElementTests {
    @Rule
    public final StaticMocks staticMocks = new StaticMocks();

    @Mock
    private AndroidElement element;

    @Mock
    private UiDevice uiDevice;

    private long now;

    private static SendKeysModel createModel(String text, Boolean replace) {
        SendKeysModel model = new SendKeysModel();
        model.text = text;
        model.replace = replace;
        return model;
    }

    @Before
    public void setUp() {
        staticMocks.mock(Device.class).when(Device::getUiDevice).thenReturn(uiDevice);
        staticMocks.mock(TextUtils.class).when(() -> TextUtils.isEmpty(any())).thenAnswer(invocation -> {
            CharSequence str = invocation.getArgument(0);
            return str == null || str.length() == 0;
        });
        when(element.setText(anyString())).thenReturn(true);
        MockedStatic<SystemClock> clock = staticMocks.mock(SystemClock.class);
        clock.when(SystemClock::uptimeMillis).thenAnswer(invocation -> now);
        clock.when(() -> SystemClock.sleep(anyLong())).thenAnswer(invocation -> {
            now += invocation.<Long>getArgument(0);
            return null;
        });
    }

    @Test
    public void shouldStripTrailingEscapedNewlineAndPressEnter() throws UiObjectNotFoundException {
        SendKeysToElement.setText(element, createModel("aa\\n", true));

        verify(element).setText("aa");
        verify(uiDevice).pressEnter();
    }

    @Test
    public void shouldOnlyStripTrailingEscapedNewlineWhenMultiplePresent() throws UiObjectNotFoundException {
        SendKeysToElement.setText(element, createModel("aa\\nbb\\n", true));

        verify(element).setText("aa\\nbb");
        verify(uiDevice).pressEnter();
    }

    @Test
    public void shouldStripTrailingEscapedNewlineWhenAppendingWithReplaceFalse() throws UiObjectNotFoundException {
        when(element.getText()).thenReturn("existing_", "");

        SendKeysToElement.setText(element, createModel("aa\\n", false));

        verify(element).setText("existing_aa");
        verify(uiDevice).pressEnter();
    }

    @Test
    public void shouldStripTrailingEscapedNewlineWhenAppendingWithReplaceOmitted() throws UiObjectNotFoundException {
        when(element.getText()).thenReturn("existing_", "");

        SendKeysToElement.setText(element, createModel("aa\\n", null));

        verify(element).setText("existing_aa");
        verify(uiDevice).pressEnter();
    }

    @Test
    public void shouldNotPrependHintTextWhenAppending() throws UiObjectNotFoundException {
        when(element.getText()).thenReturn("hint text");
        when(element.isShowingHintText()).thenReturn(true);

        SendKeysToElement.setText(element, createModel("def", false));

        verify(element, never()).clear();
        verify(element).setText("def");
    }

    @Test
    public void shouldAppendWhenTextIsStaleAfterClear() throws UiObjectNotFoundException {
        when(element.getText()).thenReturn("abc", "abc", "abc", "");

        SendKeysToElement.setText(element, createModel("def", false));

        verify(element).clear();
        verify(element).setText("abcdef");
    }

    @Test
    public void shouldReadAgainWhenSlowReadOutlastsTimeout() throws UiObjectNotFoundException {
        Iterator<String> texts = Arrays.asList("abc", "abc", "").iterator();
        when(element.getText()).thenAnswer(invocation -> {
            now += 10_000;
            return texts.next();
        });

        SendKeysToElement.setText(element, createModel("def", false));

        verify(element).setText("abcdef");
    }

    @Test
    public void shouldAppendWhenPlaceholderAppearsAfterClear() throws UiObjectNotFoundException {
        when(element.getText()).thenReturn("abc", "MM/YY");

        SendKeysToElement.setText(element, createModel("def", false));

        verify(element).clear();
        verify(element).setText("abcdef");
    }

    @Test
    public void shouldNotPrependPlaceholderNotFlaggedAsHint() throws UiObjectNotFoundException {
        when(element.getText()).thenReturn("MM/YY");

        SendKeysToElement.setText(element, createModel("def", false));

        verify(element).clear();
        verify(element).setText("def");
    }

    @Test
    public void shouldNotPressEnterOrStripActualLfCharacter() throws UiObjectNotFoundException {
        SendKeysToElement.setText(element, createModel("aa\n", true));

        verify(element).setText("aa\n");
        verify(uiDevice, never()).pressEnter();
    }

    @Test
    public void shouldNotPressEnterWhenNoTrailingNewline() throws UiObjectNotFoundException {
        SendKeysToElement.setText(element, createModel("aa\\nbb", true));

        verify(element).setText("aa\\nbb");
        verify(uiDevice, never()).pressEnter();
    }

    @Test
    public void shouldNotPrependMaskedPassword() throws UiObjectNotFoundException {
        when(element.getText()).thenReturn("\u2022\u2022\u2022");
        when(element.getAttribute("password")).thenReturn("true");

        SendKeysToElement.setText(element, createModel("def", false));

        verify(element).getAttribute("password");
        verify(element, never()).clear();
        verify(element).setText("def");
    }

    @Test
    public void shouldNotCheckMaskedPasswordWhenReplacing() throws UiObjectNotFoundException {
        when(element.getText()).thenReturn("\u2022\u2022\u2022");

        SendKeysToElement.setText(element, createModel("def", true));

        verify(element, never()).getAttribute(anyString());
        verify(element).setText("def");
    }

    @Test
    public void shouldNotChangeMaskedPasswordWhenNothingIsSent() throws UiObjectNotFoundException {
        when(element.getText()).thenReturn("\u2022\u2022\u2022");
        when(element.getAttribute("password")).thenReturn("true");

        SendKeysToElement.setText(element, createModel("", false));

        verify(element, never()).setText(anyString());
        verify(uiDevice, never()).pressEnter();
    }

    @Test
    public void shouldRecognizeOtherMaskCharacters() throws UiObjectNotFoundException {
        for (String masked : new String[]{"\u25CF\u25CF", "***"}) {
            when(element.getText()).thenReturn(masked);
            when(element.getAttribute("password")).thenReturn("true");

            SendKeysToElement.setText(element, createModel("def", false));

            verify(element, never()).clear();
            verify(element).setText("def");
            clearInvocations(element);
        }
    }

    @Test
    public void shouldRecognizeMaskedPasswordWithVisibleLastCharacter()
            throws UiObjectNotFoundException {
        when(element.getText()).thenReturn("\u2022\u2022c");
        when(element.getAttribute("password")).thenReturn("true");

        SendKeysToElement.setText(element, createModel("def", false));

        verify(element, never()).clear();
        verify(element).setText("def");
    }

    @Test
    public void shouldNotCheckPasswordOfTextWithVisibleCharacterInTheMiddle()
            throws UiObjectNotFoundException {
        when(element.getText()).thenReturn("\u2022a\u2022", "");

        SendKeysToElement.setText(element, createModel("d", false));

        verify(element, never()).getAttribute(anyString());
        verify(element).setText("\u2022a\u2022d");
    }

    @Test
    public void shouldKeepMaskedPasswordWhenOnlyEnterIsSent() throws UiObjectNotFoundException {
        when(element.getText()).thenReturn("\u2022\u2022\u2022");
        when(element.getAttribute("password")).thenReturn("true");

        SendKeysToElement.setText(element, createModel("\\n", false));

        verify(element, never()).setText(anyString());
        verify(uiDevice).pressEnter();
    }

    @Test
    public void shouldPrependDotsOfNonPasswordField() throws UiObjectNotFoundException {
        when(element.getText()).thenReturn("\u2022\u2022", "");
        when(element.getAttribute("password")).thenReturn("false");

        SendKeysToElement.setText(element, createModel("a", false));

        verify(element).setText("\u2022\u2022a");
    }
}
