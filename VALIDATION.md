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

## Native JavaScript classes and sequential invocation (0.8.3-interop.3)

The prior bundle was exercised against the new class and multiple-invocation
cases first; the undefined forms produced unbound-symbol failures. The fix adds
two syntax transformers and a class runtime bridge to the interop module, not
the original interpreter or compiler.

A separate regression reproduced a constructor-name conflict: a declared
`port%` was published as JavaScript `Port`, but the original string-based
constructor lookup found BiwaScheme's private `Port` binding instead. A
registry now resolves declared classes directly while preserving the existing
fallback for all other constructor names; the targeted test passes.

Each method call executes a Scheme closure with the original receiver and a
fresh interpreter stack. Prototype methods are non-enumerable, carry their
JavaScript names, and are not constructors themselves. Constructors ignore
their return values. Unsupported suspension is rejected, and the regression
suite checks that a delayed `sleep` continuation does not mutate its object
after rejection. This does not cancel external asynchronous operations.

## Historical results (0.8.3-interop.3)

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
| Native classes, independent instance state, JavaScript construction and prototype identity | PASS | PASS |
| Actual receiver, nested calls and Scheme lexical captures | PASS | PASS |
| Malformed and duplicate declarations; native global protection | PASS | PASS |
| Constructor arity, ignored return value and exception propagation | PASS | PASS |
| js-invoke* receiver-once, ordered calls, last result, failure short-circuit | PASS | PASS |
| Default constructors, cross-interpreter access and duplicate class protection | PASS | PASS |
| Synchronous suspension rejection | PASS | PASS |
| Dynamic method names and non-evaluation after failure | PASS | PASS |
| Registered names take precedence over private interpreter identifiers | PASS | PASS |
| Automatic class/web-page example | PASS | PASS |

**25/25 applicable tests passed in jsdom (one browser-only skip); 26/26 passed in Chromium.**

The tests execute the complete distributed browser bundle. They are targeted
regression tests, not the full upstream BiwaScheme test suite. Windows,
Firefox, Safari and OBS browser-dock runtime testing were not performed.

The supplied bundle is ready for local use. GitHub publishing and CDN delivery
have not been performed; they require your repository and release tag.

## Known compatibility distinction

In 0.8.3-interop.3, the four extended original names are syntax, not first-class procedures.
The newly added `js-class` and `js-invoke*` forms are also syntax.
Use their `native-js-*` aliases for first-class or computed-name calls.
A bare identifier in the property position denotes a literal property, unlike
upstream variable-evaluation semantics. String literals, non-identifier
expressions, and all unrelated operations retain upstream behavior. A literal
percent-suffixed identifier in `js-new` constructor position resolves a
JavaScript name; use `native-js-new` for original variable-evaluation semantics.


## Object construction and predicates (0.8.3-interop.4-preview.1)

### Reproduction and scope

The supplied 0.8.3-interop.3 bundle was audited directly. Its embedded
upstream segment was recovered by removing the exact injected interop source
and appended license and verified against the build script's pinned SHA-256
checksum:

`4ed5452fb7e68ddbd0a37d344d60638651c7ad8e02d3d7d519bd55baa06193de`

The actual interpreter core from that bundle was executed in Node.js
24.24.0 (VM context). Before changes, the existing string-key `js-obj`
form succeeded; bare keys and each of the three proposed predicates failed
with an unbound-symbol error.

The correction is confined to the interop module. The `js-obj` syntax
transformer rewrites only bare key identifiers (not values) and invokes the
unchanged upstream procedure through `native-js-obj`. The three predicates
are regular first-class library procedures. No existing browser helpers,
class implementation, constructor handling, parser or evaluator was changed.

### Preview validation

| Verification | Result |
| --- | --- |
| Prior baseline: applicable core regression groups | 19/19 PASS |
| Preview: same regression groups | 19/19 PASS |
| Preview: new core object test groups | 5/5 PASS |
| Cross-realm plain object and array checks using distinct Node VM contexts | PASS |
| Original upstream segment SHA-256 and reproducible bundle construction | PASS |
| Complete browser/jsdom suite, including actual DOM and iframe cases | PENDING |

