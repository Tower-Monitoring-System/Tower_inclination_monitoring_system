import { STORAGE_KEYS } from "../core/constants.js?v=20261220.1";
export class SettingsRepository {
  constructor(browserWindow = window) {
    this.window = browserWindow;
  }

  load() {
    try {
      const serialized = this.window.localStorage.getItem(STORAGE_KEYS.systemSettings);
      const parsed = serialized ? JSON.parse(serialized) : null;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch (error) {
      this.window.console.warn("Saved system settings could not be read.", error);
      return null;
    }
  }

  save(settings) {
    const safeSettings = JSON.parse(JSON.stringify(settings));
    // Monitoring configuration comes from the authenticated snapshot for the selected tower.
    delete safeSettings.calibration;
    delete safeSettings.tiltThresholds;
    delete safeSettings.wifi?.password;
    delete safeSettings.accessPoint?.password;
    try {
      this.window.localStorage.setItem(STORAGE_KEYS.systemSettings, JSON.stringify(safeSettings));
      return true;
    } catch (error) {
      this.window.console.warn("System settings could not be persisted locally.", error);
      return false;
    }
  }
}
