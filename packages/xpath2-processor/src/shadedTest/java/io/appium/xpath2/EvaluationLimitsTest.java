package io.appium.xpath2;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.concurrent.CountDownLatch;

import io.appium.xpath2.internal.LimitChecks;

import org.eclipse.wst.xml.xpath2.api.Item;
import org.eclipse.wst.xml.xpath2.api.ResultSequence;
import org.eclipse.wst.xml.xpath2.processor.Engine;
import org.eclipse.wst.xml.xpath2.processor.util.DynamicContextBuilder;
import org.eclipse.wst.xml.xpath2.processor.util.StaticContextBuilder;
import org.junit.After;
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

    // The workers that were left behind end when released, and the next test must not meet them
    @After
    public void waitForRegexWorkers() throws Exception {
        LimitChecks.forceRegexWorker(false);
        long until = System.nanoTime() + 5_000_000_000L;
        while (!LimitChecks.regexWorkersIdle()) {
            assertTrue("Regex workers did not end", System.nanoTime() < until);
            Thread.sleep(10);
        }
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
        assertStopped(xpath, "");
    }

    private void assertStopped(String xpath, String reason) throws Exception {
        long started = System.nanoTime();
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            run(xpath);
            fail("Not stopped: " + xpath);
        } catch (EvaluationLimits.LimitExceededException expected) {
            assertTrue(xpath + ": " + expected.getMessage(), expected.getMessage().contains(reason));
            long tookMs = (System.nanoTime() - started) / 1_000_000;
            assertTrue(xpath + " took " + tookMs + "ms", tookMs < TIMEOUT_MS + 3000);
        }
    }

    private static String doubling(String seed, int levels) {
        return doubling(seed, levels, "string-length($s" + levels + ")");
    }

    private static String doubling(String seed, int levels, String ret) {
        StringBuilder sb = new StringBuilder("for $s0 in '" + seed + "' return ");
        for (int i = 1; i <= levels; i++) {
            sb.append("for $s").append(i).append(" in concat($s").append(i - 1).append(",$s")
                    .append(i - 1).append(") return ");
        }
        return sb.append(ret).toString();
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
        LimitChecks.forceRegexWorker(true);
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            assertEquals("xpath2-regex", LimitChecks.<String, RuntimeException>interruptibly(
                    () -> Thread.currentThread().getName()));
            assertEquals(1, run("count(for $i in 1 to 200 return matches('abc', 'b')) = 200"));
            assertEquals(1, run("replace('abracadabra', 'a(.)', '$1') = 'brcdbr'"));
            assertEquals(1, run("count(tokenize('a,b,c', ',')) = 3"));
            assertEquals(1, run("matches('abc', 'x')  = false()"));
        } finally {
            LimitChecks.forceRegexWorker(false);
        }
    }

    /** Like a native match, it does not react to an interrupt. */
    private static LimitChecks.Work<Integer, RuntimeException> stuckUntil(final CountDownLatch release) {
        return () -> {
            while (release.getCount() > 0) {
                try {
                    release.await();
                } catch (InterruptedException ignored) {
                    // keep waiting
                }
            }
            return 1;
        };
    }

    @Test
    public void matchesThatCannotBeInterruptedAreLeftBehindAndTheNumberOfThemIsLimited() throws Exception {
        LimitChecks.forceRegexWorker(true);
        final CountDownLatch release = new CountDownLatch(1);
        try {
            EvaluationLimits limits = EvaluationLimits.builder().timeoutMillis(200).build();
            for (int i = 0; i < 4; i++) {
                try (EvaluationLimits.Scope scope = limits.enter()) {
                    LimitChecks.interruptibly(stuckUntil(release));
                    fail("Not stopped");
                } catch (EvaluationLimits.LimitExceededException expected) {
                    assertTrue(expected.getMessage(), expected.getMessage().contains("took longer"));
                }
            }
            try (EvaluationLimits.Scope scope = limits.enter()) {
                run("matches('abc', 'b')");
                fail("Not refused");
            } catch (EvaluationLimits.LimitExceededException expected) {
                assertTrue(expected.getMessage(), expected.getMessage().contains("unavailable"));
            }
            // They are counted for the whole process, whichever limits ask
            try (EvaluationLimits.Scope scope = LIMITS.enter()) {
                run("matches('abc', 'b')");
                fail("Not refused");
            } catch (EvaluationLimits.LimitExceededException expected) {
                assertTrue(expected.getMessage(), expected.getMessage().contains("unavailable"));
            }
            release.countDown();
            long until = System.nanoTime() + 5_000_000_000L;
            while (true) {
                // A scope that failed stays failed, so each attempt has its own
                try (EvaluationLimits.Scope scope = limits.enter()) {
                    assertEquals(1, run("matches('abc', 'b')"));
                    break;
                } catch (EvaluationLimits.LimitExceededException e) {
                    assertTrue("The threads were not released", System.nanoTime() < until);
                    Thread.sleep(20);
                }
            }
        } finally {
            release.countDown();
            LimitChecks.forceRegexWorker(false);
        }
    }

    @Test
    public void anInterruptedWaitStillCountsTheMatch() throws Exception {
        LimitChecks.forceRegexWorker(true);
        final CountDownLatch release = new CountDownLatch(1);
        try {
            EvaluationLimits limits = EvaluationLimits.builder().timeoutMillis(5000).build();
            for (int i = 0; i < 4; i++) {
                try (EvaluationLimits.Scope scope = limits.enter()) {
                    // The match has started when its thread interrupts the one that waits
                    final Thread waiting = Thread.currentThread();
                    final LimitChecks.Work<Integer, RuntimeException> stuck = stuckUntil(release);
                    LimitChecks.interruptibly(() -> {
                        waiting.interrupt();
                        return stuck.run();
                    });
                    fail("Not stopped");
                } catch (EvaluationLimits.LimitExceededException expected) {
                    assertTrue(expected.getMessage(), expected.getMessage().contains("interrupted"));
                    assertTrue(Thread.interrupted());
                }
            }
            try (EvaluationLimits.Scope scope = limits.enter()) {
                run("matches('abc', 'b')");
                fail("Not refused");
            } catch (EvaluationLimits.LimitExceededException expected) {
                assertTrue(expected.getMessage(), expected.getMessage().contains("unavailable"));
            }
        } finally {
            release.countDown();
            LimitChecks.forceRegexWorker(false);
        }
    }

    @Test
    public void aMatchThatIsLeftBehindStillStopsAfterItsScopeIsClosed() throws Exception {
        LimitChecks.forceRegexWorker(true);
        final CountDownLatch release = new CountDownLatch(1);
        final CountDownLatch ended = new CountDownLatch(1);
        final java.util.concurrent.atomic.AtomicReference<String> outcome = new java.util.concurrent.atomic.AtomicReference<>();
        EvaluationLimits limits = EvaluationLimits.builder().timeoutMillis(200).build();
        try (EvaluationLimits.Scope scope = limits.enter()) {
            LimitChecks.interruptibly(() -> {
                try {
                    stuckUntil(release).run();
                    // Nobody is waiting any more, and no other scope is open
                    outcome.set(LimitChecks.isActive() ? "active" : "inactive");
                    LimitChecks.checkStringLength(1L << 40);
                    outcome.set("grew");
                } catch (EvaluationLimits.LimitExceededException expected) {
                    outcome.set(outcome.get() + " stopped");
                } finally {
                    ended.countDown();
                }
                return 1;
            });
            fail("Not stopped");
        } catch (EvaluationLimits.LimitExceededException expected) {
            // the match is left behind
        }
        release.countDown();
        assertTrue(ended.await(5, java.util.concurrent.TimeUnit.SECONDS));
        assertEquals("active stopped", outcome.get());
    }

    @Test
    public void matchesThatEndAreNotRefusedWhenMoreRunThanTheProcessAllows() throws Exception {
        LimitChecks.forceRegexWorker(true);
        final EvaluationLimits limits = EvaluationLimits.builder().timeoutMillis(10_000).build();
        final java.util.concurrent.atomic.AtomicInteger done = new java.util.concurrent.atomic.AtomicInteger();
        Thread[] clients = new Thread[16];
        for (int i = 0; i < clients.length; i++) {
            clients[i] = new Thread(() -> {
                try (EvaluationLimits.Scope scope = limits.enter()) {
                    LimitChecks.interruptibly(() -> {
                        Thread.sleep(50);
                        return 1;
                    });
                    done.incrementAndGet();
                } catch (Exception unexpected) {
                    unexpected.printStackTrace();
                }
            });
            clients[i].start();
        }
        for (Thread client : clients) {
            client.join();
        }
        assertEquals(clients.length, done.get());
    }

    @Test
    public void concurrentMatchesDoNotLeaveMoreThanTheLimitBehind() throws Exception {
        LimitChecks.forceRegexWorker(true);
        final CountDownLatch release = new CountDownLatch(1);
        final java.util.concurrent.atomic.AtomicInteger started = new java.util.concurrent.atomic.AtomicInteger();
        final EvaluationLimits limits = EvaluationLimits.builder().timeoutMillis(300).build();
        final LimitChecks.Work<Integer, RuntimeException> stuck = stuckUntil(release);
        try {
            Thread[] clients = new Thread[16];
            for (int i = 0; i < clients.length; i++) {
                clients[i] = new Thread(() -> {
                    try (EvaluationLimits.Scope scope = limits.enter()) {
                        LimitChecks.interruptibly(() -> {
                            started.incrementAndGet();
                            return stuck.run();
                        });
                    } catch (EvaluationLimits.LimitExceededException expected) {
                        // stopped or refused
                    }
                });
                clients[i].start();
            }
            for (Thread client : clients) {
                client.join();
            }
            assertTrue("Started: " + started.get(), started.get() <= 8);
        } finally {
            release.countDown();
            LimitChecks.forceRegexWorker(false);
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

    @Test
    public void aNestedScopeKeepsTheStricterLimits() throws Exception {
        EvaluationLimits strict = EvaluationLimits.builder().timeoutMillis(300).build();
        long started = System.nanoTime();
        try (EvaluationLimits.Scope outer = strict.enter();
                EvaluationLimits.Scope inner = EvaluationLimits.defaults().enter()) {
            run(cartesian(12, "1"));
            fail("Not stopped");
        } catch (EvaluationLimits.LimitExceededException expected) {
            assertTrue((System.nanoTime() - started) / 1_000_000 < 3000);
        }
        assertFalse(EvaluationLimits.isActive());
        EvaluationLimits small = EvaluationLimits.builder().maxMemoryBytes(300_000).build();
        try (EvaluationLimits.Scope outer = small.enter();
                EvaluationLimits.Scope inner = EvaluationLimits.defaults().enter()) {
            run("count(1 to 3000)");
            run("1 to 3000");
            fail("Not stopped");
        } catch (EvaluationLimits.LimitExceededException expected) {
            assertTrue(expected.getMessage(), expected.getMessage().contains("memory"));
        }
    }

    @Test
    public void closingAScopeTwiceOrOutOfOrderIsSafe() throws Exception {
        EvaluationLimits.Scope outer = LIMITS.enter();
        EvaluationLimits.Scope inner = LIMITS.enter();
        EvaluationLimits.Scope other = null;
        try {
            outer.close();
            assertTrue(EvaluationLimits.isActive());
            inner.close();
            assertFalse(EvaluationLimits.isActive());
            inner.close();
            outer.close();
            assertFalse(EvaluationLimits.isActive());
            final EvaluationLimits.Scope entered = other = LIMITS.enter();
            final Throwable[] error = {null};
            Thread thread = new Thread(() -> {
                try {
                    entered.close();
                } catch (IllegalStateException e) {
                    error[0] = e;
                }
            });
            thread.start();
            thread.join();
            assertTrue(error[0] != null);
            assertTrue(EvaluationLimits.isActive());
        } finally {
            inner.close();
            outer.close();
            if (other != null) {
                other.close();
            }
        }
        assertFalse(EvaluationLimits.isActive());
    }

    @Test
    public void aFailureReachesTheOuterScopeThroughAScopeThatWasClosedFirst() throws Exception {
        EvaluationLimits.Scope outer = LIMITS.enter();
        EvaluationLimits.Scope middle = LIMITS.enter();
        EvaluationLimits.Scope inner = LIMITS.enter();
        try {
            try {
                run("1 to 2000000000");
                fail("Not stopped");
            } catch (EvaluationLimits.LimitExceededException expected) {
                // the inner scope has failed
            }
            middle.close();
            inner.close();
            assertTrue(outer.isExceeded());
        } finally {
            inner.close();
            middle.close();
            outer.close();
        }
        assertFalse(EvaluationLimits.isActive());
    }

    @Test
    public void aRangeOfMoreThanTheIntegersOfAnIntIsRefusedWhateverTheBudgetIs() throws Exception {
        EvaluationLimits huge = EvaluationLimits.builder().maxMemoryBytes(Long.MAX_VALUE).build();
        try (EvaluationLimits.Scope scope = huge.enter()) {
            run("count(-2147483647 to 2147483647)");
            fail("Not stopped");
        } catch (EvaluationLimits.LimitExceededException expected) {
            assertTrue(expected.getMessage(), expected.getMessage().contains("2147483647 items"));
        }
    }

    @Test
    public void aLongRegularExpressionIsRefusedBeforeItIsCompiled() throws Exception {
        assertStopped(doubling("a", 14, "matches('a', $s14)"), "longer than");
        assertStopped(doubling("a", 14, "replace('a', $s14, 'b')"), "longer than");
        assertStopped(doubling("a", 14, "count(tokenize('a', $s14))"), "longer than");
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            assertEquals(1, run("matches('abc', 'b+c')"));
        }
    }

    @Test
    public void translateIsCheckedWhileItBuilds() throws Exception {
        EvaluationLimits small = EvaluationLimits.builder().timeoutMillis(TIMEOUT_MS).maxMemoryBytes(3_000_000).build();
        try (EvaluationLimits.Scope scope = small.enter()) {
            run(doubling("abcdefghij", 17, "string-length(translate($s17, 'abc', 'xyz'))"));
            fail("Not stopped");
        } catch (EvaluationLimits.LimitExceededException expected) {
            assertTrue(expected.getMessage(), expected.getMessage().contains("memory"));
        }
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            assertEquals(1, run("translate('abcabc', 'abc', 'xy') = 'xyxy'"));
        }
    }

    @Test
    public void hugeOptionsDoNotOverflow() throws Exception {
        EvaluationLimits huge = EvaluationLimits.builder().timeoutMillis(Long.MAX_VALUE)
                .maxMemoryBytes(Long.MAX_VALUE).build();
        try (EvaluationLimits.Scope scope = huge.enter()) {
            assertEquals(200, run("//node"));
            assertEquals(1, run("count(for $i in 1 to 1000 return string($i)) = 1000"));
        }
    }

    @Test
    public void aLongNumberIsRefusedBeforeItIsParsed() throws Exception {
        // 160,000 digits take little of the budget, but long to parse
        assertStopped(doubling("9999999999", 14, "xs:integer($s14)"), "digits");
        assertStopped(doubling("9999999999", 14, "xs:decimal($s14)"), "digits");
        assertStopped(doubling("9999999999", 14, "xs:integer($s14) castable as xs:integer"), "digits");
        // A long text that is not a number is not a number, whatever the limit is
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            assertEquals(1, run(doubling("abcdefghij", 12, "not($s12 castable as xs:integer)")));
            assertEquals(1, run(doubling("abcdefghij", 12, "not(concat('1', $s12) castable as xs:decimal)")));
        }
        assertStopped(doubling("9999999999", 12, "concat($s12, 'x') castable as xs:integer"), "digits");
        // Zeros before the number are not counted
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            assertEquals(1, run(doubling("0000000000", 15, "xs:integer(concat($s15, '5')) = 5")));
        }
    }

    @Test
    public void aHugePrecisionNeedsNoHugeNumber() throws Exception {
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            assertEquals(1, run("//node[1][round-half-to-even(1.5, 100000000) = 1.5]"));
            assertEquals(1, run("//node[1][round-half-to-even(1.5, 2000000000) = 1.5]"));
            assertEquals(1, run("//node[1][round-half-to-even(1.5e0, 400000) = 1.5e0]"));
            assertEquals(1, run("//node[1][round-half-to-even(12345, -400000) = 0]"));
            assertEquals(1, run("//node[1][round-half-to-even(12345.5e0, -2000000000) = 0]"));
            assertEquals(1, run("round-half-to-even(2.567, 2) = 2.57"));
        }
    }

    @Test
    public void aTextSearchOrNormalizationThatTakesTooLongIsRefused() throws Exception {
        assertStopped(doubling("aaaaaaaaaa", 17, "contains($s17, concat($s16, 'b'))"), "takes too long");
        assertStopped(doubling("aaaaaaaaaa", 17, "substring-before($s17, concat($s16, 'b'))"), "takes too long");
        assertStopped(doubling("aaaaaaaaaa", 17, "substring-after($s17, concat($s16, 'b'))"), "takes too long");
        assertStopped(doubling("a\u0345\u0316", 16, "string-length(normalize-unicode($s16))"), "takes too long");
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            assertEquals(1, run("//node[contains('abcdef', 'cd')]/.. "));
            assertEquals(1, run("normalize-unicode('a\u0301') = '\u00e1'"));
        }
    }

    @Test
    public void prototypesAndConstantsAreNotChargedSoTheyCannotFailHalfBuilt() throws Exception {
        EvaluationLimits tiny = EvaluationLimits.builder().maxMemoryBytes(10).build();
        try (EvaluationLimits.Scope scope = tiny.enter()) {
            new org.eclipse.wst.xml.xpath2.processor.internal.types.XSInteger();
            new org.eclipse.wst.xml.xpath2.processor.internal.types.XSDecimal();
            new org.eclipse.wst.xml.xpath2.processor.internal.types.XSByte();
            try {
                new org.eclipse.wst.xml.xpath2.processor.internal.types.XSInteger(java.math.BigInteger.ONE);
                fail("Not charged");
            } catch (EvaluationLimits.LimitExceededException expected) {
                assertTrue(scope.isExceeded());
            }
        }
    }

    @Test
    public void aSetOperationOnValuesThatAreNotNodesIsATypeErrorNotAClassCast() throws Exception {
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            for (String xpath : new String[] {"() intersect (1)", "() except ('a')"}) {
                try {
                    run(xpath);
                    fail(xpath);
                } catch (org.eclipse.wst.xml.xpath2.processor.DynamicError expected) {
                    // as it is without limits
                }
            }
        }
    }

    @Test
    public void tokensAreChargedAsTheyAreCut() throws Exception {
        // 260,000 tokens of one character: about 30 MB, on 1 MB of text
        EvaluationLimits small = EvaluationLimits.builder().timeoutMillis(TIMEOUT_MS).maxMemoryBytes(8_000_000).build();
        try (EvaluationLimits.Scope scope = small.enter()) {
            run(doubling("a,", 17, "count(tokenize($s17, ','))"));
            fail("Not stopped");
        } catch (EvaluationLimits.LimitExceededException expected) {
            assertTrue(expected.getMessage(), expected.getMessage().contains("memory"));
        }
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            assertEquals(1, run("count(tokenize('a,b,c', ',')) = 3"));
            assertEquals(1, run("translate('abcabc', 'abc', 'xy') = 'xyxy'"));
            assertEquals(1, run("index-of(('a', 'b', 'a'), 'a') = (1, 3)"));
            assertEquals(2, run("//node[position() < 5] intersect //node[position() > 2]"));
        }
    }

    @Test
    public void longTextOfADateOrDurationIsNotParsed() throws Exception {
        String digits = "1234567890";
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            for (String type : new String[] {"xs:gYear", "xs:gDay", "xs:gMonth", "xs:gYearMonth", "xs:gMonthDay",
                    "xs:date", "xs:dateTime", "xs:time", "xs:yearMonthDuration", "xs:dayTimeDuration"}) {
                long started = System.nanoTime();
                assertEquals(type, 1, run(doubling(digits, 9, "not($s9 castable as " + type + ")")));
                assertEquals(type, 1, run(doubling("P" + digits, 9, "not($s9 castable as " + type + ")")));
                assertEquals(type, 1, run(doubling("2020-01-01T00:00:00." + digits, 9,
                        "not($s9 castable as " + type + ")")));
                assertTrue(type, (System.nanoTime() - started) / 1_000_000 < 3000);
            }
            assertEquals(1, run("xs:date('2020-01-02') = xs:date('2020-01-02')"));
            assertEquals(1, run("xs:yearMonthDuration('P1Y2M') = xs:yearMonthDuration('P14M')"));
            assertEquals(1, run("xs:time('01:02:03.5') = xs:time('01:02:03.5')"));
        }
    }

    @Test
    public void hexBinaryChecksTheCopiesOfItsText() throws Exception {
        EvaluationLimits small = EvaluationLimits.builder().timeoutMillis(TIMEOUT_MS).maxMemoryBytes(8_000_000).build();
        try (EvaluationLimits.Scope scope = small.enter()) {
            run(doubling("abcdef0123", 17, "string-length(xs:hexBinary($s17))"));
            fail("Not stopped");
        } catch (EvaluationLimits.LimitExceededException expected) {
            assertTrue(expected.getMessage(), expected.getMessage().contains("memory"));
        }
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            assertEquals(1, run("xs:hexBinary('0aFf') = xs:hexBinary('0AFF')"));
            assertEquals(1, run("not('xyz' castable as xs:hexBinary)"));
        }
    }

    @Test
    public void textThatIsNotARunOfANumberIsNotALimitError() throws Exception {
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            assertEquals(1, run(doubling("12 7 3 9 ", 12, "not($s12 castable as xs:integer)")));
            assertEquals(1, run(doubling("2024-01-01 ", 12, "not($s12 castable as xs:decimal)")));
            assertEquals(1, run(doubling("1.5.", 13, "not($s13 castable as xs:decimal)")));
        }
        assertStopped(doubling("9999999999", 12, "xs:decimal(concat($s12, '.5')) = 1"), "digits");
    }

    @Test
    public void aHeldDecimalIsCastToDecimalWithoutParsing() throws Exception {
        StringBuilder squares = new StringBuilder("for $d0 in xs:integer('9999999999') return ");
        for (int i = 1; i <= 13; i++) {
            squares.append("for $d").append(i).append(" in $d").append(i - 1).append(" * $d").append(i - 1)
                    .append(" return ");
        }
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            assertEquals(1, run(squares + "xs:decimal($d13 * 1.0) = $d13"));
            assertEquals(1, run(squares + "xs:decimal($d13) = $d13"));
        }
    }

    @Test
    public void aSearchForNothingIsFree() throws Exception {
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            LimitChecks.checkSearch(10, 0);
            LimitChecks.checkSearch(0, 0);
            LimitChecks.checkSearch(10, 20);
        }
    }

    @Test
    public void aWorkerThatRunsOutOfMemoryReportsTheLimitThatWasSet() throws Exception {
        LimitChecks.forceRegexWorker(true);
        EvaluationLimits small = EvaluationLimits.builder().timeoutMillis(TIMEOUT_MS).maxMemoryBytes(2_000_000).build();
        try (EvaluationLimits.Scope scope = small.enter()) {
            run(doubling("a", 17, "string-length(replace($s17, 'a', 'bbbbbbbbbb'))"));
            fail("Not stopped");
        } catch (EvaluationLimits.LimitExceededException expected) {
            assertTrue(expected.getMessage(), expected.getMessage().contains("2000000 bytes"));
        }
    }

    @Test
    public void escapingTheCharactersOfAUriIsCheckedBeforeItIsBuilt() throws Exception {
        // 4M characters of 3 bytes each become 37M characters
        String bytes3 = "\u0800\u0800\u0800\u0800\u0800\u0800\u0800\u0800";
        assertStopped(doubling(bytes3, 19, "string-length(encode-for-uri($s19))"), "memory");
        assertStopped(doubling(bytes3, 19, "string-length(iri-to-uri($s19))"), "memory");
        assertStopped(doubling(bytes3, 19, "string-length(escape-html-uri($s19))"), "memory");
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            assertEquals(1, run("encode-for-uri('a b') = 'a%20b'"));
            assertEquals(1, run("string-length(encode-for-uri('\u0800')) = 9"));
        }
    }

    @Test
    public void aLongNumberThatIsHeldIsNotParsedAgain() throws Exception {
        StringBuilder squares = new StringBuilder("for $d0 in xs:integer('9999999999') return ");
        for (int i = 1; i <= 13; i++) {
            squares.append("for $d").append(i).append(" in $d").append(i - 1).append(" * $d").append(i - 1)
                    .append(" return ");
        }
        // 80,000 digits, held as a number: converting it needs no text
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            assertEquals(1, run(squares + "xs:integer($d13 * 1.0) = $d13"));
            assertEquals(1, run(squares + "string-length(string($d13 * 1.0)) > 80000"));
        }
    }

    @Test
    public void setOperationsOnNodesAreLinear() throws Exception {
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            assertEquals(4, run("//node[position() < 10] intersect //node[position() > 5]"));
            assertEquals(5, run("//node[position() < 10] except //node[position() > 5]"));
            assertEquals(1, run("count((for $i in 1 to 100 return //node) intersect "
                    + "(for $i in 1 to 100 return //node/@index))")); 
            assertEquals(200, run("(for $i in 1 to 100 return //node) except (for $i in 1 to 100 return //node/@index)"));
        }
    }

    @Test
    public void aReplacementThatExpandsHugeIsRefusedBeforeItIsBuilt() throws Exception {
        assertStopped("string-length(replace(string-join(for $i in 1 to 20000 return 'a', ''), '.*', "
                + "string-join(for $i in 1 to 5000 return '$0', '')))", "memory");
        // One group copied many times from a long text
        assertStopped(doubling("aaaaaaaaaa", 17, "string-length(replace(concat('b', $s17), '(a+)', "
                + "string-join(for $i in 1 to 20000 return '$1', '')))"), "memory");
        // Whichever way a platform reads $11: as group 11, or as group 1 and a digit
        assertStopped(doubling("aaaaaaaaaa", 17, "string-length(replace($s17, '(.*)()()()()()()()()()()', "
                + "string-join(for $i in 1 to 100000 return '$11', '')))"), "memory");
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            assertEquals(1, run("replace('abracadabra', '(a)(b)', '$2\\$$1') = 'b$aracadb$ara'"));
        }
    }

    @Test
    public void textThatIsNotMatchedIsCheckedBeforeItIsCopied() throws Exception {
        // The text and the strings it was doubled from take 1.3 MB of 1.7 MB, and a copy of the text would not fit
        EvaluationLimits small = EvaluationLimits.builder().maxMemoryBytes(1_700_000).build();
        String[] queries = {
            doubling("aaaaaaaaaa", 15, "string-length(replace($s15, 'a$', 'c'))"),
            doubling("aaaaaaaaaa", 15, "string-length(replace($s15, '^a', 'c'))"),
            doubling("aaaaaaaaaa", 15, "string-length(replace($s15, 'x', 'c'))"),
            doubling("aaaaaaaaaa", 15, "string-length(concat($s15, $s15))"),
            doubling("aaaaaaaaaa", 15, "string-length(string-join(($s15, $s15), ','))"),
        };
        for (String query : queries) {
            try (EvaluationLimits.Scope scope = small.enter()) {
                run(query);
                fail("Not stopped: " + query);
            } catch (EvaluationLimits.LimitExceededException expected) {
                assertTrue(expected.getMessage(), expected.getMessage().contains("memory"));
            }
        }
    }

    @Test
    public void comparingValuesIsNotChargedForTheStringsItMakes() throws Exception {
        try (EvaluationLimits.Scope scope = LIMITS.enter()) {
            assertEquals(1, run("distinct-values(for $i in 1 to 2000 return concat('value', $i))[2000]"));
            assertEquals(1, run("index-of(for $i in 1 to 20000 return concat('value', $i), 'value20000')"));
        }
    }
}
