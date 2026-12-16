// Install before BiwaScheme executes any user program.
(function installInterop(BiwaScheme) {
  "use strict";

  function propertyName(symbol) {
    return symbol.name.replace(/-([a-z])/g, (_, character) => character.toUpperCase());
  }

  function install(name, minimum, maximum) {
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

      // A bare property identifier is syntax, not a variable reference.
      // String literals and computed expressions keep their original meaning.
      if (BiwaScheme.isSymbol(args[2])) {
        args[2] = propertyName(args[2]);
      }

      return BiwaScheme.array_to_list(args);
    });
  }

  install("js-set!", 3, 3);
  install("js-ref", 2, 2);
  install("js-invoke", 2, null);

  BiwaScheme.InteropVersion = "0.8.3-interop.1";
})(BiwaScheme$1);
