# Limiting the time and memory of an expression

An expression from an untrusted client can take any amount of time and memory: nested `for` clauses (`for $a in 1 to 10, $b in 1 to 10, ...`), nested predicates, string and number doubling, a regular expression such as `(.*a){25}b`. Nothing is limited by default. To bound an evaluation, enter an `io.appium.xpath2.EvaluationLimits` scope on the evaluating thread, and read the lazy result inside it:

```java
EvaluationLimits limits = EvaluationLimits.builder()
        .timeoutMillis(10_000)
        .maxMemoryBytes(64L * 1024 * 1024)
        .build();
try (EvaluationLimits.Scope ignored = limits.enter()) {
    ResultSequence rs = expression.evaluate(dynamicContext, contextItems);
    // read rs here
} catch (EvaluationLimits.LimitExceededException e) {
    // report an invalid selector
}
```

## Options

Both options are positive. `EvaluationLimits.defaults()` is the builder with none of them set.

| Option | Default | Bounds |
|--|--|--|
| `timeoutMillis` | 10,000 | Wall clock time of the evaluation |
| `maxMemoryBytes` | 64 MB | Estimated bytes of everything the evaluation creates, see below |

## Memory

The memory is a budget, not a measure of the heap. The processor cannot tell when a value is released, so everything the evaluation creates is charged against the budget as it is created, which makes it an upper bound of the memory that is alive. The estimates are measured on a JVM:

| Created | Charged |
|--|--|
| A slot of a sequence, with the wrapper of its item | 64 bytes |
| A string | 48 bytes, and 2 per character (the worst case of its UTF-16 text) |
| An `xs:integer`, `xs:decimal` | 700 bytes, and 1 per 8 bits of the number. An `xs:integer` takes about 750 bytes |

A value is given back where the processor knows it is dropped: the value of a predicate once it is tested, and the nodes an axis step went through once its predicates are applied. A query like `//node[@text = (...)]` is therefore charged for the nodes it returns, and not for the sum of the temporary values of all the nodes it goes through.

The strings that a comparison makes (`fn:distinct-values`, `fn:index-of`) are dropped at once, and are not charged.

A number is bounded to 1,000,000 bits (about 301,000 digits) whatever the budget is, as the time to parse, multiply or divide it grows with its length and cannot be interrupted. The text of a number is checked before it is parsed (`xs:integer($s)`, `xs:decimal($s)`, `castable as`), and so is the precision of `fn:round-half-to-even`.

Pick the budget for the heap of the process, the default suits an Android app with 192 MB. `maxMemoryBytes` is not a total of what the process may use: the evaluated document, and the result that the caller keeps, come on top.

## What is checked

- **Time** is checked at the evaluator loops (variable bindings, steps, predicates, function calls), at every sequence, string and number that is created, and in the loops of `fn:distinct-values`, `fn:index-of`, `fn:deep-equal`, `intersect` and `except`.
- **Memory** is charged where sequences, strings and numbers are created. `fn:concat` and `fn:string-join` check as they build, and `fn:replace` checks the length that a replacement expands to (the groups it refers to) before it appends it, so a huge transient string is never allocated, and a range (`1 to 2000000000`) is checked before it is read.
- **Regular expressions.** The JDK engine is interrupted through the `CharSequence` it reads. The Android engine copies the text and matches natively, so a match cannot be stopped there. With a scope active it runs on a worker thread that is left behind when the time is up. One `EvaluationLimits` allows four matches at once, running or left behind, and refuses regular expressions beyond that until some end, so an expression costs a few busy threads at worst. A client that leaves four matches behind turns regular expressions off for every user of that instance until they end, so use one instance per consumer that you want to isolate. A regex call takes about 70 µs more (the hand-off to the worker), which adds up for a query that matches in a loop.
- **Nested scopes** take the stricter of both: the earlier deadline, and the memory that the outer scope has left. A scope is closed on the thread that entered it, and closing it again does nothing.
- If the evaluating thread is interrupted while it waits for a regular expression, the evaluation stops with a `LimitExceededException` and the thread keeps its interrupt flag.
- Once a limit is hit, the scope stays failed: every further check throws again, in case a caller swallows the exception.
- **Not covered:** `StackOverflowError` of a deeply nested expression. It is an `Error` that the caller has to handle.

Covered by `EvaluationLimitsTest` in the shaded tests. See [Vendored sources](./vendoring.md) for the places of the processor that call the checks.

## API

Only `EvaluationLimits` (the builder, `enter()`, `Scope`, `LimitExceededException`, `isActive()`) is public API. The checks that the processor calls are in `io.appium.xpath2.internal.LimitChecks`, which is public only for the processor packages and may change at any time.
