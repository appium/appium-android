package io.appium.xpath2.internal;

import io.appium.xpath2.EvaluationLimits;
import io.appium.xpath2.EvaluationLimits.LimitExceededException;
import java.math.BigDecimal;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;

/**
 * The checks that the processor calls while it evaluates, for the limits of {@link EvaluationLimits}.
 * This is not an API: it is public only for the processor packages, and may change at any time.
 *
 * <p>Every check is on the thread of the scope and does nothing without a scope. Time is checked at
 * the points the evaluation passes regularly, memory is the estimated bytes charged for what is created.
 */
public final class LimitChecks {
    // The clock is read on every 16th check, and on every 1024th character access of a regex
    private static final int CLOCK_MASK = 15;
    private static final int CHAR_CLOCK_MASK = 1023;

    // Estimated bytes on the JVM of a sequence slot with the wrapper of its item, of a string besides
    // its characters, and of an xs:integer/xs:decimal besides its digits (measured: 750 per integer)
    private static final long ITEM_BYTES = 64;
    private static final long STRING_BYTES = 48;
    private static final long NUMBER_BYTES = 700;
    // A number takes long to multiply, divide or parse when it is longer, whatever the budget is
    private static final long MAX_NUMBER_BITS = 1_000_000;
    private static final long MAX_NUMBER_DIGITS = (long) (MAX_NUMBER_BITS * 0.30103) + 1;
    // The longest text of a number that is parsed: parsing is quadratic and cannot be interrupted
    private static final long MAX_PARSE_DIGITS = 20_000;
    // The most work of a text search (the lengths multiplied), and the longest text that is normalized
    private static final long MAX_SEARCH_WORK = 10_000_000_000L;
    private static final long MAX_NORMALIZE_CHARS = 50_000;
    // Regex matches that run or are left behind in the whole process, and those left behind alone
    private static final int MAX_LIVE_MATCHES = 8;
    private static final int MAX_ABANDONED_MATCHES = 4;
    // Longest timeout that does not overflow the clock arithmetic: about 146 years
    private static final long MAX_TIMEOUT_NANOS = Long.MAX_VALUE / 2;

    private static final ThreadLocal<Frame> ACTIVE = new ThreadLocal<>();
    // Scopes that are open anywhere, so that the evaluation outside of them skips the ThreadLocal
    private static final AtomicInteger OPEN_SCOPES = new AtomicInteger();
    private static final AtomicInteger LIVE_MATCHES = new AtomicInteger();
    private static final AtomicInteger ABANDONED_MATCHES = new AtomicInteger();
    private static volatile Boolean regexHonorsCharSequence;
    private static volatile boolean regexWorkerForced;
    private static final ThreadPoolExecutor REGEX_WORKERS = new ThreadPoolExecutor(
            0, 2 * MAX_LIVE_MATCHES, 10, TimeUnit.SECONDS, new SynchronousQueue<Runnable>(), runnable -> {
                Thread thread = new Thread(runnable, "xpath2-regex");
                thread.setDaemon(true);
                // A match that is left behind should not compete with the app
                thread.setPriority(Thread.MIN_PRIORITY);
                return thread;
            });

    private LimitChecks() {
    }

    // ---- Scopes ----

    /** Starts the limits for the current thread, within those of the scope that is already there. */
    public static Frame enter(long timeoutMillis, long maxMemoryBytes) {
        Frame previous = ACTIVE.get();
        long nanos = timeoutMillis > MAX_TIMEOUT_NANOS / 1_000_000L
                ? MAX_TIMEOUT_NANOS : timeoutMillis * 1_000_000L;
        long deadline = System.nanoTime() + nanos;
        long budget = maxMemoryBytes;
        if (previous != null) {
            if (previous.deadlineNanos - deadline < 0) {
                deadline = previous.deadlineNanos;
                timeoutMillis = previous.timeoutMillis;
            }
            budget = Math.min(budget, Math.max(0, previous.maxBytes - previous.chargedBytes));
        }
        Frame frame = new Frame(timeoutMillis, budget, deadline, previous);
        OPEN_SCOPES.incrementAndGet();
        ACTIVE.set(frame);
        return frame;
    }

    /** Whether the current thread is within a scope. */
    public static boolean isActive() {
        return current() != null;
    }

    // ---- Time ----

    /** A point that evaluation passes regularly. */
    public static void checkTime() {
        Frame f = current();
        if (f != null) {
            f.tick(CLOCK_MASK);
        }
    }

