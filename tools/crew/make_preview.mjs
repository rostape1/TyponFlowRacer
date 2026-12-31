// A copy of the crew page that works with no backend: the real Code.gs on fake Google services, inlined.
//   node tools/crew/make_preview.mjs out.html
import { readFileSync, writeFileSync } from 'node:fs';
const at = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const script = (s) => s.replace(/<\/script/gi, '<\\/script');
const fake = `<script>{
${script(at('./fake-google.js'))}
const g = runCodeGs(${script(JSON.stringify(at('./Code.gs')))});
g.setup();
const r = g.get().races, put = (i, name, status) => g.post({ action: 'join', race: r[i].id, name, email: name.toLowerCase().replace(/\\W/g, '') + '@example.com', status });
put(0, 'Alex', 'yes'); put(0, 'Robin', 'yes'); put(0, 'Sam', 'likely'); put(0, 'Kit', 'no'); put(2, 'Alex', 'yes');
window.CREW_FAKE = async (d) => {
  await new Promise((f) => setTimeout(f, 500));
  const n = g.mails.length, a = d ? g.post(d) : g.get();
  if (!a.ok) throw new Error(a.error);
  if (g.mails.length > n) setTimeout(() => {
    const p = document.createElement('p'), b = document.createElement('button');
    p.textContent = 'Preview: no email was sent. The email would hold this link.';
    b.className = 'btn go'; b.textContent = 'Open the emailed link'; b.style.marginTop = '14px';
    b.onclick = () => { location.hash = g.mails.at(-1).body.match(/#(remove-[\\w-]+)/)[1]; };
    document.getElementById('box-in').append(p, b);
  }, 100);
  return a;
};
}</script>`;
const page = at('../../static/crew/index.html'), tag = '<script src="config.js"></script>\n<script src="races.js"></script>';
if (!page.includes(tag)) throw new Error('the page no longer loads config.js');
writeFileSync(process.argv[2], page.replace(tag, () => fake)
  .replace('<link rel="icon" href="../favicon.ico">\n', '')
  .replace('src="logo.png"', `src="data:image/png;base64,${readFileSync(new URL('../../static/crew/logo.png', import.meta.url), 'base64')}"`)
  .replace('<p id="state"', '<p class="hint" style="margin:0 0 20px;text-align:center">Preview with made-up crew. Signups here are not saved, and calendar files may not download.</p>\n  <p id="state"'));
