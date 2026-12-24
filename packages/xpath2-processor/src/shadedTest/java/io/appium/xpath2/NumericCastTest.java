package io.appium.xpath2;

import static org.junit.Assert.assertEquals;

import java.math.BigInteger;

import org.eclipse.wst.xml.xpath2.api.ResultSequence;
import org.eclipse.wst.xml.xpath2.processor.ResultSequenceFactory;
import org.eclipse.wst.xml.xpath2.processor.internal.types.XSDecimal;
import org.eclipse.wst.xml.xpath2.processor.internal.types.XSInteger;
import org.junit.Test;

/** A cast of an xs:integer takes the value the integer holds, not that of the decimal it extends. */
public class NumericCastTest {
    private static ResultSequence changedInteger() {
        XSInteger integer = new XSInteger(BigInteger.ONE);
        integer.set_int(BigInteger.valueOf(4294967296L));
        return ResultSequenceFactory.create_new(integer);
    }

    @Test
    public void anIntegerIsCastToIntegerWithItsOwnValue() throws Exception {
        XSInteger cast = (XSInteger) new XSInteger().constructor(changedInteger()).first();
        assertEquals(BigInteger.valueOf(4294967296L), cast.int_value());
    }

    @Test
    public void anIntegerIsCastToDecimalWithItsOwnValue() throws Exception {
        XSDecimal cast = (XSDecimal) new XSDecimal().constructor(changedInteger()).first();
        assertEquals("4294967296", cast.getStringValue());
    }
}
