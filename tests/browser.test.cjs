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
    assert.equal(await page.evaluate(() => BiwaScheme.InteropVersion), "0.8.3-interop.1");
  });
});

test("included chat widget example renders automatically", async () => {
  await inPage("/examples/", async page => {
    assert.equal(await page.evaluate(() => document.querySelector("#chat .message").textContent),
                 "Scheme: Hello, world!");
  });
});
