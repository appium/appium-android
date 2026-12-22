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
import java.util.concurrent.atomic.AtomicBoolean;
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
    // Regex matches, running or left behind, that one set of limits allows at the same time
    private static final int MAX_LIVE_MATCHES = 4;
    // Longest timeout that does not overflow the clock arithmetic: about 146 years
    private static final long MAX_TIMEOUT_NANOS = Long.MAX_VALUE / 2;

    private static final ThreadLocal<Frame> ACTIVE = new ThreadLocal<>();
    private static volatile Boolean regexHonorsCharSequence;
    private static volatile boolean regexWorkerForced;
    private static final ThreadPoolExecutor REGEX_WORKERS = new ThreadPoolExecutor(
            0, Integer.MAX_VALUE, 10, TimeUnit.SECONDS, new SynchronousQueue<Runnable>(), runnable -> {
                Thread thread = new Thread(runnable, "xpath2-regex");
                thread.setDaemon(true);
                return thread;
            });

    private LimitChecks() {
    }

    // ---- Scopes ----

    /** Starts the limits for the current thread, within those of the scope that is already there. */
    public static Frame enter(long timeoutMillis, long maxMemoryBytes, AtomicInteger liveMatches) {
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
        Frame frame = new Frame(timeoutMillis, budget, deadline, liveMatches, previous);
        ACTIVE.set(frame);
        return frame;
    }

    /** Whether the current thread is within a scope. */
    public static boolean isActive() {
        return ACTIVE.get() != null;
    }

    /** The state of a scope. */
    public static final class Frame {
        private final long timeoutMillis;
        private final long maxBytes;
        private final long deadlineNanos;
        private final AtomicInteger liveMatches;
        private final Frame previous;
        private final Thread owner = Thread.currentThread();
        private volatile LimitExceededException failure;
        private volatile boolean closed;
        private int ticks;
        private long chargedBytes;

        Frame(long timeoutMillis, long maxBytes, long deadlineNanos, AtomicInteger liveMatches, Frame previous) {
            this.timeoutMillis = timeoutMillis;
            this.maxBytes = maxBytes;
            this.deadlineNanos = deadlineNanos;
            this.liveMatches = liveMatches;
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

    // ---- Time ----

    /** A point that evaluation passes regularly. */
    public static void checkTime() {
        Frame f = ACTIVE.get();
        if (f != null) {
            f.tick(CLOCK_MASK);
        }
    }

    // ---- Memory ----

    /** The memory charged so far, to give back what a part of the evaluation only used for a while. */
    public static long mark() {
        Frame f = ACTIVE.get();
        return f == null ? 0 : f.chargedBytes;
    }

    /**
     * Gives back what was charged since {@code mark}, except for the slots of {@code keptItems} items
     * that stay in a result. For an intermediate value that is dropped, so that a query that goes through
     * many of them is not charged for the sum of them.
     */
    public static void release(long mark, long keptItems) {
        Frame f = ACTIVE.get();
        if (f != null) {
            f.chargedBytes = Math.min(f.chargedBytes, add(mark, mul(keptItems, ITEM_BYTES)));
        }
    }

    /** Called when {@code count} items are added to sequences. */
    public static void chargeItems(long count) {
        Frame f = ACTIVE.get();
        if (f != null) {
            f.charge(mul(count, ITEM_BYTES));
        }
    }

    /** Called when a string of {@code chars} characters is created. */
    public static void chargeString(long chars) {
        Frame f = ACTIVE.get();
        if (f != null) {
            f.charge(add(STRING_BYTES, mul(chars, 2)));
        }
    }

    /** Called when a number is created, with the number. */
    public static BigDecimal chargeNumber(BigDecimal value) {
        Frame f = ACTIVE.get();
        if (f != null) {
            int bits = value.unscaledValue().bitLength();
            if (bits > MAX_NUMBER_BITS || Math.abs((long) value.scale()) > MAX_NUMBER_BITS) {
                throw f.fail(String.format("A number holds more than %s bits", MAX_NUMBER_BITS));
            }
            f.charge(NUMBER_BYTES + bits / 8);
        }
        return value;
    }

    /** Called with the text of a number before it is parsed, as parsing it takes long when it is long. */
    public static String checkNumberText(String text) {
        checkDigits(text.length());
        return text;
    }

    /** Called with the digits that a number is going to have, before it is made. */
    public static void checkDigits(long digits) {
        Frame f = ACTIVE.get();
        if (f != null && Math.abs(digits) > MAX_NUMBER_DIGITS) {
            throw f.fail(String.format("A number holds more than %s digits", MAX_NUMBER_DIGITS));
        }
    }

    /**
     * Called before a string that is built piece by piece grows to {@code chars} characters. Nothing is
     * charged, as the string is when it is created.
     */
    public static void checkStringLength(long chars) {
        Frame f = ACTIVE.get();
        if (f != null) {
            f.checkRoom(add(STRING_BYTES, mul(chars, 2)));
        }
    }

    /** Called before a range of {@code items} integers, which is created when it is read. */
    public static void checkRangeLength(long items) {
        Frame f = ACTIVE.get();
        if (f != null) {
            f.checkRoom(mul(items, ITEM_BYTES + NUMBER_BYTES));
        }
    }

    // ---- Regular expressions ----

    /** Work that may take long. */
    public interface Work<T, E extends Exception> {
        T run() throws E;
    }

    /**
     * Wraps the text a regular expression is matched against, so that the match is interrupted when
     * the time is up. A backtracking match reads the text over and over, and does nothing else.
     */
    public static CharSequence guard(CharSequence text) {
        Frame f = ACTIVE.get();
        return f == null ? text : new GuardedCharSequence(text, f);
    }

    /**
     * Runs a regular expression match. Where the regex engine reads the text through the
     * {@link CharSequence} (the JDK), the guard of {@link #guard} interrupts it. Where it copies the
     * text and matches natively (Android), nothing can interrupt it, so the match runs on a worker
     * thread, which is left behind when the time is up. A set of limits allows four matches at once,
     * running or left behind, and refuses further ones until some end. So a hostile expression costs
     * a few busy threads at most, and regular expressions are unavailable until those end.
     */
    public static <T, E extends Exception> T interruptibly(final Work<T, E> work) throws E {
        final Frame f = ACTIVE.get();
        if (f == null || (!regexWorkerForced && honorsCharSequence())) {
            return work.run();
        }
        f.tick(0);
        final AtomicInteger live = f.liveMatches;
        if (!reserve(live)) {
            throw f.fail("Regular expressions are unavailable, as earlier matches take too long");
        }
        final AtomicBoolean abandoned = new AtomicBoolean();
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
            // The slot is given back by the worker even if it never starts the work
            REGEX_WORKERS.execute(() -> {
                try {
                    if (!abandoned.get()) {
                        task.run();
                    }
                } finally {
                    live.decrementAndGet();
                }
            });
        } catch (RuntimeException | Error e) {
            live.decrementAndGet();
            throw e;
        }
        try {
            return task.get(Math.max(f.deadlineNanos - System.nanoTime(), 1), TimeUnit.NANOSECONDS);
        } catch (TimeoutException e) {
            abandoned.set(true);
            if (task.isDone()) {
                return getDone(task, f);
            }
            task.cancel(true);
            throw f.failTime();
        } catch (InterruptedException e) {
            abandoned.set(true);
            task.cancel(true);
            Thread.currentThread().interrupt();
            throw f.fail("The evaluation was interrupted");
        } catch (ExecutionException e) {
            return rethrow(e.getCause());
        }
    }

    /** Makes the matching run on a worker thread whatever the platform, for tests. */
    public static void forceRegexWorker(boolean force) {
        regexWorkerForced = force;
    }

    private static boolean reserve(AtomicInteger live) {
        for (;;) {
            int current = live.get();
            if (current >= MAX_LIVE_MATCHES) {
                return false;
            }
            if (live.compareAndSet(current, current + 1)) {
                return true;
            }
        }
    }

    private static <T, E extends Exception> T getDone(FutureTask<T> task, Frame f) throws E {
        try {
            return task.get();
        } catch (ExecutionException e) {
            return rethrow(e.getCause());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw f.fail("The evaluation was interrupted");
        }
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

    // ---- Arithmetic that stops at the maximum instead of overflowing, for non-negative values ----

    private static long add(long a, long b) {
        long sum = a + b;
        return sum < 0 ? Long.MAX_VALUE : sum;
    }

    private static long mul(long a, long b) {
        return a > Long.MAX_VALUE / b ? Long.MAX_VALUE : a * b;
    }
}
