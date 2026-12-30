// Install before BiwaScheme executes any user program.
(function installInterop(BiwaScheme) {
  "use strict";

  function propertyName(symbol) {
    return symbol.name.replace(/-([a-z])/g, (_, character) => character.toUpperCase());
  }

  function constructorName(symbol, context = "js-new") {
    const name = symbol.name;
    if (!name.endsWith("%")) return symbol;

    const literal = name.slice(0, -1);
    if (!/^[A-Za-z_$][A-Za-z0-9_$]*(?:-[A-Za-z0-9_$]+)*$/.test(literal)) {
      throw new BiwaScheme.Error(context + ": invalid constructor identifier: " + name);
    }

    // Preserve explicit capitalization; recognize common DOM/API initialisms.
    const initialisms = new Set(["html", "xml", "svg", "dom", "url", "css"]);
    return literal.split("-").map((part, index) =>
      index === 0 && initialisms.has(part)
        ? part.toUpperCase()
        : part.charAt(0).toUpperCase() + part.slice(1)
    ).join("");
  }

  function install(name, minimum, maximum, nameIndex = 2, convert = propertyName) {
    const nativeName = "native-" + name;
    const native = BiwaScheme.CoreEnv[name];

    if (typeof native !== "function") {
      throw new Error("Missing upstream procedure: " + name);
    }

    // Preserve the original call semantics for computed names and higher-order calls.
    BiwaScheme.CoreEnv[nativeName] = native;

    BiwaScheme.TopEnv[name] = new BiwaScheme.Syntax(name, function (form) {
      if (!BiwaScheme.isList(form)) {
        throw new BiwaScheme.Error(name + ": expected a proper list");
      }

      const args = form.to_array();
      const count = args.length - 1;

      if (count < minimum || (maximum !== null && count > maximum)) {
        throw new BiwaScheme.Error(name + ": incorrect number of arguments");
      }

      args[0] = BiwaScheme.Sym(nativeName);

      // Rewrite only the designated identifier position. Strings and computed
      // expressions pass through unchanged to the original procedure.
      if (BiwaScheme.isSymbol(args[nameIndex])) {
        args[nameIndex] = convert(args[nameIndex]);
      }

      return BiwaScheme.array_to_list(args);
    });
  }

  install("js-set!", 3, 3);
  install("js-ref", 2, 2);
  install("js-invoke", 2, null);
  const registeredClasses = new Map();
  BiwaScheme.define_libfunc("%js-resolve-class", 1, 1, function (args) {
    const name = args[0];
    // A declared class must not resolve to a same-named private binding inside
    // the upstream bundle's eval scope. Other names retain upstream semantics.
    return registeredClasses.has(name) ? registeredClasses.get(name) : name;
  });
  function constructorReference(symbol) {
    const name = constructorName(symbol);
    return typeof name === "string"
      ? BiwaScheme.array_to_list([BiwaScheme.Sym("%js-resolve-class"), name])
      : symbol;
  }
  install("js-new", 1, null, 1, constructorReference);

  const sym = BiwaScheme.Sym;
  const list = BiwaScheme.array_to_list;

  function syntaxError(name, message) {
    throw new BiwaScheme.Error(name + ": " + message);
  }

  // Object literals use the same bare-identifier convention as js-ref.
  // Preserve the upstream procedure and its exact string-key semantics.
  BiwaScheme.CoreEnv["native-js-obj"] = BiwaScheme.CoreEnv["js-obj"];
  BiwaScheme.TopEnv["js-obj"] = new BiwaScheme.Syntax("js-obj", function (form) {
    if (!BiwaScheme.isList(form)) syntaxError("js-obj", "expected a proper list");
    const args = form.to_array();
    if ((args.length - 1) % 2 !== 0) {
      syntaxError("js-obj", "number of arguments must be even");
    }
    args[0] = sym("native-js-obj");
    for (let i = 1; i < args.length; i += 2) {
      if (BiwaScheme.isSymbol(args[i])) args[i] = propertyName(args[i]);
    }
    return list(args);
  });

  // Object/alist conversion is shallow; keep exact string keys on round-trip.
  // The upstream converter coerces Scheme symbols to apostrophe-prefixed
  // strings and assigns __proto__ through the inherited setter.
  BiwaScheme.CoreEnv["native-alist->js-obj"] = BiwaScheme.CoreEnv["alist->js-obj"];
  BiwaScheme.define_libfunc("alist->js-obj", 1, 1, function (args) {
    const alist = args[0];
    if (!BiwaScheme.isList(alist)) {
      syntaxError("alist->js-obj", "expected a proper association list");
    }
    const obj = {};
    for (let remaining = alist; remaining !== BiwaScheme.nil; remaining = remaining.cdr) {
      const entry = remaining.car;
      if (!BiwaScheme.isPair(entry)) {
        syntaxError("alist->js-obj", "expected key-value pair");
      }
      const key = BiwaScheme.isSymbol(entry.car) ? propertyName(entry.car) : entry.car;

      // Define an ordinary own property, even for names such as __proto__.
      // Non-Scheme-symbol keys retain JavaScript's original key coercion.
      Object.defineProperty(obj, key, {
        value: entry.cdr,
        enumerable: true,
        writable: true,
        configurable: true
      });
    }
    return obj;
  });

  // JavaScript representation-level predicates. Scheme's special sentinels
  // are not JavaScript objects exposed by the host.
  function isJSObject(value) {
    return value !== null && value !== BiwaScheme.nil &&
      value !== BiwaScheme.undef && value !== BiwaScheme.eof &&
      (typeof value === "object" || typeof value === "function");
  }

  function isPlainJSObject(value) {
    if (!isJSObject(value) || typeof value !== "object" || Array.isArray(value)) {
      return false;
    }
    const proto = Object.getPrototypeOf(value);
    if (proto === null || proto === Object.prototype) return true;

    // Object.prototype is different in each realm (for example, in an iframe).
    // Check the prototype itself without invoking a constructor getter.
    const descriptor = Object.getOwnPropertyDescriptor(proto, "constructor");
    return Object.getPrototypeOf(proto) === null && descriptor !== undefined &&
      typeof descriptor.value === "function" &&
      Function.prototype.toString.call(descriptor.value) ===
        Function.prototype.toString.call(Object);
  }

  BiwaScheme.define_libfunc("js-object?", 1, 1, args => isJSObject(args[0]));
  BiwaScheme.define_libfunc("js-plain-object?", 1, 1, args => isPlainJSObject(args[0]));
  BiwaScheme.define_libfunc("js-array?", 1, 1, args => Array.isArray(args[0]));

  // Native property operations use JavaScript's reflection semantics. Reuse
  // the existing key transformer so unquoted identifiers are literal keys.
  BiwaScheme.define_libfunc("js-has?", 2, 2, args => Reflect.has(args[0], args[1]));
  BiwaScheme.define_libfunc("js-has-own?", 2, 2, args => Object.hasOwn(args[0], args[1]));
  BiwaScheme.define_libfunc("js-delete!", 2, 2, args => Reflect.deleteProperty(args[0], args[1]));
  install("js-has?", 2, 2);
  install("js-has-own?", 2, 2);
  install("js-delete!", 2, 2);

  // Preserve native arrays, property order and raw value identity.
  BiwaScheme.define_libfunc("js-keys", 1, 1, args => Object.keys(args[0]));
  BiwaScheme.define_libfunc("js-values", 1, 1, args => Object.values(args[0]));
  BiwaScheme.define_libfunc("js-entries", 1, 1, args => Object.entries(args[0]));

  // Inspect actual JavaScript values without converting Scheme representations.
  BiwaScheme.define_libfunc("js-typeof", 1, 1, args => typeof args[0]);
  BiwaScheme.define_libfunc("js-instanceof?", 2, 2, args => args[0] instanceof args[1]);

  // Resolve percent-suffixed names to actual constructor objects, not the
  // string names accepted by upstream js-new. Never eval a constructor name.
  BiwaScheme.define_libfunc("%js-instanceof-class", 1, 1, function (args) {
    const name = args[0];
    if (registeredClasses.has(name)) return registeredClasses.get(name);
    if (!(name in globalThis)) {
      syntaxError("js-instanceof?", "unknown JavaScript constructor: " + name);
    }
    return globalThis[name];
  });
  function instanceOfConstructorReference(symbol) {
    const name = constructorName(symbol, "js-instanceof?");
    return typeof name === "string"
      ? list([sym("%js-instanceof-class"), name])
      : symbol;
  }
  install("js-instanceof?", 2, 2, 2, instanceOfConstructorReference);

  // JavaScript promises are separate from Scheme's delayed promises.
  // Thenable detection works across realms and does not register a reaction.
  BiwaScheme.define_libfunc("js-promise?", 1, 1, args =>
    isJSObject(args[0]) && typeof args[0].then === "function");

  // Each Scheme promise reaction owns its interpreter and native promise.
  // A suspended reaction must resolve with its eventual result, not its Pause.
  const promiseInterpreters = new WeakSet();

  function promiseCallback(name, proc, intp, optional = false) {
    if (optional && proc === false) return undefined;
    if (!BiwaScheme.isProcedure(proc)) {
      syntaxError(name, "expected a Scheme procedure");
    }
    return (...values) => new Promise((resolve, reject) => {
      const interpreter = new BiwaScheme.Interpreter(intp, reject);
      promiseInterpreters.add(interpreter);
      interpreter.after_evaluate = value => resolve(value === BiwaScheme.undef ? undefined : value);

      // Upstream Pause.resume calls Interpreter.resume directly, outside
      // evaluate's exception handler. Catch errors on this reaction only,
      // including those following an existing operation such as sleep.
      const resume = interpreter.resume;
      interpreter.resume = function (...state) {
        try {
          return resume.apply(this, state);
        } catch (error) {
          reject(error);
        }
      };

      const result = interpreter.invoke_closure(proc, values);
      if (!(result instanceof BiwaScheme.Pause)) {
        interpreter.after_evaluate(result);
      }
    });
  }

  function reportAwaitFailure(interpreter, reason) {
    // Within a promise callback, preserve the original rejection reason,
    // including primitive values. Top-level BiwaScheme error handlers expect
    // an object with a message, so provide one if necessary.
    if (promiseInterpreters.has(interpreter)) {
      interpreter.on_error(reason);
      return;
    }
    let error = reason;
    try {
      if (reason == null || typeof reason.message !== "string") {
        error = new BiwaScheme.Error("js-await: promise rejected: " + String(reason));
      }
    } catch (_) {
      error = new BiwaScheme.Error("js-await: promise rejected");
    }
    if (error !== reason) error.cause = reason;
    interpreter.on_error(error);
  }

  BiwaScheme.define_libfunc("js-await", 1, 1, (args, intp) => {
    const promise = Promise.resolve(args[0]);
    return new BiwaScheme.Pause(pause => {
      const resume = pause.resume.bind(pause);
      // Both settlement paths go through pause.resume. Existing synchronous
      // class bodies replace it with a no-op when rejecting suspension.
      pause.resume = (fulfilled, value) => {
        if (!fulfilled) {
          reportAwaitFailure(intp, value);
          return;
        }
        try {
          resume(value);
        } catch (error) {
          reportAwaitFailure(intp, error);
        }
      };
      Promise.prototype.then.call(promise,
        value => { pause.resume(true, value); },
        reason => { pause.resume(false, reason); }
      ).catch(error => {
        // If a host error handler itself throws, report that exception as a
        // host task error instead of leaking an unobserved rejected promise.
        setTimeout(() => { throw error; }, 0);
      });
    });
  });

  BiwaScheme.define_libfunc("js-then", 2, 3, (args, intp) => {
    const fulfilled = promiseCallback("js-then", args[1], intp, true);
    const rejected = args.length === 3
      ? promiseCallback("js-then", args[2], intp, true)
      : undefined;
    return Promise.resolve(args[0]).then(fulfilled, rejected);
  });
  BiwaScheme.define_libfunc("js-catch", 2, 2, (args, intp) =>
    Promise.resolve(args[0]).catch(promiseCallback("js-catch", args[1], intp)));
  BiwaScheme.define_libfunc("js-finally", 2, 2, (args, intp) =>
    Promise.resolve(args[0]).finally(promiseCallback("js-finally", args[1], intp)));

  BiwaScheme.TopEnv["js-invoke*"] = new BiwaScheme.Syntax("js-invoke*", function (form) {
    if (!BiwaScheme.isList(form)) syntaxError("js-invoke*", "expected a proper list");
    const args = form.to_array().slice(1);
    if (args.length < 2) syntaxError("js-invoke*", "expected a receiver and at least one method call");

    const receiver = BiwaScheme.gensym();
    const calls = args.slice(1).map(call => {
      if (!BiwaScheme.isList(call) || call === BiwaScheme.nil) {
        syntaxError("js-invoke*", "expected a nonempty method call list");
      }
      return list([sym("js-invoke"), receiver, ...call.to_array()]);
    });
    return list([sym("let"), list([list([receiver, args[0]])]), ...calls]);
  });

  // Runtime bridge: create an actual ECMAScript class with prototype methods.
  // Each invocation receives its own interpreter stack, including reentrant calls.
  BiwaScheme.define_libfunc("%js-create-class", 2, null, function (args, intp) {
    const [name, constructor, ...methods] = args;
    if (typeof name !== "string" || !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ||
        (constructor !== false && !BiwaScheme.isClosure(constructor)) ||
        methods.length % 2 !== 0) {
      syntaxError("js-class", "invalid class descriptor");
    }
    if (registeredClasses.has(name) || name in globalThis) syntaxError("js-class", "JavaScript constructor " + name + " already exists");

    const context = new BiwaScheme.Interpreter(intp);
    function invoke(proc, receiver, values) {
      const interpreter = new BiwaScheme.Interpreter(context);
      const result = interpreter.invoke_closure(proc, [receiver, ...values]);
      if (result instanceof BiwaScheme.Pause) {
        // Do not allow a suspended Scheme continuation to run as a synchronous
        // JavaScript method. Work already started by the operation is not cancelled.
        result.resume = () => BiwaScheme.undef;
        syntaxError("js-class", "asynchronous suspension is not supported in class bodies");
      }
      return result === BiwaScheme.undef ? undefined : result;
    }

    const klass = class {
      constructor(...values) {
        if (constructor !== false) invoke(constructor, this, values);
      }
    };
    Object.defineProperty(klass, "name", { value: name, configurable: true });
    const names = new Set(["constructor"]);
    for (let i = 0; i < methods.length; i += 2) {
      const method = methods[i], proc = methods[i + 1];
      if (typeof method !== "string" || names.has(method) || !BiwaScheme.isClosure(proc)) {
        syntaxError("js-class", "invalid or duplicate method descriptor");
      }
      names.add(method);
      Object.defineProperty(klass.prototype, method, {
        value: { [method](...values) { return invoke(proc, this, values); } }[method],
        writable: true,
        configurable: true
      });
    }
    Object.defineProperty(globalThis, name, { value: klass, writable: true, configurable: true });
    registeredClasses.set(name, klass);
    return klass;
  });

  BiwaScheme.TopEnv["js-class"] = new BiwaScheme.Syntax("js-class", function (form) {
    if (!BiwaScheme.isList(form)) syntaxError("js-class", "expected a proper list");
    const [, className, ...members] = form.to_array();
    if (!BiwaScheme.isSymbol(className) || !className.name.endsWith("%")) {
      syntaxError("js-class", "expected a percent-suffixed class identifier");
    }
    const name = constructorName(className, "js-class");
    let constructor = false;
    const methods = [];
    const names = new Set();

    for (const member of members) {
      if (!BiwaScheme.isList(member) || member === BiwaScheme.nil) {
        syntaxError("js-class", "expected a js-define member");
      }
      const [keyword, signature, ...body] = member.to_array();
      if (!BiwaScheme.isSymbol(keyword) || keyword.name !== "js-define" ||
          !BiwaScheme.isList(signature) || signature === BiwaScheme.nil) {
        syntaxError("js-class", "expected (js-define (method parameters ...) body ...)");
      }
      const [methodName, ...parameters] = signature.to_array();
      if (!BiwaScheme.isSymbol(methodName)) syntaxError("js-class", "expected a method identifier");
      if (body.length === 0) syntaxError("js-class", "expected a method body");

      const paramNames = new Set(["this"]);
      for (const param of parameters) {
        if (!BiwaScheme.isSymbol(param) || paramNames.has(param.name)) {
          syntaxError("js-class", "invalid or duplicate parameter");
        }
        paramNames.add(param.name);
      }

      const key = propertyName(methodName);
      if (names.has(key)) syntaxError("js-class", "duplicate member " + key);
      names.add(key);
      const closure = list([sym("lambda"), list([sym("this"), ...parameters]), ...body]);
      if (key === "constructor") constructor = closure;
      else methods.push(key, closure);
    }

    return list([sym("define"), className,
      list([sym("%js-create-class"), name, constructor, ...methods])]);
  });

  BiwaScheme.InteropVersion = "0.8.3-interop.4";
})(BiwaScheme$1);
