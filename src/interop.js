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

  BiwaScheme.InteropVersion = "0.8.3-interop.3";
})(BiwaScheme$1);
