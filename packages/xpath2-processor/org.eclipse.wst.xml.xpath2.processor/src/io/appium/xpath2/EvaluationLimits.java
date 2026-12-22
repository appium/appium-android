package io.appium.xpath2;

import java.math.BigDecimal;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Future;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;

/**
 * Bounds the time and memory that evaluating an expression may take, so that an expression from an
 * untrusted client cannot exhaust the process it is evaluated in.
 *
 * <p>The limits apply to the thread that enters the scope, for everything between {@link #enter()}
 * and {@link Scope#close()}, so the lazily evaluated result has to be read inside it as well:
 * <pre>{@code
 * try (EvaluationLimits.Scope ignored = EvaluationLimits.of(10_000, 100_000, 1_000_000).enter()) {
 *     ResultSequence rs = expression.evaluate(context, items);
 *     // read rs here
 * } catch (EvaluationLimits.LimitExceededException e) {
 *     // report an invalid selector
 * }
 * }</pre>
 *
 * <p>Without a scope nothing is limited. Once a limit is hit the scope stays failed: every further
 * check throws again, in case a caller of the processor swallows the exception.
 * Expression code never runs more than a few thousand steps between two checks, except inside the
 * JDK itself (sorting, big number arithmetic), which is bounded by the size limits.
 */
public final class EvaluationLimits {
    private static final ThreadLocal<State> ACTIVE = new ThreadLocal<>();
    // The clock is read on every 16th check, and on every 1024th character access of a regex
    private static final int CLOCK_MASK = 15;
    private static final int CHAR_CLOCK_MASK = 1023;

    private final long timeoutMillis;
    private final int maxSequenceLength;
    private final int maxStringLength;

    private EvaluationLimits(long timeoutMillis, int maxSequenceLength, int maxStringLength) {
        if (timeoutMillis <= 0 || maxSequenceLength <= 0 || maxStringLength <= 0) {
            throw new IllegalArgumentException("All the limits must be positive");
        }
        this.timeoutMillis = timeoutMillis;
        this.maxSequenceLength = maxSequenceLength;
        this.maxStringLength = maxStringLength;
    }

    /**
     * @param timeoutMillis     wall clock time the evaluation may take
     * @param maxSequenceLength most items one sequence may hold. An item takes about 150 bytes
     * @param maxStringLength   most characters one string may hold. Numbers are bounded to as many
     *                          digits, as their string value would be
     */
    public static EvaluationLimits of(long timeoutMillis, int maxSequenceLength, int maxStringLength) {
        return new EvaluationLimits(timeoutMillis, maxSequenceLength, maxStringLength);
    }

    /** Starts the evaluation clock for the current thread. Scopes may be nested. */
    public Scope enter() {
        State previous = ACTIVE.get();
        State state = new State(this, System.nanoTime() + timeoutMillis * 1_000_000L, previous);
        ACTIVE.set(state);
        return new Scope(state);
    }

    public static boolean isActive() {
        return ACTIVE.get() != null;
    }

    /** Thrown when an evaluation goes over a limit. */
    public static final class LimitExceededException extends RuntimeException {
        private static final long serialVersionUID = 1L;

        LimitExceededException(String message) {
            super(message);
        }
    }

    public static final class Scope implements AutoCloseable {
        private final State state;

        private Scope(State state) {
            this.state = state;
        }

        /** Whether a limit has been hit within this scope. */
        public boolean isExceeded() {
            return state.failure != null;
        }

        @Override
        public void close() {
            if (state.previous == null) {
                ACTIVE.remove();
            } else {
                ACTIVE.set(state.previous);
            }
        }
    }

    private static final class State {
        final EvaluationLimits limits;
        final long deadlineNanos;
        final State previous;
        volatile LimitExceededException failure;
        int ticks;

        State(EvaluationLimits limits, long deadlineNanos, State previous) {
            this.limits = limits;
            this.deadlineNanos = deadlineNanos;
            this.previous = previous;
        }

        LimitExceededException fail(String message) {
            if (failure == null) {
                failure = new LimitExceededException(message);
            }
            return failure;
        }

        void tick(int mask) {
            if (failure != null) {
                throw failure;
            }
            if ((++ticks & mask) == 0 && System.nanoTime() - deadlineNanos > 0) {
                throw fail(String.format("The evaluation took longer than %sms", limits.timeoutMillis));
            }
        }
    }

    // ---- Checks, called by the processor ----

    /** A point that evaluation passes regularly. */
    public static void checkTime() {
        State s = ACTIVE.get();
        if (s != null) {
            s.tick(CLOCK_MASK);
        }
    }

    /** Called before a sequence grows to {@code length} items. */
    public static void checkSequenceLength(int length) {
        State s = ACTIVE.get();
        if (s != null) {
            s.tick(CLOCK_MASK);
            if (length > s.limits.maxSequenceLength) {
                throw s.fail(String.format("A sequence holds more than %s items", s.limits.maxSequenceLength));
            }
        }
    }

