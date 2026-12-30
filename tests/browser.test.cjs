const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { before, after, test } = require("node:test");
const { JSDOM } = require("jsdom");
const useBrowser = process.env.TEST_BROWSER === "1" || process.argv.includes("--browser");

const root = path.resolve(__dirname, "..");
const upstreamPath = path.join(path.dirname(require.resolve("biwascheme/package.json")), "release", "biwascheme.js");
const customPath = path.join(root, "dist", "biwascheme.js");

let server;
let browser;
let origin;

before(async () => {
  server = http.createServer((request, response) => {
    const routes = {
      "/upstream/biwascheme.js": upstreamPath,
      "/custom/biwascheme.js": customPath,
      "/examples/": path.join(root, "examples", "index.html"),
      "/examples/classes.html": path.join(root, "examples", "classes.html"),
      "/dist/biwascheme.js": customPath
    };

    if (routes[request.url]) {
      response.setHeader("Content-Type", request.url.endsWith(".js") ? "text/javascript" : "text/html");
      response.end(fs.readFileSync(routes[request.url]));
      return;
    }

    const bundle = request.url === "/baseline" ? "upstream" : "custom";
    const legacy = request.url === "/legacy";
    const automatic = request.url === "/automatic";
    const startup = '(js-set! (js-eval "document.body") class-name "startup-ok")';
    response.setHeader("Content-Type", "text/html");
    response.end('<!doctype html><html><head><meta charset="utf-8"></head><body>' +
      '<div id="message"></div>' +
      '<script src="/' + bundle + '/biwascheme.js">' + (legacy ? startup : "") + '</script>' +
      (automatic ? '<script type="text/biwascheme">' + startup + '</script>' : "") +
      '</body></html>');
  });

  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = "http://127.0.0.1:" + server.address().port;

  if (useBrowser) {
    const { chromium } = require("playwright");
    const executablePath = process.env.CHROMIUM_PATH || undefined;
    browser = await chromium.launch({ headless: true, executablePath });
  }
});

after(async () => {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
});

async function inPage(route, operation) {
  if (useBrowser) {
    const page = await browser.newPage();
    try {
      await page.goto(origin + route);
      return await operation(page);
    } finally {
      await page.close();
    }
  }

  const dom = await JSDOM.fromURL(origin + route, {
    resources: "usable",
    runScripts: "dangerously"
  });

  try {
    if (dom.window.document.readyState !== "complete") {
      await new Promise(resolve => dom.window.addEventListener("load", resolve, { once: true }));
    }

    const page = {
      evaluate: async (callback, argument) => {
        const fn = dom.window.eval("(" + callback.toString() + ")");
        const result = await fn(argument);
        return JSON.parse(JSON.stringify(result));
      }
    };
    return await operation(page);
  } finally {
    dom.window.close();
  }
}

async function run(page, source) {
  return page.evaluate(code => new Promise(resolve => {
    const interpreter = new BiwaScheme.Interpreter(error => resolve({ error: error.message }));
    try {
      interpreter.evaluate(code, result => resolve({ result: BiwaScheme.to_write(result) }));
    } catch (error) {
      resolve({ error: error.message });
    }
  }), source);
}

async function value(page, source, expected) {
  assert.deepEqual(await run(page, source), { result: expected });
}

test("original failure reproduced on untouched upstream", async () => {
  await inPage("/baseline", async page => {
    assert.match((await run(page, '(js-set! (js-obj) class-name "message")')).error, /unbound symbol/i);
  });
});

const legacyCases = [
  ['(+ 1 2 3)', '6'],
  ['(map (lambda (x) (* x x)) (list 1 2 3))', '(1 4 9)'],
  ['(let ((o (js-obj))) (js-set! o "textContent" "hello") (js-ref o "textContent"))', '"hello"'],
  ['(js-ref (js-obj "className" "message") \'className)', '"message"'],
  [`(js-ref (js-eval "['zero','one']") 1)`, '"one"'],
  [`(js-invoke "hello" "toUpperCase")`, '"HELLO"']
];

test("legacy string and expression forms and Scheme baseline match upstream", async () => {
  const baseline = await inPage("/baseline", async page => {
    const results = [];
    for (const [source, expected] of legacyCases) {
      const actual = await run(page, source);
      assert.deepEqual(actual, { result: expected });
      results.push(actual);
    }
    return results;
  });

  await inPage("/custom", async page => {
    for (const [index, [source]] of legacyCases.entries()) {
      assert.deepEqual(await run(page, source), baseline[index]);
    }
  });
});

test("js-obj supports bare keys, exact string keys, computed keys, and nested objects", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (let* ((dynamic-key "computed-key")
             (obj (js-obj class-name "message"
                          "text-content" "exact"
                          (begin dynamic-key) 42
                          nested-object (js-obj user-name "Kiff")
                          symbol-value 'hello)))
        (list (js-ref obj class-name)
              (js-ref obj "text-content")
              (js-ref obj "computed-key")
              (js-ref (js-ref obj nested-object) user-name)
              (js-ref obj symbol-value)))
    `, '("message" "exact" 42 "Kiff" hello)');
    await value(page, '(js-ref (js-obj "key" 1 "key" 2) "key")', '2');
    await value(page, '(js-ref (js-obj alreadyCamel 3) "alreadyCamel")', '3');
    await value(page, '(js-ref (js-obj key-name 1 "keyName" 2) key-name)', '2');
  });
});

test("native-js-obj preserves first-class calls and original variable key semantics", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (let ((key "raw-key"))
        (list (procedure? native-js-obj)
              (js-ref (native-js-obj key 7) "raw-key")
              (js-ref (apply native-js-obj '("raw-key" 8)) "raw-key")
              (js-ref (js-obj key 9) "key")))
    `, '(#t 7 8 9)');
    await value(page, '(js-undefined? (js-ref (native-js-obj) "absent"))', '#t');
  });
});

