package io.appium.uiautomator2.utils;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

public class LegacyWebNamesTests {
    @Test
    public void nameOfValueControlGoesToHint() {
        assertEquals("Email", LegacyWebNames.mapHint("textField", false, null, "Email"));
        assertEquals("typed", LegacyWebNames.mapText("textField", false, "typed", "Email", null));
    }

    @Test
    public void nameOfValueControlPrecedesExistingHint() {
        assertEquals("Email desc", LegacyWebNames.mapHint("date", false, "desc", "Email"));
    }

    @Test
    public void editableNodeIsValueControl() {
        assertEquals("Notes", LegacyWebNames.mapHint("genericContainer", true, "", "Notes"));
        assertEquals("typed",
                LegacyWebNames.mapText("genericContainer", true, "typed", "Notes", null));
    }

    @Test
    public void nameOfOtherElementReplacesText() {
        assertEquals("workspace menu",
                LegacyWebNames.mapText("popUpButton", false, "QA Wolf", "workspace menu", null));
        assertNull(LegacyWebNames.mapHint("popUpButton", false, null, "workspace menu"));
    }

    @Test
    public void colorInputIsNotChanged() {
        assertEquals("#000000",
                LegacyWebNames.mapText("colorWell", false, "#000000", "Color", null));
        assertNull(LegacyWebNames.mapHint("colorWell", false, null, "Color"));
    }

    @Test
    public void listNameIsTakenFromContainerTitle() {
        assertEquals("Todo", LegacyWebNames.mapText("list", false, "", null, "Todo"));
    }

    @Test
    public void otherContainerTitleIsNotCopiedToText() {
        assertNull(LegacyWebNames.mapText("navigation", false, null, null, "Menu"));
    }

    @Test
    public void elementWithoutNameIsNotChanged() {
        assertEquals("text", LegacyWebNames.mapText("button", false, "text", null, null));
        assertEquals("hint", LegacyWebNames.mapHint("textField", false, "hint", ""));
    }
}
