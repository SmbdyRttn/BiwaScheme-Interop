# BiwaScheme Interop

A custom browser distribution of **BiwaScheme 0.8.3** with Scheme-style
JavaScript property and method names. It requires no separate Scheme extension
file and no changes to the rest of the interpreter.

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

Bare property and method identifiers are converted from kebab-case to
camelCase (a hyphen followed by a lowercase ASCII letter becomes the
uppercase letter). Existing camelCase identifiers are unchanged. String
property names are passed through exactly:

```scheme
(js-set! element "className" "message")
(js-ref obj "data-key")    ; exact hyphenated property
```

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

The extended property, method and constructor calls are macros. An **unquoted identifier in the property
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
```

The original procedures are retained unchanged under those aliases.
Other BiwaScheme operations, including `js-call`, `js-eval`,
and `..`, are not modified.

## Use from GitHub

1. Create an empty GitHub repository (for example, `biwascheme-interop`).
2. Extract this package and open the resulting directory.
3. Add and push its files, including the committed `dist/biwascheme.js`.
   The `node_modules` directory is not needed in the repository.
4. Tag the release `v0.8.3-interop.3` and push the tag.

For a new repository:

```sh
git init
git add .
git commit -m "Add BiwaScheme 0.8.3 interop distribution"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/biwascheme-interop.git
git push -u origin main
git tag v0.8.3-interop.3
git push origin v0.8.3-interop.3
```

Then use a versioned CDN URL in any project, substituting your username and
actual repository name:

```html
<script src="https://cdn.jsdelivr.net/gh/SmbdyRttn/biwascheme-interop@v0.8.3-interop.3/dist/biwascheme.js"></script>
```

The CDN example assumes a public GitHub repository. Using a release tag keeps
projects pinned to a specific version. For a private repository, serve the
built file from your own authorized web server instead.

## Development

Node.js 22 or newer is recommended. The project is intentionally a small
reproducible extension distribution, not a full upstream source fork.

```sh
npm ci
npm run build
npm test
```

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

The same suite can be run using Playwright Chromium:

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

Distribution version: **0.8.3-interop.3**. The original `BiwaScheme.VERSION`
continues to identify the upstream version; `BiwaScheme.InteropVersion` gives
the distribution version.

[BiwaScheme](https://github.com/biwascheme/biwascheme) is copyright Yutaka HARA
and is published under the MIT license. Its browser bundle includes jQuery
and Sizzle, also MIT-licensed. Their original copyright notices have been
preserved. See [LICENSE](LICENSE).

This is an unofficial modified browser distribution, not an upstream release.