The existing test source now contains 32 test groups (26 prior groups and
6 new groups). For the limited core checks above, the test bodies were
executed with a temporary Node VM harness that extracted the actual Scheme
interpreter IIFE, omitted jQuery/browser initialization, and evaluated the
existing interop injection from the bundle in the same interpreter scope.
Node's actual Event constructor was supplied for the constructor packing
regression. This is not a substitute for the complete browser suite.

The original build script was run unchanged against the embedded upstream
bundle recovered from the verified baseline; no substitute upstream release
was used. The pinned npm dependencies and a working Chromium binary were
unavailable in this environment, so full `npm test` and
`npm run test:browser` verification must be performed before promoting the
preview to a stable release.

From the extracted project root:

```sh
npm ci
npm run build
npm test
npx playwright install chromium
npm run test:browser
```

The expected totals are 31 applicable jsdom tests (one EventSource
browser-only skip) and 32 Chromium tests. Existing historical PASS results
above refer to version 0.8.3-interop.3, not this preview.


## Association list conversion (0.8.3-interop.4-preview.2)

### Validated rollback baseline

The user successfully ran the complete applicable jsdom suite of Preview 1
on Windows: 31 passed, 0 failed, 1 browser-only skip. Its build succeeded.
No previous source was substituted.

### Reproduction and correction

The actual Preview 1 interpreter was tested before modification:

| Expression / case | Observed Preview 1 behavior |
| --- | --- |
| `(js-obj->alist (js-obj class-name "test" "data-id" 42))` | Exact string keys `className` and `data-id` |
| `(js-obj->alist (alist->js-obj '((class-name . "test"))))` | Incorrect apostrophe-prefixed property name `'class-name` |
| `(alist->js-obj '(42))` | Incorrectly creates an `undefined` property |
| JSON object with own enumerable `__proto__` property, converted to an alist and back | Loses the property and modifies the output object's prototype |

The root causes were upstream implicit coercion of BiwaScheme symbols
(their string representation contains an apostrophe), unvalidated alist
entries, and the use of ordinary assignment to set object properties.

The new first-class `alist->js-obj` converts Scheme symbol keys using the
same property-name transformation as the existing macros, validates that
the outer list is proper and that entries are pairs, and defines ordinary
own data properties. Other JavaScript key coercion behavior, duplicate-key
ordering, and shallow value semantics are retained. The original procedure
is preserved as `native-alist->js-obj`. The original `js-obj->alist`
procedure is unchanged: it already handles exact string keys and own
enumerable string-keyed properties correctly. Deprecated upstream aliases
and the separate `js-obj` constructor were not modified.

### Preview 2 validation

| Verification | Result |
| --- | --- |
| Preview 1 baseline: applicable core regression groups | 24/24 PASS |
| Preview 2: same regression groups | 24/24 PASS |
| Preview 2: new alist conversion regression groups | 5/5 PASS |
| Preview 2: reproducible bundle construction and upstream hash | PASS |
| Preview 2: complete jsdom suite, including browser-dependent cases | PENDING |

The actual Scheme interpreter core was executed in Node.js 24.24.0 VM
contexts using the same temporary harness method described for Preview 1.
No DOM implementation was substituted or mocked. The original tests were
retained, except for the expected distribution-version string, and five
new test groups were added. Browser-dependent tests were not run here.

The build script still uses the identical pinned upstream bundle and
unchanged checksum. Dependency versions, Scheme helpers, class system,
parser and evaluator remain unchanged.

Run the standard validation on Windows from Preview 2's extracted root:

```powershell
npm ci
npm run build
npm test
```

Expected: 37 total, 36 passed, 0 failed, 1 browser-only skip. The
historical Chromium results above are for Interop 3 only. No Chromium
installation is needed for the standard jsdom tests.


## Property inspection and manipulation (0.8.3-interop.4-preview.3)

### Validated rollback baseline

The user successfully built and ran Preview 2's complete applicable jsdom
suite on Windows: 36 passed, 0 failed, 1 expected browser-only skip.

### Reproduction and implementation

All six proposed property operations were checked directly in the actual
Preview 2 interpreter and reproduced as unbound-symbol errors:

- `js-has?`
- `js-has-own?`
- `js-delete!`
- `js-keys`
- `js-values`
- `js-entries`