test("js-obj evaluates computed keys and values once and rejects malformed calls", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (let ((key-count 0) (value-count 0))
        (let ((obj (js-obj (begin (set! key-count (+ key-count 1)) "x")
                           (begin (set! value-count (+ value-count 1)) 4))))
          (list key-count value-count (js-ref obj "x"))))
    `, '(1 1 4)');
    assert.match((await run(page, '(js-obj key)')).error, /even/);
    assert.match((await run(page, '(js-obj key . value)')).error, /proper list/);
    assert.match((await run(page, '(js-obj 123 "value")')).error, /string required/);
  });
});

test("js-object? recognizes JavaScript objects and functions, not primitives or Scheme sentinels", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (map js-object?
           (list (js-obj) (js-eval "[]") (js-new date% 0)
                 (js-eval "(() => 1)") (js-eval "Object.create(null)")
                 (js-eval "null") (js-eval "undefined")
                 #f 42 "text" (js-eval "Symbol('x')") (js-eval "1n")
                 '() (if #f 1) (eof-object)))
    `, '(#t #t #t #t #t #f #f #f #f #f #f #f #f #f #f)');
    await value(page, '(procedure? js-object?)', '#t');
  });
});

test("js-plain-object? and js-array? distinguish objects, arrays, class instances and functions", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (let ((values (list (js-obj)
                          (js-eval "JSON.parse('{}')")
                          (js-eval "Object.create(null)")
                          (js-eval "[]")
                          (vector 1 2)
                          (js-new date% 0)
                          (js-eval "(() => 1)")
                          (js-eval "Object.create({})")
                          (js-eval "null")
                          (js-eval "undefined")
                          '() (if #f 1))))
        (list (map js-plain-object? values)
              (map js-array? values)))
    `, '((#t #t #t #f #f #f #f #f #f #f #f #f) (#f #f #f #t #t #f #f #f #f #f #f #f))');
    await value(page, '(js-class widget%) (list (js-object? (js-new widget%)) (js-plain-object? (js-new widget%)))', '(#t #f)');
    for (const predicate of ["js-object?", "js-plain-object?", "js-array?"]) {
      assert.match((await run(page, `(${predicate})`)).error, /argument/i);
    }
  });
});

test("object predicates work with DOM elements and objects from another realm", async () => {
  await inPage("/custom", async page => {
    await page.evaluate(() => {
      const frame = document.createElement("iframe");
      document.body.appendChild(frame);
      window.foreignObject = new frame.contentWindow.Object();
      window.foreignArray = new frame.contentWindow.Array();
      return true;
    });
    await value(page, '(list (js-object? (js-eval "document.body")) (js-plain-object? (js-eval "document.body")))', '(#t #f)');
    await value(page, '(list (js-object? (js-eval "foreignObject")) (js-plain-object? (js-eval "foreignObject")) (js-array? (js-eval "foreignArray")) (js-plain-object? (js-eval "foreignArray")))', '(#t #t #t #f)');
  });
});

test("alist->js-obj converts Scheme symbol keys and retains exact strings", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (let ((obj (alist->js-obj '((class-name . "message")
                                 ("data-id" . 42)
                                 (alreadyCamel . #t)
                                 (7 . "seven")
                                 (text-content . "first")
                                 ("textContent" . "last")))))
        (list (js-ref obj class-name)
              (js-ref obj "data-id")
              (js-ref obj "alreadyCamel")
              (js-ref obj "7")
              (js-ref obj text-content)))
    `, '("message" 42 #t "seven" "last")');
    await value(page, '(js-obj->alist (alist->js-obj (quote ())))', '()');
    await value(page, '(procedure? alist->js-obj)', '#t');
  });
});

test("native-alist->js-obj preserves original procedure and symbol coercion", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (list (procedure? native-alist->js-obj)
            (js-ref (apply native-alist->js-obj (list '((class-name . 7)))) "'class-name")
            (js-ref (native-alist->js-obj '(("data-id" . 8))) "data-id"))
    `, '(#t 7 8)');
  });
});

test("alist conversion is a shallow lossless round trip for enumerable own string keys", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (let* ((nested (js-obj nested-key 7))
             (array (js-eval "[1,2]"))
             (original (js-obj "mixed-case" nested
                               array array
                               empty (js-eval "null")
                               missing (js-eval "undefined")
                               bool #f
                               list-value '(a b)))
             (entries (js-obj->alist original))
             (copy (alist->js-obj entries)))
        (list (equal? entries (js-obj->alist copy))
              (eq? nested (js-ref copy "mixed-case"))
              (eq? array (js-ref copy array))
              (js-null? (js-ref copy empty))
              (js-undefined? (js-ref copy missing))
              (js-ref copy bool)
              (js-ref copy list-value)))
    `, '(#t #t #t #t #t #f (a b))');
    await value(page, `
      (js-obj->alist
        (js-eval "Object.defineProperty(Object.assign(Object.create({inherited: 1}), {own: 2, [Symbol('native')]: 3}), 'hidden', {value: 4})"))
    `, '(("own" . 2))');
    await value(page, '(js-obj->alist (js-eval "undefined"))', '()');
  });
});

test("alist->js-obj stores __proto__ as an own data property without changing the prototype", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (define original
        (js-eval "JSON.parse('{\\"__proto__\\":{\\"custom\\":true},\\"normal\\":1}')"))
      (define copy (alist->js-obj (js-obj->alist original)))
      (list (equal? (js-obj->alist original) (js-obj->alist copy))
            (js-invoke (js-eval "Object") has-own copy "__proto__")
            (eq? (js-invoke (js-eval "Object") get-prototype-of copy)
                 (js-eval "Object.prototype"))
            (js-undefined? (js-ref copy custom))
            (js-ref (js-ref copy "__proto__") custom))
    `, '(#t #t #t #t #t)');
    assert.deepEqual(await page.evaluate(() => {
      const result = new BiwaScheme.Interpreter().evaluate('(alist->js-obj \'(("__proto__" . 8)))');
      const descriptor = Object.getOwnPropertyDescriptor(result, "__proto__");
      return [descriptor.value, descriptor.enumerable, descriptor.writable, descriptor.configurable];
    }), [8, true, true, true]);
  });
});

test("alist->js-obj rejects malformed and cyclic lists instead of synthesizing invalid entries", async () => {
  await inPage("/custom", async page => {
    assert.match((await run(page, "(alist->js-obj '(42))")).error, /key-value pair/);
    assert.match((await run(page, "(alist->js-obj '((key . 1) . invalid))")).error, /proper association list/);
    assert.match((await run(page, "(let ((entries (list (cons 'key 1)))) (set-cdr! entries entries) (alist->js-obj entries))")).error, /proper association list/);
    assert.match((await run(page, "(alist->js-obj)")).error, /argument/);
    await value(page, '(js-ref (alist->js-obj (list (cons "empty" (quote ())))) "empty")', '()');
  });
});

test("property presence distinguishes inherited, own, missing and undefined-valued properties", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (let ((obj (js-eval "Object.defineProperty(Object.assign(Object.create({inheritedKey: 1}), {ownKey: undefined}), 'hiddenKey', {value: 2})")))
        (list (js-has? obj inherited-key)
              (js-has-own? obj inherited-key)
              (js-has? obj own-key)
              (js-has-own? obj own-key)
              (js-has? obj hidden-key)
              (js-has-own? obj hidden-key)
              (js-has? obj missing-key)
              (js-has-own? obj missing-key)))
    `, '(#t #f #t #t #t #t #f #f)');
    await value(page, '(let ((o (js-eval "Object.create(null)"))) (list (js-has? o to-string) (js-has-own? o to-string)))', '(#f #f)');
    await value(page, '(let ((o (js-eval "Object.defineProperty({}, \'x\', {get() {throw Error(\'getter called\')}})"))) (list (js-has? o x) (js-has-own? o x)))', '(#t #t)');
  });
});