    // ---- Memory ----

    /** The memory charged so far, to give back what a part of the evaluation only used for a while. */
    public static long mark() {
        Frame f = current();
        return f == null ? 0 : f.chargedBytes;
    }

    /**
     * Gives back what was charged since {@code mark}, except for the slots of {@code keptItems} items
     * that stay in a result. For an intermediate value that is dropped, so that a query that goes through
     * many of them is not charged for the sum of them.
     */
    public static void release(long mark, long keptItems) {
        Frame f = current();
        if (f != null) {
            f.chargedBytes = Math.min(f.chargedBytes, add(mark, mul(keptItems, ITEM_BYTES)));
        }
    }

    /** Called when {@code count} items are added to sequences. */
    public static void chargeItems(long count) {
        Frame f = current();
        if (f != null) {
            f.charge(mul(count, ITEM_BYTES));
        }
    }

    /** Called when a string of {@code chars} characters is created. */
    public static void chargeString(long chars) {
        Frame f = current();
        if (f != null) {
            f.charge(add(STRING_BYTES, mul(chars, 2)));
        }
    }

    /** Called when a number is created, with the number. */
    public static BigDecimal chargeNumber(BigDecimal value) {
        Frame f = current();
        if (f != null) {
            if (f.skipNextNumber) {
                f.skipNextNumber = false;
                return value;
            }
            int bits = value.unscaledValue().bitLength();
            if (bits > MAX_NUMBER_BITS || Math.abs((long) value.scale()) > MAX_NUMBER_BITS) {
                throw f.fail(String.format("A number holds more than %s bits", MAX_NUMBER_BITS));
            }
            f.charge(NUMBER_BYTES + bits / 8);
        }
        return value;
    }

    /**
     * For the number that is created next from {@code value}, a prototype or a constant that exists
     * whatever the expression is: it is not charged, so that a lazily built cache cannot fail in a scope
     * that has used up its budget, and stay broken for everyone.
     */
    public static <T> T uncharged(T value) {
        Frame f = current();
        if (f != null) {
            f.skipNextNumber = true;
        }
        return value;
    }

    /**
     * Called with the text of a number before it is parsed, as parsing takes long when it is long.
     * Leading zeros and signs are not counted.
     */
    public static String checkNumberText(String text) {
        Frame f = current();
        if (f != null && text.length() > MAX_PARSE_DIGITS) {
            int start = 0;
            while (start < text.length() && (text.charAt(start) == '0' || text.charAt(start) == '+'
                    || text.charAt(start) == '-' || Character.isWhitespace(text.charAt(start)))) {
                start++;
            }
            if (text.length() - start > MAX_PARSE_DIGITS) {
                throw f.fail(String.format("A number is parsed from more than %s digits", MAX_PARSE_DIGITS));
            }
        }
        return text;
    }

    /**
     * The precision that makes the same number of an {@code xs:decimal} in a scope. Digits past those of
     * the number only pad it, and those before them make it zero, so they need not be made.
     */
    public static int boundDecimalPrecision(int precision, int integerDigits, int scale) {
        if (current() == null) {
            return precision;
        }
        return Math.max(-(Math.max(integerDigits, 0) + 1), Math.min(precision, scale));
    }

    /** The precision that makes the same number of an {@code xs:double} or {@code xs:float}. */
    public static int boundFloatingPrecision(int precision) {
        return Math.max(-400, Math.min(precision, 1100));
    }

    /**
     * Called before a string that is built piece by piece grows to {@code chars} characters. Nothing is
     * charged, as the string is when it is created.
     */
    public static void checkStringLength(long chars) {
        Frame f = current();
        if (f != null) {
            f.checkRoom(add(STRING_BYTES, mul(chars, 2)));
        }
    }

    /** Called before a range of {@code items} integers, which is created when it is read. */
    public static void checkRangeLength(long items) {
        Frame f = current();
        if (f != null) {
            f.checkRoom(mul(items, ITEM_BYTES + NUMBER_BYTES));
        }
    }

    /** Called before a text search, which takes the length of the text times that of the searched one. */
    public static void checkSearch(long textChars, long searchedChars) {
        Frame f = current();
        if (f != null) {
            f.tick(0);
            if (mul(textChars, searchedChars) > MAX_SEARCH_WORK) {
                throw f.fail(String.format("Searching %s characters for %s takes too long", textChars, searchedChars));
            }
        }
    }