Existing `js-ref` with a literal key still worked. The six new procedures
are direct wrappers around the corresponding JavaScript reflection or Object
operations. The three key-based forms reuse the existing macro transformer,
exposing their first-class implementations under `native-js-has?`,
`native-js-has-own?` and `native-js-delete!`. Native behavior of property
enumeration, key coercion and deletion is retained; native array results are
not converted automatically.

### Preview 3 validation

| Verification | Result |
| --- | --- |
| Preview 2 baseline: applicable core regression groups | 29/29 PASS |
| Preview 3: same regression groups | 29/29 PASS |
| Preview 3: new core property-operation test groups | 7/7 PASS |
| Separate Node VM cross-realm property inspection/deletion | PASS |
| Deterministic build and original upstream hash | PASS |
| Full jsdom suite with actual DOM/iframe cases | PENDING |

The actual bundled interpreter was executed using the same temporary
Node.js 24.24.0 core harness as Preview 1 and Preview 2. The harness omits
jQuery and browser initialization, and does not emulate DOM APIs. All 37
prior test groups remain in the browser suite, with only the expected
version string updated. Eight new test groups were added. The eighth group
requires a DOM and iframe; its cross-realm portion was independently
exercised with distinct Node VM realms. The actual DOM and iframe group
still requires full jsdom validation.

The production change is restricted to six new property operations,
their three syntax transformers (using the existing helper), and version
metadata. No dependency, Scheme helper, upstream interpreter, or class
behavior was changed.

From the extracted Preview 3 root, run:

```powershell
npm ci
npm run build
npm test
```

Expected: 45 total, 44 passed, 0 failed, 1 expected browser-only skip.
The previously reported audit warnings remain unchanged; dependency
upgrades are a separate future stage.

## JavaScript type inspection (0.8.3-interop.4-preview.4)

### Validated rollback baseline

The user successfully built Preview 3 on Windows and ran its full
applicable jsdom suite: 44 passed, 0 failed, 1 expected browser-only skip.
The baseline distribution SHA-256 was verified before making changes:

`271f1c87179ded837a627b6d076b3818700f08ba6bf442ff34e453af322c0e18`

### Reproduction and implementation

Both proposed forms, `js-typeof` and `js-instanceof?`, reproduced as
unbound-symbol errors in the actual Preview 3 interpreter. The equivalent
native operators worked when invoked through `js-eval`.

The implementation adds two direct operator wrappers. The latter reuses the
existing syntax installation mechanism, transforming only the constructor
position of a bare percent-suffixed identifier. The resolver checks the
registered classes first and the global object second, retaining actual
constructor identity without evaluating strings. Other right operand
expressions are passed through without coercion. The first-class
`native-js-instanceof?` procedure exposes the unmodified operator semantics,
including custom `Symbol.hasInstance` methods and native errors.

A new type-inspection test initially assumed that an omitted `if` alternate
produced BiwaScheme's internal unspecified-value object. Direct evaluation
of that expression in the interpreter confirmed actual JavaScript undefined
instead, whereas `BiwaScheme.undef` itself remains an object. The regression
now explicitly checks both cases; the native `typeof` implementation was
not altered.

### Preview 4 validation

| Verification | Result |
| --- | --- |
| Preview 3 baseline: applicable core regression groups | 36/36 PASS |
| Preview 4: same regression groups | 36/36 PASS |
| Preview 4: new type-inspection core groups | 5/5 PASS |
| Independent cross-realm Array and Date constructor identity check | PASS |
| Original upstream SHA-256 and deterministic bundle construction | PASS |
| Complete jsdom suite (including new DOM and iframe group) | PENDING |

The actual interpreter core was executed in Node.js 24.24.0 using the
same temporary VM harness described in the previous previews. It omits
jQuery and browser initialization and does not mock DOM APIs. The additional
DOM/iframe test still needs the standard jsdom run. All 45 previous test
groups are retained, except for the expected distribution-version string;
six new groups are added. Dependencies, build script, previous interop
operations and the upstream interpreter remain unchanged.

From the extracted Preview 4 project root, run:

```powershell
npm ci
npm run build
npm test
```

Expected: 51 total, 50 passed, 0 failed, 1 expected browser-only skip.
No Chromium installation is needed for this validation. The previously
reported development dependency audit warnings remain unchanged and are
deferred to a separate dependency-remediation stage.

