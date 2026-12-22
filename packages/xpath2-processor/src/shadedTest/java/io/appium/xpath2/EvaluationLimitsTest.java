package io.appium.xpath2;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.concurrent.CountDownLatch;

import org.eclipse.wst.xml.xpath2.api.Item;
import org.eclipse.wst.xml.xpath2.api.ResultSequence;
import org.eclipse.wst.xml.xpath2.processor.Engine;
import org.eclipse.wst.xml.xpath2.processor.util.DynamicContextBuilder;
import org.eclipse.wst.xml.xpath2.processor.util.StaticContextBuilder;
import org.junit.Before;
import org.junit.Test;
import org.w3c.dom.Document;

/** An expression that needs too much time or memory is stopped, and the others are not affected. */
public class EvaluationLimitsTest {
    private static final long TIMEOUT_MS = 1500;
    private static final EvaluationLimits LIMITS = EvaluationLimits.builder().timeoutMillis(TIMEOUT_MS).build();
    private Document doc;

    @Before
    public void parse() throws Exception {
        StringBuilder xml = new StringBuilder("<hierarchy>");
        for (int i = 0; i < 200; i++) {
            xml.append("<node index=\"").append(i).append("\"/>");
        }
        doc = DocumentLoader.parse(new ByteArrayInputStream(xml.append("</hierarchy>")
                .toString().getBytes(StandardCharsets.UTF_8)));
    }

    /** Evaluates and reads the whole result, returning the number of items. */
    private int run(String xpath) throws Exception {
        StaticContextBuilder scb = new StaticContextBuilder()
                .withNamespace("xs", javax.xml.XMLConstants.W3C_XML_SCHEMA_NS_URI);
        ResultSequence rs = new Engine().parseExpression(xpath, scb)
                .evaluate(new DynamicContextBuilder(scb), new Object[] {doc});
        int count = 0;
        for (Iterator<Item> it = rs.iterator(); it.hasNext(); it.next()) {
            count++;
        }
        return count;
    }

