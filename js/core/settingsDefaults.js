
export const SETTINGS_LIMITS = Object.freeze({
  battery: Object.freeze({ minimum: 10, nominal: 12.8, maximum: 14.6, step: 0.1 })
});

export const DEFAULT_SYSTEM_SETTINGS = Object.freeze({
  battery: Object.freeze({ minimumVoltage: SETTINGS_LIMITS.battery.nominal }),
  wifi: Object.freeze({
    ssid: "",
    password: "",
    ipMode: "dhcp",
    staticIp: "",
    gateway: "",
    subnetMask: "255.255.255.0",
    autoReconnect: true,
    connectionStatus: "disconnected"
  }),
  accessPoint: Object.freeze({
    status: "unavailable",
    ssid: "",
    password: "",
    connectionStatus: "disconnected"
  })
});

function sourceObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

export function mergeSystemSettings(...sources) {
  const settings = {
    battery: { ...DEFAULT_SYSTEM_SETTINGS.battery },
    wifi: { ...DEFAULT_SYSTEM_SETTINGS.wifi },
    accessPoint: { ...DEFAULT_SYSTEM_SETTINGS.accessPoint }
  };

  sources.forEach((source) => {
    const safeSource = sourceObject(source);
    settings.battery = { ...settings.battery, ...sourceObject(safeSource.battery) };
    settings.wifi = { ...settings.wifi, ...sourceObject(safeSource.wifi) };
    settings.accessPoint = { ...settings.accessPoint, ...sourceObject(safeSource.accessPoint) };
  });

  const minimumVoltage = Number(settings.battery.minimumVoltage);
  settings.battery.minimumVoltage = Number.isFinite(minimumVoltage) &&
    minimumVoltage >= SETTINGS_LIMITS.battery.minimum &&
    minimumVoltage <= SETTINGS_LIMITS.battery.maximum
    ? minimumVoltage
    : DEFAULT_SYSTEM_SETTINGS.battery.minimumVoltage;

  return settings;
}

export function createAlertConfiguration(settings = DEFAULT_SYSTEM_SETTINGS, monitoring = null) {
  const normalized = mergeSystemSettings(settings);
  return Object.freeze({
    baseline: monitoring?.baseline ?? null,
    baselineConfigError: monitoring?.baselineConfigError === true,
    metadataUnavailable: monitoring?.metadataUnavailable === true,
    inclination: monitoring?.inclination ?? null,
    spatialTiltFrom: monitoring?.spatialTiltFrom ?? null,
    towerId: monitoring?.towerId ?? null,
    coordinateFrom: monitoring?.coordinateFrom ?? null,
    measurementPeriods: monitoring?.measurementPeriods ?? null,
    settingsRevisions: monitoring?.settingsRevisions ?? null,
    battery: Object.freeze({
      warning: normalized.battery.minimumVoltage,
      critical: SETTINGS_LIMITS.battery.minimum
    })
  });
}