## Promise interoperability (0.8.3-interop.4-preview.5)

### Validated rollback baseline

The user built Preview 4 and ran its full applicable jsdom suite on
Windows: 50 passed, 0 failed, 1 expected browser-only skip.
The Preview 4 bundle SHA-256 was verified before modification:

`979ac8033fcd47036987cd2d79826c3dc64a27a2d6845870f71014f30326dbb1`

### Reproduction and implementation

All five proposed helpers reproduced as unbound-symbol errors on the
actual Preview 4 interpreter. Its existing Scheme `promise?` and
`force` worked with Scheme delayed promises but `promise?` returned
false for a native JavaScript promise.

A separate reproduction passed a suspended Scheme closure directly to
a native Promise via upstream `js-closure`. The chain fulfilled with
the internal `Pause` object rather than the eventual Scheme result.
Source inspection confirmed that upstream `invoke_closure` returns
a Pause when suspended, and that `Pause.resume` calls the interpreter's
`resume` directly, outside the initial `evaluate` error handler.

The implementation adds five first-class procedures. `js-promise?`
detects thenables. `js-await` uses the existing Pause mechanism,
scheduling both fulfillment and rejection through the pause's per-call
resume function. This also respects the existing synchronous class
suspension guard, which replaces that function with a no-op.
The callback bridge uses fresh interpreter instances and a native
Promise to wait for the eventual result of each Scheme reaction.
Only those interpreter instances wrap resume to route exceptions from
later resumption (including sleep) back into their native promise.
Neither upstream source nor the general-purpose callback implementation
was modified.

Callbacks use Scheme procedure calling conventions; raw JavaScript
functions should use existing native method invocation instead.
Native promise resolution, recovery and finally semantics are preserved
by delegating chaining to JavaScript. No new Scheme exception system or
cancellation mechanism is introduced.

### Preview 5 validation

| Verification | Result |
| --- | --- |
| Preview 4 baseline: applicable core regression groups | 41/41 PASS |
| Preview 5: same regression groups | 41/41 PASS |
| Preview 5: new promise core regression groups | 10/10 PASS |
| Separate cross-realm native promise fulfillment and rejection | PASS |
| Original upstream SHA-256 and deterministic bundle construction | PASS |
| Full jsdom suite (including new DOM and iframe group) | PENDING |

The core suite ran with Node.js 24.24.0 and strict unhandled-rejection
handling using the same temporary actual-interpreter VM harness as
previous previews. It covers asynchronous suspension and resumption,
exactly-once continuation, value identity, rejection routing, callback
chaining, simultaneous suspended callbacks, failures before and after
resumption, finally cleanup and settlement replacement, and synchronous
class suspension rejection on both fulfillment and rejection.

The separate cross-realm test ran with distinct Node VM contexts.
No DOM or browser Fetch APIs were mocked. The browser-dependent tests,
including the added DOM/iframe case, still require the standard jsdom
run. All 51 previous test group bodies are retained except the expected
distribution-version string. Eleven new groups were added.

Run from the extracted Preview 5 project root:

```powershell
npm ci
npm run build
npm test
```

Expected: 62 total, 61 passed, 0 failed, 1 expected browser-only skip.
Dependencies and build tooling are unchanged. The known dev dependency
audit warnings are deferred to the next, separate remediation stage.

## Dependency remediation (Preview 5 dependency-check candidate)

### Validated rollback baseline

The user ran Preview 5's full applicable jsdom suite on Windows:
61 passed, 0 failed, 1 expected browser-only skip. Preview 5's
distribution SHA-256 was verified:

`34fdacb7080747b961fccc669b6e5ee445c2b76175ed95abf11e4f11ef2ddc27`

The original lockfile was installed in a separate working copy with
npm ci on Node.js 24.24.0 / npm 11.21.3. The baseline ran all 62 groups:
61 passed, 0 failed, 1 expected skip. Its npm audit report reproduced the
two high findings, jsdom and its transitive parse5 dependency, for the
same advisory GHSA-wp8c-jm64-5g84 (CVE-2026-133245).
The local parser regression reproduced a RangeError on an invalid UTF-16
surrogate sequence with parse5 7.3.0.

