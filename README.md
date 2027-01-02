# McDonald Home Organizer

Web app for finding things in storage boxes at home. Every box and shelf gets a QR label (printed on the Brother P-touch); scanning a label opens that box's photos and contents, or shows every box on that shelf. Works in any browser and can be added to the home screen on iPhone and Android.

**Hosting:** Netlify (from this GitHub repo) · **Data, sign-in, photos:** Supabase project `McDonald-Home-Organizer` (linamgjcynivkfkvghhk) · **Sign-in:** email + password; only emails on the Family list can see anything.

## One-time setup

### 1. Supabase — database
1. Supabase → **SQL Editor** → **New query**.
2. Paste the whole of `supabase/001_setup.sql` → **Run**. A "destructive operations" warning is normal; the file is safe to run again.
3. It creates the tables, the access rules, a private `photos` storage bucket, and starting categories. The first person to sign in becomes the admin.
4. Then run `supabase/002_buildings_levels.sql` the same way. It adds buildings → rooms → shelves, shelf levels, and the building list (House, Shop, Barn, Container, Chem Shed, Pig Shed, Gun Shed, Tree House). Places made before this update are sorted in automatically.
5. Then run `supabase/003_subcategories.sql`. It adds main categories with sub-categories: Decorations › Christmas, Spring, Easter, July 4th, Halloween, Fall, Thanksgiving. "Christmas decorations" becomes Decorations › Christmas (boxes keep XMAS numbers); "Other seasonal" is removed if empty, otherwise parked as *Other seasonal (to sort)* until its boxes are moved.

### 2. Supabase — sign-in
Nothing to change. Sign-in is email + password. The first time, each person taps **First time here? Create your password**, then taps the link in Supabase's standard confirmation email once. **Forgot password?** emails a reset link.

### 3. App key
In `js/config.js`, `SUPABASE_KEY` must hold the project's **publishable** key (`sb_publishable_…`) or **anon** key (`eyJ…`) from **Project Settings → API Keys**. Never the secret / service_role key.

### 4. Netlify
1. **Add new site → Import an existing project → GitHub** → pick `McDonald-Home-Organizer`.
2. Leave the build command empty; publish directory `.` (already set in `netlify.toml`). **Deploy**.
3. **Site configuration → Change site name** → e.g. `mcdonald-home-organizer` → the app lives at `https://mcdonald-home-organizer.netlify.app`.

### 5. Supabase — allow the site address
**Authentication → URL Configuration**: set **Site URL** to the Netlify address and add `https://<your-site>.netlify.app/**` under **Redirect URLs**.

