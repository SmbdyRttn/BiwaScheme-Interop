# BiwaScheme Interop

A custom browser distribution of **BiwaScheme 0.8.3** with Scheme-style
JavaScript property and method names. It requires no separate Scheme extension
file and no changes to the rest of the interpreter. 

A small [Standard Library](https://github.com/SmbdyRttn/BiwaScheme-Interop/tree/main/scheme) is provided for convenience.

## Usage

Include the built file instead of the upstream browser bundle:

```html
<script src="biwascheme.js"></script>
<script type="text/biwascheme">
  (define document (js-eval "document"))
  (define message (js-invoke document create-element "div"))

  (js-set! message class-name "message")
  (js-set! message text-content "Hello, world!")
  (js-invoke (js-ref document body) append-child message)
</script>
```

The ready-to-use browser bundle is in `dist/biwascheme.js`. Copy that file into
a project, or publish it with this repository and load it from jsDelivr. Do
not load the upstream and custom scripts together.

This distribution also works with `new BiwaScheme.Interpreter(...).evaluate(...)`
and therefore with Scheme programs fetched separately from JavaScript as before.

## Interop syntax

| Extended form | Equivalent upstream form |
| --- | --- |
| `(js-set! element class-name "message")` | `(js-set! element "className" "message")` |
| `(js-ref element text-content)` | `(js-ref element "textContent")` |
| `(js-invoke document get-element-by-id "chat")` | `(js-invoke document "getElementById" "chat")` |
| `(js-invoke element append-child child)` | `(js-invoke element "appendChild" child)` |
| `(js-new event-source% "/events")` | `(js-new "EventSource" "/events")` |
| `(js-obj class-name "message")` | `(js-obj "className" "message")` |

Bare property and method identifiers are converted from kebab-case to
camelCase (a hyphen followed by a lowercase ASCII letter becomes the
uppercase letter). Existing camelCase identifiers are unchanged. String
property names are passed through exactly:

```scheme
(js-set! element "className" "message")
(js-ref obj "data-key")    ; exact hyphenated property
```

### JavaScript object literals and predicates

`js-obj` accepts alternating keys and values. Bare identifier keys are
converted to camelCase; strings retain their exact spelling, and computed
key expressions must evaluate to strings. Value expressions retain ordinary
Scheme evaluation semantics.

```scheme
(define message
  (js-obj class-name "message"
          text-content "Hello, World!"
          "data-id" 42
          settings (js-obj auto-scroll #t)))

(js-ref message class-name) ; => "message"
(js-ref message "data-id")  ; => 42

(define key "dynamic-key")
(js-obj (begin key) 42)     ; computed key
(native-js-obj key 42)      ; original procedure semantics
(apply native-js-obj '("dynamic-key" 42))
```

The original zero-argument form remains supported. Odd argument counts and
non-string computed keys are rejected. `native-js-obj` is the original
first-class procedure, including its standard JavaScript property assignment
semantics. As with the upstream constructor, do not use untrusted property
names such as `__proto__` to construct configuration objects.

| Predicate | Meaning |
| --- | --- |
| `js-object?` | JavaScript object or function, excluding null and Scheme's special nil, unspecified and EOF sentinels |
| `js-plain-object?` | Non-array object with an ordinary Object prototype (including another realm) or a null prototype |
| `js-array?` | JavaScript array, including arrays from another realm |

```scheme
(js-object? message)       ; => #t
(js-plain-object? message) ; => #t
(js-array? message)        ; => #f
(js-object? (js-new date%)) ; => #t
(js-plain-object? (js-new date%)) ; => #f
(js-array? (js-eval "[]"))  ; => #t
(js-object? (js-eval "null")) ; => #f
```

These predicates inspect the JavaScript representation of a value, not its
origin. In particular, BiwaScheme vectors are represented by JavaScript
arrays, so they also satisfy `js-array?`. Other Scheme heap values
(e.g. pairs) may satisfy `js-object?` but are not plain objects. The plain
object predicate is a structural type check, not a complete JSON schema or
security validator.

### Association list conversion

`alist->js-obj` creates a JavaScript object from a proper list of Scheme
key-value pairs. Scheme symbol keys use the Interop camelCase convention;
string keys keep their exact spelling. Other key types retain JavaScript's
original property-key coercion. Values are passed through without recursive
conversion, and duplicate keys use the last value.

```scheme
(define settings
  (alist->js-obj '((message-limit . 50)
                   (auto-scroll . #t)
                   ("data-id" . "chat"))))

(js-ref settings message-limit) ; => 50
(js-obj->alist settings)
; => (("messageLimit" . 50) ("autoScroll" . #t) ("data-id" . "chat"))
```

Malformed or cyclic outer lists and entries that are not pairs are rejected.
Use `cons` or dotted pairs to specify values; a proper list used as an
entry has its entire cdr as the value, consistent with standard alist
semantics.

The converter defines own enumerable, writable, configurable data
properties, including exact string keys such as `"__proto__"`, rather
than invoking an inherited property setter. `native-alist->js-obj`
retains the original upstream procedure, including its earlier symbol
coercion and assignment behavior. The deprecated upstream aliases are
unchanged.

`js-obj->alist` is unchanged: it returns a shallow list of dotted pairs
for own enumerable string-keyed properties. Nested objects, arrays and
other values retain their identities. Nonenumerable properties, inherited
properties, native JavaScript symbol-keyed properties, accessors and
prototype identity are not preserved as such by a round trip. This is
an object-property conversion, not a clone or serialization operation.
The separate `js-obj` constructor continues to use the original native
assignment semantics described above.

### Property inspection and manipulation

The following operations use native ECMAScript property semantics, with
Interop's usual syntax for bare property identifiers.

| Form | JavaScript equivalent | Return value |
| --- | --- | --- |
| `(js-has? obj property-name)` | `Reflect.has(obj, "propertyName")` | Boolean; includes inherited properties |
| `(js-has-own? obj property-name)` | `Object.hasOwn(obj, "propertyName")` | Boolean; own properties only |
| `(js-delete! obj property-name)` | `Reflect.deleteProperty(obj, "propertyName")` | Boolean; whether deletion succeeded |
| `(js-keys obj)` | `Object.keys(obj)` | JavaScript array of keys |
| `(js-values obj)` | `Object.values(obj)` | JavaScript array of values |
| `(js-entries obj)` | `Object.entries(obj)` | JavaScript array of two-element JavaScript arrays |

```scheme
(define settings
  (js-obj message-limit 50 auto-scroll #t))

(js-has? settings message-limit)         ; => #t
(js-has? settings to-string)             ; => #t (inherited)
(js-has-own? settings to-string)         ; => #f
(js-array->list (js-keys settings))      ; => ("messageLimit" "autoScroll")
(js-array->list (js-values settings))    ; => (50 #t)
(map js-array->list
     (js-array->list (js-entries settings)))
; => (("messageLimit" 50) ("autoScroll" #t))

(js-delete! settings auto-scroll)        ; => #t
(js-has-own? settings auto-scroll)       ; => #f
```

Presence is independent of the property's value, including
`undefined`. String keys retain exact spelling. Numeric indices and
native JavaScript Symbol keys can be passed as evaluated arguments
(e.g. `(js-has? obj (begin symbol-key))`). A bare identifier is always
a literal camelCase property name, even when a variable of that name exists.

For computed names and first-class procedures, use
`native-js-has?`, `native-js-has-own?`, and `native-js-delete!`.
These are the first-class implementations of the new operations, not
aliases of preexisting upstream procedures.

```scheme
(define key "messageLimit")
(native-js-has? settings key)    ; => #t
(js-has? settings (begin key))   ; => #t
```

`js-delete!` follows Reflect.deleteProperty: it returns `#f` for a
nonconfigurable own property, and normally `#t` for an absent or inherited
property without removing anything from the prototype. A proxy can supply its
own native reflection behavior.

The enumeration operations include only own enumerable string-keyed
properties in JavaScript's ordinary property order, excluding native Symbol
keys, inherited and nonenumerable properties. They return native arrays,
without deep conversion; the values preserve their original identity.
`js-values` and `js-entries` can invoke getters, while ordinary property
presence checks and key enumeration do not read getter values.

These are wrappers around JavaScript operations, not general-purpose
Scheme type validation. `js-has?` and `js-delete!` require object targets;
`js-has-own?` and enumeration follow JavaScript's primitive boxing rules.
Null or undefined targets fail as in JavaScript. For checking that a value
is an appropriate configuration object, use `js-plain-object?` first.

### JavaScript constructors

A bare identifier ending in `%` in the first argument of `js-new` denotes
a literal JavaScript constructor name. The suffix is removed and
kebab-case becomes PascalCase.

```scheme
(define source (js-new event-source% "/events"))
(define date (js-new date%))
(define url (js-new URL% "https://example.com/"))
```

Names with explicit capitalization are preserved (e.g. `XMLHttpRequest%`).
The lowercase initial segments `html`, `xml`, `svg`, `dom`, `url`, and `css`
are capitalized as initialisms, so `html-element%` resolves to
`HTMLElement` and `xml-http-request%` to `XMLHttpRequest`.
The constructor must actually exist and be constructible in the runtime.

The original string and computed-constructor forms remain valid:

```scheme
(js-new "Date" 0)
(js-new (js-eval "Date") 0)
(let ((ctor (js-eval "Date")))
  (js-new ctor 0))
```

For a first-class procedure or a variable whose name ends in `%`, use
`native-js-new`, which retains upstream semantics.

### JavaScript type inspection

`js-typeof` is a first-class procedure returning JavaScript's native
`typeof` result as a Scheme string. It does not convert values or coerce
Scheme representations into JavaScript primitives.

```scheme
(js-typeof 42)                        ; => "number"
(js-typeof "hello")                   ; => "string"
(js-typeof #t)                        ; => "boolean"
(js-typeof (js-obj))                  ; => "object"
(js-typeof (js-eval "null"))          ; => "object"
(js-typeof (js-eval "undefined"))     ; => "undefined"
(js-typeof (js-eval "Date"))          ; => "function"
```

The native operator also returns "bigint" and "symbol" for the respective
JavaScript primitive types. It inspects the value actually received:
Scheme lists and other heap representations may be JavaScript objects.
For example, the actual `BiwaScheme.undef` sentinel has type "object",
while `(if #f 1)` produces JavaScript undefined in this runtime.
Use the object predicates for their documented distinctions instead.

`js-instanceof?` wraps the JavaScript `instanceof` operator. In constructor
position, a bare percent-suffixed identifier uses the same naming rules as
`js-new`. It resolves a registered Scheme-defined JavaScript class first,
then a constructor on the browser global object.

```scheme
(define date (js-new date% 0))
(js-instanceof? date date%)           ; => #t
(js-instanceof? date object%)         ; => #t
(js-instanceof? date array%)          ; => #f
(js-instanceof? 42 number%)           ; => #f

(js-class widget%)
(js-instanceof? (js-new widget%) widget%) ; => #t

(define ctor (js-eval "Date"))
(js-instanceof? date ctor)            ; => #t
(js-instanceof? date (js-eval "Date")) ; => #t
(apply native-js-instanceof? (list date ctor)) ; => #t
```

Unlike upstream `js-new`, the right operand must evaluate to an actual
JavaScript constructor or object implementing `Symbol.hasInstance`;
a string such as "Date" is not implicitly resolved or evaluated. Use
`date%` for literal constructor names or pass a constructor value.
Unknown percent-suffixed names and invalid right operands raise errors,
rather than silently returning false. The first-class procedure
`native-js-instanceof?` also accepts evaluated operands and does not
rewrite percent-suffixed variables.

Native prototype-chain and custom `Symbol.hasInstance` behavior is
preserved. Classes from separate browser realms are distinct: an array
from an iframe is not an instance of the parent page's Array constructor.
Use `js-array?` for cross-realm array detection, or supply the constructor
from the object's own realm.

### JavaScript promise interoperability

These first-class procedures bridge JavaScript's asynchronous promises and
Scheme's interpreter. They do not change Scheme's existing `delay`,
`force`, `make-promise` or `promise?` semantics.

| Procedure | Behavior |
| --- | --- |
| `(js-promise? value)` | Recognizes JavaScript promises and promise-like objects (thenables) |
| `(js-await value)` | Suspends the current Scheme continuation and returns the fulfilled value |
| `(js-then value on-fulfilled [on-rejected])` | Returns a native promise chained with Scheme procedures |
| `(js-catch value on-rejected)` | Returns a native promise with a rejection handler |
| `(js-finally value on-finally)` | Returns a native promise that waits for cleanup |

```scheme
(define window (js-eval "window"))
(define response (js-await (js-invoke window fetch "/config.json")))
(define config (js-await (js-invoke response json)))

(console-log (js-ref config message-limit))
```

This is ordinary browser Fetch usage: `js-await` handles promise
settlement, not HTTP status validation. Check the response's `ok` or
`status` property when appropriate.

`js-await` follows native promise resolution semantics. Values that are
not promises are accepted (and still resume asynchronously); native
promises from other realms and thenables are assimilated. Fulfilled
values retain their original identity, including null and undefined.
While suspended, do not start an unrelated evaluation on the same
Interpreter instance; use a separate instance.

`js-promise?` is deliberately a thenable predicate rather than an
`instanceof Promise` test. It checks for a callable JavaScript `then`
property, so it works across realms. It does not call the method, but
reading the property can invoke a getter and propagate a getter error.
Scheme's delayed promises are separate objects.

#### Chaining Scheme procedures

```scheme
(define p (js-invoke (js-eval "Promise") resolve 6))

(define result
  (js-then p
    (lambda (value)
      (* value 7))))

(js-await result) ; => 42

(define recovered
  (js-catch (js-eval "Promise.reject('unavailable')")
    (lambda (reason)
      (console-log reason)
      "fallback")))

(js-await recovered) ; => "fallback"
```

The three chaining helpers normalize their inputs via `Promise.resolve`.
Callbacks follow **Scheme procedure calling conventions**, so closures,
named Scheme procedures and library procedures may be supplied directly;
do not wrap them in `js-closure`. To pass a raw native JavaScript callback
with native JavaScript argument semantics, use the normal
`js-invoke` promise methods instead. Each Scheme callback runs in a fresh
interpreter, sharing lexical captures and the ordinary Scheme global
environment, while maintaining its own evaluation stack.

`js-then` accepts an optional rejection handler; use `#f` in either
handler position to leave that settlement path unchanged. `js-catch` and
`js-finally` require a procedure. Fulfillment and rejection procedures
receive one argument; a cleanup procedure receives no arguments.

Callbacks may suspend using `js-await` or existing operations such as
`sleep`. Their chained promises wait until Scheme computation actually
finishes. Returning a promise adopts its settlement; returning the
internal Scheme unspecified-value sentinel yields JavaScript undefined.
Synchronous exceptions and errors raised during resumed callback
evaluation reject the chain.

```scheme
(js-await
  (js-finally
    (js-then 41 (lambda (value)
                  (sleep 0.01)
                  (+ value 1)))
    (lambda ()
      (console-log "Finished"))))
; => 42
```

`js-finally` preserves the original fulfillment value or rejection reason
when cleanup succeeds, and replaces it if cleanup fails. Cleanup's ordinary
return value is ignored.

#### Rejection and suspension

An awaited rejection terminates the pending Scheme evaluation, rather
than resuming with the error as a normal value. In a promise callback it
rejects the callback's returned promise with the original reason,
including primitive reasons. Outside those callbacks it reaches the
Interpreter's normal error handler; non-error rejection values are
reported as an error with the original reason in its `cause` property.
Use `js-catch` before awaiting when you want to recover from rejection.
This does not add new general-purpose Scheme exception syntax.

Existing synchronous `js-class` bodies still forbid suspension,
including `js-await`. Creating a promise without awaiting it is valid;
the method can return that promise. A rejected suspension will not
resume the class continuation, but asynchronous work already started is
not cancelled. The original interpreter, `js-closure`, timer and sleep
implementations are unchanged.

### Native JavaScript classes

`js-class` declares a Scheme-defined ECMAScript class. The percent-suffixed
Scheme identifier is bound to the actual JavaScript constructor, and the
PascalCase name becomes a browser global (e.g. `car%` becomes `Car`).

```scheme
(js-class car%
  (js-define (constructor name year)
    (js-set! this name name)
    (js-set! this year year))

  (js-define (get-age current-year)
    (- current-year (js-ref this year))))

(define my-car (js-new car% "Ford" 2020))
(console-log (js-invoke my-car get-age 2026)) ; 6
```

From JavaScript on the same page:

```javascript
const car = new Car("Ford", 2020);
console.log(car.getAge(2026)); // 6
console.log(car instanceof Car); // true
```

Methods are native, non-enumerable prototype methods. Kebab-case method names
become camelCase. Each method receives its actual JavaScript receiver as
`this`, can capture Scheme lexical state, and returns its final expression.
A constructor's Scheme return value is ignored. If no constructor is supplied,
the class uses an empty default constructor.

`js-define` is a member declaration inside `js-class`, not a separate
top-level macro. Parameter lists are fixed-arity, and `this` is reserved as
the implicit receiver. Duplicate methods (including camelCase collisions),
duplicate parameters, malformed members and global constructor name collisions
are rejected. A class name cannot be redeclared on the same page. Registered
classes are resolved directly by `js-new name%`, even if a same-named private
binding exists inside BiwaScheme. Other constructor forms retain upstream
semantics.

This initial class implementation is synchronous only. Scheme procedures that
suspend the interpreter (e.g. `sleep` or AJAX-based loading) are not supported
in constructor or method bodies. Suspension is rejected; pending external
operations may already have started, so it is not a cancellation mechanism.
Inheritance, static methods, accessors, rest parameters and explicit early
returns are not provided in this release.

### Sequential method invocation

`js-invoke*` follows Racket's `send*` model. It evaluates the receiver once,
invokes the methods sequentially on that same object, returns the last
result, and stops immediately on an exception.

```scheme
(js-invoke* element
  (set-attribute "id" "message")
  (set-attribute "class" "chat-message")
  (get-attribute "id"))
```

Each clause follows the ordinary `js-invoke` syntax, including string and
computed method names. At least one nonempty, proper method-call list is
required; dotted argument lists are not supported.

### Dynamic property names and first-class procedures

The extended property, method, constructor, object-literal and key-based inspection/manipulation calls are macros. An **unquoted identifier in the property
position is literal**, even if a variable of that name exists. Strings and
non-identifier expressions pass through to the original procedure.

For variable-based names, higher-order calls, or exact original procedure
semantics, use the native aliases:

```scheme
(define prop "className")
(native-js-set! element prop "message")
(native-js-ref element prop)

(define method "getElementById")
(native-js-invoke document method "chat")

(procedure? native-js-set!) ; => #t
(procedure? native-js-obj) ; => #t
```

The original procedures are retained unchanged under those aliases.
Other BiwaScheme operations, including `js-call`, `js-eval`,
and `..`, are not modified.

## Use from GitHub

1. Create an empty GitHub repository (for example, `biwascheme-interop`).
2. Extract this package and open the resulting directory.
3. Add and push its files, including the committed `dist/biwascheme.js`.
   The `node_modules` directory is not needed in the repository.
4. Tag the release `v0.8.3-interop.4` and push the tag.

For a new repository:

```sh
git init
git add .
git commit -m "Add BiwaScheme 0.8.3 interop distribution"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/biwascheme-interop.git
git push -u origin main
git tag v0.8.3-interop.4
git push origin v0.8.3-interop.4
```

Then use a versioned CDN URL in any project, substituting your username and
actual repository name:

```html
<script src="https://cdn.jsdelivr.net/gh/SmbdyRttn/biwascheme-interop@v0.8.3-interop.4/dist/biwascheme.js"></script>
```

The CDN example assumes a public GitHub repository. Using a release tag keeps
projects pinned to a specific version. For a private repository, serve the
built file from your own authorized web server instead.

## Development

Node.js 24.x is recommended (validated with 24.24.0). The jsdom 27.0.1
test dependency uses ESM-only dependencies, so older Node.js releases that
cannot load them through CommonJS require are not supported for testing.
The project is intentionally a small reproducible extension distribution,
not a full upstream source fork.

```sh
npm ci
npm run build
npm test
npm audit
```

This release upgrades jsdom from 26.1.0 to 27.0.1,
which permits the lockfile to resolve parse5 8.1.1, the patched release for
[GHSA-wp8c-jm64-5g84](https://github.com/advisories/GHSA-wp8c-jm64-5g84).
These dependencies are used for development and testing; neither jsdom
nor parse5 is bundled into the distributed browser script. The locked
tree reported zero vulnerabilities during validation. The unrelated
whatwg-encoding deprecation notice can still appear, and is not an audit
finding. No forced audit upgrade or package override was used.

The build uses the exact published `biwascheme@0.8.3` npm browser bundle.
It verifies its SHA-256 checksum and inserts the extension immediately before
the upstream browser initializer exports the interpreter and runs Scheme
scripts. The remaining upstream code is retained verbatim. A license notice is
included in the generated file.

The source for the extension is `src/interop.js`. Edit this source, then
rebuild the bundle rather than editing `dist/biwascheme.js` by hand.

### Tests

Default tests load the original and modified full browser bundles in jsdom,
including both automatic script modes, DOM interop, native aliases, dynamic
properties and constructors, invalid macros, single argument evaluation, and
the original reproduced failure. Chromium also tests the real EventSource
constructor and closes it immediately. Class and multi-invocation tests cover
native JavaScript interoperability, receiver identity, lexical closures,
validation, exception propagation, suspension rejection and sequential calls.
Object tests additionally cover literal and dynamic keys, malformed calls,
original constructor aliases, predicate classifications, DOM elements and
objects from other realms. Association-list tests cover key conversion,
shallow round trips, legacy procedure behavior, own data properties, and
malformed or cyclic lists. Property operation tests cover presence, deletion,
native key handling, evaluation counts, enumeration, getter semantics,
invalid arguments, DOM objects and cross-realm objects. Type inspection
checks native types, constructor identity, inheritance and cross-realm
behavior. Promise tests cover suspension, continuation resumption,
rejection, concurrent callbacks, cleanup and synchronous class safeguards.

The standard jsdom suite requires no Chromium installation. It skips only
the real EventSource browser-only test. An optional browser run uses
Playwright Chromium:

```sh
npx playwright install chromium
npm run test:browser
```

Alternatively, set the `CHROMIUM_PATH` environment variable to an existing
Chromium executable and run `npm run test:browser`.

For a manual browser check, serve the project directory, for example:

```sh
python -m http.server 8000
```

Open http://127.0.0.1:8000/examples/ in your browser. It should display
`Scheme: Hello, world!`. Open http://127.0.0.1:8000/examples/popup.html 
alongside an image.png to try the stream image popup widget.
Open http://127.0.0.1:8000/examples/classes.html
to try the native JavaScript class example (`Ford: 6 years old`).

## Version and attribution

Distribution version: **0.8.3-interop.4** (stable Interop 4 release).
The original `BiwaScheme.VERSION` continues to identify upstream
BiwaScheme 0.8.3; `BiwaScheme.InteropVersion` gives the distribution
version. See [RELEASE_NOTES.md](RELEASE_NOTES.md) for changes and
[VALIDATION.md](VALIDATION.md) for regression and dependency checks.

[BiwaScheme](https://github.com/biwascheme/biwascheme) is copyright Yutaka HARA
and is published under the MIT license. Its browser bundle includes jQuery
and Sizzle, also MIT-licensed. Their original copyright notices have been
preserved. See [LICENSE](LICENSE).

This is an unofficial modified browser distribution, not an upstream release.
