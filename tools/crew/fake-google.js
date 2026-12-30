// Just enough of Google's services, in memory, to run Code.gs for the tests and the preview.
function fakeGoogle() {
  const mails = [], props = {}, logs = [];
  let quota = 100;
  class Range {
    constructor(s, r, c, h = 1, w = 1) { Object.assign(this, { s, r, c, h, w }); }
    getValues() { return Array.from({ length: this.h }, (_, i) => Array.from({ length: this.w }, (_, j) => this.s.cells[this.r - 1 + i]?.[this.c - 1 + j] ?? '')); }
    setValues(v) {
      if (v.length !== this.h || v.some((x) => x.length !== this.w)) throw new Error('setValues: wrong size');
      v.forEach((row, i) => row.forEach((x, j) => { (this.s.cells[this.r - 1 + i] ??= [])[this.c - 1 + j] = x; }));
      return this;
    }
    setValue(x) { return this.setValues([[x]]); }
    setNumberFormat() { return this; }
    setFontWeight() { return this; }
  }
  class Sheet {
    constructor(name) { this.name = name; this.cells = []; }
    setName(n) { this.name = n; return this; }
    getMaxRows() { return 1000; }
    getLastRow() { return this.cells.length; }
    getRange(...a) { return new Range(this, ...a); }
    setFrozenRows() {}
  }
  const sheets = [new Sheet('Sheet1')];
  const book = {
    setSpreadsheetTimeZone() {}, getSheets: () => sheets, getId: () => 'book', getUrl: () => 'https://sheet',
    insertSheet(n) { const s = new Sheet(n); sheets.push(s); return s; },
    getSheetByName: (n) => sheets.find((s) => s.name === n),
  };
  const services = {
    SpreadsheetApp: { create: () => book, openById: () => book, flush() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    MailApp: { getRemainingDailyQuota: () => quota, sendEmail: (m) => { quota--; mails.push(m); } },
    Utilities: {
      getUuid: () => 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16)),
      formatDate(d, zone, f) {
        const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(d).map((x) => [x.type, x.value]));
        return f.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour).replace('mm', p.minute);
      },
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ t, setMimeType() { return this; } }) },
    console: { log: (x) => logs.push(x), error: (x) => logs.push(x) },
  };
  return { services, mails, sheets, logs, setQuota: (n) => { quota = n; } };
}

function runCodeGs(source, google = fakeGoogle(), DateClass = Date) {
  const names = Object.keys(google.services);
  const api = new Function(...names, 'Date', source + '\nreturn { setup, doGet, doPost, FIRST_RACES, SITE_URL };')(...names.map((n) => google.services[n]), DateClass);
  return {
    ...google, setup: api.setup, FIRST_RACES: api.FIRST_RACES, SITE_URL: api.SITE_URL,
    get: () => JSON.parse(api.doGet().t),
    post: (d) => JSON.parse(api.doPost({ postData: { contents: typeof d === 'string' ? d : JSON.stringify(d) } }).t),
  };
}
if (typeof module !== 'undefined') module.exports = { fakeGoogle, runCodeGs };
