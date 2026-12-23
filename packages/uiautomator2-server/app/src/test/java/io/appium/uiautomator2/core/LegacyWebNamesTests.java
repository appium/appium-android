package io.appium.uiautomator2.core;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

public class LegacyWebNamesTests {
    @Test
    public void nameOfValueControlGoesToHint() {
        assertEquals("Email",
                LegacyWebNames.mapHint("textField", false, "typed", null, "Email"));
        assertEquals("typed", LegacyWebNames.mapText("textField", false, "typed", "Email", null));
    }

    @Test
    public void nameOfValueControlPrecedesExistingHint() {
        assertEquals("Email desc", LegacyWebNames.mapHint("date", false, null, "desc", "Email"));
    }

    @Test
    public void editableNodeIsValueControl() {
        assertEquals("Notes",
                LegacyWebNames.mapHint("genericContainer", true, "typed", "", "Notes"));
        assertEquals("typed",
                LegacyWebNames.mapText("genericContainer", true, "typed", "Notes", null));
    }

    @Test
    public void nameOfOtherElementReplacesText() {
        assertEquals("workspace menu",
                LegacyWebNames.mapText("popUpButton", false, "QA Wolf", "workspace menu", null));
        assertNull(LegacyWebNames.mapHint("popUpButton", false, "QA Wolf", null, "workspace menu"));
        assertNull(LegacyWebNames.mapContentDescription("popUpButton", "workspace menu"));
    }

    @Test
    public void fileInputIsValueControl() {
        for (String name : new String[]{"Resume: cv.pdf", "Resume :cv.pdf"}) {
            assertEquals("cv.pdf", LegacyWebNames.mapText("button", false, "cv.pdf", name, null));
            assertEquals(name, LegacyWebNames.mapHint("button", false, "cv.pdf", null, name));
        }
    }

    @Test
    public void nameOfLinkReplacesContentDescription() {
        assertEquals("Open settings",
                LegacyWebNames.mapContentDescription("link", "Open settings"));
        assertNull(LegacyWebNames.mapText("link", false, null, "Open settings", null));
        assertNull(LegacyWebNames.mapContentDescription("link", null));
        // Chromium's spelling, with a lowercase "r"
        assertEquals("Term", LegacyWebNames.mapContentDescription("docGlossref", "Term"));
    }

    @Test
    public void colorInputIsNotChanged() {
        assertEquals("#000000",
                LegacyWebNames.mapText("colorWell", false, "#000000", "Color", null));
        assertNull(LegacyWebNames.mapHint("colorWell", false, "#000000", null, "Color"));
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
        assertEquals("hint", LegacyWebNames.mapHint("textField", false, null, "hint", ""));
    }

    @Test
    public void emptyNumberFieldKeepsNameInText() {
        for (boolean editable : new boolean[]{true, false}) {
            assertEquals("Qty", LegacyWebNames.mapText("spinButton", editable, "", "Qty", null));
            assertEquals("hint",
                    LegacyWebNames.mapHint("spinButton", editable, "", "hint", "Qty"));
        }
    }

    @Test
    public void numberFieldWithValueIsValueControl() {
        for (boolean editable : new boolean[]{true, false}) {
            assertEquals("7", LegacyWebNames.mapText("spinButton", editable, "7", "Qty", null));
            assertEquals("Qty", LegacyWebNames.mapHint("spinButton", editable, "7", null, "Qty"));
        }
    }
}
