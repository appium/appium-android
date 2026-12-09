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

/**
 * fn:round returns the whole number nearest to its argument, and the one nearer to positive
 * infinity when the argument is half way between two of them (XPath 2.0 Functions, 6.4.4).
 */
public class RoundTest {
    private Document doc;

    @Before
    public void parse() throws Exception {
        doc = DocumentLoader.parse(new ByteArrayInputStream("<r/>".getBytes(StandardCharsets.UTF_8)));
    }

    private List<String> evaluate(String xpath) throws Exception {
        StaticContextBuilder scb = new StaticContextBuilder()
                .withNamespace("xs", XMLConstants.W3C_XML_SCHEMA_NS_URI);
        ResultSequence items = new Engine().parseExpression(xpath, scb)
                .evaluate(new DynamicContextBuilder(scb), new Object[] {doc});
        List<String> result = new ArrayList<>();
        for (Iterator<Item> it = items.iterator(); it.hasNext();) {
            result.add(String.valueOf(it.next().getNativeValue()));
        }
        return result;
    }

    private void assertResult(String xpath, String expected) throws Exception {
        assertEquals(xpath, Collections.singletonList(expected), evaluate(xpath));
    }

    @Test
    public void aDecimalIsRoundedToTheNearestWholeNumber() throws Exception {
        assertResult("round(2.1)", "2");
        assertResult("round(2.4999)", "2");
        assertResult("round(2.5)", "3");
        assertResult("round(2.6)", "3");
        assertResult("round(-2.1)", "-2");
        assertResult("round(-2.5)", "-2");
        assertResult("round(-2.6)", "-3");
        assertResult("round(0.4)", "0");
        assertResult("round(7)", "7");
        assertResult("round(12345678901234567890.5)", "12345678901234567891");
    }

    @Test
    public void aDoubleHalfWayBetweenTwoWholeNumbersIsRoundedTowardsPositiveInfinity() throws Exception {
        assertResult("round(2.5e0)", "3.0");
        assertResult("round(-2.5e0)", "-2.0");
        assertResult("round(-2.6e0)", "-3.0");
        assertResult("round(0.49999999999999994e0)", "0.0");
        assertResult("round(1.5e300)", "1.5E300");
        assertResult("round(2.5e0) instance of xs:double", "true");
    }

    @Test
    public void aFloatHalfWayBetweenTwoWholeNumbersIsRoundedTowardsPositiveInfinity() throws Exception {
        assertResult("round(xs:float(2.5))", "3.0");
        assertResult("round(xs:float(-2.5))", "-2.0");
        assertResult("round(xs:float(-2.6))", "-3.0");
        assertResult("round(xs:float(2.5)) instance of xs:float", "true");
    }

    @Test
    public void specialDoubleAndFloatValuesAreReturnedAsTheyAre() throws Exception {
        assertResult("round(xs:double('NaN'))", "NaN");
        assertResult("round(xs:double('INF'))", "Infinity");
        assertResult("round(xs:double('-INF'))", "-Infinity");
        assertResult("round(xs:double('-0'))", "-0.0");
        assertResult("round(xs:float('NaN'))", "NaN");
        assertResult("round(xs:float('-INF'))", "-Infinity");
    }

    @Test
    public void aNegativeValueThatRoundsToZeroGivesNegativeZero() throws Exception {
        assertResult("round(-0.4e0)", "-0.0");
        assertResult("round(-0.5e0)", "-0.0");
        assertResult("round(xs:float(-0.4))", "-0.0");
    }
}
