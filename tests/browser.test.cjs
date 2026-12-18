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
    assert.equal(await page.evaluate(() => BiwaScheme.InteropVersion), "0.8.3-interop.3");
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
