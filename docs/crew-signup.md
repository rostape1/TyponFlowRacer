# Crew signup page

`static/crew/index.html`, at `https://rostape1.github.io/TyponFlowRacer/crew/`: the coming races, who is
sailing each and how many, a form to answer yes, likely or can't make it, Google Calendar and iCal for each race. No login. To take a
name off, you give the email it was signed up with and open the link sent there.

GitHub Pages only serves files, so the names live in a Google Sheet in Peter's account, behind a small
Apps Script web app: `tools/crew/Code.gs`. Supabase was the other choice (the older private repo
`typon-race-reg` used it): its free projects pause after a quiet week, and its own email service sends
only to the project's team.

## Setting it up, once, on a computer

1. Open [script.new](https://script.new), signed in to the Google account that should send the emails.
   Replace what is there with `tools/crew/Code.gs` and save.
2. Choose `setup` beside Run, and press Run. Google asks for permission and warns that the app is not
   verified, as it is your own: Advanced, then Go to. The log then shows the address of the new Sheet,
   "Typon crew signup".
3. Deploy, New deployment, type Web app. Execute as **Me**, who has access **Anyone**. Deploy.
4. Copy the web app address, ending in `/exec`, into `static/crew/config.js`, and publish the site.

After a change to `Code.gs`: paste it in again, then Deploy, Manage deployments, edit, Version: New
version. A *new* deployment would have a new address.

## Before the Sheet is connected

With `CREW_API` empty, the page shows `static/crew/races.js` with calendar buttons and no signup. That file is
made from `FIRST_RACES` in `Code.gs` by `node tools/crew/make_races.mjs`. Once connected, the Sheet is the list.

## Changing the races

In the Sheet's Races tab, no publish needed. Dates are written `2027-05-01`; leave `last day` empty for a
one-day race and `id` empty for a new row. `show` = `no` hides a race, and
`not racing` keeps it on the list, struck through, with signup off; `yes` brings it back. Don't change an `id`: the crew are
tied to it. A race leaves the page the day after it ends. `note` is public.

`entry`, `nor` and `si` are web addresses, shown under Details: the race page where you enter, the Notice of
Race and the Sailing Instructions. Leave one empty until the club posts this season's; YRA pages keep last
year's papers up under the same names.

## Good to know

- The page never receives an email address. `list_()` is the only answer about people.
- The logo is one file, `static/crew/logo.png`, made smaller from the owner's print artwork (white on a clear ground).
- A removed person stays in the Crew tab with a time under `removed`.
- Google lets a personal account email about 100 people a day; the script stops 20 short of that.
- Anyone with the link can add any name. The checks are a hidden field for bots and 60 names a race.
- Calendar entries are whole days, as the race list has no dock times. They are copies: a later change
  of date does not reach them.
- When the Sheet can't be reached, the page shows this device's last copy, says how old it is, and turns
  Sign up off.

## Trying it without Google

`node tools/crew/make_preview.mjs /tmp/crew.html` writes a page that runs the real `Code.gs` on fake
Google services (`tools/crew/fake-google.js`), the same ones `tests/test_crew_signup.mjs` uses.
