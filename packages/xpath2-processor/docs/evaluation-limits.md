# Limiting the time and memory of an expression

An expression from an untrusted client can take any amount of time and memory: nested `for` clauses (`for $a in 1 to 10, $b in 1 to 10, ...`), nested predicates, string and number doubling, a regular expression such as `(.*a){25}b`. Nothing is limited by default. To bound an evaluation, enter an `io.appium.xpath2.EvaluationLimits` scope on the evaluating thread, and read the lazy result inside it:

```java
// One instance for the consumer, in a constant
private static final EvaluationLimits LIMITS = EvaluationLimits.builder()
        .timeoutMillis(10_000)
        .maxMemoryBytes(64L * 1024 * 1024)
        .build();

try (EvaluationLimits.Scope ignored = LIMITS.enter()) {
    ResultSequence rs = expression.evaluate(dynamicContext, contextItems);
    // read rs here
} catch (EvaluationLimits.LimitExceededException e) {
    // report an invalid selector
}
```

## Options

Both options are positive. `EvaluationLimits.defaults()` is the limits with none of them set.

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

The strings that a comparison makes (`fn:distinct-values`, `fn:index-of`) are dropped at once: what they cost is given back after each comparison.

A number is bounded to 1,000,000 bits (about 301,000 digits), and its scale to 1,000,000, whatever the budget is, as the time to multiply or divide it grows with its length and cannot be interrupted. A number is parsed from at most 20,000 digits (`xs:integer($s)`, `xs:decimal($s)`, `castable as`, not counting leading zeros), as parsing is quadratic: a longer text of digits is refused with a limit error, not a cast error, and so is a valid decimal with more than 20,000 digits after its leading zeros. A long text that is not a number fails as a cast does (`castable as` is false): only a run of digits, a point and an exponent counts, and the text is left to fail where that run ends. A decimal that is held is never parsed again, so a number of up to 301,000 digits can be cast with `xs:integer` and `xs:decimal`, and converted to a string. A precision of `fn:round-half-to-even` beyond the digits of the number gives the number, as it does without limits.

Pick the budget for the heap of the process, the default suits an Android app with 192 MB. `maxMemoryBytes` is not a total of what the process may use: the evaluated document, and the result that the caller keeps, come on top.

## What is checked

- **Time** is checked at the evaluator loops (variable bindings, steps, predicates, function calls), at every sequence, string and number that is created, and in the loops of `fn:distinct-values`, `fn:index-of` and `fn:deep-equal`. `intersect` and `except` take one pass. The JDK calls that cannot be interrupted are bounded before they are made: a search (`fn:contains`, `fn:substring-before`, `fn:substring-after`) may take at most 10^9 character comparisons (the text length minus the searched one, plus one, times the searched one: a text that is shorter than the searched one needs none), and `fn:normalize-unicode` takes at most 50,000 characters.
- **Memory** is charged where sequences, strings and numbers are created. `fn:concat` and `fn:string-join` check as they build, and `fn:encode-for-uri`, `fn:iri-to-uri` and `fn:escape-html-uri` check the length of the result before they build it, and `fn:replace` checks an upper bound of what a replacement adds (its length, plus the longest group for every `$` in it) before it appends it, so a huge string is not built by a single match, and a range (`1 to 2000000000`) is checked before it is read.
- **Regular expressions.** The JDK engine is interrupted through the `CharSequence` it reads. The Android engine copies the text and matches natively, so a match cannot be stopped there. With a scope active it runs on a worker thread that is left behind when the time is up. The worker has a scope of its own (the same deadline, and the memory that is left), and runs at normal priority until the match is left behind, when it drops to minimum. The process runs 8 matches at once, and a ninth waits for one to end, up to 2 s. A hostile match runs at normal priority until it is left behind, which is the first timeout. Once 4 are left behind it refuses regular expressions (concurrent calls may leave a few more), so an expression costs a few idle-priority threads at worst. A match of a catastrophic expression does not end, so a client that leaves four matches behind turns regular expressions off for every user of the process for as long as they run, which is until the process restarts for a catastrophic expression. A regex call takes about 70 µs more (the hand-off to the worker), which adds up for a query that matches in a loop.
- **Nested scopes** take the stricter of both: the earlier deadline, and the memory that the outer scope has left. A scope is closed on the thread that entered it, and closing it again does nothing.
- If the evaluating thread is interrupted while it waits for a regular expression, the evaluation stops with a `LimitExceededException` and the thread keeps its interrupt flag.
- Once a limit is hit, the scope stays failed: every further check throws again, in case a caller swallows the exception.
- A regular expression of more than 10,000 characters is refused before it is compiled, and a range of more than 2,147,483,647 items whatever the budget is. The parse cap of numbers applies to values that are typed by a schema, too.
- A date, time or duration text of more than 1,000 characters is treated as invalid inside a scope, and is not parsed: a valid `xs:dateTime` with a very long fraction is castable without a scope, and is not inside one. `xs:hexBinary` checks the length of its copies of the text. While a match is left behind, a scope of the process is open, so the evaluation outside a scope looks up a `ThreadLocal` at each check (a few nanoseconds) instead of skipping it.
- **Not covered:** `StackOverflowError` of a deeply nested expression, which is an `Error` that the caller has to handle, and the parsing of the query itself, which happens before a scope is open: a literal of many digits takes quadratic time (about one second for 300,000 digits), so cap the length of the query.

Covered by `EvaluationLimitsTest` in the shaded tests. See [Vendored sources](./vendoring.md) for the places of the processor that call the checks.

## API

Only `EvaluationLimits` (the builder, `enter()`, `Scope`, `LimitExceededException`, `isActive()`) is public API. The checks that the processor calls are in `io.appium.xpath2.internal.LimitChecks`, which is public only for the processor packages and may change at any time.
