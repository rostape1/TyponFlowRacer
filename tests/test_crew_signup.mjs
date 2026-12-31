// The crew signup page: its backend (tools/crew/Code.gs, on fake Google services) and its calendar entries.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const { runCodeGs, fakeGoogle } = createRequire(import.meta.url)('../tools/crew/fake-google.js');
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const source = read('tools/crew/Code.gs'), page = read('static/crew/index.html');
let bad = 0;
const ok = (what, yes) => { if (!yes) bad++; console.log(`${yes ? 'ok  ' : 'FAIL'} ${what}`); };

let now = Date.parse('2027-01-02T20:00:00Z');
class Clock extends Date { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } }
const g = runCodeGs(source, fakeGoogle(), Clock);
g.setup();
const crewSheet = g.sheets[1], raceSheet = g.sheets[0];
const list = () => g.get().races, race = (n) => list().find((r) => r.name.startsWith(n));
const joinAs = (name, email, status = 'yes', id = race('Great').id) => g.post({ action: 'join', race: id, name, email, status });

ok('all races are listed, in date order', list().length === g.FIRST_RACES.length && list().every((r, i, a) => !i || a[i - 1].start <= r.start));
const day = (s) => new Date(s + 'T12:00Z').getUTCDay();
ok('every race is on a Saturday or Sunday, and a two-day race is Sat to Sun', list().every((r) => (r.start === r.end ? [0, 6].includes(day(r.start)) : day(r.start) === 6 && day(r.end) === 0)));
ok('no private remark from the PDF is published', !/skipper|seattle/i.test(source));

const a = joinAs('Ana Díaz', 'Ana@Example.com');
ok('joining puts the name on that race only', a.ok && a.races.filter((r) => r.crew.length).length === 1 && race('Great').crew[0].name === 'Ana Díaz');
ok('no email address ever leaves', !/example\.com/i.test(JSON.stringify([a, g.get()])));
joinAs('ana díaz', 'ana@example.com', 'likely');
ok('the same person again changes their answer', race('Great').crew.length === 1 && race('Great').crew[0].status === 'likely');
joinAs('Bo', 'ana@example.com');
ok('a second person can share an email', race('Great').crew.length === 2);
ok('bad names, emails, answers and races are refused', [['', 'a@b.co'], ['=1+1', 'a@b.co'], ['X', 'nope'], ['X', '=a@b.co'], ['X', 'a@b.co,c@d.co'], ['X', 'a@b.co', 'in'], ['X', 'a@b.co', 'yes', 'gone']].every((x) => !joinAs(...x).ok));
ok('a filled hidden field is dropped', g.post({ action: 'join', website: 'x', race: race('Great').id, name: 'Bot', email: 'b@b.co', status: 'yes' }).ok && race('Great').crew.length === 2);
ok('broken requests get an answer, not a crash', ['', 'null', '[]', '{"action":"toString"}', '{"action":"constructor"}'].every((x) => g.post(x).ok === false));

const id = race('Great').crew[0].id, ask = (email) => g.post({ action: 'askRemove', id, email });
const wrong = ask('other@example.com'), none = g.mails.length, right = ask(' ANA@example.com ');
ok('a wrong email sends nothing, and the answer does not tell', none === 0 && JSON.stringify(wrong) === JSON.stringify(right));
ok('the right one sends one email, to the address signed up with', g.mails.length === 1 && g.mails[0].to === 'ana@example.com');
ask('ana@example.com');
ok('asking again at once sends no second email', g.mails.length === 1);
const code = g.mails[0].body.split('#remove-')[1].split('\n')[0];
ok('the link opens the published page', g.mails[0].body.includes('https://rostape1.github.io/TyponFlowRacer/crew/#remove-'));
ok('looking at the link removes nothing', g.post({ action: 'peek', code }).name === 'Ana Díaz' && race('Great').crew.length === 2);
ok('no code, or a guess, removes nothing', [undefined, '', 'x'].every((c) => !g.post({ action: 'remove', code: c }).ok) && race('Great').crew.length === 2);
now += 25 * 3600000;
ok('a link older than a day is refused', !g.post({ action: 'remove', code }).ok);
ask('ana@example.com');
const code2 = g.mails[1].body.split('#remove-')[1].split('\n')[0];
ok('a fresh link removes that person only', g.post({ action: 'remove', code: code2 }).ok && race('Great').crew.map((c) => c.name).join() === 'Bo');
ok('and works once', !g.post({ action: 'remove', code: code2 }).ok);
ok('the sheet keeps who dropped out', crewSheet.cells.some((r) => r[4] === 'Ana Díaz' && r[7]));
g.setQuota(20);
ok('with the email allowance used up, it says so', /tomorrow/.test(g.post({ action: 'askRemove', id: race('Great').crew[0].id, email: 'ana@example.com' }).error));

