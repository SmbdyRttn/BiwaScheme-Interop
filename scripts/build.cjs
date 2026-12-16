const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const root = path.resolve(__dirname, "..");
const upstreamPackage = require.resolve("biwascheme/package.json");
const upstreamFile = path.join(path.dirname(upstreamPackage), "release", "biwascheme.js");
const upstream = fs.readFileSync(upstreamFile, "utf8");
const expectedHash = "4ed5452fb7e68ddbd0a37d344d60638651c7ad8e02d3d7d519bd55baa06193de";
const actualHash = crypto.createHash("sha256").update(upstream).digest("hex");

if (actualHash !== expectedHash) {
  throw new Error("Unexpected upstream bundle; review the pinned version and initializer before rebuilding.");
}

const marker = "  Object.assign(window.BiwaScheme, BiwaScheme$1);";
const first = upstream.indexOf(marker);

if (first === -1 || upstream.indexOf(marker, first + marker.length) !== -1) {
  throw new Error("Expected exactly one upstream initialization point.");
}

const extension = fs.readFileSync(path.join(root, "src", "interop.js"), "utf8").trimEnd();
const injected = extension.split("\n").map(line => "  " + line).join("\n");
const license = fs.readFileSync(path.join(root, "LICENSE"), "utf8").trimEnd();
const result = upstream.slice(0, first) + injected + "\n" + upstream.slice(first) + "\n/*!\n" + license + "\n*/\n";

fs.mkdirSync(path.join(root, "dist"), { recursive: true });
fs.writeFileSync(path.join(root, "dist", "biwascheme.js"), result);
console.log("Built dist/biwascheme.js (original BiwaScheme 0.8.3 plus interop extension).");
