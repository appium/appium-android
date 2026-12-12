package io.appium.xpath2;

import static org.junit.Assert.assertEquals;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;

import javax.xml.XMLConstants;

import org.eclipse.wst.xml.xpath2.api.ResultSequence;
import org.eclipse.wst.xml.xpath2.processor.Engine;
import org.eclipse.wst.xml.xpath2.processor.internal.types.AnyType;
import org.eclipse.wst.xml.xpath2.processor.util.DynamicContextBuilder;
import org.eclipse.wst.xml.xpath2.processor.util.StaticContextBuilder;
import org.junit.Before;
import org.junit.Test;
import org.w3c.dom.Document;

/**
 * An arithmetic operator promotes an xs:integer operand to xs:decimal when the other operand is
 * an xs:decimal, whichever side it is on (XPath 2.0, B.1 and B.2).
 */
public class IntegerDecimalArithmeticTest {
    private static final String XML = "<r><a/><a/><a/></r>";

    private Document doc;

    @Before
    public void parse() throws Exception {
        doc = DocumentLoader.parse(new ByteArrayInputStream(XML.getBytes(StandardCharsets.UTF_8)));
    }

    /** Returns the type and the value of the single item that {@code xpath} evaluates to. */
    private String evaluate(String xpath) throws Exception {
        StaticContextBuilder scb = new StaticContextBuilder()
                .withNamespace("xs", XMLConstants.W3C_XML_SCHEMA_NS_URI);
        ResultSequence items = new Engine().parseExpression(xpath, scb)
                .evaluate(new DynamicContextBuilder(scb), new Object[] {doc});
        assertEquals(xpath, 1, items.size());
        AnyType item = (AnyType) items.first();
        return item.string_type() + " " + item.getStringValue();
    }

    @Test
    public void anIntegerOnTheLeftIsPromotedToDecimal() throws Exception {
        assertEquals("xs:decimal 3.5", evaluate("1 + 2.5"));
        assertEquals("xs:decimal 0.5", evaluate("1 - 0.5"));
        assertEquals("xs:decimal -0.5", evaluate("-1 + 0.5"));
        assertEquals("xs:decimal 3", evaluate("2 * 1.5"));
        assertEquals("xs:decimal 2", evaluate("3 div 1.5"));
        assertEquals("xs:decimal 0", evaluate("3 mod 1.5"));
        assertEquals("xs:decimal 1", evaluate("4 mod 1.5"));
        assertEquals("xs:decimal 10.25", evaluate("10 + 0.25"));
    }

    @Test
    public void integersFromFunctionsAndSubtypesArePromotedToo() throws Exception {
        assertEquals("xs:decimal 3.5", evaluate("count(//a) + 0.5"));
        assertEquals("xs:decimal 3.5", evaluate("string-length('abc') + 0.5"));
        assertEquals("xs:decimal 1.5", evaluate("xs:long(1) + 0.5"));
        assertEquals("xs:decimal 0.5", evaluate("xs:short(1) * 0.5"));
        assertEquals("xs:decimal 1.5", evaluate("xs:nonNegativeInteger('1') + 0.5"));
    }

    @Test
    public void otherCombinationsKeepTheirTypes() throws Exception {
        assertEquals("xs:decimal 3.5", evaluate("2.5 + 1"));
        assertEquals("xs:decimal 0.5", evaluate("1.5 div 3"));
        assertEquals("xs:integer 3", evaluate("1 + 2"));
        assertEquals("xs:integer 1", evaluate("7 mod 3"));
        assertEquals("xs:decimal 1.5", evaluate("3 div 2"));
        assertEquals("xs:double 3.5", evaluate("1 + 2.5e0"));
        assertEquals("xs:float 3.5", evaluate("1 + xs:float(2.5)"));
        assertEquals("xs:double 3.5", evaluate("2.5 + 1e0"));
    }
}