    private void assertStopped(String xpath) throws Exception {
        long started = System.nanoTime();
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            run(xpath);
            fail("Not stopped: " + xpath);
        } catch (EvaluationLimits.LimitExceededException expected) {
            long tookMs = (System.nanoTime() - started) / 1_000_000;
            assertTrue(xpath + " took " + tookMs + "ms", tookMs < TIMEOUT_MS + 3000);
        }
    }

    private static String doubling(String seed, int levels) {
        StringBuilder sb = new StringBuilder("for $s0 in '" + seed + "' return ");
        for (int i = 1; i <= levels; i++) {
            sb.append("for $s").append(i).append(" in concat($s").append(i - 1).append(",$s")
                    .append(i - 1).append(") return ");
        }
        return sb.append("string-length($s").append(levels).append(")").toString();
    }

    private static String cartesian(int vars, String ret) {
        StringBuilder sb = new StringBuilder("count(for ");
        for (int i = 1; i <= vars; i++) {
            sb.append(i > 1 ? ", " : "").append("$v").append(i).append(" in 1 to 10");
        }
        return sb.append(" return ").append(ret).append(")").toString();
    }

    @Test
    public void ordinaryExpressionsAreNotAffected() throws Exception {
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            assertEquals(200, run("//node"));
            assertEquals(1, run("//node[@index = '5']"));
            assertEquals(1, run("count(for $i in 1 to 20000 return $i)"));
            assertEquals(1, run("replace('abracadabra', 'a(.)', '$1')"));
            assertFalse(scope.isExceeded());
        }
    }

    @Test
    public void withoutAScopeNothingIsLimited() throws Exception {
        assertFalse(EvaluationLimits.isActive());
        assertEquals(1, run("count(1 to 300000)"));
        assertEquals(300000, run("1 to 300000"));
    }

    @Test
    public void aScopeIsLeftOnClose() throws Exception {
        try (EvaluationLimits.Scope outer = LIMITS.enter()) {
            try (EvaluationLimits.Scope inner = EvaluationLimits.builder().timeoutMillis(10).maxMemoryBytes(1000).build().enter()) {
                assertTrue(EvaluationLimits.isActive());
            }
            assertEquals(200, run("//node"));
        }
        assertFalse(EvaluationLimits.isActive());
    }

    @Test
    public void aLongSequenceIsStopped() throws Exception {
        assertStopped("count(reverse(1 to 2000000000))");
        assertStopped("1 to 100001");
        assertStopped("count(for $i in 1 to 100000, $j in 1 to 2 return $i)");
        assertStopped("count(xs:string(1 to 100001))");
    }

    @Test
    public void aLongStringIsStopped() throws Exception {
        String kilo = new String(new char[1000]).replace('\0', 'b');
        StringBuilder concat = new StringBuilder("for $s in string-join(for $i in 1 to 30000 return 'a', '') return "
                + "string-length(concat($s");
        for (int i = 0; i < 1100; i++) {
            concat.append(",$s");
        }
        assertStopped(doubling("xxxxxxxxxx", 30));
        assertStopped("string-length(string-join(for $i in 1 to 40000 return '" + kilo + "', ''))");
        assertStopped("string-length(replace(string-join(for $i in 1 to 50000 return 'a', ''), 'a', '" + kilo + "'))");
        assertStopped(concat.append("))").toString());
    }

    @Test
    public void theMemoryBudgetIsSharedByEverythingTheEvaluationCreates() throws Exception {
        EvaluationLimits limits = EvaluationLimits.builder().maxMemoryBytes(10_000_000).build();
        try (EvaluationLimits.Scope scope = limits.enter()) {
            assertEquals(1, run(doubling("xxxxxxxxxx", 17) + " > 0"));
            assertEquals(1, run("count(for $i in 1 to 1000 return $i)"));
            assertFalse(scope.isExceeded());
        }
        for (String xpath : new String[] {doubling("xxxxxxxxxx", 20), "count(1 to 20000)"}) {
            try (EvaluationLimits.Scope scope = limits.enter()) {
                run(xpath);
                fail("Not stopped: " + xpath);
            } catch (EvaluationLimits.LimitExceededException expected) {
                assertTrue(expected.getMessage(), expected.getMessage().contains("10000000 bytes"));
            }
        }
    }

    @Test
    public void whatAPredicateOrAStepDropsIsNotChargedForEver() throws Exception {
        EvaluationLimits limits = EvaluationLimits.builder().maxMemoryBytes(3_000_000).build();
        try (EvaluationLimits.Scope scope = limits.enter()) {
            // 200 nodes, and a sequence of 50 strings for each of them
            assertEquals(50, run("//node[@index = (for $i in 1 to 50 return string($i))]"));
            assertEquals(199, run("//node/following-sibling::node[1]"));
            assertFalse(scope.isExceeded());
        }
    }

    @Test
    public void theBudgetIsNotMultipliedByNestingTheCalls() throws Exception {
        StringBuilder xpath = new StringBuilder("count(");
        for (int i = 0; i < 20; i++) {
            xpath.append("insert-before(reverse(1 to 5000), 1, ");
        }
        xpath.append("1");
        for (int i = 0; i < 20; i++) {
            xpath.append(")");
        }
        assertStopped(xpath.append(")").toString());
    }

    @Test
    public void everyOptionMustBePositive() {
        for (long value : new long[] {0, -1}) {
            try {
                EvaluationLimits.builder().timeoutMillis(value);
                fail("Not rejected");
            } catch (IllegalArgumentException expected) {
                assertTrue(expected.getMessage(), expected.getMessage().contains("timeoutMillis"));
            }
            try {
                EvaluationLimits.builder().maxMemoryBytes(value);
                fail("Not rejected");
            } catch (IllegalArgumentException expected) {
                assertTrue(expected.getMessage(), expected.getMessage().contains("maxMemoryBytes"));
            }
        }
        assertTrue(EvaluationLimits.defaults() != null);
    }

    @Test
    public void aLongNumberIsStopped() throws Exception {
        StringBuilder sb = new StringBuilder("for $a0 in 99999999999 return ");
        for (int i = 1; i <= 40; i++) {
            sb.append("for $a").append(i).append(" in $a").append(i - 1).append(" * $a").append(i - 1)
                    .append(" return ");
        }
        assertStopped(sb.append("$a40").toString());
    }

    @Test
    public void aLoopThatTakesTooLongIsStopped() throws Exception {
        assertStopped(cartesian(12, "1"));
        assertStopped("count(for $i in 1 to 100000 return index-of(1 to 100000, $i))");
        assertStopped("count(distinct-values(for $i in 1 to 100000 return $i))");
        assertStopped("count(//node[//node[//node[//node[//node]]]])");
        assertStopped("count(for $i in 1 to 100000 return deep-equal(1 to 100000, 1 to 100000))");
    }

    @Test
    public void aBacktrackingRegexIsStopped() throws Exception {
        assertStopped("matches('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',"
                + " '(.*a){25}b')");
        assertStopped("replace('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',"
                + " '(.*a){25}b', 'x')");
        assertStopped("count(tokenize('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',"
                + " '(.*a){25}b'))");
    }

    @Test
    public void regularExpressionsWorkOnAWorkerThread() throws Exception {
        EvaluationLimits.forceRegexWorker(true);
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            assertEquals(1, run("count(for $i in 1 to 200 return matches('abc', 'b')) = 200"));
            assertEquals(1, run("replace('abracadabra', 'a(.)', '$1') = 'brcdbr'"));
            assertEquals(1, run("count(tokenize('a,b,c', ',')) = 3"));
            assertEquals(1, run("matches('abc', 'x')  = false()"));
        } finally {
            EvaluationLimits.forceRegexWorker(false);
        }
    }

    @Test
    public void aMatchThatCannotBeInterruptedIsLeftBehindAndTheNumberOfThemIsLimited() throws Exception {
        EvaluationLimits.forceRegexWorker(true);
        final CountDownLatch release = new CountDownLatch(1);
        // Like a native match, it does not react to an interrupt
        EvaluationLimits.Work<Integer, RuntimeException> stuck = () -> {
            while (release.getCount() > 0) {
                try {
                    release.await();
                } catch (InterruptedException ignored) {
                    // keep waiting
                }
            }
            return 1;
        };
        for (int i = 0; i < 2; i++) {
            try (EvaluationLimits.Scope scope = EvaluationLimits.builder().timeoutMillis(300).build().enter()) {
                EvaluationLimits.interruptibly(stuck);
                fail("Not stopped");
            } catch (EvaluationLimits.LimitExceededException expected) {
                // left behind
            }
        }
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            long started = System.nanoTime();
            try {
                run("matches('abc', 'b')");
                fail("Not refused");
            } catch (EvaluationLimits.LimitExceededException expected) {
                assertTrue((System.nanoTime() - started) / 1_000_000 < 200);
            }
        }
        release.countDown();
        try {
            long until = System.nanoTime() + 5_000_000_000L;
            while (true) {
                // A scope that failed stays failed, so each attempt has its own
                try (EvaluationLimits.Scope scope = LIMITS.enter()) {
                    assertEquals(1, run("matches('abc', 'b')"));
                    break;
                } catch (EvaluationLimits.LimitExceededException e) {
                    assertTrue("The threads were not released", System.nanoTime() < until);
                    Thread.sleep(20);
                }
            }
        } finally {
            EvaluationLimits.forceRegexWorker(false);
        }
    }

    @Test
    public void aStoppedEvaluationStaysStoppedEvenWhereAnErrorIsSwallowed() throws Exception {
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            try {
                run("(" + doubling("xxxxxxxxxx", 30) + ") castable as xs:integer");
                fail("Not stopped");
            } catch (EvaluationLimits.LimitExceededException expected) {
                assertTrue(scope.isExceeded());
            }
        }
    }

    @Test
    public void theEvaluatorIsUsableAfterAStop() throws Exception {
        assertStopped(cartesian(12, "1"));
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            assertEquals(200, run("//node"));
        }
    }
}