### Minimal dependency update

The advisory lists parse5 8.1.1 as the first patched version:
https://github.com/advisories/GHSA-wp8c-jm64-5g84

jsdom 26.1.0 requires parse5 ^7.2.1, which cannot resolve the patched
major. npm package metadata confirmed that jsdom 27.0.1 requires
parse5 ^8.0.0, so the candidate uses the exact direct dependency
jsdom@27.0.1 (not the broader 31.3.0 upgrade suggested by npm audit).
The updated lockfile was generated by npm install, not manually edited,
and resolves parse5@8.1.1. jsdom's required transitive dependencies
were updated by npm as needed. The pinned biwascheme and playwright
versions are unchanged. No npm audit fix --force or overrides used.

jsdom 27.0.1 also moved to ESM-only dependencies; Node.js 24.x is
recommended for development. The old whatwg-encoding deprecation
notice remains unrelated to the audit finding.

### Results

| Verification | Before | After |
| --- | --- | --- |
| jsdom | 26.1.0 | 27.0.1 |
| parse5 | 7.3.0 | 8.1.1 |
| npm audit (high / total) | 2 / 2 | 0 / 0 |
| Local parser edge-case regression | RangeError | PASS |
| Full jsdom suite (Linux) | 61 pass, 1 skip | 61 pass, 1 skip |
| Built distribution SHA-256 | 34fdacb... | 34fdacb... |

The actual npm audit and jsdom executions were performed with the real
installed packages, not the earlier core-only harness. The browser
bundle is byte-for-byte identical to the prior validated Preview 5,
including its version string. All 62 test groups and production sources
remain unchanged. The only project files changed are package.json,
package-lock.json, and documentation. jsdom and parse5 are development
dependencies, not part of the shipped browser bundle.

To validate the new lockfile on Windows:

```powershell
npm ci
npm run build
npm test
npm audit
```

Expected: 62 total, 61 passed, 0 failed, 1 expected browser-only skip,
and zero reported vulnerabilities. Chromium is not required.
The stable release version is deferred until the updated dependency
tree is validated on Windows.

A subsequent clean npm ci reproduced the same lockfile without modifying it.
The repeat audit again reported zero vulnerabilities, and the repeat build
and full jsdom suite again passed (61 passed, 0 failed, 1 expected skip).

## Stable release (0.8.3-interop.4)

### Final validated baseline

The user ran the dependency-check candidate on Windows: 62 test groups,
61 passed, zero failures, one expected browser-only skip, and
npm audit reported zero vulnerabilities. This completed Windows
validation of the dependency-remediated source.

The stable release was prepared from that exact candidate. Its original
bundle SHA-256 was verified before modification. The only implementation
change is BiwaScheme.InteropVersion; the matching test assertion and
package.json/package-lock.json version fields now report 0.8.3-interop.4.
Dependency versions, integrity hashes, build tooling, examples, Scheme
helpers, all 62 test groups and the upstream interpreter remain unchanged.
Release documentation was updated, and RELEASE_NOTES.md was added.

### Final release checks

| Verification | Result |
| --- | --- |
| Validated dependency-check candidate, Windows | 61 pass, 0 fail, 1 skip |
| Validated dependency-check candidate, Linux | 61 pass, 0 fail, 1 skip |
| Stable npm ci (Node.js 24.24.0, npm 11.21.3, Linux) | PASS |
| Stable npm run build | PASS |
| Stable npm test | 61 pass, 0 fail, 1 expected skip |
| Stable npm audit | 0 reported vulnerabilities |
| Stable deterministic build and exact pinned upstream checksum | PASS |
| Version-only source, lockfile, test and built-bundle comparison | PASS |

Stable distribution SHA-256:

`4784d693c5a7f1914cdf3b4c16660dd4c780b219f77638a250cb3178aa551756`

The stable bundle is byte-for-byte the validated dependency-check bundle
except for the Interop version string. Historical pending-validation
entries above refer to their individual preview stages; those stages
were subsequently validated on Windows. The final versioned package
was tested on Linux; a separate Windows run of the version-only package
and the real Chromium/EventSource test were not performed here.

GitHub release creation, tag publication and CDN availability are not
part of this validation.