    /** Called before a text is normalized, which takes quadratic time on some texts. */
    public static void checkNormalize(long chars) {
        Frame f = current();
        if (f != null) {
            f.tick(0);
            if (chars > MAX_NORMALIZE_CHARS) {
                throw f.fail(String.format("Normalizing more than %s characters takes too long", MAX_NORMALIZE_CHARS));
            }
        }
    }

    // ---- Regular expressions ----

    /**
     * Wraps the text a regular expression is matched against, so that the match is interrupted when
     * the time is up. A backtracking match reads the text over and over, and does nothing else.
     */
    public static CharSequence guard(CharSequence text) {
        Frame f = current();
        return f == null ? text : new GuardedCharSequence(text, f);
    }

    /**
     * Runs a regular expression match. Where the regex engine reads the text through the
     * {@link CharSequence} (the JDK), the guard of {@link #guard} interrupts it. Where it copies the
     * text and matches natively (Android), nothing can interrupt it, so the match runs on a worker
     * thread, which is left behind when the time is up. The process allows 8 matches at once, and 4
     * left behind: further ones are refused until some end, so a hostile expression costs a few busy
     * threads at most, and regular expressions are unavailable until those end.
     */
    public static <T, E extends Exception> T interruptibly(final Work<T, E> work) throws E {
        final Frame f = current();
        if (f == null || (!regexWorkerForced && honorsCharSequence())) {
            return work.run();
        }
        f.tick(0);
        if (ABANDONED_MATCHES.get() >= MAX_ABANDONED_MATCHES || !reserveMatch()) {
            throw f.fail("Regular expressions are unavailable, as earlier matches take too long");
        }
        final AtomicInteger state = new AtomicInteger(); // 0: running, 1: done, 2: left behind
        final FutureTask<T> task = new FutureTask<>(new Callable<T>() {
            @Override
            public T call() throws Exception {
                ACTIVE.set(f);
                try {
                    return work.run();
                } finally {
                    ACTIVE.remove();
                }
            }
        });
        try {
            // The worker gives the slot back even if the work never started
            REGEX_WORKERS.execute(() -> {
                try {
                    if (state.get() != 2) {
                        task.run();
                    }
                } finally {
                    if (!state.compareAndSet(0, 1)) {
                        ABANDONED_MATCHES.decrementAndGet();
                    }
                    LIVE_MATCHES.decrementAndGet();
                }
            });
        } catch (RuntimeException | Error e) {
            LIVE_MATCHES.decrementAndGet();
            throw f.fail("Regular expressions are unavailable, as earlier matches take too long");
        }
        try {
            return task.get(Math.max(f.deadlineNanos - System.nanoTime(), 1), TimeUnit.NANOSECONDS);
        } catch (TimeoutException e) {
            return leaveBehind(task, state, f, f.failTime());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return leaveBehind(task, state, f, f.fail("The evaluation was interrupted"));
        } catch (ExecutionException e) {
            return rethrow(e.getCause());
        }
    }

    /** Makes the matching run on a worker thread whatever the platform, for tests. */
    public static void forceRegexWorker(boolean force) {
        regexWorkerForced = force;
    }

    private static boolean reserveMatch() {
        for (;;) {
            int current = LIVE_MATCHES.get();
            if (current >= MAX_LIVE_MATCHES) {
                return false;
            }
            if (LIVE_MATCHES.compareAndSet(current, current + 1)) {
                return true;
            }
        }
    }

    // Gives up waiting for the match, unless it has just ended
    private static <T, E extends Exception> T leaveBehind(FutureTask<T> task, AtomicInteger state, Frame f,
            LimitExceededException reason) throws E {
        if (state.compareAndSet(0, 2)) {
            ABANDONED_MATCHES.incrementAndGet();
        }
        if (task.isDone() && !task.isCancelled()) {
            try {
                return task.get();
            } catch (ExecutionException e) {
                return rethrow(e.getCause());
            } catch (InterruptedException e) {
                // fall through to the reason
            }
        }
        task.cancel(true);
        throw reason;
    }

    @SuppressWarnings("unchecked")
    private static <T, E extends Exception> T rethrow(Throwable cause) throws E {
        if (cause instanceof Error) {
            throw (Error) cause;
        }
        throw (E) cause;
    }

