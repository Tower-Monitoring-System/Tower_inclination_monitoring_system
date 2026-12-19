const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const scriptPath = path.join(root, "google-apps-script", "Code.gs");
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), "utf8").replace(/\r\n/g, "\n");
const original = read("google-apps-script", "Code.gs");

function include(script, name, body) {
  const begin = "// BEGIN GENERATED " + name + "\n";
  const end = "// END GENERATED " + name;
  const start = script.indexOf(begin);
  const finish = script.indexOf(end, start);
  if (start < 0 || finish < start) throw new Error(name + " generation markers are missing.");
  return script.slice(0, start) + begin + body.trimEnd() + "\n" + script.slice(finish);
}

let script = include(original, "GRAVITY TILT", read("js", "logic", "gravityTilt.js").replace(/^export /, ""));
const sharedMetadata = read("js", "logic", "historyPeriods.js")
  .replace(/^import .*;\n+/, "").replace(/^export /, "");
script = include(script, "MEASUREMENT METADATA", sharedMetadata);
const periods = JSON.parse(read("config", "measurement-periods.json"));
script = include(script, "MEASUREMENT PERIODS",
  "const DEFAULT_MEASUREMENT_PERIODS = " + JSON.stringify(periods, null, 2) + ";");
new vm.Script(script, { filename: "Code.gs" });
if (script !== original) {
  if (process.argv.includes("--check")) throw new Error("Run node scripts/build.cjs to update Code.gs.");
  fs.writeFileSync(scriptPath, script);
}
console.log("Apps Script syntax, shared tilt and measurement metadata verified.");