test("property operations support exact strings, computed keys, numeric indices and native symbols", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (let* ((key "raw-key")
             (symbol-key (js-eval "Symbol('marker')"))
             (obj (js-obj "raw-key" 1 key 2))
             (array (js-eval "[10,20]")))
        (js-invoke (js-eval "Object") define-property obj (begin symbol-key)
                   (js-obj value 3 configurable #t))
        (let* ((literal (js-has? obj key))
               (exact (js-has-own? obj "raw-key"))
               (computed (js-has? obj (begin key)))
               (number-key (js-has-own? array 0))
               (symbol-present (js-has-own? obj (begin symbol-key)))
               (symbol-deleted (js-delete! obj (begin symbol-key))))
          (list literal exact computed number-key symbol-present symbol-deleted
                (js-has? obj (begin symbol-key)))))
    `, '(#t #t #t #t #t #t #f)');
  });
});

test("js-delete! returns the native boolean result and leaves inherited or nonconfigurable properties intact", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (let* ((obj (js-eval "Object.defineProperty(Object.assign(Object.create({inheritedKey: 1}), {ownKey: 2}), 'fixedKey', {value: 3})"))
             (deleted (js-delete! obj own-key))
             (own-gone (not (js-has? obj own-key)))
             (missing (js-delete! obj missing-key))
             (fixed (js-delete! obj fixed-key))
             (inherited (js-delete! obj inherited-key)))
        (list deleted own-gone missing fixed inherited
              (js-has-own? obj fixed-key)
              (js-has? obj inherited-key)
              (js-has-own? obj inherited-key)))
    `, '(#t #t #t #f #t #t #t #f)');
    await value(page, '(let* ((o (js-obj "raw-key" 1)) (deleted (js-delete! o "raw-key"))) (list deleted (js-has-own? o "raw-key")))', '(#t #f)');
  });
});

test("property operations evaluate receiver and computed key once and expose first-class native aliases", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (let ((obj (js-obj name "test"))
            (receivers 0)
            (keys 0))
        (let ((receiver (lambda () (set! receivers (+ receivers 1)) obj))
              (key (lambda () (set! keys (+ keys 1)) "name")))
          (let* ((present (js-has? (receiver) (key)))
                 (own (js-has-own? (receiver) (key)))
                 (deleted (js-delete! (receiver) (key))))
            (list receivers keys present own deleted))))
    `, '(3 3 #t #t #t)');
    await value(page, `
      (let* ((obj (js-obj "raw-key" 1))
             (key "raw-key")
             (present (native-js-has? obj key))
             (own (apply native-js-has-own? (list obj key)))
             (deleted (native-js-delete! obj key)))
        (list (procedure? native-js-has?)
              (procedure? native-js-has-own?)
              (procedure? native-js-delete!)
              present own deleted (js-has? obj "raw-key")))
    `, '(#t #t #t #t #t #t #f)');
  });
});

test("js-keys, js-values and js-entries return native arrays of own enumerable string properties", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (let* ((obj (js-eval "Object.defineProperty(Object.assign(Object.create({inherited: 9}), {b: 2, 10: 10, 2: 2, a: 1, [Symbol('native')]: 8}), 'hidden', {value: 7})"))
             (keys (js-keys obj))
             (values (js-values obj))
             (entries (js-entries obj)))
        (list (js-array? keys)
              (js-array? values)
              (js-array? entries)
              (js-array? (js-ref entries 0))
              (js-array->list keys)
              (js-array->list values)
              (map js-array->list (js-array->list entries))))
    `, '(#t #t #t #t ("2" "10" "b" "a") (2 10 2 1) (("2" 2) ("10" 10) ("b" 2) ("a" 1)))');
    await value(page, `
      (let* ((nested (js-obj key 1))
             (obj (js-obj nested nested))
             (values (js-values obj))
             (entries (js-entries obj)))
        (list (eq? nested (js-ref values 0))
              (eq? nested (js-ref (js-ref entries 0) 1))
              (procedure? js-keys)
              (procedure? js-values)
              (procedure? js-entries)))
    `, '(#t #t #t #t #t)');
    await value(page, '(list (js-array->list (js-keys (js-obj))) (js-array->list (js-values (js-obj))) (js-array->list (js-entries (js-obj))))', '(() () ())');
  });
});

