/**
 * Typon crew signup: the part that remembers. It runs in Peter's Google account and keeps
 * everything in a Google Sheet, which setup() makes. The page is static/crew/index.html.
 * Setting it up, and changing races: docs/crew-signup.md.
 *
 * The page never receives an email address: list_() is the only answer about people, and it sends
 * a name, a status and a random id.
 */

var SITE_URL = 'https://rostape1.github.io/TyponFlowRacer/crew/';
var ZONE = 'America/Los_Angeles';
var CODE_HOURS = 24;          // how long a removal link works
var RESEND_MINUTES = 10;      // one removal email per signup in this time
var EMAILS_KEPT_BACK = 20;    // of Google's daily allowance, for the owner's other scripts
var MAX_PER_RACE = 60;

var RACE_COLS = ['id', 'first day', 'last day', 'race', 'course', 'note', 'show', 'entry', 'nor', 'si'];
var CREW_COLS = ['id', 'signed up', 'race id', 'race', 'name', 'email', 'status', 'removed', 'code', 'code sent'];

// The 2027 list, from yra-2027-potential-races.pdf. Only used by setup(); after that the Sheet is the list.
// After the note: show, then the links to the race page (where you enter), the Notice of Race and the
// Sailing Instructions. Only link papers for this season; a page of last year's papers looks current.
var YRA = 'https://yra.org/2027yraracing/';   // every YRA race of 2027, with entry links from January
var FIRST_RACES = [
  ['2027-01-09', '2027-01-10', 'Berkeley YC Midwinters', 'Berkeley Circle buoy courses, first warning 11:55', 'Saturday and Sunday are separate series.', 'yes', 'https://www.jibeset.net/ourregatta.php?A00=yes&A11=yes&CLUB=BYC'],
  ['2027-02-20', '2027-02-21', 'Corinthian YC Midwinters (weekend 2)', 'Off Tiburon and Raccoon Strait, 2 races Saturday and 1 Sunday, first warning 12:30', '', 'yes', 'https://race.cyc.org/mids27', 'https://race.cyc.org/sites/default/files/arr/2021/CYC2027%20mids%20NOR%20v3.1amd.pdf'],
  ['2027-03-06', '', 'Oakland YC Rites of Spring', 'Central Bay, full-crew division', 'We sail this or Seaweed Soup, not both. Date to be confirmed: on Dec 31 the club page still had the 2026 papers.', 'yes', 'https://www.oaklandyachtclub.net/Default.aspx?p=dynamicmodule&pageid=182&ssid=100215&vnf=1'],
  ['2027-03-06', '', 'GGYC Seaweed Soup Regatta (finale)', 'City Front and Central Bay, first warning 11:30', 'We sail this or Rites of Spring, not both.', 'yes', 'https://www.jibeset.net/ourregatta.php?A00=yes&A11=yes&CLUB=GGYC'],
  ['2027-03-07', '', 'Sausalito YC Chili Midwinters (finale)', 'Central Bay winter series finale', '', 'yes', 'https://www.regattanetwork.com/event/31927', 'https://www.regattanetwork.com/clubmgmt/regatta_uploads/31927/202627ChiliMidwintersNOR.pdf', 'https://www.regattanetwork.com/clubmgmt/regatta_uploads/31927/20262027ChiliMidwintersSI1.pdf'],
  ['2027-04-03', '', "Dealer's Choice Regatta (Bay)", 'New for 2027. Bay race with several start and finish options', '', 'yes', YRA],
  ['2027-04-24', '', 'Lightship Race (Offshore Series)', 'City Front to the Lightship buoy and back, about 25 nm', 'Typon is not racing this one for now.', 'not racing', YRA],
  ['2027-05-01', '2027-05-02', 'Great Vallejo Race', 'Berkeley Circle to Vallejo on Saturday, race back on Sunday', 'Overnight at Vallejo YC.', 'yes', YRA],
  ['2027-05-08', '', 'Spring Bay', 'In-the-Bay race day, several short races', '', 'yes', YRA],
  ['2027-05-15', '', 'Duxship Race (Offshore)', 'Around the Duxbury Reef buoy, then the Lightship buoy, back to City Front, about 32 miles', 'We sail this or Bluewater Bash, not both.', 'yes', YRA],
  ['2027-05-15', '', 'Bluewater Bash', 'About 150 miles offshore to 124°W and back', 'Overnight. We sail this or Duxship, not both.', 'yes', YRA],
  ['2027-06-12', '', 'Farallones Race (Offshore)', 'Around Southeast Farallon Island and back, about 58 nm', 'A big offshore day.', 'yes', YRA],
  ['2027-06-19', '', 'Summer Bay', 'In-the-Bay race day, windward/leeward style', '', 'yes', YRA],
  ['2027-06-26', '', "RC's Choice #1 (Offshore)", 'The race committee picks an offshore buoy course for the conditions', '', 'yes', YRA],
  ['2027-07-10', '', 'Westpoint Regatta', 'Treasure Island, around Alcatraz, down the South Bay to Westpoint Harbor', 'Dock party at the finish.', 'yes', YRA],
  ['2027-07-24', '', 'Jr Waterhouse Race (Offshore)', 'Out the Gate to an offshore buoy course, finish at Richmond YC', 'Same day as the SF Marathon.', 'yes', YRA],
  ['2027-07-31', '', 'Encinal Regatta', 'Out to the Point Bonita buoy, back down the Estuary to Encinal YC', 'Party at Encinal YC.', 'yes', YRA],
  ['2027-08-07', '2027-08-08', "Drake's Bay Race (Offshore)", "Up the coast to Drake's Bay on Saturday, race back on Sunday", 'Overnight at anchor, no docks.', 'yes', YRA],
  ['2027-08-21', '', "RC's Choice #2 (Offshore)", 'The race committee picks an offshore buoy course for the conditions', '', 'yes', YRA],
  ['2027-09-25', '', 'Near Shore Regatta', 'New for 2027. Ocean racing closer to shore, course to be confirmed', '', 'yes', YRA],
  ['2027-10-02', '', "Women's Bonita Race", 'Bay and Bonita-area course', '', 'yes', YRA]
];

