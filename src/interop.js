// Install before BiwaScheme executes any user program.
(function installInterop(BiwaScheme) {
  "use strict";

  function propertyName(symbol) {
    return symbol.name.replace(/-([a-z])/g, (_, character) => character.toUpperCase());
  }

  function constructorName(symbol) {
    const name = symbol.name;
    if (!name.endsWith("%")) return symbol;

    const literal = name.slice(0, -1);
    if (!/^[A-Za-z_$][A-Za-z0-9_$]*(?:-[A-Za-z0-9_$]+)*$/.test(literal)) {
      throw new BiwaScheme.Error("js-new: invalid constructor identifier: " + name);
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
  install("js-new", 1, null, 1, constructorName);

  BiwaScheme.InteropVersion = "0.8.3-interop.2";
})(BiwaScheme$1);
