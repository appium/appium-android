package io.appium.xpath2;

import io.appium.xpath2.internal.LimitChecks;

/**
 * Bounds the time and memory that evaluating an expression may take, so that an expression from an
 * untrusted client cannot exhaust the process it is evaluated in.
 *
 * <p>The limits apply to the thread that enters the scope, for everything between {@link #enter()}
 * and {@link Scope#close()}, so the lazily evaluated result has to be read inside it as well:
 * <pre>{@code
 * EvaluationLimits limits = EvaluationLimits.builder().timeoutMillis(10_000).build();
 * try (EvaluationLimits.Scope ignored = limits.enter()) {
 *     ResultSequence rs = expression.evaluate(context, items);
 *     // read rs here
 * } catch (EvaluationLimits.LimitExceededException e) {
 *     // report an invalid selector
 * }
 * }</pre>
 *
 * <p>Memory is a budget of estimated bytes that everything created by the evaluation is charged
 * against: sequence items, strings and numbers. It is not the size of what is alive, since the
 * processor cannot tell when a value is released, so it is an upper bound of it.
 *
 * <p>Without a scope nothing is limited. Once a limit is hit the scope stays failed: every further
 * check throws again, in case a caller of the processor swallows the exception.
 * Expression code never runs more than a few thousand steps between two checks, except inside the
 * JDK itself (sorting, big number arithmetic), which is bounded by the size of a number.
 *
 * <p>Instances are immutable and thread safe, so keep one in a constant. Where a regular expression
 * cannot be stopped (on Android), the process refuses regular expressions for every user of it
 * while four matches are left behind (a few more if they are left behind at once), which for a
 * catastrophic expression that never ends is until the process restarts.
 */
public final class EvaluationLimits {
    private final long timeoutMillis;
    private final long maxMemoryBytes;

    private EvaluationLimits(Builder builder) {
        this.timeoutMillis = builder.timeoutMillis;
        this.maxMemoryBytes = builder.maxMemoryBytes;
    }

    /** Limits with the default of every option. */
    public static EvaluationLimits defaults() {
        return builder().build();
    }

    /** A builder with the default of every option. */
    public static Builder builder() {
        return new Builder();
    }

    /**
     * Starts the limits for the current thread. Inside another scope the limits are the stricter of
     * both: the earlier deadline, and the memory that the outer scope has left.
     */
    public Scope enter() {
        return new Scope(LimitChecks.enter(timeoutMillis, maxMemoryBytes));
    }

    /** Whether the current thread is evaluating within a scope. */
    public static boolean isActive() {
        return LimitChecks.isActive();
    }

    /** Options of {@link EvaluationLimits}. Every one is positive, and has a default. */
    public static final class Builder {
        private long timeoutMillis = 10_000;
        private long maxMemoryBytes = 64L * 1024 * 1024;

        private Builder() {
        }

        /** Wall clock time the evaluation may take. Defaults to 10 seconds. */
        public Builder timeoutMillis(long value) {
            timeoutMillis = positive("timeoutMillis", value);
            return this;
        }

        /**
         * Memory the evaluation may use, in estimated bytes of everything it creates. An
         * {@code xs:integer} costs about 750 bytes, a string of 100 characters about 250, and a slot of
         * a sequence 64. Defaults to 64 MB, which suits an Android app with a heap of 192 MB.
         */
        public Builder maxMemoryBytes(long value) {
            maxMemoryBytes = positive("maxMemoryBytes", value);
            return this;
        }

        /** The limits with the options set so far. */
        public EvaluationLimits build() {
            return new EvaluationLimits(this);
        }

        private static long positive(String name, long value) {
            if (value <= 0) {
                throw new IllegalArgumentException(name + " must be positive, but it is " + value);
            }
            return value;
        }
    }

    /**
     * Thrown when an evaluation goes over a limit, or when its thread is interrupted while it waits
     * for a regular expression. The thread keeps its interrupt flag.
     */
    public static final class LimitExceededException extends RuntimeException {
        private static final long serialVersionUID = 1L;

        /** For the processor. */
        public LimitExceededException(String message) {
            super(message);
        }
    }

    /** The limits of one evaluation. Close it on the thread that entered it, when the evaluation is over. */
    public static final class Scope implements AutoCloseable {
        private final LimitChecks.Frame frame;

        private Scope(LimitChecks.Frame frame) {
            this.frame = frame;
        }

        /** Whether a limit has been hit within this scope. */
        public boolean isExceeded() {
            return frame.isExceeded();
        }

        /** Ends the scope. Closing it again does nothing. */
        @Override
        public void close() {
            frame.close();
        }
    }
}
