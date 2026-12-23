# Widgets, home-screen shortcuts and the embed card

People reasonably ask: "Can I put 而家香港做緊咩 on my phone's home
screen as a widget?" Here is the honest answer, and the closest things
that actually work today.

## The honest limitation

HKPulseLive is a static website (a PWA), not a native iOS or Android
app. **A website cannot install a true home-screen widget**: iOS
WidgetKit widgets and Android App Widgets can only be shipped inside a
native app from the App Store / Google Play. No web technology —
service workers, Web Push, `manifest.json` widgets fields in some
browsers — changes that on iOS, and on Android the experimental
manifest-widget support is limited to specific browsers and surfaces,
not the general home screen.

So there is no real HKPulseLive widget, and this guide will not
pretend otherwise. What does exist:

1. **Install the PWA / Add to Home Screen** — an app-like icon that
   opens the full live city in one tap, works offline after first
   load, and is the recommended phone experience.
2. **The embed card** (`embed.html`) — a small 「而家香港做緊咩」 card
   for websites, blogs, school pages and dashboards, via iframe.
3. **The static snapshot API** (`api/`) — for building your own
   display (a classroom screen, a personal dashboard, a script).

All three show simulated data, labelled as such. Nobody is tracked.

## iPhone / iPad: Add to Home Screen

1. Open <https://hkpulselive.henrylok.me/> in **Safari** (home-screen
   install on iOS works from Safari; other iOS browsers may not offer
   it).
2. Tap the **Share** button (square with an arrow).
3. Scroll down and tap **Add to Home Screen** （加入主畫面）.
4. Keep the name (or shorten it), then tap **Add**.
5. The HKPulseLive icon now sits on your home screen and opens the
   site full-screen, without Safari's address bar, like an app.

Notes: the first open needs a network connection so the offline cache
can fill; after that the installed app reopens instantly and keeps
working offline, labelling anything that could not be refreshed. To
remove it, long-press the icon and choose **Remove App → Delete from
Home Screen** (this removes the shortcut and its cache, nothing else).

## Android: Install app / Add to Home screen

1. Open <https://hkpulselive.henrylok.me/> in **Chrome** (or another
   Chromium browser).
2. Tap the **⋮ menu**. If you see **Install app**, tap it; otherwise
   tap **Add to Home screen**.
3. Confirm with **Install** / **Add**.
4. The icon appears on your home screen (and in the app drawer when
   installed as an app) and opens full-screen.

Notes: menu wording varies by browser and Android version. As on iOS,
load the site once online before relying on offline use. Long-press
the icon to uninstall/remove it.

## Putting the card on a website (embed widget)

`embed.html` is a standalone card — dark theme matching the main site,
no external resources — showing the current Hong Kong time, the top
activities and the busiest districts from the static snapshot API,
refreshing every 60 seconds, with attribution and a link back to the
main site. Embed it with an iframe:

```html
<iframe
  src="https://hkpulselive.henrylok.me/embed.html"
  title="而家香港做緊咩 — HKPulseLive"
  width="420" height="520"
  style="border:0; border-radius:14px; max-width:100%;"
  loading="lazy">
</iframe>
```

Guidelines:

- Keep the attribution and the link to the main site visible; do not
  crop the card to hide them.
- The card labels itself a simulated snapshot with its generation
  date. If you caption it, keep that honesty: "simulated snapshot",
  not "live counts".
- One embed per page is plenty; it refreshes itself every minute.
- If the snapshot cannot load, the card shows a fail-soft message with
  a link to the main site instead of breaking your page.

Full endpoint and attribution documentation: [`api/README.md`](../api/README.md).

## Building your own display

Fetch `api/activity.json` and `api/districts.json` (schema documented
inside each file and in `api/README.md`), check the `generated` date,
display the `snapshotLabel`, and attribute HKPulseLive plus the
underlying open-data sources (see `docs/data-licences.md`). Poll at
most once a minute — the snapshot only changes when regenerated.

## If a native app ever happens

A real widget would need a native iOS/Android app wrapping the same
snapshot data, with WidgetKit / App Widgets reading `api/*.json` on a
schedule the operating system controls (widgets refresh on the OS's
timetable, not every minute). That is on the "not planned for now"
list in `ROADMAP.md`; the PWA install above is the supported
home-screen experience.
