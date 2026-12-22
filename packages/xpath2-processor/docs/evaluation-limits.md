# Limiting the time and memory of an expression

An expression from an untrusted client can take any amount of time and memory: nested `for` clauses (`for $a in 1 to 10, $b in 1 to 10, ...`), nested predicates, string and number doubling, a regular expression such as `(.*a){25}b`. Nothing is limited by default. To bound an evaluation, enter an `io.appium.xpath2.EvaluationLimits` scope on the evaluating thread, and read the lazy result inside it:

```java
EvaluationLimits limits = EvaluationLimits.builder()
        .timeoutMillis(10_000)
        .maxSequenceLength(100_000)
        .maxStringBytes(2_000_000)
        .build();
try (EvaluationLimits.Scope ignored = limits.enter()) {
    ResultSequence rs = expression.evaluate(dynamicContext, contextItems);
    // read rs here
} catch (EvaluationLimits.LimitExceededException e) {
    // report an invalid selector
}
```

## Options

Every option is positive. `EvaluationLimits.defaults()` is the builder with none of them set.

| Option | Default | Bounds |
|--|--|--|
| `timeoutMillis` | 10,000 | Wall clock time of the evaluation |
| `maxSequenceLength` | 100,000 | Items of one sequence. An item takes about 150 bytes, so pick it for the heap of the process |
| `maxStringBytes` | 2,000,000 | Bytes of one string, counted as two per character (the worst case of its UTF-16 text) |
| `maxNumberDigits` | 100,000 | Digits of an `xs:integer` or `xs:decimal` |
| `maxAbandonedMatches` | 2 | Regular expression matches left running, see below |

## What is checked

- **Time** is checked at the evaluator loops (variable bindings, steps, predicates, function calls), at every sequence, string and number that is created, and in the loops of `fn:distinct-values`, `fn:index-of` and `fn:deep-equal`.
- **Memory** is bounded by the size limits above. `fn:concat`, `fn:string-join` and `fn:replace` check as they build, so a huge transient string is never allocated.
- **Regular expressions.** The JDK engine is interrupted through the `CharSequence` it reads. The Android engine copies the text and matches natively, so a match cannot be stopped there. With a scope active it runs on a worker thread that is left behind when the time is up. At most `maxAbandonedMatches` such matches may be left running, further regular expressions are refused until they end. An expression costs a couple of busy threads at worst, and a regex call takes about 70 µs more.
- Once a limit is hit, the scope stays failed: every further check throws again, in case a caller swallows the exception.
- **Not covered:** `StackOverflowError` of a deeply nested expression. It is an `Error` that the caller has to handle.

Covered by `EvaluationLimitsTest` in the shaded tests. See [Vendored sources](./vendoring.md) for the places of the processor that call the checks.
