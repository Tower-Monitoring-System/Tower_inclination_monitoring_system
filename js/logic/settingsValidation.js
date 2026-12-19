import { SETTINGS_LIMITS, mergeSystemSettings } from "../core/settingsDefaults.js?v=20261220.12";

function validateNumber(errors, path, value, limits, label) {
  const number = typeof value === "number" || (typeof value === "string" && value.trim())
    ? Number(value) : NaN;
  if (!Number.isFinite(number)) {
    errors[path] = `${label} must be a valid number.`;
  } else if (number < limits.minimum || number > limits.maximum) {
    errors[path] = `${label} must be between ${limits.minimum} and ${limits.maximum}.`;
  } else if (Number.isFinite(limits.step)) {
    const stepOffset = (number - limits.minimum) / limits.step;
    if (Math.abs(stepOffset - Math.round(stepOffset)) > 1e-8) {
      errors[path] = `${label} must use increments of ${limits.step}.`;
    }
  }
}

export function validateSystemSettings(candidate) {
  const settings = mergeSystemSettings(candidate);
  const errors = {};
  const candidateBattery = candidate?.battery;
  const minimumVoltage = candidateBattery &&
    typeof candidateBattery === "object" &&
    Object.prototype.hasOwnProperty.call(candidateBattery, "minimumVoltage")
    ? candidateBattery.minimumVoltage
    : settings.battery.minimumVoltage;

  validateNumber(
    errors,
    "battery.minimumVoltage",
    minimumVoltage,
    SETTINGS_LIMITS.battery,
    "Battery threshold"
  );

  return Object.freeze({
    valid: Object.keys(errors).length === 0,
    errors: Object.freeze(errors),
    settings
  });
}
