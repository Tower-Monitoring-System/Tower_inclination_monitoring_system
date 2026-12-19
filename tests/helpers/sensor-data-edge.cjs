const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');

// Execute the Dashboard entry point with only the external Supabase SDK replaced.
const source = stripTypeScriptTypes(
  fs.readFileSync(path.join(__dirname, '../../supabase/functions/sensor-data/index.ts'), 'utf8')
    .replace(/^import \{ createClient \} from "npm:@supabase\/supabase-js@2";\r?\n/, ''),
  { mode: 'strip' }
);
const sample = (x = 1) => ({ Date: '2026-10-07', Time: '09:00:00', X: x, Y: 0, Z: 0, Battery: 13.2 });
const upstream = (data = [sample()], towerId = 'TWR-01', truncated = false) => new Response(JSON.stringify({
  ok: true, data, meta: { towerId, truncated }
}));

function harness() {
  let handler;
  let now = Date.parse('2026-10-07T02:00:00Z');
  let timerSequence = 0;
  let fetchHandler = async (_url, options) => upstream([sample()], JSON.parse(options.body).towerId || "TWR-01");
  const timers = new Map();
  const requests = [];
  const users = new Map([['owner', 'owner'], ['operator', 'operator'], ['viewer', 'viewer']]);
  const authCalls = [];
  const roleCalls = [];
  const env = {
    SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    GOOGLE_APPS_SCRIPT_URL: 'https://script.google.com/macros/s/deployment-one/exec',
    GOOGLE_APPS_SCRIPT_SHARED_SECRET: 'secret-one',
    SENSOR_DATA_ALLOWED_ORIGINS: 'https://tower.example,https://other.example'
  };
  class ClockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const context = vm.createContext({
    Date: ClockDate, Request, Response, Headers, AbortController, DOMException,
    console: { error() {} },
    Deno: { env: { get: key => env[key] }, serve: value => { handler = value; } },
    createClient() {
      return {
        auth: { async getUser(jwt) {
          authCalls.push(jwt);
          return users.has(jwt) ? { data: { user: { id: jwt } }, error: null }
            : { data: { user: null }, error: new Error('Invalid token') };
        } },
        from(table) {
          assert.equal(table, 'profiles');
          return { select(columns) {
            assert.equal(columns, 'role');
            return { eq(column, id) {
              assert.equal(column, 'id');
              return { async maybeSingle() {
                roleCalls.push(id);
                return { data: { role: users.get(id) }, error: null };
              } };
            } };
          } };
        }
      };
    },
    fetch(url, options) {
      requests.push({ url, options, body: JSON.parse(options.body) });
      return fetchHandler(url, options);
    },
    setTimeout(callback, delay) {
      const id = ++timerSequence;
      timers.set(id, { due: now + delay, callback });
      return id;
    },
    clearTimeout(id) { timers.delete(id); }
  });
  vm.runInContext(source, context, { filename: 'index.ts' });
  return {
    env, users, requests, authCalls, roleCalls,
    respond(callback) { fetchHandler = callback; },
    async settle() { await new Promise(setImmediate); },
    advance(ms) {
      now += ms;
      for (const [id, timer] of timers) {
        if (timer.due <= now) { timers.delete(id); timer.callback(); }
      }
    },
    request(towerId, jwt = 'owner', origin = 'https://tower.example', update) {
      const payload = arguments.length === 0 ? { towerId: 'TWR-01' }
        : towerId === undefined ? {} : { towerId };
      return handler(new Request('https://project.supabase.co/functions/v1/sensor-data', {
        method: 'POST', headers: { origin, authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
        body: JSON.stringify({ ...payload, ...update })
      }));
    }
  };
}

module.exports = { harness, sample, upstream };