test("property enumeration reads getter values only when requested", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (define object
        (js-eval "(() => {let reads = 0; const o = {get sampleValue() {return ++reads;}}; Object.defineProperty(o, 'reads', {get() {return reads;}}); return o;})()"))
      (let* ((present (js-has? object sample-value))
             (own (js-has-own? object sample-value))
             (keys (js-array->list (js-keys object)))
             (before (js-ref object reads))
             (values (js-array->list (js-values object)))
             (entries (map js-array->list (js-array->list (js-entries object))))
             (after (js-ref object reads)))
        (list present own keys before values entries after))
    `, '(#t #t ("sampleValue") 0 (1) (("sampleValue" 2)) 2)');
  });
});

test("property procedures preserve native target behavior and reject malformed arity", async () => {
  await inPage("/custom", async page => {
    await value(page, '(list (js-has-own? "ab" 0) (js-array->list (js-keys "ab")) (js-array->list (js-values "ab")))', '(#t ("0" "1") ("a" "b"))');
    for (const name of ["js-has?", "js-has-own?", "js-delete!"]) {
      assert.match((await run(page, `(${name} (js-obj))`)).error, /incorrect number of arguments/);
      assert.match((await run(page, `(${name} (js-obj) . key)`)).error, /proper list/);
      assert.equal(typeof (await run(page, `(${name} (js-eval "null") "key")`)).error, "string");
    }
    for (const name of ["js-keys", "js-values", "js-entries"]) {
      assert.match((await run(page, `(${name})`)).error, /argument/);
      assert.equal(typeof (await run(page, `(${name} (js-eval "undefined"))`)).error, "string");
    }
    assert.equal(typeof (await run(page, '(js-has? "ab" 0)')).error, "string");
    assert.equal(typeof (await run(page, '(js-delete! 1 "x")')).error, "string");
  });
});

test("property inspection and deletion work on DOM elements and cross-realm objects", async () => {
  await inPage("/custom", async page => {
    await page.evaluate(() => {
      const frame = document.createElement("iframe");
      document.body.appendChild(frame);
      window.foreignProperties = new frame.contentWindow.Object();
      window.foreignProperties.itemName = "foreign";
      return true;
    });
    await value(page, `
      (let ((element (js-invoke (js-eval "document") create-element "div")))
        (js-set! element custom-field 42)
        (let* ((tag (js-has? element tag-name))
               (tag-own (js-has-own? element tag-name))
               (expando (js-has-own? element custom-field))
               (deleted (js-delete! element custom-field)))
          (list tag tag-own expando deleted (js-has? element custom-field))))
    `, '(#t #f #t #t #f)');
    await value(page, `
      (let* ((obj (js-eval "foreignProperties"))
             (present (js-has-own? obj item-name))
             (entries (map js-array->list (js-array->list (js-entries obj))))
             (deleted (js-delete! obj item-name)))
        (list present entries deleted (js-has? obj item-name)))
    `, '(#t (("itemName" "foreign")) #t #f)');
  });
});

test("js-typeof returns native JavaScript type strings without converting representations", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (map js-typeof
           (list 42 "text" #t
                 (js-eval "undefined") (js-eval "null")
                 (js-obj) (js-eval "[]")
                 (js-eval "Symbol('key')") (js-eval "1n")
                 (js-eval "(() => 1)")
                 '() (if #f 1) (eof-object) (js-eval "BiwaScheme.undef")))
    `, '("number" "string" "boolean" "undefined" "object" "object" "object" "symbol" "bigint" "function" "object" "undefined" "object" "object")');
    await value(page, '(procedure? js-typeof)', '#t');
    for (const source of ["(js-typeof)", "(js-typeof 1 2)"]) {
      assert.match((await run(page, source)).error, /argument/i);
    }
  });
});

test("js-instanceof? resolves percent-suffixed built-in constructors and respects prototype inheritance", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (let ((date (js-new date% 0))
            (array (js-eval "[]"))
            (url (js-new url% "https://example.com/"))
            (child (js-eval "new (class extends Date {})()")))
        (list (js-instanceof? date date%)
              (js-instanceof? date object%)
              (js-instanceof? date array%)
              (js-instanceof? array array%)
              (js-instanceof? array object%)
              (js-instanceof? url URL%)
              (js-instanceof? url url%)
              (js-instanceof? child date%)
              (js-instanceof? 42 number%)
              (js-instanceof? "text" string%)
              (js-instanceof? (js-new number% 42) number%)
              (js-instanceof? (js-eval "null") object%)
              (js-instanceof? (js-eval "undefined") object%)))
    `, '(#t #t #f #t #t #t #t #t #f #f #t #f #f)');
  });
});

test("js-instanceof? works with registered Scheme classes and dynamically supplied constructors", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (js-class port%)
      (define instance (js-new port%))
      (define ctor (js-eval "Date"))
      (define date (js-new date% 0))
      (list (js-instanceof? instance port%)
            (js-instanceof? instance (js-eval "globalThis.Port"))
            (js-instanceof? date port%)
            (js-instanceof? date ctor)
            (js-instanceof? date (begin ctor))
            (js-instanceof? date (js-eval "Date"))
            (procedure? native-js-instanceof?)
            (apply native-js-instanceof? (list instance port%)))
    `, '(#t #t #f #t #t #t #t #t)');
    await value(page, '(let ((ctor% (js-eval "Date"))) (native-js-instanceof? (js-new date%) ctor%))', '#t');
    // A registered class remains authoritative when the global is reassigned.
    await value(page, `
      (js-eval "globalThis.Port = Date")
      (list (js-instanceof? instance port%)
            (js-instanceof? instance (js-eval "globalThis.Port")))
    `, '(#t #f)');
  });
});

test("js-instanceof? preserves Symbol.hasInstance behavior and native failures", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (let ((matcher (js-eval "({[Symbol.hasInstance](value) {return value === 42;}})")))
        (list (js-instanceof? 42 matcher)
              (js-instanceof? 43 matcher)))
    `, '(#t #f)');
    assert.match((await run(page, '(js-instanceof? 42 (js-eval "({[Symbol.hasInstance]() {throw Error(\'custom failure\')}})"))')).error, /custom failure/);
    for (const source of [
      '(js-instanceof? 1 "Number")',
      '(js-instanceof? 1 42)',
      '(js-instanceof? 1 (js-eval "null"))',
      '(js-instanceof? (js-obj) (js-obj))',
      '(js-instanceof? (js-obj) (js-eval "(() => 1)"))'
    ]) {
      assert.match((await run(page, source)).error, /instanceof|prototype/i);
    }
    assert.match((await run(page, '(js-instanceof? 1 missing-interop-constructor%)')).error, /unknown JavaScript constructor/);
    assert.match((await run(page, '(js-instanceof? 1 %)')).error, /invalid constructor identifier/);
    for (const source of ['(js-instanceof? 1)', '(js-instanceof? 1 object% 3)', '(native-js-instanceof? 1)']) {
      assert.match((await run(page, source)).error, /argument/i);
    }
    assert.match((await run(page, '(js-instanceof? 1 . object%)')).error, /proper list/);
  });
});

test("js-instanceof? and js-typeof evaluate each operand exactly once", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (let ((target-count 0) (ctor-count 0) (type-count 0))
        (let* ((result (js-instanceof?
                        (begin (set! target-count (+ target-count 1)) (js-new date%))
                        (begin (set! ctor-count (+ ctor-count 1)) (js-eval "Date"))))
               (type (js-typeof (begin (set! type-count (+ type-count 1)) 1))))
          (list result type target-count ctor-count type-count)))
    `, '(#t "number" 1 1 1)');
  });
});

