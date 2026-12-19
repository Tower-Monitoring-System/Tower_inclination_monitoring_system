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
  .replace(/^(?:import .*;\n)+\n*/, "").replace(/^export /, "");
script = include(script, "MEASUREMENT METADATA", sharedMetadata);
const periods = JSON.parse(read("config", "measurement-periods.json"));
script = include(script, "MEASUREMENT PERIODS",
  "const DEFAULT_MEASUREMENT_PERIODS = " + JSON.stringify(periods, null, 2) + ";");
const settingsSource = read("js", "logic", "monitoringSettings.js");
script = include(script, "MONITORING SETTINGS", settingsSource.replace(/^export /, ""));
const edgePath = path.join(root, "supabase", "functions", "sensor-data", "index.ts");
const edgeOriginal = read("supabase", "functions", "sensor-data", "index.ts");
// The Dashboard bundles the editor's files only. Type the JSON boundary without a sibling import.
const edgeSettings = settingsSource.replace(/^export /, "").replace(
  /^(  (?:const valid = |function \w+))\(([\w, ]+)\)/gm,
  (_, declaration, parameters) => declaration + "(" + parameters.split(", ").map(parameter => {
    if (["min", "max", "timestamp"].includes(parameter)) return parameter + ": number";
    if (parameter === "scope") return parameter + ": string | null";
    return parameter + ": any";
  }).join(", ") + ")"
);
const edgeScript = include(edgeOriginal, "MONITORING SETTINGS", edgeSettings);
if (edgeScript !== edgeOriginal) {
  if (process.argv.includes("--check")) throw new Error("Run node scripts/build.cjs to update sensor-data/index.ts.");
  fs.writeFileSync(edgePath, edgeScript);
}
new vm.Script(script, { filename: "Code.gs" });
if (script !== original) {
  if (process.argv.includes("--check")) throw new Error("Run node scripts/build.cjs to update Code.gs.");
  fs.writeFileSync(scriptPath, script);
}
console.log("Apps Script syntax and single-file Edge settings validation verified.");
