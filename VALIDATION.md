# Validation

## Baseline and root cause

Upstream BiwaScheme 0.8.3 was tested without modifications first.

```scheme
(js-set! (js-obj) class-name "message")
```

The original interpreter reports an unbound symbol because the original
`js-set!` is a normal procedure and evaluates the property argument before
calling JavaScript. Merely changing its runtime type checking cannot make a
bare unbound Scheme identifier literal.

The original 0.8.3-interop.1 extension registered three syntax transformers before browser script
initialization. Each transformer converts a bare property identifier to a
string at macro expansion time, then calls the original procedure via its
native alias. All other argument expressions are retained once, in their
original positions. No general-purpose compiler, parser, evaluator, or
original native procedure body was modified.

An initial verification also found that installing version metadata on
`window.BiwaScheme` after the temporary global export could lose that metadata
when the upstream IIFE returned its canonical object. The final build installs
on the canonical object immediately before the export, and the test suite
verifies that the metadata survives initialization.

## Constructor extension (0.8.3-interop.2)

The original 0.8.3-interop.1 runtime was tested with the added constructor
regressions. `(js-new date% 0)` failed with an unbound-symbol error;
the native alias was also missing. The fix adds a fourth syntax transformer
using the existing installation mechanism. Only a bare percent-suffixed
identifier in constructor position is rewritten. The unchanged upstream
procedure is called through `native-js-new`; existing string and computed
constructor forms preserve their semantics.

## Results

Validated with Node.js 24.24.0, jsdom 26.1.0, Playwright 1.62.1, and Chromium
131.0.6778.0 (headless Linux).

| Test | jsdom | Chromium |
| --- | --- | --- |
| Reproduce original unbound-symbol failure | PASS | PASS |
| Original Scheme and interop regression cases | PASS | PASS |
| DOM setter, getter and method invocation | PASS | PASS |
| Exact string names and camelCase identifiers | PASS | PASS |
| Native aliases, computed identifiers and first-class procedures | PASS | PASS |
| Single receiver/value/argument evaluation and JavaScript `this` | PASS | PASS |
| Invalid macro and missing method diagnostics | PASS | PASS |
| Automatic `text/biwascheme` script initialization | PASS | PASS |
| Legacy external-script inline initialization | PASS | PASS |
| Extension across separate Interpreter instances and version export | PASS | PASS |
| Included chat-widget example | PASS | PASS |
| Percent-suffixed constructors, PascalCase and actual browser API types | PASS | PASS |
| Explicit capitalization, initialisms and simulated EventSource name/argument | PASS | PASS |
| Original constructor forms, native alias and argument packing | PASS | PASS |
| Single argument evaluation and invalid literal errors | PASS | PASS |
| Actual EventSource construction and close | SKIP (browser-only) | PASS |

**15/15 applicable tests passed in jsdom (one browser-only skip); 16/16 passed in Chromium.**

The tests execute the complete distributed browser bundle. They are targeted
regression tests, not the full upstream BiwaScheme test suite. Windows,
Firefox, Safari and OBS browser-dock runtime testing were not performed.

The supplied bundle is ready for local use. GitHub publishing and CDN delivery
have not been performed; they require your repository and release tag.

## Known compatibility distinction

The four extended names are syntax, not first-class procedures.
Use their `native-js-*` aliases for first-class or computed-name calls.
A bare identifier in the property position denotes a literal property, unlike
upstream variable-evaluation semantics. String literals, non-identifier
expressions, and all unrelated operations retain upstream behavior. A literal
percent-suffixed identifier in `js-new` constructor position resolves a
JavaScript name; use `native-js-new` for original variable-evaluation semantics.