raceSheet.cells.push(['', new Date('2027-11-06T08:00:00Z'), '', 'Added by hand', '', '', '']);
const added = race('Added');
ok('a race typed into the sheet shows, with an id that stays', added.id && added.start === '2027-11-06' && race('Added').id === added.id);
raceSheet.cells.at(-1)[6] = 'No';
ok('show = no hides a race', !race('Added'));
const light = raceSheet.cells.find((r) => /^Lightship/.test(r[3]));
ok('a race marked not racing is listed, and takes no signups', race('Lightship').off === true && !joinAs('Z', 'z@b.co', 'yes', light[0]).ok && list().filter((r) => r.off).length === 1);
light[6] = 'yes';
ok('and does again once show = yes', !race('Lightship').off && joinAs('Z', 'z@b.co', 'yes', light[0]).ok);
light[7] = 'javascript:alert(1)'; light[8] = 'https://example.org/nor.pdf';
ok('only web addresses pass as race links', race('Lightship').entry === '' && race('Lightship').nor === 'https://example.org/nor.pdf');
ok('a first-list race has its links in the sheet', /cyc\.org\/mids27$/.test(race('Corinthian').entry) && /NOR/.test(race('Corinthian').nor) && race('Corinthian').si === '');
now = Date.parse('2027-01-11T07:00:00Z');   // 11 pm on Sunday the 10th in San Francisco
ok('a race stays until its last day is over there', !!race('Berkeley'));
now += 2 * 3600000;
ok('and is gone the day after', !race('Berkeley'));

// The calendar functions, lifted out of the page.
const from = page.indexOf('const local ='), cut = page.slice(page.indexOf('const nextDay'), page.indexOf('const calButtons'));
const { ics, google } = new Function(page.slice(from, page.indexOf('\n', from)) + cut + 'return { ics, google };')();
const two = { id: 'x1', start: '2027-02-27', end: '2027-02-28', name: 'A, B; C', course: 'é'.repeat(80), note: 'n' };
const cal = ics(two), lines = cal.split('\r\n');
ok('iCal: whole days, the end is the day after, over a month end', cal.includes('DTSTART;VALUE=DATE:20270227') && cal.includes('DTEND;VALUE=DATE:20270301'));
ok('iCal: commas, semicolons and line breaks are escaped', cal.includes('SUMMARY:Typon: A\\, B\\; C') && cal.replace(/\r\n /g, '').includes('é\\nn'));
ok('iCal: no line over 75 bytes', lines.every((l) => Buffer.byteLength(l) <= 75) && !/[^\r]\n/.test(cal));
ok('Google Calendar gets the same days', new URL(google(two)).searchParams.get('dates') === '20270227/20270301');
const CREW_RACES = new Function('window', read('static/crew/races.js') + ';return window.CREW_RACES')({});
ok('races.js, shown until the Sheet is connected, is the same list as Code.gs (else run tools/crew/make_races.mjs)', JSON.stringify(CREW_RACES) === JSON.stringify(g.FIRST_RACES.map(([start, end, name, course, note, show, entry = '', nor = '', si = '']) => ({ start, end: end || start, name, course, note, entry, nor, si, off: show === 'not racing' }))));
ok("yes, likely and can't make it are all taken", ['yes', 'likely', 'no'].every((s, i) => joinAs('P' + i, `p${i}@b.co`, s).ok));
ok('the page loads the backend address from config.js', page.includes('<script src="config.js"></script>') && /window\.CREW_API = '(https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec)?';/.test(read('static/crew/config.js')));

console.log(bad ? `\n${bad} failed` : '\nall passed');
process.exit(bad ? 1 : 0);
