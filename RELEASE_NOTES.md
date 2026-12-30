# BiwaScheme Interop v0.8.3-interop.4

This stable release expands JavaScript interoperability for Scheme programs while preserving the original BiwaScheme 0.8.3 interpreter. It brings together the five validated development previews and the dependency-remediation update.

## Added

### JavaScript object construction and predicates

- Extended `js-obj` to accept bare Scheme-style property identifiers, converting kebab-case to camelCase automatically. Literal string keys and evaluated key expressions retain their existing semantics.
- Added `js-object?`, `js-plain-object?` and `js-array?` for JavaScript representation-level type checks.
- Preserved the original first-class object constructor as `native-js-obj`.

```scheme
(define settings
  (js-obj message-limit 50
          auto-scroll #t
          "data-id" "chat"))

(js-ref settings message-limit) ; => 50
(js-plain-object? settings)    ; => #t
```

### Association-list conversion

- Extended `alist->js-obj` to translate Scheme symbol keys into camelCase while preserving exact string keys.
- Added validation for malformed and cyclic association lists.
- Define own data properties safely, including keys such as `"__proto__"`, without invoking inherited property setters.
- Retained the original converter as `native-alist->js-obj`. The existing `js-obj->alist` operation remains unchanged.

Conversions are shallow and preserve value identity rather than recursively cloning objects.

### Property inspection and manipulation

Added the following operations:

| Procedure | Description |
| --- | --- |
| `js-has?` | Check own or inherited properties. |
| `js-has-own?` | Check own properties only. |
| `js-delete!` | Delete a property using native JavaScript reflection semantics. |
| `js-keys` | Return own enumerable string keys as a JavaScript array. |
| `js-values` | Return own enumerable string-keyed property values. |
| `js-entries` | Return own enumerable string-keyed entries as JavaScript arrays. |

The three key-based operations support Scheme-style property names and first-class `native-js-*` aliases.

### JavaScript type inspection

- Added `js-typeof`, returning native JavaScript type strings.
- Added `js-instanceof?`, including support for percent-suffixed constructor identifiers and Scheme-defined JavaScript classes.
- Added `native-js-instanceof?` for first-class calls and evaluated constructor operands.

```scheme
(define date (js-new date%))

(js-typeof date)             ; => "object"
(js-instanceof? date date%)  ; => #t
(js-instanceof? date array%) ; => #f
```

Native inheritance, custom `Symbol.hasInstance` behavior and cross-realm constructor identity are preserved.

### Promise interoperability

- `js-promise?` recognizes native JavaScript promises and thenables.
- `js-await` suspends Scheme evaluation and resumes it on fulfillment.
- `js-then`, `js-catch` and `js-finally` create native promise chains with Scheme procedure callbacks.
- Suspended callbacks resume independently, and promise chains wait for their eventual result.
- Rejection and callback errors propagate to the promise chain or interpreter error handler.
- Existing synchronous `js-class` bodies continue to reject suspension.

```scheme
(define response
  (js-await
    (js-invoke (js-eval "window") fetch "/config.json")))

(define config (js-await (js-invoke response json)))

(js-ref config message-limit)
```

JavaScript promises remain distinct from Scheme delayed promises. Promise callbacks use Scheme calling conventions; raw JavaScript callbacks can continue to use native method invocation through `js-invoke`.

## Security and development dependencies

- Updated the development-only jsdom dependency from 26.1.0 to 27.0.1.
- Updated its locked parse5 dependency from 7.3.0 to 8.1.1 to resolve [GHSA-wp8c-jm64-5g84](https://github.com/advisories/GHSA-wp8c-jm64-5g84).
- The locked dependency tree reported zero vulnerabilities during validation.
- Neither jsdom nor parse5 is included in the distributed browser bundle.
- Node.js 24.x is recommended for development and regression testing.

## Compatibility

- Upstream BiwaScheme remains at version 0.8.3; the distribution reports `BiwaScheme.InteropVersion === "0.8.3-interop.4"`.
- Existing property/method interop, percent-suffixed constructors, `js-class` and `js-invoke*` are retained.
- Existing string and computed property forms remain supported. Use `native-js-obj` for original first-class object-construction behavior and `native-alist->js-obj` for the original association-list conversion behavior.
- No upstream interpreter changes or additional runtime dependencies.

## Validation

- All 62 regression groups retained.
- 61 applicable tests passed, zero failed, one expected browser-only EventSource test skipped.
- The dependency-remediated baseline was validated on Windows and Linux; the final versioned package was rebuilt and tested on Linux.
- Clean npm installation and audit: zero reported vulnerabilities.
- The exact upstream bundle checksum was verified, and the distribution was rebuilt reproducibly.
- Stable-release functional source is identical to the validated dependency-remediated baseline apart from the version string.

The real EventSource browser-only test is not part of the default jsdom run. See `VALIDATION.md` for detailed results.

## Usage

Replace the previous Interop browser script with the supplied `dist/biwascheme.js` or, once the release tag is published, use the versioned CDN URL:

```html
<script src="https://cdn.jsdelivr.net/gh/SmbdyRttn/BiwaScheme-Interop@v0.8.3-interop.4/dist/biwascheme.js"></script>
```

Do not load the upstream and Interop browser bundles together.
