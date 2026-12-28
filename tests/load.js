// Loads Code.gs into a sandbox with Apps Script stubs. Returns the sandbox.
const fs = require('fs');
const vm = require('vm');
const path = require('path');

function load(extraGlobals = {}) {
  const props = {};
  const triggers = [];
  const logs = [];
  const sandbox = {
    console: { log: (...a) => logs.push(a.join(' ')), error: (...a) => logs.push('ERR ' + a.join(' ')) },
    Utilities: {
      base64DecodeWebSafe: (s) => Array.from(Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')).map(b => (b > 127 ? b - 256 : b)),
      newBlob: (bytes) => ({ getDataAsString: (cs) => Buffer.from(bytes.map(b => b & 255)).toString(/utf-?8/i.test(cs || 'utf-8') ? 'utf8' : 'latin1') }),
      sleep: (ms) => { sandbox.__slept = (sandbox.__slept || 0) + ms; },
      formatDate: (d, tz, f) => d.toISOString().slice(0, 10),
    },
    Session: { getScriptTimeZone: () => 'America/New_York' },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => (k in props ? props[k] : null),
      setProperty: (k, v) => { props[k] = String(v); },
      deleteProperty: (k) => { delete props[k]; },
    }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => { const i = triggers.indexOf(t); if (i >= 0) triggers.splice(i, 1); },
      newTrigger: (fn) => {
        const spec = { fn };
        const b = {
          timeBased: () => b,
          everyMinutes: (n) => { spec.every = n; return b; },
          after: (ms) => { spec.after = ms; return b; },
          create: () => { const t = { getHandlerFunction: () => fn, spec }; triggers.push(t); return t; },
        };
        return b;
      },
    },
    __props: props, __triggers: triggers, __logs: logs,
    ...extraGlobals,
  };
  vm.createContext(sandbox);
  const code = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
  vm.runInContext(code, sandbox, { filename: 'Code.gs' });
  sandbox.__eval = (expr) => vm.runInContext(expr, sandbox);
  return sandbox;
}
module.exports = { load };