/** Run once by hand. Makes the Sheet, fills in the races, and logs where it is. */
function setup() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('SHEET')) {
    console.log('Already set up: ' + SpreadsheetApp.openById(props.getProperty('SHEET')).getUrl());
    return;
  }
  var book = SpreadsheetApp.create('Typon crew signup');
  book.setSpreadsheetTimeZone(ZONE);
  var races = book.getSheets()[0].setName('Races');
  var crew = book.insertSheet('Crew');
  [[races, RACE_COLS], [crew, CREW_COLS]].forEach(function (p) {
    // Plain text everywhere, or Sheets turns dates into its own and names like "=1" into formulas.
    p[0].getRange(1, 1, p[0].getMaxRows(), p[1].length).setNumberFormat('@');
    p[0].getRange(1, 1, 1, p[1].length).setValues([p[1]]).setFontWeight('bold');
    p[0].setFrozenRows(1);
  });
  races.getRange(2, 1, FIRST_RACES.length, RACE_COLS.length).setValues(FIRST_RACES.map(function (r) {
    return [newId_()].concat(r.slice(0, 5), [r[5] || 'yes', r[6] || '', r[7] || '', r[8] || '']);
  }));
  props.setProperty('SHEET', book.getId());
  console.log('Your sheet: ' + book.getUrl());
}

function doGet() { return answer_(list_); }

function doPost(e) {
  return answer_(function () {
    var d;
    try { d = JSON.parse(e.postData.contents); } catch (err) { throw said_('That request could not be read.'); }
    if (!d || typeof d !== 'object') throw said_('That request could not be read.');
    if (d.website) return { ok: true };   // a field people cannot see: only a bot fills it in
    var actions = { join: join_, askRemove: askRemove_, peek: peek_, remove: remove_ };
    if (!Object.prototype.hasOwnProperty.call(actions, d.action)) throw said_('That request could not be read.');
    var doIt = actions[d.action];
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(15000)) throw said_('Busy just now. Please try again.');
    try { return doIt(d); } finally { SpreadsheetApp.flush(); lock.releaseLock(); }
  });
}

function join_(d) {
  var name = text_(d.name, 40), email = text_(d.email, 120).toLowerCase();
  if (!/^[\p{L}\p{N}]/u.test(name)) throw said_('Please enter your name.');
  if (!/^[a-z0-9][^\s@,;<>"]*@[^\s@,;<>"]+\.[a-z]{2,}$/.test(email)) throw said_('Please check your email address.');
  if (['yes', 'likely', 'no'].indexOf(d.status) < 0) throw said_('Please say if you can come.');
  var race = races_().filter(function (r) { return r.id === d.race; })[0];
  if (!race) throw said_('That race is no longer on the list.');
  if (race.off) throw said_('Typon is not racing this one.');
  var on = crew_().filter(function (c) { return c['race id'] === race.id; });
  // The same person again (same email and name) changes their answer. A second name on one email is a second person.
  var same = on.filter(function (c) { return c.email === email && c.name.toLowerCase() === name.toLowerCase(); })[0];
  if (same) {
    set_(same, 'status', d.status);
  } else {
    if (on.length >= MAX_PER_RACE) throw said_('This list is full. Please contact Peter.');
    var sheet = sheet_('Crew'), row = sheet.getLastRow() + 1;
    sheet.getRange(row, 1, 1, CREW_COLS.length).setNumberFormat('@')
      .setValues([[newId_(), now_(), race.id, race.name, name, email, d.status, '', '', '']]);
  }
  SpreadsheetApp.flush();
  return list_();
}