test("js-instanceof? honors actual DOM inheritance and realm identity", async () => {
  await inPage("/custom", async page => {
    await page.evaluate(() => {
      const frame = document.createElement("iframe");
      document.body.appendChild(frame);
      window.foreignArray = new frame.contentWindow.Array();
      window.foreignArrayConstructor = frame.contentWindow.Array;
      return true;
    });
    await value(page, `
      (let ((body (js-eval "document.body"))
            (array (js-eval "foreignArray")))
        (list (js-instanceof? body html-element%)
              (js-instanceof? body element%)
              (js-instanceof? body node%)
              (js-instanceof? body array%)
              (js-instanceof? array array%)
              (js-instanceof? array (js-eval "foreignArrayConstructor"))
              (js-array? array)
              (js-typeof body)))
    `, '(#t #t #t #f #f #t #t "object")');
  });
});

test("js-promise? recognizes JavaScript thenables without confusing Scheme delayed promises", { timeout: 5000 }, async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (map js-promise?
        (list (js-eval "Promise.resolve(1)")
              (js-eval "({then(resolve) {resolve(1)}})")
              (js-eval "Object.assign(() => 1, {then() {}})")
              (js-obj then #f) (js-obj)
              (js-eval "null") (js-eval "undefined")
              1 "text" '() (make-promise 1)))
    `, '(#t #t #t #f #f #f #f #f #f #f #f)');
    await value(page, '(list (promise? (make-promise 4)) (force (make-promise 4)) (promise? (js-eval "Promise.resolve(4)")) (procedure? js-promise?))', '(#t 4 #f #t)');
    await value(page, '(let ((p (js-eval "({then() {throw Error(\'must not call\')}})"))) (js-promise? p))', '#t');
  });
});

test("js-await suspends asynchronously and resumes the same interpreter once", { timeout: 5000 }, async () => {
  await inPage("/custom", async page => {
    assert.deepEqual(await page.evaluate(async () => {
      const events = [];
      const interpreter = new BiwaScheme.Interpreter(error => { throw error; });
      let release;
      window.awaitedInput = new Promise(resolve => { release = resolve; });
      const done = new Promise(resolve => {
        const pause = interpreter.evaluate(
          '(define awaited-value (js-await (js-eval "awaitedInput"))) (+ awaited-value 2)',
          value => { events.push(value); resolve(); });
        events.push(pause instanceof BiwaScheme.Pause);
      });
      events.push("before-resolution");
      release(40);
      await done;
      return events;
    }), [true, "before-resolution", 42]);

    await value(page, `
      (let* ((count 0)
             (first (js-await (begin (set! count (+ count 1)) 7)))
             (second (js-await (js-eval "Promise.resolve(8)")))
             (third (js-await (js-eval "({then(resolve) {resolve(9); resolve(99)}})"))))
        (list first second third count))
    `, '(7 8 9 1)');
    await value(page, `
      (let* ((obj (js-obj value 3))
             (p (js-invoke (js-eval "Promise") resolve obj)))
        (list (eq? obj (js-await p))
              (js-null? (js-await (js-eval "Promise.resolve(null)")))
              (js-undefined? (js-await (js-eval "Promise.resolve(undefined)")))
              (js-await #f)))
    `, '(#t #t #t #f)');
  });
});

test("js-await routes rejection and resumed computation errors to the interpreter error handler", { timeout: 5000 }, async () => {
  await inPage("/custom", async page => {
    assert.deepEqual(await page.evaluate(async () => {
      const reason = new Error("await failed");
      window.awaitFailure = reason;
      window.awaitAfter = 0;
      const errors = [];
      let completions = 0;
      const done = new Promise(resolve => {
        const interpreter = new BiwaScheme.Interpreter(error => {
          errors.push([error === reason, error.message]);
          resolve();
        });
        interpreter.evaluate(
          '(js-await (js-eval "Promise.reject(awaitFailure)")) (js-eval "awaitAfter++")',
          () => { completions++; resolve(); });
      });
      await done;
      await new Promise(resolve => setTimeout(resolve, 15));
      return [errors, completions, window.awaitAfter];
    }), [[[true, "await failed"]], 0, 0]);

    assert.match((await run(page, '(js-await (js-eval "Promise.reject(\'rejected string\')"))')).error, /rejected string/);
    assert.match((await run(page, '(js-await (js-eval "Promise.reject(undefined)"))')).error, /undefined/);
    assert.match((await run(page, '(js-await (js-eval "({get then() {throw Error(\'then getter failed\')}})"))')).error, /then getter failed/);
    assert.match((await run(page, '(js-await 1) (raise "after await")')).error, /after await/);
    await value(page, '(+ 1 2)', '3');
  });
});

test("js-then chains Scheme procedures, preserves values and adopts returned promises", { timeout: 5000 }, async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (let* ((p (js-then 6 (lambda (value) (* value 7))))
             (q (js-then p number->string))
             (r (js-then q (lambda (value)
                             (js-invoke (js-eval "Promise") resolve value)))))
        (list (js-promise? p) (js-instanceof? q promise%) (js-await r)))
    `, '(#t #t "42")');
    await value(page, '(js-await (apply js-then (list 3 (lambda (x) (* x 2)))))', '6');
    await value(page, '(js-await (js-then 42 #f))', '42');
    await value(page, '(js-undefined? (js-await (js-then 1 (lambda (x) (define y x) (set! y 2)))))', '#t');
  });
});

test("js-then waits for suspended Scheme callbacks and isolates concurrent continuations", { timeout: 5000 }, async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (let* ((fn (lambda (x)
                   (let ((y (+ x 1)))
                     (sleep 0.01)
                     (js-await (js-invoke (js-eval "Promise") resolve y))
                     (* y 2))))
             (p1 (js-then 3 fn))
             (p2 (js-then 9 fn))
             (both (js-invoke (js-eval "Promise") all
                              (list->js-array (list p1 p2)))))
        (js-array->list (js-await both)))
    `, '(8 20)');

    await value(page, `
      (let ((count 0))
        (let* ((p (js-then 3 (lambda (x)
                               (js-await x)
                               (js-await (+ x 1))
                               (set! count (+ count 1))
                               (+ x 2))))
               (first (js-await p))
               (second (js-await p)))
          (list first second count)))
    `, '(5 5 1)');
  });
});

test("js-catch recovers from rejection and skips fulfilled promises", { timeout: 5000 }, async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (let* ((reason (js-obj code 17))
             (p (js-invoke (js-eval "Promise") reject reason))
             (recovered (js-catch p (lambda (e)
                                     (js-await 0)
                                     (if (eq? e reason) (js-ref e code) -1))))
             (result (js-await recovered)))
        (list result
              (js-await (js-catch 7 (lambda (e) (raise "must not run"))))
              (js-await (js-then (js-eval "Promise.reject(9)") #f (lambda (e) (+ e 1))))))
    `, '(17 7 10)');
    await value(page, '(js-await (js-catch (js-then (js-eval "Promise.reject(3)") (lambda (x) (raise "must not run"))) (lambda (e) (+ e 4))))', '7');
    await value(page, '(js-await (js-catch (js-then (js-eval "Promise.reject(3)") #f #f) (lambda (e) e)))', '3');
  });
});