    private static boolean honorsCharSequence() {
        Boolean honors = regexHonorsCharSequence;
        if (honors == null) {
            final int[] reads = {0};
            CharSequence probe = new CharSequence() {
                @Override
                public int length() {
                    return 4;
                }

                @Override
                public char charAt(int index) {
                    reads[0]++;
                    return "aaab".charAt(index);
                }

                @Override
                public CharSequence subSequence(int start, int end) {
                    return "aaab".subSequence(start, end);
                }

                @Override
                public String toString() {
                    return "aaab";
                }
            };
            Pattern.compile("b").matcher(probe).find();
            regexHonorsCharSequence = honors = reads[0] > 0;
        }
        return honors;
    }

    /** The state of a scope. */
    public static final class Frame {
        private final long timeoutMillis;
        private final long maxBytes;
        private final long deadlineNanos;
        private final Frame previous;
        private final Thread owner = Thread.currentThread();
        private volatile LimitExceededException failure;
        private volatile boolean closed;
        private int ticks;
        private long chargedBytes;
        private boolean skipNextNumber;

        Frame(long timeoutMillis, long maxBytes, long deadlineNanos, Frame previous) {
            this.timeoutMillis = timeoutMillis;
            this.maxBytes = maxBytes;
            this.deadlineNanos = deadlineNanos;
            this.previous = previous;
        }

        /** Whether a limit has been hit within this scope. */
        public boolean isExceeded() {
            return failure != null;
        }

        /** Ends the scope. Does nothing the second time, and is refused on another thread. */
        public void close() {
            if (Thread.currentThread() != owner) {
                throw new IllegalStateException("A scope must be closed on the thread that entered it");
            }
            if (closed) {
                return;
            }
            closed = true;
            OPEN_SCOPES.decrementAndGet();
            if (previous != null) {
                previous.chargedBytes = add(previous.chargedBytes, chargedBytes);
                if (failure != null && previous.failure == null) {
                    previous.failure = failure;
                }
            }
            if (ACTIVE.get() == this) {
                Frame current = previous;
                while (current != null && current.closed) {
                    current = current.previous;
                }
                if (current == null) {
                    ACTIVE.remove();
                } else {
                    ACTIVE.set(current);
                }
            }
        }

        LimitExceededException fail(String message) {
            if (failure == null) {
                failure = new LimitExceededException(message);
            }
            return failure;
        }

        LimitExceededException failTime() {
            return fail(String.format("The evaluation took longer than %sms", timeoutMillis));
        }

        LimitExceededException failMemory() {
            return fail(String.format("The evaluation needs more than %s bytes of memory", maxBytes));
        }

        void tick(int mask) {
            if (failure != null) {
                throw failure;
            }
            if ((++ticks & mask) == 0 && System.nanoTime() - deadlineNanos > 0) {
                throw failTime();
            }
        }

        void charge(long bytes) {
            tick(CLOCK_MASK);
            chargedBytes = add(chargedBytes, bytes);
            if (chargedBytes > maxBytes) {
                throw failMemory();
            }
        }

        void checkRoom(long bytes) {
            tick(CLOCK_MASK);
            if (add(chargedBytes, bytes) > maxBytes) {
                throw failMemory();
            }
        }
    }

    /** Work that may take long. */
    public interface Work<T, E extends Exception> {
        T run() throws E;
    }

    private static final class GuardedCharSequence implements CharSequence {
        private final CharSequence text;
        private final Frame frame;

        GuardedCharSequence(CharSequence text, Frame frame) {
            this.text = text;
            this.frame = frame;
        }

        @Override
        public int length() {
            return text.length();
        }

        @Override
        public char charAt(int index) {
            frame.tick(CHAR_CLOCK_MASK);
            return text.charAt(index);
        }

        @Override
        public CharSequence subSequence(int start, int end) {
            return new GuardedCharSequence(text.subSequence(start, end), frame);
        }

        @Override
        public String toString() {
            return text.toString();
        }
    }

    private static Frame current() {
        return OPEN_SCOPES.get() == 0 ? null : ACTIVE.get();
    }

    // ---- Arithmetic that stops at the maximum instead of overflowing, for non-negative values ----

    private static long add(long a, long b) {
        long sum = a + b;
        return sum < 0 ? Long.MAX_VALUE : sum;
    }

    private static long mul(long a, long b) {
        return a > Long.MAX_VALUE / b ? Long.MAX_VALUE : a * b;
    }
}