### 6. Home Assistant bridge (cameras, switches, sensors)
1. Supabase → SQL Editor → run `supabase/004_home_devices.sql`, then `005_device_areas.sql`, `006_locks.sql`, `007_garage.sql` and `008_scenes.sql` (adds door lock and garage door control, scenes and each person's Home screen, HA-area linking, the Chicken Coop building, and Basement / Garage / Man Cave rooms under House).
2. Supabase → **Authentication → Users → Add user → Create new user**: email `ha-bridge@mcdonald-home.app`, a long random password, tick **Auto Confirm User**. This account can't see any boxes; it can only send device info and pick up commands.
3. Home Assistant → **Settings → Apps → Install app** → ⋮ → **Repositories** → add `https://github.com/kellymac67-bit/mcdonald-home-organizer` → install **McDonald Home Bridge**.
4. Add-on **Configuration** tab → paste the bridge password into `bridge_password` → Save → **Info** tab → turn on *Start on boot* and *Watchdog* → **Start**. The **Log** tab should show *Signed in*, *Connected to Home Assistant* and a device count.
5. **Monnit:** iMonnit Online → **API → API Keys → Generate Key** (name it *Home Bridge*; the secret is shown only once). Paste the Key ID and Secret into `monnit_api_key_id` / `monnit_api_secret` on the add-on's Configuration tab and restart it. Sensors appear in the app within a minute and in Home Assistant as `sensor.monnit_…` (for automations). Place them under **More → Home devices** (tap a sensor → Building or room).
6. Only devices with an **Area** in Home Assistant appear. An area named like a building or room in the app (Barn, Shop, Garage…) is linked to it automatically.
7. Admins can see cameras and use switches. Other family members need *See cameras* / *Use switches* turned on.

**Updating the bridge:** Settings → Apps → **Install app** → ⋮ → **Check for updates** → McDonald Home Bridge → **Update**. (Newer Home Assistant calls add-ons "Apps".)

### 7. First sign-in
Open the site → **First time here? Create your password** with your email → tap the link in the confirmation email → sign in. Then **More → Family members** to add the family; each person creates their own password the same way.

## Day to day
- **New box:** New box tab → pick category → number fills in (XMAS-07) → name and place → Create → add photos and contents ("Add a list" takes one item per line, `3 extension cords` or `ornaments x 24`).
- **Places:** Buildings (fixed list; only an admin adds one) → Rooms (optional: Garage, Basement, Office, Craft Room, Loft, Main Floor, or add your own) → Shelves. Small buildings can hold shelves directly. Codes build up: House › Garage › Shelf A = `HSE-GAR-A`.
- **Shelf levels:** each shelf has 1–20 levels, **1 = bottom**. The shelf gets one QR label; scanning it shows boxes level by level, top first. A box's place reads *House › Garage › Shelf A · Level 2*.
- **Labels:** shelves and boxes get labels. More → Labels to print. Copy a link into P-touch Editor (Insert → QR Code), or download the label file and use P-touch Editor's *File → Database → Connect* to print a batch (QR = *Link* column, text = *Code* column). Mark them printed.
- **Moving boxes:** open a shelf → *Scan boxes onto this shelf* → tap the level → scan box after box (tap another level any time). Or on a box → Move → pick the shelf → pick the level.
- **Pre-printed labels:** scanning a code that isn't set up yet offers to create that box.
- **Categories:** main category › sub-category (Decorations › Halloween). Boxes go in a sub-category, or in a main category that has no subs; the box number uses that prefix (HALL-03). On Search, tap a main category chip and a second row of sub-category chips appears. Admin: More → Categories → *＋ Main category* / *＋ Sub-category*.
- **Private category:** "Secure storage" (STOR), and any sub-category under it, is hidden from family members unless they're allowed to see private categories (More → Family members).
- **Five tabs:** **Home** (your own everyday screen: alerts, doors, scenes, up to 16 *At a glance* readings, a *Weather* button, two cameras, recent boxes — set it up with *Edit*), **Lights** (all scenes, every light by room, *All off*), **Cameras**, **Organizer** (search, *Scan label*, *New box*, *Labels*, buildings → rooms → shelves → boxes) and **More**. Scanning a box or shelf QR label still opens it straight away.
- **Scenes:** Lights → *＋ New scene* (or tap a scene's name to edit). *On and Off* scenes switch a group together; *One button* scenes mix on and off (like Good night). Optional: lock the front door / close the garage, and a schedule (a time, or sunset/sunrise ± minutes, chosen days). Scenes are shared by the family; each person picks which appear on their Home. The bridge saves every scene into Home Assistant as a script (`Scene: …`) and each schedule as an automation (`Schedule: …`), so schedules run on the Pi even without internet — edit them in the app, not in Home Assistant.
- **Weather:** Home → *Weather* shows every reading from the Ambient station (Ambient Weather Station integration in Home Assistant; give the station an Area).
- **Cameras:** tap one for its latest picture, *Take a new picture*, recent motion pictures and *Live in Ring*. Building pages show their own devices too.
- **Door locks:** *Lock* works right away; *Unlock* asks to confirm, expires if the house doesn't act within 30 seconds, and sends a phone alert saying who did it. The **garage door** works the same way (*Open* / *Close*, both confirmed, phone alert each time). Only admins and people with *Can lock/unlock doors and open the garage* see the buttons.
- **Home devices (admin, under More):** link each Home Assistant area to a building or room, hide clutter, rename devices, and set how often each camera takes a picture.
- **Box list:** with no search typed, the Organizer lists boxes by type — grouped by category in category order (Decorations › Christmas, Easter…, then Parts…), box numbers in order within each group. Typed searches still list the best matches first.
- **Destroyed boxes (admin only):** on a box → *Mark as destroyed…* → pick the date (defaults to today). The box keeps its photos, contents and history, and the date and who marked it are saved; it drops off shelves, search, counts and labels. Organizer → *Destroyed boxes* lists them newest first; an admin opens one to *Undo*. Family members see destroyed boxes but can't mark or undo them — the database refuses it too. Needs `supabase/023_destroyed_boxes.sql` (remove with `023_destroyed_boxes_undo.sql`).
- **Tools & loans (app 2.29.0 / bridge 1.2.6):** Organizer → *🔧 Tools* — add the tools you lend (several photos, e.g. the serial number tag — the main one shows in lists; where it belongs, optional QR label `/t/TOOL-01`). Open or scan a tool → *Check out* (who, mobile number, due date, note, condition photo) → *Returned* when it's back; it shows where to put it. *Text reminder* opens a ready-written text to the borrower. Overdue tools show at the top of Home, and the bridge sends a phone alert once when overdue and every 7 days after. Borrowers never sign in. Needs `supabase/024_tool_loans.sql` and `025_tool_photos.sql` (app 2.30.0). **To remove it:** download the list, run `supabase/024_tool_loans_undo.sql` (deletes the tool list and loan history) and revert the "Tool checkout" commit.
- **Shopping list (app 2.31.0):** Organizer → *🛒 Shopping list* (also More, and on Home when something's on it). *New item* — photos, size/part number, how many, type, store, where it's kept, optional QR label (`/s/SUP-01`). Items stay saved: scan the label, *Scan to add* (one after another), or search / tap a type under *My saved items* to put them back on the list. A box item can be sent there too (tap the item → *Add to shopping list*). At the store: grouped by store, tap a photo to enlarge, tick things off, then *Done shopping*. The list and its photos are saved on the phone, so it opens with no signal and ticks are sent when the signal returns. Needs `supabase/026_shopping.sql`. **To remove it:** run `supabase/026_shopping_undo.sql` and revert the "Shopping list" commit.
- **Backup:** More → Download everything (spreadsheet). Destroyed boxes are included, with a *Destroyed on* column.

## Notes
- Supabase's built-in email sender is limited to a few emails per hour. If confirmation or reset emails stop arriving, wait an hour, or add a custom SMTP sender under Authentication → Emails → SMTP settings.
- Free Supabase projects pause after a week with no use; open the dashboard and click Restore if that happens.
- Photos are shrunk on the phone before upload (about 300 KB each), so the free 1 GB holds thousands.

## Files
| File | What it is |
|---|---|
| `index.html`, `app.css`, `js/app.js` | The app |
| `js/config.js` | Supabase address and key |
| `supabase/001_setup.sql` … `026_shopping.sql` | Database setup — run all, in order, in Supabase (`015_watt_check_undo.sql`, `017_automations_undo.sql`, `019_house_tour_undo.sql`, `020_emergency_undo.sql`, `023_destroyed_boxes_undo.sql` and `024_tool_loans_undo.sql` remove those features) |
| `emergency.html`, `supabase/functions/emergency/` | Emergency page for fire / EMS (opened at /e) and its Edge Function |
| `vendor/qrcode.mjs` | QR code maker for the emergency sign (qrcode-generator, MIT licence) |
| `vendor/pannellum.*` | 360° photo viewer used by the house tour (Pannellum 2.5.6, MIT licence) |
| `repository.yaml`, `ha-bridge/` | Home Assistant add-on that connects the house to the app (see `ha-bridge/DOCS.md`) |
| `manifest.json`, `sw.js`, `icons/` | Home-screen app support |
| `netlify.toml` | Hosting settings (every page address opens the app) |

## Ring live view
Live video for the home Ring cameras goes through the Supabase Edge Function `ring` (supabase/functions/ring/index.ts). The function only lets through cameras that also appear in the app from Home Assistant, so the Salem Center cameras on the same Ring account can't be opened.
1. In the Ring developer console, create a private app called "McDonald Home Cameras" with Cameras and Doorbells turned on. Put its keys in Supabase under Edge Functions → Secrets as `RING_CLIENT_ID`, `RING_CLIENT_SECRET` and `RING_HMAC_KEY`.
2. Run `supabase/009_ring.sql`. Then deploy the function under the name `ring` and turn **Verify JWT** off.
3. Give Ring these addresses:
   - Token Exchange: `https://linamgjcynivkfkvghhk.supabase.co/functions/v1/ring/token`
   - Webhook: `…/functions/v1/ring/webhook`
   - Account Link: `https://mcdonald-home-organizer.netlify.app/ring-link.html`
4. Allow the app from the Ring app. More → Home devices → Ring live view should then show the connected cameras, and each Ring camera gets a ▶ Live button.

## Thermostat (Google Nest)
The Nest thermostat reaches Home Assistant through the Google Nest integration. That setup uses the Google Cloud project HA-Google-Home and a Device Access project ($5, one time). Its Pub/Sub topic is set in the Device Access Console.
1. Run `supabase/010_thermostat.sql` before updating the bridge to 0.5.0. Until it's run, the bridge leaves the thermostat out.
2. Update the McDonald Home Bridge app in Home Assistant to 0.5.0.
3. The thermostat shows at the top of **At a glance** on Home. Use − and ＋ to change the set temperature, or tap the thermostat for the mode (Heat, Cool, Heat·Cool, Off) and Eco. Changing it requires *Can control*.
- **Too cold / too hot phone alerts:** run `supabase/011_thermostat_alerts.sql` and update the bridge to 0.5.1. Both alerts start at 60° and 78°. An admin changes them by tapping the thermostat and using **Phone alerts**. The bridge saves them in Home Assistant as the automation "Alert: … too cold / too hot", and it fires after 10 minutes past the limit. The phone the alerts go to is the bridge option `alert_notify`; several can be listed, separated by commas.
- **Emergency heat:** Google doesn't allow it from other apps, so the button opens the Google Home app.

## Routines (Tesla checklists)
When the Tesla is unplugged in the morning or plugged in at night (seen by the Tesla Wall Connector), your phone gets an alert. Tapping it opens a checklist with items you tick off and live checks of the house.
1. In Home Assistant, add **Tesla Wall Connector** under Devices & services and give it the Area **Garage**.
2. Run `supabase/012_routines.sql`. It creates two routines, "Heading out" (unplugged, 5–10 am) and "Home for the night" (plugged in, 3 pm–midnight).
3. Update the bridge to 0.6.0. It saves each routine into Home Assistant as an automation named "Routine: …".
4. To change the items, times, days and checks, go to More → Routines → Edit (admins only).

## History charts and activity log
Run `supabase/013_history_activity.sql`, then update the bridge to 0.7.0.
- **History:** every 10 minutes the bridge saves each temperature, humidity and weather reading, plus the thermostat's inside temperature, and keeps 90 days. Tap any reading to see a chart for 24 hours, 7 days, 30 days or 90 days. That includes rows on room pages, At a glance tiles, the Weather page, and the thermostat's *Temperature history* button. Touch the chart to read a value.
- **Activity log** (More → Activity log): lock and unlock, garage open and close, lights on and off, scenes, thermostat changes, Tesla plugged in or unplugged, and water, smoke and gas alarms. Each entry says who did it: the person who tapped it in the app, the schedule that ran, or "by hand" (keypad, wall switch, or the device's own app). Entries are kept 6 months.

## Generator (Generac Mobile Link)
Install **Generac** from Settings → Marketplace (`binarydev/ha-generac`), sign in with your Mobile Link account and give the generator an area. With bridge 0.8.0 the app shows a **Generator** card in At a glance with its status, battery voltage and any warnings, and tapping it gives more detail. The bridge also saves the automation "Alert: Generator" in Home Assistant, which sends phone alerts when it runs for 2+ minutes (power out), when it stops and goes back to Ready, on warnings or alarms, and when the battery stays under 12.2 V for 30 minutes. This is unofficial: Generac could change their system and break it until the add-on is updated.

## Chicken Heat
More → **Chicken Heat** (admins) sets when the heat lamp comes on and goes off: *Turn on below* / *Turn off above* (at least 3° apart), optional hours (the lamp is switched off outside them), or automatic control off (lamp by hand only). The bridge writes it into Home Assistant as the **Chicken Heat by coop temperature** automation, which runs on the Pi even without internet and re-checks every 15 minutes.
1. Run `supabase/016_heat_control.sql`.
2. Update the bridge to 1.0.5. The first time, it copies the temperatures already set in Home Assistant into the app.
From then on, change it in the app, not in Home Assistant.

## Watt Check (trial)
More → **Watt Check** measures one device from Sense's whole-house reading: pick what it is, let the app read the house, switch the device on, then off. The jump up and the drop back should match; if something else (freezer, boiler pump) changed during the test, it says so and asks you to try again. Results show watts and a monthly cost, and can be saved.
1. Run `supabase/015_watt_check.sql`.
2. Update the bridge to 1.0.4.

**To remove it:** run `supabase/015_watt_check_undo.sql` and revert the "Watt Check" commit (app 2.17.0 / bridge 1.0.4).

## Automations (app 2.19.0 / bridge 1.1.0)
More → **Automations**: *When → Only if → Do*. Start from an idea (Welcome home after dark, Everyone's gone, Bedtime door check, Garage left open, Water leak, Cold coop, Winter laying light, Doorbell flashes the shop, Shop lights off when empty, Charge the Tesla from solar, Running on generator, High wind, Trip on the calendar) or from scratch.
- **When** (any one starts it): a time, sunrise/sunset, someone or the car arriving or leaving (or the first one home / last one out), a reading going above or below, a device changing (garage, lock, lights, plugs, leak sensor, car plug), camera motion / no motion / doorbell, the generator starting or stopping, extra solar, a calendar event.
- **Only if** (all must be true): dark or daylight, between times or on certain days, a device's state, a reading, someone or nobody home.
- **Do** (in order): lights and plugs on/off, a scene, flash lights, the thermostat (temperature or Eco), lock a door, close the garage, *ask* to open or unlock, a phone alert (with an optional *Close garage* or *Lock doors* button, `[value]` and `[time]` in the text), a camera picture, wait, continue only if….
- **Safety:** an automation can lock and close by itself but never unlock or open. *Ask* sends a phone alert with a button; nothing happens unless someone taps it, and the button expires after the time you pick. Door and garage steps need *Can lock/unlock doors*.
- **Master switch** at the top of the list: off, *Pause 1 hour* or *Pause until 6 am* takes every automation out of Home Assistant within ~15 seconds. Scene schedules, Chicken Heat, routines and alerts aren't affected.
- Each automation page shows it in plain words, what it did (ran, asked, you said yes/no, expired, problems such as a device that's gone), **Run now** (skips "Only if"), Duplicate and Delete. The builder has **Save & test**.
- Admins can make automations; others need **Can make automations** (More → Family members).
- The bridge saves each one into Home Assistant as **Automation: …**, so it runs on the Pi even without internet. Change them in the app, not in Home Assistant.
- *Someone arrives* needs the Home Assistant Companion app on each phone (it creates a person). *Calendar* needs the Google Calendar integration in Home Assistant.

Setup:
1. Before updating, make a Home Assistant backup (Settings → System → Backups → Back up now).
2. Run `supabase/017_automations.sql` in Supabase.
3. Update the McDonald Home Bridge add-on to 1.1.0.

**To remove it:** in the app turn the master switch off and wait a minute (the bridge removes every "Automation: …" it made), run `supabase/017_automations_undo.sql`, and revert the "Automations" commit. If you run the undo file first, bridge 1.1.0 also removes its automations from Home Assistant once it sees the tables are gone.

### Say it on a speaker (app 2.20.0 / bridge 1.2.0)
A *Do* step that speaks a message on Google speakers and displays (pick one or more, optional volume; `[where]`, `[value]` and `[time]` work). It interrupts whatever the speaker is playing. Everything stays inside the house (Google Cast), no internet exposure.
1. Home Assistant → Settings → Devices & services: add **Google Cast** (usually under *Discovered*) and **Google Translate text-to-speech** if they aren't there. Give the speakers an Area.
2. Run `supabase/018_speak.sql` in Supabase.
3. Update the bridge to 1.2.0.

**[where] in messages (app 2.21.0 / bridge 1.2.1):** each device or reading trigger has a *Called in messages* name (suggested from its room). Put `[where]` in an alert or spoken message and it becomes the name of the trigger that started it, e.g. "Water detected in the [where]" → "Water detected in the kitchen sink". A *Run now* test says "test run" there.

## 360° house tour (app 2.23.0)
More → **🏠 360° house tour**: a walk-through of the house built from Insta360 X5 photos, with doorway arrows between rooms and note pins (shutoffs, exits, hazards, safety gear, pets). A pin with a close-up photo shows it on hover and opens it full size on tap. Lists at the top jump straight to each shutoff, exit, hazard and so on. Family members only; nothing is public.

**Where the walk-through starts:** the Front driveway unless changed — admins pick it under *Starts at* on the tour page, or tick *The walk-through starts here* on a photo in Home Tour.html.

**Making / changing the tour (on the PC):** open `F:\insta360 house photos 12-16-2026\Home Tour\Home Tour.html`, click *Edit tour* to add arrows, pins, close-up photos, rename or remove photos, then *Save tour file…* into the Home Tour folder (`home-tour-data.json`).

**Loading it into the app (admin):**
1. Once: run `supabase/019_house_tour.sql` in Supabase (makes the `house_tour` table and a private `tour` photo bucket).
2. In the app: More → 360° house tour → *Load the tour* (or *Load an updated tour from the PC*).
3. Pick `home-tour-data.json`, then select every photo in `F:\insta360 house photos 12-16-2026\Tour upload` (Ctrl+A) → *Upload and save the tour*. About 175 MB; a few minutes.
4. Changed only arrows or pins? Pick just the tour file and skip the photos.

**Photos:** `Tour upload` holds `pNN.jpg` (8192 × 4096, for computers) and `pNN-sm.jpg` (4096 × 2048, for phones) for each room still in the tour, with the tripod blended out. They are made from the full-size Insta360 exports in `Full res`. Re-shooting a room means new photos for that number — ask Claude to make them.

**To remove it:** run `supabase/019_house_tour_undo.sql`, delete the `tour` bucket in Supabase Storage, and revert the "House tour" commit.

## Emergency page for fire / EMS (app 2.24.0 / bridge 1.2.2)
A QR sign at the entry opens **/e** (`emergency.html`). Responders type the code you gave the fire district and see: who lives there, phone numbers, how to get in, the floor plan, lists of shutoffs / exits / hazards / safety gear / pets, and the 360° walk-through **without** photos marked *Family only*. Nothing else in the app is reachable from it. Every open sends a phone alert; three wrong codes in 10 minutes send one too; 8 wrong codes in an hour from one place lock that place out for an hour.

**Fire mode:** when a smoke, CO or gas alarm that the bridge reports (binary sensor with device class smoke / carbon_monoxide / gas, with an Area in Home Assistant) turns on, the page opens **without the code** for 6 hours (2–24, set in the app) and a "Fire mode is on" alert goes out. An admin can also open it by hand or lock it again early.

Setup:
1. Run `supabase/020_emergency.sql` in Supabase (needs `019_house_tour.sql` first).
2. Supabase → Edge Functions → Deploy a new function → Via Editor → name **emergency** → paste `supabase/functions/emergency/index.ts` → Deploy → turn **Verify JWT** off. No secrets needed.
3. Update the McDonald Home Bridge add-on to 1.2.2 (phone alerts).
4. App: More → 🚒 Emergency page → set the code (6+ letters/numbers), fill in people, phone numbers and *Getting in*, add the floor plan, tick **Page is on**, then **Print the QR sign**.
5. Give the code to the fire district. Test it once from your phone with mobile data.

**To remove it:** run `supabase/020_emergency_undo.sql`, delete the `emergency` Edge Function, and revert the "Emergency page" commit.

## Smoke / CO alerts (app 2.25.0 / bridge 1.2.3)
The 8 hardwired Kidde alarms (5 × 20SA10 smoke, 3 × 30CUA10-V smoke + CO) are interconnected; a Zooz **ZEN55 LR** on the red interconnect wire reports them to Home Assistant over Z-Wave as `binary_sensor.office_smoke_co_alarm_smoke_detected` and `…_carbon_monoxide_detected`. It can't tell which alarm went off.

When any smoke, CO or gas sensor turns on, Home Assistant's **Alert: Smoke / CO** automation (made by the bridge, runs on the Pi):
- sends a **critical alert to every phone with the Home Assistant app** (Android: alarm sound through Do Not Disturb; iPhone: critical alert) — the text says smoke or CO;
- **turns on all lights** — lights and plug switches, but not heaters, fans, the boiler, pumps or sprinklers (the bridge log lists exactly which);
- puts an **Unlock front door** button on the alert (automation *Unlock front door from smoke/CO alert*). Nothing unlocks by itself; the garage is left alone;
- sends "Alarm cleared" when all alarms are clear again (the lights stay on).

It also turns on the emergency page's fire mode and shows on the app's Home screen. There is no pause switch on purpose. Family members get it only if they have the Home Assistant app signed in on their phone.

**Test:** hold the test button on a combo alarm (all 8 sound). Expect the smoke alert, then the CO alert as the alarm tests CO.

Update: McDonald Home Bridge add-on → 1.2.3. No database change.

## Floor plans per floor (app 2.26.0)
The emergency page shows one plan per floor — **Main floor, Upper level, Basement**, in that order — each tap-to-zoom.
The pictures come from `Tallman Ln Floor Plansv3.dxf` (Dropbox › 0-22150 SE Tallman Ln › 0-Floor Plans), one PNG per floor (`Floor plan - Main floor.png` etc., same folder). Changed the drawing? Export a new DXF and ask Claude to redo the PNGs.

Setup:
1. Run `supabase/021_floor_plans.sql` in Supabase (keeps the old single plan as an "older plan" you can remove).
2. Supabase → Edge Functions → **emergency** → paste the new `supabase/functions/emergency/index.ts` → Deploy (Verify JWT stays off).
3. App: More → 🚒 Emergency page → Floor plans → **Add** under each floor → pick that floor's PNG.

**Undo:** run `supabase/021_floor_plans_undo.sql` and revert the "Floor plans per floor" commit.

## Unlock PIN (app 2.27.0, bridge 1.2.4)
**Unlock** (doors) and **Open** (garage) ask for the person's own 4-digit PIN. **Lock** and **Close** stay one tap.
- Each person with *Can lock/unlock doors and open the garage* sets a PIN under More → 🔑 My unlock PIN, or is asked to set one the first time they unlock. 1111, 1234-style runs are refused. Changing a PIN needs the old one.
- The PIN is checked in the database, stored only as a scrambled hash (nobody can read it, admins included). Since 022 the database refuses any unlock/open that didn't go through the PIN check.
- 5 wrong PINs in a row block that person's unlocking for 15 minutes, add *Blocked — 5 wrong PINs* to the Activity log, and send a phone alert (bridge 1.2.4).
- Admins: More → Family members → tap a person → **Reset PIN** clears a forgotten PIN or a block.
- Not covered: automation *Ask to unlock/open* phone buttons and the smoke/CO alert's *Unlock front door* button work as before (the emergency one on purpose).

Setup:
1. Run `supabase/022_unlock_pin.sql` in Supabase. (Until then the app unlocks with the old confirm.)
2. Update the McDonald Home Bridge add-on to 1.2.4 (for the lockout phone alert).
3. Each person: More → 🔑 My unlock PIN.

**Undo:** run `supabase/022_unlock_pin_undo.sql` and revert the "Unlock PIN" commit.
