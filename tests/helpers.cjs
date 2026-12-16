const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const root = path.resolve(__dirname, "..");
function modules(stubs = {}) {
  const cache = new Map();
  function load(filename) {
    if (!path.extname(filename)) filename += fs.existsSync(filename + ".ts") ? ".ts" : ".tsx";
    if (cache.has(filename)) return cache.get(filename).exports;
    if (filename.endsWith(".css")) return {};
    if (!/\.tsx?$/.test(filename)) return require(filename);
    const mod = new Module(filename, module); cache.set(filename, mod); mod.paths = module.paths;
    mod.require = name => Object.hasOwn(stubs, name) ? stubs[name] : name.startsWith("@/") ? load(path.join(root, name.slice(2))) : name.startsWith(".") ? load(path.resolve(path.dirname(filename), name)) : require(name);
    mod._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } }).outputText, filename);
    return mod.exports;
  }
  return file => load(path.resolve(root, file));
}
module.exports = { modules, root };
