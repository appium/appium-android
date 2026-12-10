package io.appium.xpath2;

import static org.junit.Assert.assertEquals;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Iterator;
import java.util.List;

import javax.xml.XMLConstants;

import org.eclipse.wst.xml.xpath2.api.Item;
import org.eclipse.wst.xml.xpath2.api.ResultSequence;
import org.eclipse.wst.xml.xpath2.processor.Engine;
import org.eclipse.wst.xml.xpath2.processor.util.DynamicContextBuilder;
import org.eclipse.wst.xml.xpath2.processor.util.StaticContextBuilder;
import org.junit.Before;
import org.junit.Test;
import org.w3c.dom.Document;
import org.w3c.dom.Element;

/**
 * A comparison of two numbers promotes them to the wider of their types before it compares them
 * (XPath 2.0, B.1 and B.2), whichever side the xs:integer is on.
 */
public class NumericComparisonPromotionTest {
    private static final String XML = "<r x=\"2.5\" y=\"2\"><a/><a/><a/><b><a/></b></r>";

    private Document doc;

    @Before
    public void parse() throws Exception {
        doc = DocumentLoader.parse(new ByteArrayInputStream(XML.getBytes(StandardCharsets.UTF_8)));
    }

    private List<String> evaluate(String xpath) throws Exception {
        StaticContextBuilder scb = new StaticContextBuilder()
                .withNamespace("xs", XMLConstants.W3C_XML_SCHEMA_NS_URI);
        ResultSequence items = new Engine().parseExpression(xpath, scb)
                .evaluate(new DynamicContextBuilder(scb), new Object[] {doc});
        List<String> result = new ArrayList<>();
        for (Iterator<Item> it = items.iterator(); it.hasNext();) {
            Object value = it.next().getNativeValue();
            result.add(value instanceof Element ? ((Element) value).getTagName() : String.valueOf(value));
        }
        return result;
    }

    private void assertTrue(String xpath) throws Exception {
        assertEquals(xpath, Collections.singletonList("true"), evaluate(xpath));
    }

    private void assertFalse(String xpath) throws Exception {
        assertEquals(xpath, Collections.singletonList("false"), evaluate(xpath));
    }

    @Test
    public void anIntegerIsComparedAsADecimal() throws Exception {
        assertTrue("1 lt 1.5");
        assertTrue("1 le 1.5");
        assertTrue("2 lt 2.5");
        assertTrue("-1 gt -1.5");
        assertTrue("-1 ge -1.5");
        assertFalse("2 ge 2.5");
        assertTrue("1 < 1.5");
        assertTrue("-1 > -1.5");
        assertTrue("xs:int(1) lt 1.5");
        assertTrue("xs:long(2) gt 1.5");
    }

    @Test
    public void anIntegerIsComparedAsADoubleOrAFloat() throws Exception {
        assertTrue("1 lt 1.5e0");
        assertTrue("-1 gt -1.5e0");
        assertTrue("1 lt xs:float(1.5)");
        assertFalse("2 eq 2.5e0");
        assertTrue("2 ne 2.5e0");
        assertFalse("2 = 2.5e0");
    }

    @Test
    public void countsAreComparedWithFractions() throws Exception {
        assertTrue("count(//a) lt 4.5");
        assertTrue("count(//a) < 4.5");
        assertEquals(Collections.singletonList("b"), evaluate("//*[count(a) > 0.5 and count(a) < 1.5]"));
        assertEquals(Collections.singletonList("r"), evaluate("//*[count(a) > 2.5]"));
    }

    @Test
    public void aFloatIsComparedAsADouble() throws Exception {
        // At double precision, like the arithmetic operators: xs:float(0.1) - 0.1e0 is not 0
        assertFalse("xs:float(0.1) eq 0.1e0");
        assertFalse("0.1e0 eq xs:float(0.1)");
        assertTrue("xs:float(0.1) gt 0.1e0");
        assertTrue("0.1e0 lt xs:float(0.1)");
        assertTrue("xs:float(0.5) eq 0.5e0");
    }

    @Test
    public void anUntypedAttributeIsComparedOnEitherSide() throws Exception {
        // A general comparison casts the attribute to xs:double, which is then compared with the integer
        assertFalse("2 = /r/@x");
        assertFalse("/r/@x = 2");
        assertTrue("2 != /r/@x");
        assertTrue("2 < /r/@x");
        assertTrue("/r/@x > 2");
        assertTrue("2 = /r/@y");
    }

    @Test
    public void aDoubleOrAFloatIsComparedWithAFraction() throws Exception {
        assertTrue("2.5e0 eq 2.5");
        assertTrue("2.5e0 gt 2.25");
        assertTrue("xs:float(1.5) gt 1.25");
        assertTrue("1.25 lt xs:float(1.5)");
        assertTrue("2 != 2.5");
    }

    @Test
    public void infinityAndNaNAreKept() throws Exception {
        assertTrue("1 lt xs:double('INF')");
        assertTrue("-1 gt xs:double('-INF')");
        assertTrue("2 lt xs:float('INF')");
        assertFalse("1 eq xs:double('NaN')");
        assertTrue("1 ne xs:double('NaN')");
        assertFalse("1 lt xs:double('NaN')");
        assertFalse("1 = xs:float('NaN')");
    }

    @Test
    public void otherComparisonsAreUnchanged() throws Exception {
        assertTrue("1.5 gt 1");
        assertTrue("1.5 lt 2");
        assertTrue("2 eq 2.0");
        assertFalse("3 lt 3");
        assertTrue("1 lt 2");
        assertTrue("0.1 eq 0.1e0");
        assertTrue("0.5 eq xs:float(0.5)");
        assertTrue("'a' lt 'b'");
        assertTrue("(//a)[1] << //b");
    }
}
