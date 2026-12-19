const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../../google-apps-script/Code.gs'), 'utf8');
const headers = ['Date', 'Time', 'X', 'Y', 'Z', 'Battery'];
function harness(rows, sheetHeaders = headers, writable = false, towerId = "TWR-01") {
  const ranges = [];
  const propertyWrites = [];
  let opens = 0;
  const properties = { SENSOR_DATA_SHARED_SECRET: 'secret', SENSOR_SHEET_ID: 'sheet', SENSOR_SHEET_NAME: towerId };
  const sheet = {
    getName: () => towerId, getLastRow: () => rows.length + 1, getLastColumn: () => sheetHeaders.length,
    getRange(start, column, count, width) {
      ranges.push({ start, column, count, width });
      return { getValues() {
        return [sheetHeaders, ...rows].slice(start - 1, start - 1 + count)
          .map(row => row.slice(column - 1, column - 1 + width));
      } };
    }
  };
  const context = vm.createContext({
    console: { error() {}, log() {}, warn() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: name => properties[name] ?? null, getProperties: () => ({ ...properties }), setProperty: (name, value) => {
      propertyWrites.push(name);
      properties[name] = value;
    } }) },
    SpreadsheetApp: { openById(id) {
      opens++;
      assert.equal(id, 'sheet');
      return {
        getSheetByName: name => name.toUpperCase() === towerId ? sheet : null,
        getSheets: () => [sheet], getSpreadsheetTimeZone: () => 'Asia/Ho_Chi_Minh'
      };
    } },
    Session: { getScriptTimeZone: () => 'Asia/Ho_Chi_Minh' },
    Utilities: { formatDate(value, _zone, format) {
      const local = new Date(value.getTime() + 7 * 3600_000).toISOString();
      return format === 'yyyy-MM-dd' ? local.slice(0, 10) : local.slice(11, 19);
    } },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: content => ({
      setMimeType() { return this; }, getContent: () => content
    }) },
    UrlFetchApp: { fetch() { throw new Error('Read requests must never send email'); } },
    LockService: { getScriptLock() {
      if (!writable) throw new Error('Read requests must not acquire the ingestion lock');
      return { tryLock: () => true, releaseLock() {} };
    } }
  });
  vm.runInContext(source, context, { filename: 'Code.gs' });
  return {
    ranges, propertyWrites, properties, context, get opens() { return opens; },
    read(payload = { token: 'secret', towerId }) {
      return JSON.parse(context.doPost({ postData: { contents: JSON.stringify(payload) } }).getContent());
    }
  };
}

module.exports = { harness, headers };