    /** Called with the length of a string that is about to be created. */
    public static void checkStringLength(long length) {
        State s = ACTIVE.get();
        if (s != null) {
            s.tick(CLOCK_MASK);
            if (length > s.limits.maxStringLength) {
                throw s.fail(String.format("A string holds more than %s characters", s.limits.maxStringLength));
            }
        }
    }

    public static BigDecimal checkNumber(BigDecimal value) {
        State s = ACTIVE.get();
        if (s != null) {
            s.tick(CLOCK_MASK);
            // A decimal digit takes up to 3.33 bits
            if (value.unscaledValue().bitLength() > 4L * s.limits.maxStringLength
                    || Math.abs((long) value.scale()) > s.limits.maxStringLength) {
                throw s.fail(String.format("A number holds more than %s digits", s.limits.maxStringLength));
            }
        }
        return value;
    }

    /**
     * Wraps the text a regular expression is matched against, so that the match is interrupted when
     * the time is up. A backtracking match reads the text over and over, and does nothing else.
     */
    public static CharSequence guard(CharSequence text) {
        State s = ACTIVE.get();
        return s == null ? text : new GuardedCharSequence(text, s);
    }

    private static final class GuardedCharSequence implements CharSequence {
        private final CharSequence text;
        private final State state;

        GuardedCharSequence(CharSequence text, State state) {
            this.text = text;
            this.state = state;
        }

        @Override
        public int length() {
            return text.length();
        }

        @Override
        public char charAt(int index) {
            state.tick(CHAR_CLOCK_MASK);
            return text.charAt(index);
        }

        @Override
        public CharSequence subSequence(int start, int end) {
            return new GuardedCharSequence(text.subSequence(start, end), state);
        }

        @Override
        public String toString() {
            return text.toString();
        }
    }

    // ---- Regular expressions ----

    /** Work that may take long. */
    public interface Work<T, E extends Exception> {
        T run() throws E;
    }

    private static final int MAX_ABANDONED_MATCHES = 2;
    private static final AtomicInteger ABANDONED_MATCHES = new AtomicInteger();
    private static volatile Boolean regexHonorsCharSequence;
    private static volatile boolean regexWorkerForced;
    private static final ThreadPoolExecutor REGEX_WORKERS = new ThreadPoolExecutor(
            0, Integer.MAX_VALUE, 10, TimeUnit.SECONDS, new SynchronousQueue<Runnable>(), runnable -> {
                Thread thread = new Thread(runnable, "xpath2-regex");
                thread.setDaemon(true);
                return thread;
            });

    /** Makes the matching run on a worker thread whatever the platform, for tests. */
    static void forceRegexWorker(boolean force) {
        regexWorkerForced = force;
    }

    /**
     * Runs a regular expression match. Where the regex engine reads the text through the
     * {@link CharSequence} (the JDK), the guard of {@link #guard} interrupts it. Where it copies the
     * text and matches natively (Android), nothing can interrupt it, so the match runs on a worker
     * thread, which is left behind when the time is up. At most two such matches may be left
     * running, further ones are refused until those end, so a hostile expression costs at most a
     * couple of busy threads instead of the whole process.
     */
    public static <T, E extends Exception> T interruptibly(final Work<T, E> work) throws E {
        final State s = ACTIVE.get();
        if (s == null || (!regexWorkerForced && honorsCharSequence())) {
            return work.run();
        }
        s.tick(0);
        if (ABANDONED_MATCHES.get() >= MAX_ABANDONED_MATCHES) {
            throw s.fail("Regular expressions are unavailable, as earlier matches take too long");
        }
        final AtomicInteger status = new AtomicInteger(); // 0: running, 1: done, 2: left behind
        Future<T> future = REGEX_WORKERS.submit(() -> {
            ACTIVE.set(s);
            try {
                return work.run();
            } finally {
                ACTIVE.remove();
                if (!status.compareAndSet(0, 1)) {
                    ABANDONED_MATCHES.decrementAndGet();
                }
            }
        });
        try {
            long remaining = s.deadlineNanos - System.nanoTime();
            return future.get(Math.max(remaining, 1), TimeUnit.NANOSECONDS);
        } catch (TimeoutException e) {
            if (status.compareAndSet(0, 2)) {
                ABANDONED_MATCHES.incrementAndGet();
                future.cancel(true);
                throw s.fail(String.format("The evaluation took longer than %sms", s.limits.timeoutMillis));
            }
            return getDone(future, s);
        } catch (InterruptedException e) {
            future.cancel(true);
            Thread.currentThread().interrupt();
            throw s.fail("The evaluation was interrupted");
        } catch (ExecutionException e) {
            return rethrow(e.getCause());
        }
    }

    private static <T, E extends Exception> T getDone(Future<T> future, State s) throws E {
        try {
            return future.get();
        } catch (ExecutionException e) {
            return rethrow(e.getCause());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw s.fail("The evaluation was interrupted");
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
}