/** Emails a removal link if the address is the one used to sign up. The answer is the same either way. */
function askRemove_(d) {
  var c = crew_().filter(function (x) { return x.id === d.id; })[0];
  if (c && c.email === text_(d.email, 120).toLowerCase()) {
    var sent = Number(c['code sent']) || 0;
    if (Date.now() - sent > RESEND_MINUTES * 60000) {
      if (MailApp.getRemainingDailyQuota() <= EMAILS_KEPT_BACK) throw said_('No more emails can go out today. Please try tomorrow, or contact Peter.');
      var code = Utilities.getUuid();
      MailApp.sendEmail({
        to: c.email, name: 'Typon crew list', subject: 'Remove ' + c.name + ' from ' + c.race,
        body: 'To take ' + c.name + ' off the Typon crew list for ' + c.race + ', open this link and press Remove:\n\n' +
          SITE_URL + '#remove-' + code + '\n\nThe link works for ' + CODE_HOURS + ' hours. If you did not ask for this, ignore it and nothing changes.'
      });
      set_(c, 'code', code);
      set_(c, 'code sent', String(Date.now()));
    }
  }
  return { ok: true };
}

/** What a removal link is for. Opening it removes nothing, as mail scanners open links too. */
function peek_(d) {
  var c = byCode_(d.code);
  return { ok: true, name: c.name, race: c.race };
}

function remove_(d) {
  var c = byCode_(d.code);
  set_(c, 'removed', now_());
  set_(c, 'code', '');
  SpreadsheetApp.flush();
  return list_();
}

function byCode_(code) {
  var c = code && crew_().filter(function (x) {
    return x.code === String(code) && Date.now() - Number(x['code sent']) < CODE_HOURS * 3600000;
  })[0];
  if (!c) throw said_('This link has expired or was already used.');
  return c;
}

/** Everything the page shows: races not over yet, each with its crew. No email addresses. */
function list_() {
  var crew = crew_();
  return {
    ok: true,
    races: races_().map(function (r) {
      r.crew = crew.filter(function (c) { return c['race id'] === r.id; })
        .map(function (c) { return { id: c.id, name: c.name, status: c.status }; });
      return r;
    })
  };
}

function races_() {
  var today = Utilities.formatDate(new Date(), ZONE, 'yyyy-MM-dd');
  return rows_('Races', RACE_COLS).map(function (r) {
    if (r.race && !r.id) set_(r, 'id', newId_());   // a row added by hand
    var last = r['last day'] || r['first day'];
    return { id: r.id, start: r['first day'], end: last, name: r.race, course: r.course, note: r.note, show: r.show, entry: link_(r.entry), nor: link_(r.nor), si: link_(r.si) };
  }).filter(function (r) {
    var day = /^\d{4}-\d\d-\d\d$/;
    return r.name && day.test(r.start) && day.test(r.end) && r.end >= today && !/^no$/i.test(r.show);
  }).map(function (r) { r.off = /^not racing$/i.test(r.show); delete r.show; return r; })
    .sort(function (a, b) { return a.start < b.start ? -1 : a.start > b.start ? 1 : 0; });
}

function crew_() { return rows_('Crew', CREW_COLS).filter(function (c) { return c.id && !c.removed; }); }

function sheet_(name) {
  return SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET')).getSheetByName(name);
}

function rows_(name, cols) {
  var sheet = sheet_(name), n = sheet.getLastRow() - 1;
  if (n < 1) return [];
  return sheet.getRange(2, 1, n, cols.length).getValues().map(function (v, i) {
    var o = { _: { sheet: sheet, row: i + 2, cols: cols } };
    cols.forEach(function (c, k) {
      o[c] = Object.prototype.toString.call(v[k]) === '[object Date]' ? Utilities.formatDate(v[k], ZONE, 'yyyy-MM-dd') : String(v[k]).trim();
    });
    return o;
  });
}

function set_(o, col, value) {
  o[col] = value;
  o._.sheet.getRange(o._.row, o._.cols.indexOf(col) + 1).setNumberFormat('@').setValue(value);
}

function link_(v) { return /^https?:\/\/\S+$/i.test(v) ? v : ''; }   // never a javascript: address
function text_(v, max) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max); }
function newId_() { return Utilities.getUuid().slice(0, 8); }
function now_() { return Utilities.formatDate(new Date(), ZONE, 'yyyy-MM-dd HH:mm'); }
function said_(message) { var e = new Error(message); e.forPeople = true; return e; }

function answer_(f) {
  var out;
  try { out = f(); } catch (e) {
    if (!e.forPeople) console.error(e);
    out = { ok: false, error: e.forPeople ? e.message : 'Something went wrong on our side. Please try again.' };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}
