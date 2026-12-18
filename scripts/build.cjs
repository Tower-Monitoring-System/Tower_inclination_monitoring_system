const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const sourcePath = path.join(root, "js", "logic", "gravityTilt.js");
const scriptPath = path.join(root, "google-apps-script", "Code.gs");
const original = fs.readFileSync(scriptPath, "utf8").replace(/\r\n/g, "\n");
const begin = "// BEGIN GENERATED GRAVITY TILT\n";
const end = "// END GENERATED GRAVITY TILT";
const start = original.indexOf(begin);
const finish = original.indexOf(end);
if (start < 0 || finish < start) throw new Error("Gravity Tilt generation markers are missing.");

const source = fs.readFileSync(sourcePath, "utf8").replace(/\r\n/g, "\n");
if (!source.startsWith("export const GravityTilt")) throw new Error("Gravity Tilt export is missing.");
const script = original.slice(0, start) + begin + source.slice("export ".length) + original.slice(finish);
new vm.Script(script, { filename: "Code.gs" });
if (script !== original) {
  if (process.argv.includes("--check")) throw new Error("Run node scripts/build.cjs to update Code.gs.");
  fs.writeFileSync(scriptPath, script);
}
console.log("Apps Script syntax and shared Gravity Tilt build verified.");