test("promise callback errors before and after suspension reject their native chains", { timeout: 5000 }, async () => {
  await inPage("/custom", async page => {
    for (const body of [
      '(raise "callback failed")',
      '(sleep 0.001) (raise "callback failed")',
      '(js-await 1) (raise "callback failed")'
    ]) {
      const source = `(js-await (js-then 1 (lambda (x) ${body})))`;
      assert.match((await run(page, source)).error, /callback failed/);
    }
    await value(page, `
      (let* ((reason (js-obj code 7))
             (p (js-then 1 (lambda (x)
                             (js-await (js-invoke (js-eval "Promise") reject reason))))))
        (js-await (js-catch p (lambda (e) (eq? reason e)))))
    `, '#t');
    await value(page, '(js-await (js-catch (js-then 0 (lambda (x) (js-await (js-eval "Promise.reject(42)")))) (lambda (reason) reason)))', '42');
    await value(page, '(js-undefined? (js-await (js-catch (js-then 0 (lambda (x) (js-await (js-eval "Promise.reject(undefined)")))) (lambda (reason) reason))))', '#t');
  });
});

test("js-finally awaits cleanup while preserving or replacing the original settlement", { timeout: 5000 }, async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (let ((count 0))
        (let* ((p (js-finally 7 (lambda ()
                                  (sleep 0.001)
                                  (set! count (+ count 1))
                                  99)))
               (value (js-await p)))
          (list value count)))
    `, '(7 1)');
    await value(page, `
      (let ((count 0))
        (let* ((p (js-finally (js-eval "Promise.reject(8)")
                              (lambda () (js-await 1) (set! count (+ count 1)) 99)))
               (value (js-await (js-catch p (lambda (reason) reason)))))
          (list value count)))
    `, '(8 1)');
    await value(page, '(js-await (js-catch (js-finally 7 (lambda () (js-eval "Promise.reject(42)"))) (lambda (e) e)))', '42');
    assert.match((await run(page, '(js-await (js-finally 7 (lambda () (sleep 0.001) (raise "cleanup failed"))))')).error, /cleanup failed/);
  });
});

test("promise helpers are first-class and reject malformed arity and invalid callbacks", { timeout: 5000 }, async () => {
  await inPage("/custom", async page => {
    await value(page, '(map procedure? (list js-await js-promise? js-then js-catch js-finally))', '(#t #t #t #t #t)');
    for (const source of [
      '(js-await)', '(js-await 1 2)', '(js-promise?)',
      '(js-then 1)', '(js-then 1 #f #f #f)',
      '(js-catch 1)', '(js-finally 1)', '(js-finally 1 #f #f)'
    ]) {
      assert.match((await run(page, source)).error, /argument/i);
    }
    for (const source of [
      '(js-then 1 42)', '(js-then 1 #f 42)',
      '(js-catch 1 #f)', '(js-finally 1 "not a procedure")'
    ]) {
      assert.match((await run(page, source)).error, /expected a Scheme procedure/);
    }
  });
});

test("js-await respects synchronous class suspension rejection on fulfillment and rejection", { timeout: 5000 }, async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (js-class await-class%
        (js-define (constructor) (js-set! this n 0))
        (js-define (fulfill) (js-await 1) (js-set! this n 11))
        (js-define (reject) (js-await (js-eval "Promise.reject(Error('class rejected'))"))
                            (js-set! this n 22)))
      (define suspended-object (js-new await-class%))
      (js-ref suspended-object n)
    `, '0');
    assert.deepEqual(await page.evaluate(async () => {
      const errors = [];
      const interpreter = new BiwaScheme.Interpreter(error => { errors.push(error.message); });
      interpreter.evaluate("(js-invoke suspended-object fulfill)");
      interpreter.evaluate("(js-invoke suspended-object reject)");
      await new Promise(resolve => setTimeout(resolve, 15));
      return errors.map(message => /asynchronous suspension/.test(message));
    }), [true, true]);
    await value(page, '(js-ref suspended-object n)', '0');
  });
});

test("promise helpers accept cross-realm promises and update DOM after asynchronous work", { timeout: 5000 }, async () => {
  await inPage("/custom", async page => {
    await page.evaluate(() => {
      const frame = document.createElement("iframe");
      document.body.appendChild(frame);
      window.foreignPromise = frame.contentWindow.Promise.resolve("complete");
      return true;
    });
    await value(page, `
      (let* ((p (js-eval "foreignPromise"))
             (chained (js-then p (lambda (text)
                                   (js-await 1)
                                   (js-set! (js-eval "document.getElementById('message')")
                                            text-content text)
                                   text))))
        (list (js-promise? p)
              (js-instanceof? p promise%)
              (js-await chained)))
    `, '(#t #f "complete")');
    assert.equal(await page.evaluate(() => document.getElementById("message").textContent), "complete");
  });
});

test("percent-suffixed constructor names resolve to PascalCase JavaScript types", async () => {
  await inPage("/custom", async page => {
    await value(page, '(js-invoke (js-new date% 0) get-time)', '0');
    await value(page, '(js-ref (js-new event% "message") type)', '"message"');
    await value(page, '(js-ref (js-new url-search-params% "name=TestUser") size)', '1');
    await value(page, '(js-ref (js-new URL% "https://example.com/path") hostname)', '"example.com"');
    await value(page, '(js-ref (js-ref (js-invoke (js-new dom-parser%) parse-from-string "hello" "text/html") body) text-content)', '"hello"');
  });
});

