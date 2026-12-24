package io.appium.xpath2.internal;

import io.appium.xpath2.EvaluationLimits;
import io.appium.xpath2.EvaluationLimits.LimitExceededException;
import java.math.BigDecimal;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.Semaphore;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Supplier;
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
    // The longest text of a number that is parsed: parsing is quadratic and cannot be interrupted
    private static final long MAX_PARSE_DIGITS = 20_000;
    // The most comparisons of a text search, and the longest text that is normalized
    private static final long MAX_SEARCH_WORK = 1_000_000_000L;
    private static final long MAX_NORMALIZE_CHARS = 50_000;
    private static final int MAX_REGEX_CHARS = 10_000;
    // The longest text of a date, time or duration that is parsed: a valid one is much shorter
    private static final int MAX_TEMPORAL_CHARS = 1_000;
    // The longest wait of a match for a slot of the process
    private static final long MAX_SLOT_WAIT_NANOS = 2_000_000_000L;
    // Regex matches that run or are left behind in the whole process, and those left behind alone: a
    // match waits for a free slot, and is refused when that many are left behind
    private static final int MAX_LIVE_MATCHES = 8;
    private static final int MAX_ABANDONED_MATCHES = 4;
    // Longest timeout that does not overflow the clock arithmetic: about 146 years
    private static final long MAX_TIMEOUT_NANOS = Long.MAX_VALUE / 2;

    private static final String UNAVAILABLE = "Regular expressions are unavailable, as earlier matches take too long";

    private static final ThreadLocal<Frame> ACTIVE = new ThreadLocal<>();
    // Scopes that are open anywhere, so that the evaluation outside of them skips the ThreadLocal
    private static final AtomicInteger OPEN_SCOPES = new AtomicInteger();
    private static final Semaphore LIVE_SLOTS = new Semaphore(MAX_LIVE_MATCHES);
    private static final AtomicInteger ABANDONED_MATCHES = new AtomicInteger();
    private static volatile Boolean regexHonorsCharSequence;
    private static volatile boolean regexWorkerForced;
    private static final ThreadPoolExecutor REGEX_WORKERS = new ThreadPoolExecutor(
            0, 2 * MAX_LIVE_MATCHES, 10, TimeUnit.SECONDS, new SynchronousQueue<Runnable>(), runnable -> {
                Thread thread = new Thread(runnable, "xpath2-regex");
                thread.setDaemon(true);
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
        long configured = maxMemoryBytes;
        if (previous != null) {
            if (previous.deadlineNanos - deadline < 0) {
                deadline = previous.deadlineNanos;
                timeoutMillis = previous.timeoutMillis;
            }
            long left = Math.max(0, previous.maxBytes - previous.chargedBytes);
            if (left < budget) {
                // What the outer scope has left is the limit that is hit
                budget = left;
                configured = previous.configuredBytes;
            }
        }
        Frame frame = new Frame(timeoutMillis, budget, configured, deadline, previous);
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
     * Leading zeros and signs are not counted. Text that is not a number is left to fail when it is
     * parsed, as it does at its first character that is not part of a number.
     */
    public static String checkNumberText(String text) {
        Frame f = current();
        if (f != null && text.length() > MAX_PARSE_DIGITS) {
            int start = 0;
            while (start < text.length() && (text.charAt(start) == '0' || text.charAt(start) == '+'
                    || text.charAt(start) == '-' || Character.isWhitespace(text.charAt(start)))) {
                start++;
            }
            // The run that a number can be: digits, a point, an exponent with its sign
            int end = start;
            boolean point = false;
            boolean exponent = false;
            while (end < text.length() && end - start <= MAX_PARSE_DIGITS) {
                char c = text.charAt(end);
                if (c == '.' && !point && !exponent) {
                    point = true;
                } else if ((c == 'e' || c == 'E') && !exponent) {
                    exponent = true;
                } else if ((c == '+' || c == '-') && exponent && (text.charAt(end - 1) | 0x20) == 'e') {
                    // the sign of the exponent
                } else if (!Character.isDigit(c)) {
                    break;
                }
                end++;
            }
            if (end - start > MAX_PARSE_DIGITS) {
                throw f.fail(String.format("A number is parsed from more than %s digits", MAX_PARSE_DIGITS));
            }
        }
        return text;
    }

    /** Called before a date, time or duration is parsed, which takes quadratic time: it is not valid if long. */
    public static boolean tooLongToParse(String text) {
        return current() != null && text.length() > MAX_TEMPORAL_CHARS;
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
        if (current() == null) {
            return precision;
        }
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
            if (items > Integer.MAX_VALUE) {
                throw f.fail("A range has more than 2147483647 items");
            }
            f.checkRoom(mul(items, ITEM_BYTES + NUMBER_BYTES));
        }
    }

    /** Called before a text search, which compares the searched text at each place of the text. */
    public static void checkSearch(long textChars, long searchedChars) {
        Frame f = current();
        if (f != null) {
            f.tick(0);
            long work = searchedChars > textChars ? 0 : mul(textChars - searchedChars + 1, searchedChars);
            if (work > MAX_SEARCH_WORK) {
                throw f.fail(String.format("Searching %s characters for %s takes too long", textChars, searchedChars));
            }
        }
    }

    /** Called before a regular expression is compiled, which takes time and memory in its length. */
    public static void checkRegexLength(String pattern) {
        Frame f = current();
        if (f != null) {
            f.tick(0);
            if (pattern.length() > MAX_REGEX_CHARS) {
                throw f.fail(String.format("A regular expression is longer than %s characters", MAX_REGEX_CHARS));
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
     * thread with a scope of its own, which is left behind when the time is up. The process runs 8
     * matches at once, and refuses them while 4 are left behind (a few more if they are left behind at
     * once): a hostile expression costs a few busy threads at most, for as long as they run, which for
     * a catastrophic expression is until the process restarts.
     */
    public static <T, E extends Exception> T interruptibly(final Work<T, E> work) throws E {
        final Frame f = current();
        if (f == null || (!regexWorkerForced && honorsCharSequence())) {
            return work.run();
        }
        f.tick(0);
        if (ABANDONED_MATCHES.get() >= MAX_ABANDONED_MATCHES) {
            throw f.fail(UNAVAILABLE);
        }
        reserveSlot(f);
        if (ABANDONED_MATCHES.get() >= MAX_ABANDONED_MATCHES) {
            // Matches were left behind while this one waited
            LIVE_SLOTS.release();
            throw f.fail(UNAVAILABLE);
        }
        final Match<T> match = new Match<>(work, new Frame(f.timeoutMillis,
                Math.max(0, f.maxBytes - f.chargedBytes), f.configuredBytes, f.deadlineNanos, null));
        try {
            // The worker gives the slot back even if the work never started
            REGEX_WORKERS.execute(match::runOnWorker);
        } catch (RuntimeException | Error e) {
            LIVE_SLOTS.release();
            throw f.fail(UNAVAILABLE);
        }
        try {
            T result = match.task.get(Math.max(f.deadlineNanos - System.nanoTime(), 1), TimeUnit.NANOSECONDS);
            merge(f, match.frame);
            return result;
        } catch (TimeoutException e) {
            return leaveBehind(match, f, f::failTime);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return leaveBehind(match, f, () -> f.fail("The evaluation was interrupted"));
        } catch (ExecutionException e) {
            merge(f, match.frame);
            return rethrow(e.getCause());
        }
    }

    /** Makes the matching run on a worker thread whatever the platform, for tests. */
    public static void forceRegexWorker(boolean force) {
        regexWorkerForced = force;
    }

    /** Whether no match runs or is left behind in the process, for tests. */
    public static boolean regexWorkersIdle() {
        return ABANDONED_MATCHES.get() == 0 && LIVE_SLOTS.availablePermits() == MAX_LIVE_MATCHES;
    }

    private static void reserveSlot(Frame f) {
        try {
            long remaining = Math.max(f.deadlineNanos - System.nanoTime(), 1);
            if (!LIVE_SLOTS.tryAcquire(Math.min(remaining, MAX_SLOT_WAIT_NANOS), TimeUnit.NANOSECONDS)) {
                throw remaining <= MAX_SLOT_WAIT_NANOS ? f.failTime()
                        : f.fail("Regular expressions are busy, with too many matches at once");
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw f.fail("The evaluation was interrupted");
        }
    }

    // What the worker did counts for the scope of the match, when the match is waited for
    private static void merge(Frame f, Frame worker) {
        f.chargedBytes = add(f.chargedBytes, worker.chargedBytes);
        if (worker.failure != null && f.failure == null) {
            f.failure = worker.failure;
        }
    }

    // Gives up waiting for the match, unless it has just ended
    private static <T, E extends Exception> T leaveBehind(Match<T> match, Frame f,
            Supplier<LimitExceededException> reason) throws E {
        if (match.state.compareAndSet(0, 2)) {
            ABANDONED_MATCHES.incrementAndGet();
            match.lowerPriority();
        }
        if (match.task.isDone() && !match.task.isCancelled()) {
            try {
                T result = match.task.get();
                merge(f, match.frame);
                return result;
            } catch (ExecutionException e) {
                merge(f, match.frame);
                return rethrow(e.getCause());
            } catch (InterruptedException e) {
                // fall through to the reason
            }
        }
        LimitExceededException failure = reason.get();
        // The worker that is left behind stops at its next check
        if (match.frame.failure == null) {
            match.frame.failure = failure;
        }
        match.task.cancel(true);
        throw failure;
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
        // The limit as it was set, for the message
        private final long configuredBytes;
        private final long deadlineNanos;
        private final Frame previous;
        private final Thread owner = Thread.currentThread();
        private volatile LimitExceededException failure;
        private volatile boolean closed;
        private int ticks;
        private long chargedBytes;
        private boolean skipNextNumber;

        Frame(long timeoutMillis, long maxBytes, long configuredBytes, long deadlineNanos, Frame previous) {
            this.timeoutMillis = timeoutMillis;
            this.maxBytes = maxBytes;
            this.configuredBytes = configuredBytes;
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
                // To the nearest scope that is still open, if some between are closed already
                Frame target = previous;
                while (target.closed && target.previous != null) {
                    target = target.previous;
                }
                target.chargedBytes = add(target.chargedBytes, chargedBytes);
                if (failure != null && target.failure == null) {
                    target.failure = failure;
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
            return fail(String.format("The evaluation needs more than %s bytes of memory", configuredBytes));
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

    // A match on a worker thread, with the scope the worker runs it in
    private static final class Match<T> {
        // 0: running, 1: done, 2: left behind
        final AtomicInteger state = new AtomicInteger();
        // The thread while it runs the match, guarded by the match
        private Thread runner;
        final Frame frame;
        final FutureTask<T> task;

        <E extends Exception> Match(final Work<T, E> work, Frame frame) {
            this.frame = frame;
            this.task = new FutureTask<>(new Callable<T>() {
                @Override
                public T call() throws Exception {
                    // The worker is a scope that is open, for the checks to see it
                    OPEN_SCOPES.incrementAndGet();
                    ACTIVE.set(Match.this.frame);
                    try {
                        return work.run();
                    } finally {
                        ACTIVE.remove();
                        OPEN_SCOPES.decrementAndGet();
                    }
                }
            });
        }

        // To the owner, when it leaves the match behind: only while the thread still runs this match
        synchronized void lowerPriority() {
            if (runner != null) {
                runner.setPriority(Thread.MIN_PRIORITY);
            }
        }

        private synchronized void start(Thread self) {
            // The thread is reused, and runs at normal priority unless the match is left behind
            if (self.getPriority() != Thread.NORM_PRIORITY) {
                self.setPriority(Thread.NORM_PRIORITY);
            }
            runner = self;
            if (state.get() == 2) {
                self.setPriority(Thread.MIN_PRIORITY);
            }
        }

        private synchronized void stop() {
            runner = null;
        }

        void runOnWorker() {
            start(Thread.currentThread());
            try {
                if (state.get() != 2) {
                    task.run();
                }
            } finally {
                stop();
                if (!state.compareAndSet(0, 1)) {
                    ABANDONED_MATCHES.decrementAndGet();
                }
                LIVE_SLOTS.release();
            }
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
        if (a == 0 || b == 0) {
            return 0;
        }
        return a > Long.MAX_VALUE / b ? Long.MAX_VALUE : a * b;
    }
}