test("real EventSource constructor opens and closes correctly where available", { skip: !useBrowser }, async () => {
  await inPage("/custom", async page => {
    assert.equal(await page.evaluate(() => typeof EventSource), "function");
    await value(page, '(let ((source (js-new event-source% "/events"))) (js-invoke source close) (js-ref source ready-state))', '2');
  });
});

test("constructor names keep explicit capitalization and resolve HTML acronyms", async () => {
  await inPage("/custom", async page => {
    // Use custom constructors to test name resolution without needing to instantiate
    // platform types whose constructors may be illegal or require special arguments.
    await page.evaluate(() => {
      window.HTMLExample = class { constructor(value) { this.value = value; } };
      window.XMLHttpExample = class { constructor(value) { this.value = value; } };
      window.MyWidget = class { constructor(value) { this.value = value; } };
      window.EventSource = class { constructor(url) { this.url = url; } };
      return true;
    });
    await value(page, '(js-ref (js-new html-example% 10) value)', '10');
    await value(page, '(js-ref (js-new XMLHttpExample% 20) value)', '20');
    await value(page, '(js-ref (js-new my-widget% 30) value)', '30');
    await value(page, '(js-ref (js-new event-source% "/events") url)', '"/events"');
  });
});

test("js-new retains string, computed and variable constructor forms", async () => {
  await inPage("/custom", async page => {
    await value(page, '(js-invoke (js-new "Date" 0) get-time)', '0');
    await value(page, '(js-invoke (js-new (js-eval "Date") 0) get-time)', '0');
    await value(page, '(let ((ctor (js-eval "Date"))) (js-invoke (js-new ctor 0) get-time))', '0');
    await value(page, '(let ((ctor% (js-eval "Date"))) (js-invoke (native-js-new ctor% 0) get-time))', '0');
    await value(page, '(procedure? native-js-new)', '#t');
    await value(page, '(js-ref (js-new "Event" "message" \'bubbles #t) bubbles)', '#t');
  });
});

test("js-new constructor arguments are evaluated once and invalid literals fail clearly", async () => {
  await inPage("/custom", async page => {
    await value(page, '(let ((n 0)) (js-new date% (begin (set! n (+ n 1)) 0)) n)', '1');
    assert.match((await run(page, '(js-new)')).error, /incorrect number of arguments/);
    assert.match((await run(page, '(js-new bad--name%)')).error, /invalid constructor identifier/);
  });
});

test("all three extended operations work on DOM objects", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (define document (js-eval "document"))
      (define element (js-invoke document get-element-by-id "message"))
      (js-set! element class-name "chat-message")
      (js-set! element text-content "Hello world")
      (js-ref element class-name)
    `, '"chat-message"');
    assert.equal(await page.evaluate(() => document.querySelector("#message").textContent), "Hello world");
    assert.equal(await page.evaluate(() => document.querySelector("#message").getAttribute("class")), "chat-message");
  });
});

test("literal strings stay exact and camelCase identifiers stay unchanged", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (let ((o (js-obj)))
        (js-set! o "data-key" "exact")
        (js-set! o textContent "camel")
        (list (js-ref o "data-key") (js-ref o text-content)))
    `, '("exact" "camel")');
  });
});

test("native aliases preserve computed identifiers and first-class procedures", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (let ((o (js-obj)) (key "textContent"))
        (native-js-set! o key "dynamic")
        (list (native-js-ref o key)
              (js-ref o (begin key))
              (native-js-invoke "hello" "toUpperCase")
              (procedure? native-js-set!)
              (procedure? native-js-ref)
              (procedure? native-js-invoke)))
    `, '("dynamic" "dynamic" "HELLO" #t #t #t)');
  });
});

test("receiver, assigned value and method arguments are evaluated once; this is preserved", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (define o (js-eval "({base: 10, addValue(n) { return this.base + n; }})"))
      (define receiver-count 0)
      (define value-count 0)
      (define arg-count 0)
      (js-set! (begin (set! receiver-count (+ receiver-count 1)) o)
               sample-value (begin (set! value-count (+ value-count 1)) 7))
      (define result (js-invoke o add-value (begin (set! arg-count (+ arg-count 1)) 4)))
      (list receiver-count value-count arg-count result (js-ref o sample-value))
    `, '(1 1 1 14 7)');
  });
});

test("macro argument errors and native method failures are reported", async () => {
  await inPage("/custom", async page => {
    assert.match((await run(page, '(js-set! (js-obj) class-name)')).error, /incorrect number of arguments/);
    assert.match((await run(page, '(js-ref (js-obj) . class-name)')).error, /proper list/);
    assert.match((await run(page, '(js-invoke (js-obj) missing-method)')).error, /not defined/);
  });
});

test("new-style script tags get the extension before automatic execution", async () => {
  await inPage("/automatic", async page => {
    assert.equal(await page.evaluate(() => document.body.getAttribute("class")), "startup-ok");
  });
});

test("legacy inline external-script form gets the extension before execution", async () => {
  await inPage("/legacy", async page => {
    assert.equal(await page.evaluate(() => document.body.getAttribute("class")), "startup-ok");
  });
});

test("extension is available across new Interpreter instances", async () => {
  await inPage("/custom", async page => {
    await value(page, '(js-ref (js-obj "className" "one") class-name)', '"one"');
    await value(page, '(js-ref (js-obj "className" "two") class-name)', '"two"');
    assert.equal(await page.evaluate(() => BiwaScheme.InteropVersion), "0.8.3-interop.4");
  });
});

test("included chat widget example renders automatically", async () => {
  await inPage("/examples/", async page => {
    assert.equal(await page.evaluate(() => document.querySelector("#chat .message").textContent),
                 "Scheme: Hello, world!");
  });
});

test("Scheme-defined native JavaScript classes support constructors, methods, and per-instance state", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (js-class car%
        (js-define (constructor name year)
          (js-set! this name name)
          (js-set! this year year))
        (js-define (get-age current-year)
          (- current-year (js-ref this year)))
        (js-define (rename name)
          (js-set! this name name)))
      (define my-car (js-new car% "Ford" 2020))
      (define other-car (js-new car% "Toyota" 2022))
      (js-invoke my-car rename "Lincoln")
      (list (js-invoke my-car get-age 2026)
            (js-ref my-car name)
            (js-ref other-car name)
            (js-invoke other-car get-age 2026))
    `, '(6 "Lincoln" "Toyota" 4)');
    assert.deepEqual(await page.evaluate(() => {
      const car = new Car("Honda", 2021);
      return [car instanceof Car, car.getAge(2026), car.name,
        Object.getPrototypeOf(car) === Car.prototype, Car.name,
        Object.keys(Car.prototype).length, car.getAge.name,
        Object.hasOwn(car.getAge, "prototype")];
    }), [true, 5, "Honda", true, "Car", 0, "getAge", false]);
    await value(page, '(js-new car% "Ford" 2020) (js-ref (native-js-new car% "Ford" 2020) name)', '"Ford"');
  });
});

test("class methods use the actual JavaScript receiver, close over Scheme state, and support nested invocations", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (define extra 2)
      (js-class counter%
        (js-define (constructor n) (js-set! this n n))
        (js-define (get-value) (js-ref this n))
        (js-define (increment n) (js-set! this n (+ (js-ref this n) n)))
        (js-define (total) (+ extra (js-invoke this get-value))))
      (define count (js-new counter% 3))
      (js-invoke count increment 4)
      (js-invoke count total)
    `, '9');
    assert.equal(await page.evaluate(() => Counter.prototype.getValue.call({n: 42})), 42);
  });
});

test("class declarations validate malformed definitions and preserve native global constructors", async () => {
  await inPage("/custom", async page => {
    for (const [code, pattern] of [
      ['(js-class car (js-define (constructor) #f))', /percent-suffixed/],
      ['(js-class bad% (foo))', /js-define/],
      ['(js-class bad% (js-define (constructor) #f) (js-define (constructor) #f))', /duplicate/],
      ['(js-class bad% (js-define (foo-bar) #f) (js-define (fooBar) #f))', /duplicate/],
      ['(js-class bad% (js-define (method this) #f))', /parameter/],
      ['(js-class bad% (js-define (method n n) #f))', /parameter/],
      ['(js-class bad% (js-define (method)))', /body/],
      ['(js-class date% (js-define (constructor) #f))', /already exists/]
    ]) assert.match((await run(page, code)).error, pattern, code);
    await value(page, '(js-invoke (js-new date% 0) get-time)', '0');
  });
});

test("class constructors reject invalid arity and ignore their return value; methods propagate exceptions", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (js-class example%
        (js-define (constructor n) (js-set! this n n) (js-obj "n" 999))
        (js-define (fail) (raise "method failure"))
        (js-define (get) (js-ref this n)))
      (define e (js-new example% 12))
      (js-invoke e get)
    `, '12');
    assert.match((await run(page, '(js-new example%)')).error, /wanted|argument/);
    assert.match((await run(page, '(js-invoke e fail)')).error, /method failure/);
    assert.equal(await page.evaluate(() => {try {new Example(5).fail();} catch (error) {return error.message.includes("method failure");} return false;}), true);
  });
});

test("js-invoke* evaluates the receiver once, invokes the same receiver in order and returns the last result", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (define object (js-eval "({n: 0, add(x) {this.n += x; return null;}, get() {return this.n;}})"))
      (define evaluations 0)
      (define result
        (js-invoke* (begin (set! evaluations (+ evaluations 1)) object)
          (add 2)
          (add 3)
          (get)))
      (list evaluations result)
    `, '(1 5)');
    assert.match((await run(page, '(js-invoke* object)')).error, /at least one/);
    assert.match((await run(page, '(js-invoke* object ())')).error, /method call/);
    assert.match((await run(page, '(js-invoke* object (missing) (add 100))')).error, /not defined/);
    await value(page, '(js-invoke object get)', '5');
  });
});

test("default constructors, lexical captures, and cross-interpreter class access work", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (let ((offset 8))
        (js-class captured%
          (js-define (get-offset) offset)))
      (js-invoke (js-new captured%) get-offset)
    `, '8');
    await value(page, '(js-invoke (js-new captured%) get-offset)', '8');
    assert.equal(await page.evaluate(() => new Captured().getOffset()), 8);
    assert.match((await run(page, '(js-class captured%)')).error, /already exists/);
    assert.equal(await page.evaluate(() => new Captured().getOffset()), 8);
  });
});

test("synchronous class bodies reject suspension and do not resume the rejected continuation", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (js-class slow%
        (js-define (constructor) (js-set! this n 0))
        (js-define (wait) (sleep 0.01) (js-set! this n 99)))
      (define slow-object (js-new slow%))
      (js-ref slow-object n)
    `, '0');
    assert.match((await run(page, '(js-invoke slow-object wait)')).error, /asynchronous suspension/);
    await page.evaluate(async () => { await new Promise(resolve => setTimeout(resolve, 40)); return true; });
    await value(page, '(js-ref slow-object n)', '0');
  });
});

test("js-invoke* handles dynamic method names and does not evaluate later arguments after an error", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (define o (js-eval "({n: 0, set(x) {this.n = x;}, get() {return this.n;}})"))
      (define method "set")
      (js-invoke* o ((begin method) 7) ("get"))
    `, '7');
    await value(page, '(define n 0) n', '0');
    assert.match((await run(page, '(js-invoke* o (missing) (set (begin (set! n 1) 4)))')).error, /not defined/);
    await value(page, '(list n (js-invoke o get))', '(0 7)');
  });
});

test("registered class names take precedence over private interpreter identifiers", async () => {
  await inPage("/custom", async page => {
    await value(page, `
      (js-class port%
        (js-define (constructor n) (js-set! this n n))
        (js-define (get-value) (js-ref this n)))
      (define p (js-new port% 5))
      (js-invoke p get-value)
    `, '5');
    assert.equal(await page.evaluate(() => new Port(9).getValue()), 9);
  });
});

test("included class example executes automatically from text/biwascheme", async () => {
  await inPage("/examples/classes.html", async page => {
    assert.deepEqual(await page.evaluate(() => {
      const result = document.querySelector("#result");
      return [result.textContent, result.dataset.name, result.dataset.age, new Car("Toyota", 2021).getAge(2026)];
    }), ["Ford: 6 years old", "Ford", "6", 5]);
  });
});
