// McDonald Home Bridge — runs as a Home Assistant add-on on the Raspberry Pi.
// Talks to Home Assistant locally and to Supabase over an outgoing connection only.
//  • Sends cameras, switches, lights, locks, covers and selected sensors that have an Area in HA
//  • Uploads camera snapshots (every N minutes, on motion, or when asked from the app)
//  • Carries out commands from the app (switch/light on/off/toggle, take snapshot)
import fs from 'node:fs';
import net from 'node:net';
import WebSocket from 'ws';
import { createClient } from '@supabase/supabase-js';
import { buildAutomation, autoId, usedEntities, troubleOf } from './automations.js';

const VERSION = '1.2.6';
const opts = JSON.parse(fs.readFileSync(process.env.OPTIONS_FILE || '/data/options.json', 'utf8'));
// The add-on's Home Assistant token: in the environment, or (under s6-overlay) in its container-environment file
const readFile = f => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return ''; } };
const TOKEN = process.env.SUPERVISOR_TOKEN || readFile('/run/s6/container_environment/SUPERVISOR_TOKEN')
  || readFile('/var/run/s6/container_environment/SUPERVISOR_TOKEN') || process.env.HASSIO_TOKEN || '';
const HA_WS = process.env.HA_WS_URL || 'ws://supervisor/core/websocket';
const HA_API = process.env.HA_API_URL || 'http://supervisor/core/api';

const COMMAND_MAX_AGE_MS = 2 * 60 * 1000;   // never run a stale "turn on" after an outage
const MOTION_SNAPSHOT_GAP_MS = 5 * 60 * 1000;
const SENSOR_CLASSES = new Set(['temperature', 'humidity', 'moisture', 'illuminance', 'pressure',
  'wind_speed', 'precipitation', 'precipitation_intensity', 'irradiance', 'atmospheric_pressure']);   // incl. weather station
const BINARY_CLASSES = new Set(['door', 'window', 'opening', 'garage_door', 'moisture', 'motion', 'smoke', 'carbon_monoxide', 'gas',
  'cold', 'heat', 'problem', 'safety', 'lock', 'occupancy', 'presence', 'vibration', 'tamper', 'plug', 'battery_charging']);
const KEEP_ATTRS = ['unit_of_measurement', 'device_class', 'friendly_name', 'brightness', 'battery_level', 'current_position',
  // thermostats
  'supported_color_modes', 'color_mode', 'hs_color', 'color_temp_kelvin', 'min_color_temp_kelvin', 'max_color_temp_kelvin', 'current_temperature', 'temperature', 'target_temp_low', 'target_temp_high', 'hvac_action', 'hvac_modes', 'preset_mode', 'preset_modes',
  'current_humidity', 'min_temp', 'max_temp', 'target_temp_step', 'fan_mode'];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(0, 19).replace('T', ' '), ...a);
process.on('unhandledRejection', e => log('Unexpected error:', e?.message || e));
process.on('SIGTERM', () => { log('Stopping'); process.exit(0); });

if (!opts.bridge_password) { log('Set bridge_password on the Configuration tab, then restart the add-on.'); await sleep(3600e3); process.exit(1); }

// ---------------------------------------------------------------- Supabase
const sb = createClient(opts.supabase_url, opts.supabase_key, {
  auth: { persistSession: false, autoRefreshToken: true },
  realtime: { transport: WebSocket },
});
let signingIn = null;
function signIn() {
  if (signingIn) return signingIn;
  signingIn = (async () => {
    for (;;) {
      const { error } = await sb.auth.signInWithPassword({ email: opts.bridge_email, password: opts.bridge_password });
      if (!error) { log('Signed in to the app database as', opts.bridge_email); return; }
      log('App sign-in failed:', error.message, '— trying again in 60 s');
      await sleep(60e3);
    }
  })().finally(() => { signingIn = null; });
  return signingIn;
}
sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') signIn(); });
function ok(res, what) {
  if (res.error) {
    log(what + ':', res.error.message);
    if (/jwt|token|401/i.test(res.error.message)) signIn();
    return false;
  }
  return true;
}

// ---------------------------------------------------------------- Home Assistant
let ws = null, haReady = false, haVersion = '', msgId = 0, haTZ;
const pending = new Map();

function haConnect() {
  return new Promise((resolve, reject) => {
    ws = new WebSocket(HA_WS);
    ws.on('message', raw => {
      let m; try { m = JSON.parse(raw); } catch { return; }
      if (m.type === 'auth_required') ws.send(JSON.stringify({ type: 'auth', access_token: TOKEN }));
      else if (m.type === 'auth_ok') { haReady = true; resolve(m.ha_version); }
      else if (m.type === 'auth_invalid') reject(new Error('Home Assistant refused the add-on token'));
      else if (m.type === 'result') {
        const p = pending.get(m.id); if (!p) return; pending.delete(m.id);
        m.success ? p.res(m.result) : p.rej(new Error(m.error?.message || 'Home Assistant error'));
      } else if (m.type === 'event') onHaEvent(m.event);
    });
    ws.on('error', e => log('Home Assistant connection error:', e.message));
    ws.on('close', () => {
      haReady = false;
      for (const p of pending.values()) p.rej(new Error('Home Assistant connection closed'));
      pending.clear();
      reject(new Error('closed'));
      log('Home Assistant connection closed — reconnecting in 10 s');
      setTimeout(startHa, 10e3);
    });
  });
}
function haCall(msg) {
  return new Promise((res, rej) => {
    if (!haReady) return rej(new Error('Not connected to Home Assistant'));
    const id = ++msgId; pending.set(id, { res, rej });
    ws.send(JSON.stringify({ ...msg, id }));
    setTimeout(() => { if (pending.delete(id)) rej(new Error('Home Assistant did not answer')); }, 30e3);
  });
}
async function startHa() {
  try {
    haVersion = await haConnect();
    log('Connected to Home Assistant', haVersion);
    haCall({ type: 'get_config' }).then(c => { if (c?.time_zone) haTZ = c.time_zone; }).catch(() => {});
    await haCall({ type: 'subscribe_events', event_type: 'state_changed' });
    for (const t of ['area_registry_updated', 'device_registry_updated', 'entity_registry_updated', 'automation_triggered', 'script_started', 'mcdonald_home_automation', 'mcdonald_home_snapshot'])
      await haCall({ type: 'subscribe_events', event_type: t });
    await buildCatalog();
  } catch (e) {
    if (e.message !== 'closed') { log('Home Assistant setup failed:', e.message); scheduleCatalog(60e3); }
  }
}

// ---------------------------------------------------------------- Catalog
let catalog = new Map();        // entity_id → row (metadata + state) as stored in ha_devices
let deviceOf = new Map();       // entity_id → HA device id
let camerasOf = new Map();      // HA device id → [camera entity ids]
let motionOf = new Map();       // motion event / binary_sensor entity → HA device id
let settings = new Map();       // entity_id → { enabled, snapshot_minutes } (set in the app)
let camEvents = new Map();      // camera entity → [{ entity_id, domain, dc }] motion/doorbell sources (for automations)
let autoInfo = { phones: [], presence: [], calendars: [] };   // reported to the app for the automation builder
let catalogTimer = null;

function scheduleCatalog(ms = 15e3) {
  clearTimeout(catalogTimer);
  catalogTimer = setTimeout(() => buildCatalog().catch(e => { log('Device list update failed:', e.message); scheduleCatalog(60e3); }), ms);
}
const pickAttrs = s => Object.fromEntries(KEEP_ATTRS.filter(k => s.attributes[k] !== undefined).map(k => [k, s.attributes[k]]));

let hasPlatform = null, hasClimate = null;
async function buildCatalog() {
  if (hasPlatform === null) hasPlatform = !(await sb.from('ha_devices').select('platform').limit(1)).error;
  const used = await automationDevices();
  const [areas, devices, entities, states] = await Promise.all([
    haCall({ type: 'config/area_registry/list' }),
    haCall({ type: 'config/device_registry/list' }),
    haCall({ type: 'config/entity_registry/list' }),
    haCall({ type: 'get_states' }),
  ]);
  const areaName = new Map(areas.map(a => [a.area_id, a.name]));
  const devById = new Map(devices.map(d => [d.id, d]));
  const stateOf = new Map(states.map(s => [s.entity_id, s]));

  const batteryDevs = new Set(), cameraDevs = new Set();
  for (const e of entities) {
    const s = stateOf.get(e.entity_id); if (!e.device_id || !s) continue;
    // a real battery camera reports a numeric battery level and isn't a plug-in model
    const model = devById.get(e.device_id)?.model || '';
    if (e.entity_id.startsWith('sensor.') && s.attributes.device_class === 'battery' && !isNaN(parseFloat(s.state))
        && !/floodlight|indoor|pan-tilt|wired|elite|\bpro\b/i.test(model)) batteryDevs.add(e.device_id);
    if (e.entity_id.startsWith('camera.') && !e.disabled_by) cameraDevs.add(e.device_id);
  }

  seProblems.clear(); camBatteries.clear(); const tapoCams = new Set();
  const rows = new Map(), dOf = new Map(), cOf = new Map(), mOf = new Map(), defaults = new Map(), evOf = new Map();
  for (const e of entities) {
    if (e.disabled_by || e.hidden_by) continue;
    const dev = devById.get(e.device_id);
    const areaId = e.area_id || dev?.area_id;
    const domain0 = e.entity_id.split('.')[0];
    // cameras and sensors only when they have an Area (keeps the Salem Center cameras out);
    // lights, switches, locks and garage doors always, so every lamp can go in a scene
    if (!areaId && !['switch', 'light', 'lock', 'cover', 'input_boolean', 'fan', 'climate'].includes(domain0) && !['sense', 'solaredge', 'solaredge_modbus'].includes(e.platform)) continue;
    const s = stateOf.get(e.entity_id); if (!s) continue;
    const domain = e.entity_id.split('.')[0];
    const dc = s.attributes.device_class || '';

    // motion triggers (Ring motion/ding events, camera motion sensors) — used for snapshots
    if (e.device_id && cameraDevs.has(e.device_id) &&
        ((domain === 'event' && ['motion', 'doorbell'].includes(dc)) || (domain === 'binary_sensor' && dc === 'motion')
         // Ring "Last activity" is polled, so it still works when Ring's instant push is broken
         || (domain === 'sensor' && dc === 'timestamp' && /_last_activity$/.test(e.entity_id))))
      { mOf.set(e.entity_id, e.device_id); evOf.set(e.device_id, [...(evOf.get(e.device_id) || []), { entity_id: e.entity_id, domain, dc: domain === 'sensor' ? 'activity' : dc }]); }

    if (domain === 'sensor' && dc === 'battery' && cameraDevs.has(e.device_id) && batteryDevs.has(e.device_id) && !isNaN(parseFloat(s.state)))
      camBatteries.set(e.entity_id, dev ? (dev.name_by_user || dev.name || '') : e.entity_id);
    if (e.platform === 'solaredge_modbus' && domain === 'binary_sensor' && dc === 'problem') seProblems.set(e.entity_id, dev ? (dev.name_by_user || dev.name || '') : '');
    if (e.entity_category && e.platform !== 'tesla_wall_connector') continue;   // skip settings / diagnostics (the Wall Connector's plug sensor is one)
    let kind = null;
    if (['camera', 'switch', 'light', 'lock', 'cover', 'climate'].includes(domain)) kind = domain;
    else if (e.platform === 'ambient_station' && (domain === 'sensor' || domain === 'binary_sensor')) kind = domain;   // every weather reading
    else if (domain === 'input_boolean' || domain === 'fan') kind = 'switch';   // on/off helpers ("Boiler alerts") and fans (Dreo)
    else if (domain === 'sensor' && SENSOR_CLASSES.has(dc)) kind = 'sensor';
    else if (domain === 'sensor' && e.platform === 'tesla_wall_connector' && ['energy', 'power'].includes(dc)) kind = 'sensor';   // overnight charge
    else if (domain === 'sensor' && ['teslemetry', 'tessie', 'tesla_fleet'].includes(e.platform)
             && ['battery', 'distance', 'power', 'energy', 'speed', 'enum', 'duration', 'voltage', 'current'].includes(dc)) kind = 'sensor';   // the car: battery %, range, charging
    else if (domain === 'binary_sensor' && BINARY_CLASSES.has(dc)) kind = 'binary_sensor';
    // the generator (Generac Mobile Link): status, battery, run hours, warnings — not its address / serial / model
    else if (e.platform === 'generac' && domain === 'binary_sensor') kind = 'binary_sensor';
    // SolarEdge: solar power now, today's and lifetime production (per-panel readings stay in Home Assistant)
    else if (e.platform === 'solaredge' && domain === 'sensor' && (dc === 'power' || (dc === 'energy' && /today|day|lifetime|year|month/i.test(e.entity_id)))) kind = 'sensor';
    // SolarEdge Modbus (local, read straight from each inverter): AC power and lifetime energy for each inverter and any meter
    else if (e.platform === 'solaredge_modbus' && domain === 'sensor' && ['power', 'energy'].includes(dc)
             && !/dc_|_dc$|apparent|reactive|limit|reserve|max/i.test(e.entity_id)) kind = 'sensor';
    // Sense energy monitor: power right now for the house and each detected device, plus today's kWh (not week/month/year/bill)
    else if (e.platform === 'sense' && domain === 'sensor' && (dc === 'power' || (dc === 'energy' && /daily|today/i.test(e.entity_id)) || /usage|production/i.test(e.entity_id) && !/weekly|monthly|yearly|bill/i.test(e.entity_id))) kind = 'sensor';
    else if (e.platform === 'generac' && domain === 'sensor' && !/address|activation|serial|model|dealer|panel|device_type|_id$|lat|lon/i.test(e.entity_id)) kind = 'sensor';
    if (!kind) continue;

    rows.set(e.entity_id, {
      entity_id: e.entity_id, kind,
      name: s.attributes.friendly_name || e.entity_id,
      device_name: dev ? (dev.name_by_user || dev.name || '') : '',
      ha_area: areaId ? areaName.get(areaId) || '' : '',
      device_class: dc, unit: s.attributes.unit_of_measurement || '',
      on_battery: batteryDevs.has(e.device_id),
      ...(hasPlatform ? { platform: e.platform || '' } : {}),
      state: s.state, attributes: pickAttrs(s), last_changed: s.last_changed,
    });
    defaults.set(e.entity_id, {
      // switches on camera devices (motion detection, privacy…) start hidden; so do things that are offline —
      // unless an automation uses them (a leak sensor that is offline for a moment must not come back hidden)
      enabled: (s.state !== 'unavailable' || !!used?.has(e.entity_id)) && !(kind === 'switch' && cameraDevs.has(e.device_id)),
      snapshot_minutes: kind === 'camera' && !batteryDevs.has(e.device_id) ? 15 : 0,
    });
    if (e.device_id) {
      dOf.set(e.entity_id, e.device_id);
      if (kind === 'camera') cOf.set(e.device_id, [...(cOf.get(e.device_id) || []), e.entity_id]);
    }
    if (kind === 'camera' && e.platform === 'tapo_control') tapoCams.add(e.entity_id);
  }
  // Tapo cameras come with several streams (HD, SD, …) — show just one per camera, the HD one
  for (const [devId, cams] of cOf) {
    const tapo = cams.filter(id => tapoCams.has(id));
    if (tapo.length < 2) continue;
    const keep = tapo.find(id => /(^|_)hd(_|$)|hd.?stream/i.test(id + ' ' + (rows.get(id)?.name || '')) && !/(^|_)sd(_|$)/i.test(id))
      || tapo.find(id => !/(^|_)sd(_|$)|generic|mjpeg/i.test(id)) || tapo[0];
    for (const id of tapo) if (id !== keep) rows.delete(id);
    cOf.set(devId, cams.filter(id => id === keep || !tapo.includes(id)));
  }

  // sync with the app database (keeping snapshot/motion info we already have)
  const ex = await sb.from('ha_devices').select('entity_id, snapshot_path, snapshot_at, last_motion');
  if (!ok(ex, 'Reading device list')) throw new Error('database not reachable');
  // thermostats need supabase/010_thermostat.sql; until it's run, leave them out instead of failing the whole list
  if (hasClimate === null) hasClimate = !/ha_devices_kind_check/.test((await sb.from('ha_devices').insert({ entity_id: 'climate.__probe', kind: 'climate', enabled: false })).error?.message || '');
  if (hasClimate) await sb.from('ha_devices').delete().eq('entity_id', 'climate.__probe');
  else for (const [id, r] of rows) if (r.kind === 'climate') { rows.delete(id); log(`Thermostat ${r.name} skipped — run supabase/010_thermostat.sql in Supabase`); }
  const inDb = new Map(ex.data.map(r => [r.entity_id, r]));
  const existing = new Set(inDb.keys());
  for (const [id, r] of rows) {
    const old = catalog.get(id), db = inDb.get(id);
    for (const k of ['snapshot_path', 'snapshot_at', 'last_motion']) r[k] = old?.[k] ?? db?.[k] ?? null;
  }
  const fresh = [...rows.values()].filter(r => !existing.has(r.entity_id)).map(r => ({ ...r, ...defaults.get(r.entity_id) }));
  const known = [...rows.values()].filter(r => existing.has(r.entity_id));
  const missing = [...existing].filter(id => !rows.has(id) && !MONNIT_ID.test(id));   // Monnit sensors are managed below
  // Something an automation uses stays in the list as "unavailable", so its name, room and Show in the app survive
  // (for example while Zigbee is turned off). If the automations couldn't be read, nothing is removed this time.
  const kept = missing.filter(id => !used || used.has(id)), gone = missing.filter(id => used && !used.has(id));
  for (let i = 0; i < fresh.length; i += 200) ok(await sb.from('ha_devices').insert(fresh.slice(i, i + 200)), 'Adding devices');
  for (let i = 0; i < known.length; i += 200) ok(await sb.from('ha_devices').upsert(known.slice(i, i + 200), { onConflict: 'entity_id' }), 'Updating devices');
  for (let i = 0; i < gone.length; i += 100) ok(await sb.from('ha_devices').delete().in('entity_id', gone.slice(i, i + 100)), 'Removing devices');
  if (kept.length) ok(await sb.from('ha_devices').update({ state: 'unavailable' }).in('entity_id', kept), 'Marking missing devices');

  catalog = rows; deviceOf = dOf; camerasOf = cOf; motionOf = mOf;
  camEvents = new Map([...rows.values()].filter(r => r.kind === 'camera').map(r => [r.entity_id, evOf.get(dOf.get(r.entity_id)) || []]));
  // for the automation builder: people and the car (arrive / leave), calendars, and the phones that can get alerts
  const regOf = new Map(entities.map(e => [e.entity_id, e]));
  const nm = s => s.attributes.friendly_name || s.entity_id;
  let phones = [];
  try { phones = Object.keys((await haCall({ type: 'get_services' })).notify || {}).filter(k => k.startsWith('mobile_app_')); } catch {}
  autoInfo = {
    phones: phones.map(p => { const d = devices.find(x => (x.identifiers || []).some(i => i[0] === 'mobile_app') && `mobile_app_${slug(x.name || '')}` === p);
      return { service: p, name: d ? (d.name_by_user || d.name) : p.replace(/^mobile_app_/, '').replace(/_/g, ' ') }; }),
    presence: [
      ...states.filter(s => s.entity_id.startsWith('person.')).map(s => ({ entity_id: s.entity_id, name: nm(s), kind: 'person', state: s.state })),
      ...states.filter(s => s.entity_id.startsWith('device_tracker.') && ['teslemetry', 'tessie', 'tesla_fleet'].includes(regOf.get(s.entity_id)?.platform) && !regOf.get(s.entity_id)?.disabled_by)
        .map(s => ({ entity_id: s.entity_id, name: nm(s), kind: 'car', state: s.state })),
    ],
    calendars: states.filter(s => s.entity_id.startsWith('calendar.')).map(s => ({ entity_id: s.entity_id, name: nm(s) })),
    cameras: [...camEvents].map(([cam, ev]) => ({ entity_id: cam, motion: ev.some(e => e.dc !== 'doorbell'), doorbell: ev.some(e => e.dc === 'doorbell') })),
    // Google speakers and displays (Google Cast) and Home Assistant's text-to-speech, for "Say it on a speaker"
    speakers: states.filter(s => s.entity_id.startsWith('media_player.') && regOf.get(s.entity_id)?.platform === 'cast' && !regOf.get(s.entity_id)?.disabled_by)
      .map(s => ({ entity_id: s.entity_id, name: nm(s), group: /group/i.test(s.attributes.model_name || '') || (s.attributes.friendly_name || '').match(/group|all speakers/i) != null })),
    tts: states.filter(s => s.entity_id.startsWith('tts.')).map(s => s.entity_id),
    defaultPhones: notifyTargets(),
  };
  await loadSettings();
  // plug-in cameras that were set to "motion only" before 0.2.3 and never had a picture → every 15 min
  const fix = [...rows.values()].filter(r => r.kind === 'camera' && !r.on_battery && !r.snapshot_at && settings.get(r.entity_id)?.snapshot_minutes === 0).map(r => r.entity_id);
  if (fix.length && ok(await sb.from('ha_devices').update({ snapshot_minutes: 15 }).in('entity_id', fix), 'Setting camera schedule')) {
    log(`Plug-in cameras set to a picture every 15 minutes: ${fix.length}`); await loadSettings();
  }
  const n = k => [...rows.values()].filter(r => r.kind === k).length;
  log(`Device list: ${rows.size} items (${n('camera')} cameras, ${n('switch') + n('light')} switches/lights, ` +
      `${n('sensor') + n('binary_sensor')} sensors${n('climate') ? `, ${n('climate')} thermostat` : ''}). Added ${fresh.length}, removed ${gone.length}${kept.length ? `, missing ${kept.length} (kept)` : ''}.`);
}

let hasAlerts = true;
async function loadSettings() {
  let r = hasAlerts ? await sb.from('ha_devices').select('entity_id, enabled, snapshot_minutes, alert_low, alert_high') : null;
  if (!r || r.error) { if (r?.error && /alert_/.test(r.error.message)) hasAlerts = false; r = await sb.from('ha_devices').select('entity_id, enabled, snapshot_minutes'); }
  if (ok(r, 'Reading device settings')) settings = new Map(r.data.map(d => [d.entity_id, d]));
  if (haReady) await syncTempAlerts().catch(e => log("Couldn't save thermostat alerts into Home Assistant:", e.message));
  if (haReady) await syncGeneratorAlerts().catch(e => log("Couldn't save generator alerts into Home Assistant:", e.message));
  if (haReady) await syncSolarAlerts().catch(e => log("Couldn't save solar alerts into Home Assistant:", e.message));
  if (haReady) await syncBatteryAlerts().catch(e => log("Couldn't save camera battery alerts into Home Assistant:", e.message));
  if (haReady) await syncSmokeAlerts().catch(e => log("Couldn't save smoke/CO alerts into Home Assistant:", e.message));
}

// ---------------------------------------------------------------- Thermostat alerts
// Too cold / too hot → phone alert. Saved into Home Assistant as one automation per thermostat.
const ALERT_FILE = process.env.ALERT_FILE || '/data/temp_alerts.json';
const notifyTargets = () => String(opts.alert_notify || 'mobile_app_km_s24_ultra').split(',').map(x => x.trim().replace(/^notify\./, '')).filter(Boolean);
let alertsHash = '';
async function syncTempAlerts() {
  const want = [...catalog.values()].filter(r => r.kind === 'climate' && settings.get(r.entity_id)?.enabled && !['teslemetry', 'tessie', 'tesla_fleet'].includes(r.platform))
    .map(r => ({ r, lo: settings.get(r.entity_id)?.alert_low, hi: settings.get(r.entity_id)?.alert_high }))
    .filter(x => x.lo != null || x.hi != null);
  const hash = JSON.stringify([want.map(x => [x.r.entity_id, x.r.name, x.lo, x.hi]), notifyTargets()]);
  if (hash === alertsHash) return;
  let prev = [];
  try { prev = JSON.parse(fs.readFileSync(ALERT_FILE, 'utf8')); } catch {}
  const made = [];
  for (const { r, lo, hi } of want) {
    const aid = `mh_temp_alert_${r.entity_id.split('.')[1]}`, name = r.name.replace(/ thermostat$/i, '') || 'House';
    const triggers = [], choose = [];
    const send = (title, message) => notifyTargets().map(t => ({ action: `notify.${t}`, data: { title, message,
      data: { tag: aid, priority: 'high', ttl: 0, channel: 'Home alerts' } } }));
    const now = `{{ state_attr('${r.entity_id}', 'current_temperature') | round(0) }}°`;
    if (lo != null) {
      triggers.push({ trigger: 'numeric_state', entity_id: r.entity_id, attribute: 'current_temperature', below: Number(lo), for: '00:10:00', id: 'cold' });
      choose.push({ conditions: [{ condition: 'trigger', id: 'cold' }], sequence: send('🥶 House is too cold', `${name} reads ${now} — below your ${lo}° alert. Check the heat.`) });
    }
    if (hi != null) {
      triggers.push({ trigger: 'numeric_state', entity_id: r.entity_id, attribute: 'current_temperature', above: Number(hi), for: '00:10:00', id: 'hot' });
      choose.push({ conditions: [{ condition: 'trigger', id: 'hot' }], sequence: send('🥵 House is too hot', `${name} reads ${now} — above your ${hi}° alert.`) });
    }
    await haConfig('POST', 'automation', aid, { id: aid, alias: `Alert: ${r.name} too cold / too hot`, mode: 'single',
      description: 'Made by the McDonald Home app — change the temperatures in the app (tap the thermostat > Alerts), not here.',
      triggers, conditions: [], actions: [{ choose }] });
    made.push(aid);
  }
  for (const id of prev.filter(x => !made.includes(x))) await haConfig('DELETE', 'automation', id);
  fs.writeFileSync(ALERT_FILE, JSON.stringify(made));
  alertsHash = hash;
  if (want.length) log(`Thermostat alerts saved: ${want.map(x => `${x.r.name} below ${x.lo ?? '–'}° / above ${x.hi ?? '–'}°`).join(', ')} → ${notifyTargets().join(', ')}`);
}

// ---------------------------------------------------------------- State changes → app
const dirty = new Set();
function onHaEvent(ev) {
  if (ev.event_type === 'automation_triggered' || ev.event_type === 'script_started') { rememberRun(ev); return; }
  if (ev.event_type === 'mcdonald_home_automation') { noteAutomationRun(ev.data); return; }
  if (ev.event_type === 'mcdonald_home_snapshot') {
    const cam = ev.data?.entity_id;
    if (catalog.get(cam)?.kind === 'camera') takeSnapshot(cam, 'automation').catch(e => log('Automation snapshot', cam, 'failed:', e.message));
    return;
  }
  if (ev.event_type !== 'state_changed') { if (ev.event_type?.endsWith('_registry_updated')) scheduleCatalog(); return; }
  const { entity_id, new_state, old_state } = ev.data;
  if (!new_state) return;
  try { noteActivity(entity_id, old_state, new_state); } catch (e) { log('Activity:', e.message); }

  if (motionOf.has(entity_id)) {
    const isEvent = entity_id.startsWith('event.') || entity_id.startsWith('sensor.');
    const fired = isEvent
      ? old_state && !['unavailable', 'unknown'].includes(old_state.state) && new_state.state !== old_state.state && new_state.state !== 'unavailable'
      : new_state.state === 'on' && old_state?.state === 'off';
    if (fired) onMotion(motionOf.get(entity_id));
  }

  const row = catalog.get(entity_id);
  if (!row) return;
  row.state = new_state.state;
  row.attributes = pickAttrs(new_state);
  row.last_changed = new_state.last_changed;
  if (watt && entity_id === watt.entity) wattSample(new_state);
  if (row.platform === 'sense' || row.platform === 'solaredge_modbus') { senseDirty.add(entity_id); return; }   // Sense changes every few seconds — send every 30 s
  dirty.add(entity_id);
}
const senseDirty = new Set();
setInterval(() => { for (const id of senseDirty) dirty.add(id); senseDirty.clear(); }, 30e3);

async function flush() {
  if (!dirty.size) return;
  const rows = [...dirty].map(id => catalog.get(id)).filter(Boolean);
  dirty.clear();
  for (let i = 0; i < rows.length; i += 200)
    if (!ok(await sb.from('ha_devices').upsert(rows.slice(i, i + 200), { onConflict: 'entity_id' }), 'Sending states'))
      rows.slice(i).forEach(r => dirty.add(r.entity_id));
}

// ---------------------------------------------------------------- Cameras
const lastMotionSnap = new Map(), busy = new Set();
function onMotion(deviceId) {
  const now = new Date().toISOString();
  for (const cam of camerasOf.get(deviceId) || []) {
    const row = catalog.get(cam); if (!row) continue;
    row.last_motion = now; dirty.add(cam);
    if (!opts.motion_snapshots || !settings.get(cam)?.enabled) continue;
    if (Date.now() - (lastMotionSnap.get(cam) || 0) < MOTION_SNAPSHOT_GAP_MS) continue;
    lastMotionSnap.set(cam, Date.now());
    setTimeout(() => takeSnapshot(cam, 'motion').catch(e => log('Motion snapshot', cam, 'failed:', e.message)), 2000);
  }
}

async function takeSnapshot(entityId, reason) {
  if (busy.has(entityId)) return;
  busy.add(entityId);
  try {
    const r = await fetch(`${HA_API}/camera_proxy/${entityId}`, {
      headers: { Authorization: `Bearer ${TOKEN}` }, signal: AbortSignal.timeout(45e3) });
    if (!r.ok) throw new Error(`camera answered ${r.status}`);
    const img = Buffer.from(await r.arrayBuffer());
    const contentType = r.headers.get('content-type') || 'image/jpeg';
    const latest = `${entityId}/latest.jpg`;
    const up = await sb.storage.from('cams').upload(latest, img, { contentType, upsert: true, cacheControl: '60' });
    if (!ok(up, 'Uploading snapshot')) throw new Error('upload failed');
    if (reason !== 'interval') {
      const path = `${entityId}/${Date.now()}.jpg`;
      if (ok(await sb.storage.from('cams').upload(path, img, { contentType }), 'Saving snapshot'))
        ok(await sb.from('ha_snapshots').insert({ entity_id: entityId, path, reason }), 'Recording snapshot');
    }
    const row = catalog.get(entityId);
    if (row) { row.snapshot_path = latest; row.snapshot_at = new Date().toISOString(); dirty.add(entityId); }
  } finally { busy.delete(entityId); }
}

// ---- Near-live view (cameras without Ring's own live video): while someone is watching, send a fresh
// picture about once a second to cams/<camera>/live.jpg. The app asks again every minute; it stops 90 s after the last ask.
const liveUntil = new Map();
let liveRunning = false;
function startLiveFrames(entityId) {
  if (!liveUntil.has(entityId)) log(`Live view started: ${catalog.get(entityId)?.name || entityId}`);
  liveUntil.set(entityId, Date.now() + 90e3);
  if (!liveRunning) liveLoop().catch(e => { liveRunning = false; log('Live view stopped:', e.message); });
}
async function liveLoop() {
  liveRunning = true;
  const fails = new Map();
  while (liveUntil.size) {
    const t0 = Date.now();
    for (const [id, until] of [...liveUntil]) {
      if (until < Date.now()) { liveUntil.delete(id); fails.delete(id); continue; }
      try {
        const r = await fetch(`${HA_API}/camera_proxy/${id}`, { headers: { Authorization: `Bearer ${TOKEN}` }, signal: AbortSignal.timeout(10e3) });
        if (!r.ok) throw new Error(`camera answered ${r.status}`);
        const img = Buffer.from(await r.arrayBuffer());
        const up = await sb.storage.from('cams').upload(`${id}/live.jpg`, img, { contentType: r.headers.get('content-type') || 'image/jpeg', upsert: true, cacheControl: '0' });
        if (up.error) throw new Error(up.error.message);
        fails.delete(id);
      } catch (e) {
        const n = (fails.get(id) || 0) + 1; fails.set(id, n);
        if (n === 5) log(`Live view for ${id} isn't getting pictures:`, e.message);
        if (n >= 30) liveUntil.delete(id);
      }
    }
    await new Promise(res => setTimeout(res, Math.max(250, 1000 - (Date.now() - t0))));
  }
  liveRunning = false;
}

const firstTried = new Set();
async function snapshotRound() {
  if (!haReady) return;
  for (const row of catalog.values()) {
    if (row.kind !== 'camera') continue;
    const s = settings.get(row.entity_id);
    if (!s?.enabled) continue;
    if (!s.snapshot_minutes) {                 // motion-only cameras still get one starting picture
      if (row.snapshot_at || firstTried.has(row.entity_id)) continue;
      firstTried.add(row.entity_id);
      try { await takeSnapshot(row.entity_id, 'interval'); } catch (e) { log('Snapshot', row.entity_id, 'failed:', e.message); }
      continue;
    }
    const age = row.snapshot_at ? Date.now() - Date.parse(row.snapshot_at) : Infinity;
    if (age < s.snapshot_minutes * 60e3) continue;
    try { await takeSnapshot(row.entity_id, 'interval'); }
    catch (e) { log('Snapshot', row.entity_id, 'failed:', e.message); row.snapshot_at = new Date().toISOString(); }
  }
}

// ---------------------------------------------------------------- Watt Check
// While someone runs Watt Check in the app, every new Sense whole-house reading is listed in
// ha_bridge_status.watt (instead of every 30 s), and Sense is asked for a fresh reading every 2 s.
// A check lasts at most 5 minutes; the app asks again for each step.
let watt = null, wattTimer = null, wattSent = 0;
function startWatt(entity) {
  if (!watt || watt.entity !== entity) {
    watt = { entity, started: new Date().toISOString(), samples: [] }; log('Watt Check started');
    const cur = catalog.get(entity); if (cur) wattSample({ state: cur.state, last_updated: new Date().toISOString(), attributes: cur.attributes });
  }
  watt.until = Date.now() + 5 * 60e3; watt.changed = true;
  if (!wattTimer) wattTimer = setInterval(wattTick, 1000);
}
function wattSample(st) {
  let w = parseFloat(st.state); if (isNaN(w)) return;
  if (/kw/i.test(st.attributes?.unit_of_measurement || '')) w *= 1000;
  watt.samples.push([Date.parse(st.last_updated || st.last_changed) || Date.now(), Math.round(w * 10) / 10]);
  if (watt.samples.length > 400) watt.samples.splice(0, watt.samples.length - 400);
  watt.changed = true;
}
let wattAsk = 0;
async function wattTick() {
  if (!watt) return;
  if (Date.now() > watt.until) return stopWatt('timed out');
  if (haReady && Date.now() - wattAsk >= 2000) { wattAsk = Date.now();
    haCall({ type: 'call_service', domain: 'homeassistant', service: 'update_entity', target: { entity_id: watt.entity } }).catch(() => {}); }
  if (watt.changed && Date.now() - wattSent >= 900) { watt.changed = false; wattSent = Date.now(); await sendWatt(); }
}
async function sendWatt(done) {
  const w = watt ? { entity: watt.entity, started: watt.started, until: new Date(watt.until).toISOString(), now: Date.now(), samples: watt.samples, ...(done ? { done } : {}) } : null;
  const r = await sb.from('ha_bridge_status').update({ watt: w }).eq('id', 1);
  if (r.error && !/watt/.test(r.error.message)) log('Watt Check:', r.error.message);
}
async function stopWatt(why) {
  if (!watt) return;
  clearInterval(wattTimer); wattTimer = null;
  await sendWatt(why); watt = null; log(`Watt Check ${why}`);
}

// ---------------------------------------------------------------- Commands from the app
let polling = false;
async function pollCommands() {
  if (!haReady || polling) return;
  polling = true;
  try {
    const r = await sb.from('ha_commands').select('*').eq('status', 'pending').order('id').limit(20);
    if (!ok(r, 'Reading commands')) return;
    for (const c of r.data) {
      let status = 'done', result = '';
      try {
        const row = catalog.get(c.entity_id), s = settings.get(c.entity_id);
        const maxAge = ['unlock', 'open'].includes(c.action) ? 30e3 : COMMAND_MAX_AGE_MS;   // a late unlock/open is never carried out
        if (Date.now() - Date.parse(c.requested_at) > maxAge) throw new Error('Expired — the house was offline');
        if (c.action.startsWith('scene_')) {
          await runSceneCommand(c);
        } else if (c.action === 'bulk_off' && (c.payload?.timer || c.payload?.cancel_timer)) {
          result = setOffTimer(c);
        } else if (c.action.startsWith('bulk_')) {
          const ids = (c.payload?.entity_ids || []).filter(id => ['switch', 'light'].includes(catalog.get(id)?.kind) && settings.get(id)?.enabled);
          if (!ids.length) throw new Error('Nothing to switch');
          await haCall({ type: 'call_service', domain: 'homeassistant', service: c.action === 'bulk_on' ? 'turn_on' : 'turn_off', target: { entity_id: ids } });
        } else if (!row || !s?.enabled) { throw new Error('Device not available');
        } else if (c.action === 'snapshot') {
          if (row.kind !== 'camera') throw new Error('Not a camera');
          if (c.payload?.live === 'stop') liveUntil.delete(c.entity_id);
          else if (c.payload?.live) startLiveFrames(c.entity_id);
          else await takeSnapshot(c.entity_id, 'request');
        } else if (c.action === 'watt_check') {
          if (row.platform !== 'sense' || row.kind !== 'sensor') throw new Error('Not the Sense power reading');
          if (c.payload?.mode === 'stop') stopWatt('stopped'); else startWatt(c.entity_id);
        } else if (c.action === 'open' || c.action === 'close') {
          if (row.kind !== 'cover') throw new Error('Not a garage door');
          await haCall({ type: 'call_service', domain: 'cover', service: c.action === 'open' ? 'open_cover' : 'close_cover', target: { entity_id: c.entity_id } });
        } else if (c.action === 'climate_set') {
          if (row.kind !== 'climate') throw new Error('Not a thermostat');
          const p = c.payload || {}, target = { entity_id: c.entity_id };
          if (p.hvac_mode) await haCall({ type: 'call_service', domain: 'climate', service: 'set_hvac_mode', service_data: { hvac_mode: p.hvac_mode }, target });
          if (p.preset_mode) await haCall({ type: 'call_service', domain: 'climate', service: 'set_preset_mode', service_data: { preset_mode: p.preset_mode }, target });
          const temps = Object.fromEntries(['temperature', 'target_temp_low', 'target_temp_high'].filter(k => p[k] != null).map(k => [k, Number(p[k])]));
          if (Object.keys(temps).length) await haCall({ type: 'call_service', domain: 'climate', service: 'set_temperature', service_data: temps, target });
        } else if (c.action === 'lock' || c.action === 'unlock') {
          if (row.kind !== 'lock') throw new Error('Not a lock');
          await haCall({ type: 'call_service', domain: 'lock', service: c.action, target: { entity_id: c.entity_id } });
        } else if (c.action === 'turn_on' && row.kind === 'light' && c.payload && Object.keys(c.payload).length) {
          // dimmer / color: brightness 1–100 %, a color (hue 0–360, saturation 0–100) or a white (kelvin)
          const p = c.payload, data = {};
          if (p.brightness_pct != null) { const v = Math.round(Number(p.brightness_pct)); if (!(v >= 1 && v <= 100)) throw new Error('Brightness must be 1–100%'); data.brightness_pct = v; }
          if (Array.isArray(p.hs_color)) { const [h, sat] = p.hs_color.map(Number); if (!(h >= 0 && h <= 360 && sat >= 0 && sat <= 100)) throw new Error('Bad color'); data.hs_color = [h, sat]; }
          else if (p.color_temp_kelvin != null) { const k = Math.round(Number(p.color_temp_kelvin)); if (!(k >= 1500 && k <= 9000)) throw new Error('Bad white'); data.color_temp_kelvin = k; }
          if (!Object.keys(data).length) throw new Error('Nothing to change');
          await haCall({ type: 'call_service', domain: 'light', service: 'turn_on', service_data: data, target: { entity_id: c.entity_id } });
        } else {
          if (!['switch', 'light'].includes(row.kind)) throw new Error('Not a switch');
          await haCall({ type: 'call_service', domain: c.entity_id.split('.')[0], service: c.action, target: { entity_id: c.entity_id } });
        }
        log(`Done: ${c.action} ${c.entity_id || scenes.get(c.scene_id)?.name || c.scene_id || (c.payload?.entity_ids || []).length + ' devices'} (asked by ${c.requested_by})`);
        // so the activity log can say who did it
        const until = Date.now() + 90e3;
        if (c.entity_id) recentBy.set(c.entity_id, { by: c.requested_by, until });
        if (c.action.startsWith('bulk_')) for (const id of c.payload?.entity_ids || []) recentBy.set(id, { by: `${c.requested_by} · All ${c.action === 'bulk_on' ? 'on' : 'off'}`, until });
        if (c.action.startsWith('scene_')) {
          const sc = scenes.get(c.scene_id), btn = c.action.slice(6);
          if (sc) {
            for (const i of [...(sc.items || []), ...(sc.extras || [])]) recentBy.set(i.entity_id, { by: `${c.requested_by} · ${sc.name}`, until });
            logActivity({ entity_id: null, name: sc.name, kind: 'scene', event: btn === 'run' ? 'Ran' : btn === 'on' ? 'On' : 'Off', by_who: c.requested_by });
          }
        }
        // tell Home Assistant who did what (an automation turns lock/unlock/open/close into a phone alert)
        if (row) haCall({ type: 'fire_event', event_type: 'mcdonald_home_command',
          event_data: { entity_id: c.entity_id, action: c.action, by: c.requested_by, name: row.name } }).catch(() => {});
      } catch (e) { status = 'failed'; result = e.message; log(`Failed: ${c.action} ${c.entity_id} — ${e.message}`); }
      ok(await sb.from('ha_commands').update({ status, result, done_at: new Date().toISOString() }).eq('id', c.id), 'Finishing command');
    }
  } finally { polling = false; }
}

// ---------------------------------------------------------------- Scenes
// Scenes live in the app's database. The bridge runs them when someone taps one, and saves each
// one into Home Assistant as a script (plus an automation for its schedule) so schedules run on
// the Pi even when the internet is down.
let scenes = new Map(), scenesHash = '';
const SYNC_FILE = process.env.SYNC_FILE || '/data/ha_synced.json';
const SEED_FILE = process.env.SEED_FILE || '/data/scenes_seeded';
const short = id => String(id).replace(/-/g, '');
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function sceneSteps(sc, btn, withExtras, by) {
  const known = (sc.items || []).filter(i => catalog.has(i.entity_id));
  const steps = [];
  const on = sc.mode === 'single' ? known.filter(i => (i.target || 'on') === 'on') : btn === 'on' ? known : [];
  const off = sc.mode === 'single' ? known.filter(i => i.target === 'off') : btn === 'off' ? known : [];
  if (on.length) steps.push({ action: 'homeassistant.turn_on', target: { entity_id: on.map(i => i.entity_id) } });
  if (off.length) steps.push({ action: 'homeassistant.turn_off', target: { entity_id: off.map(i => i.entity_id) } });
  const extrasNow = sc.mode === 'single' || btn === sc.extras_with;
  if (withExtras && extrasNow) for (const x of sc.extras || []) {
    if (!catalog.has(x.entity_id)) continue;
    if (x.action === 'lock') steps.push({ action: 'lock.lock', target: { entity_id: x.entity_id } });
    else if (x.action === 'close') steps.push({ action: 'cover.close_cover', target: { entity_id: x.entity_id } });
    else continue;
    steps.push({ event: 'mcdonald_home_command', event_data: { entity_id: x.entity_id, action: x.action, by, name: catalog.get(x.entity_id)?.name || x.entity_id } });
  }
  return steps;
}
async function runSceneCommand(c) {
  const r = await sb.from('ha_scenes').select('*').eq('id', c.scene_id).maybeSingle();
  if (!r.data) throw new Error('That scene no longer exists');
  const sc = r.data, btn = c.action.slice(6);
  const hasDoorSteps = (sc.extras || []).length && (sc.mode === 'single' || btn === sc.extras_with);
  const steps = sceneSteps(sc, btn, c.allow_doors, `${c.requested_by} (scene ${sc.name})`);
  for (const st of steps) {
    if (st.event) await haCall({ type: 'fire_event', event_type: st.event, event_data: st.event_data });
    else { const [domain, service] = st.action.split('.'); await haCall({ type: 'call_service', domain, service, target: st.target }); }
  }
  if (hasDoorSteps && !c.allow_doors) log(`Scene ${sc.name}: door/garage steps skipped (${c.requested_by} isn't allowed to use doors)`);
}

const haConfig = async (method, kind, id, body) => {
  const r = await fetch(`${HA_API}/config/${kind}/config/${id}`, { method, signal: AbortSignal.timeout(20e3),
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok && !(method === 'DELETE' && r.status === 404)) throw new Error(`Home Assistant answered ${r.status} for ${kind} ${id}`);
};
function trigFor(sch) {
  if (sch.kind === 'time' && /^\d{1,2}:\d{2}$/.test(sch.time || '')) return { trigger: 'time', at: `${sch.time.padStart(5, '0')}:00` };
  if (sch.kind === 'sunset' || sch.kind === 'sunrise') {
    const m = Math.round(+sch.offset || 0), a = Math.abs(m);
    return { trigger: 'sun', event: sch.kind, offset: `${m < 0 ? '-' : ''}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}:00` };
  }
  return null;
}
let syncWarned = false;
async function syncScenesToHA() {
  let prev = { scripts: [], automations: [] };
  try { prev = JSON.parse(fs.readFileSync(SYNC_FILE, 'utf8')); } catch {}
  const scripts = [], autos = [];
  for (const sc of scenes.values()) {
    for (const btn of sc.mode === 'single' ? ['run'] : ['on', 'off']) {
      const sid = `mh_scene_${short(sc.id)}_${btn}`;
      const label = sc.mode === 'single' ? sc.name : `${sc.name} ${btn === 'on' ? 'On' : 'Off'}`;
      await haConfig('POST', 'script', sid, { alias: `Scene: ${label}`, icon: 'mdi:lightbulb-group', mode: 'single',
        description: 'Made by the McDonald Home app — edit it in the app, not here.', sequence: sceneSteps(sc, btn, true, `Schedule (scene ${sc.name})`) });
      scripts.push(sid);
      const sch = (sc.schedule || {})[btn], trig = sch && trigFor(sch);
      if (trig) {
        const aid = `mh_sched_${short(sc.id)}_${btn}`;
        const days = Array.isArray(sch.days) ? sch.days : [0, 1, 2, 3, 4, 5, 6];
        await haConfig('POST', 'automation', aid, { id: aid, alias: `Schedule: ${label}`, mode: 'single',
          description: 'Made by the McDonald Home app — edit it in the app, not here.',
          triggers: [trig], conditions: days.length && days.length < 7 ? [{ condition: 'time', weekday: days.map(d => DAYS[d]) }] : [],
          actions: [{ action: 'script.turn_on', target: { entity_id: `script.${sid}` } }] });
        autos.push(aid);
      }
    }
  }
  for (const id of prev.scripts.filter(x => !scripts.includes(x))) await haConfig('DELETE', 'script', id);
  for (const id of prev.automations.filter(x => !autos.includes(x))) await haConfig('DELETE', 'automation', id);
  fs.writeFileSync(SYNC_FILE, JSON.stringify({ scripts, automations: autos }));
  log(`Scenes saved to Home Assistant: ${scenes.size} scenes, ${autos.length} schedules`);
}
async function loadScenes() {
  const r = await sb.from('ha_scenes').select('*').order('sort');
  if (!ok(r, 'Reading scenes')) return;
  scenes = new Map(r.data.map(x => [x.id, x]));
  const hash = JSON.stringify(r.data.map(x => [x.id, x.name, x.mode, x.items, x.extras, x.extras_with, x.schedule])) + catalog.size;
  if (hash === scenesHash || !haReady) return;
  try { await syncScenesToHA(); scenesHash = hash; syncWarned = false; }
  catch (e) { if (!syncWarned) log("Couldn't save scenes into Home Assistant (schedules won't run until this works):", e.message); syncWarned = true; }
}
// First run: rebuild the Kasa app groups as scenes so there's something to start from
async function seedScenes() {
  if (fs.existsSync(SEED_FILE)) return;
  const r = await sb.from('ha_scenes').select('id').limit(1);
  if (!ok(r, 'Checking scenes') ) return;
  if (r.data.length) { fs.writeFileSync(SEED_FILE, 'existing'); return; }
  const sw = [...catalog.values()].filter(d => ['switch', 'light'].includes(d.kind));
  const pick = test => sw.filter(test).map(d => ({ entity_id: d.entity_id }));
  const seeds = [
    { name: 'Outside', icon: 'sun', items: pick(d => /^(yard lights|cigar lights|porch light|porch string)$/i.test(d.name)) },
    { name: 'Lamps', icon: 'lamp', items: pick(d => /lamp/i.test(d.name) && !/man ?cave/i.test(d.name + ' ' + d.ha_area)) },
    { name: 'Man Cave', icon: 'tv', items: pick(d => /man ?cave/i.test(d.name + ' ' + d.ha_area) || /^tp-link_power strip/i.test(d.name)) },
    { name: 'Bedroom', icon: 'bed', items: pick(d => /^(kelly bed|cherie bed|bedroom mirror lamp|bedroom shelf lamp)$/i.test(d.name) || /circulat/i.test(d.name)) },
  ].filter(x => x.items.length).map((x, i) => ({ ...x, mode: 'pair', sort: i + 1 }));
  if (seeds.length && ok(await sb.from('ha_scenes').insert(seeds), 'Creating starter scenes'))
    log(`Starter scenes created from your Kasa groups: ${seeds.map(x => `${x.name} (${x.items.length})`).join(', ')}`);
  fs.writeFileSync(SEED_FILE, new Date().toISOString());
}

// ---------------------------------------------------------------- Monnit (iMonnit Online)
// Reads every sensor from iMonnit every 5 minutes, sends it to the app, and creates a matching
// sensor in Home Assistant (e.g. sensor.monnit_coop_temperature) so automations can use it.
const MONNIT_ID = /^(sensor|binary_sensor)\.monnit_/;
const useMonnit = !!(opts.monnit_api_key_id && opts.monnit_api_secret);
const slug = t => String(t).toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'sensor';
const monnitDate = d => { const m = String(d || '').match(/Date\((\d+)/); return m ? new Date(+m[1]).toISOString() : null; };
function parseMonnit(m) {
  const reading = String(m.CurrentReading ?? '').trim();
  const num = reading.match(/^-?\d+(\.\d+)?/);
  let kind = 'sensor', state = reading, unit = '', dc = '';
  if (!num && /water/i.test(reading)) {
    kind = 'binary_sensor'; dc = 'moisture';
    state = /not\s+present|no\s+water|dry/i.test(reading) ? 'off' : 'on';
  } else if (num) {
    state = num[0];
    if (/^-?[\d.]+\s*%/.test(reading)) { unit = '%'; dc = 'humidity'; }
    else if (/^-?[\d.]+\s*°\s*F/i.test(reading)) { unit = '°F'; dc = 'temperature'; }
    else if (/^-?[\d.]+\s*°\s*C/i.test(reading)) { unit = '°C'; dc = 'temperature'; }
    else unit = reading.slice(num[0].length).trim().split(/[\s,]+/)[0] || '';
  }
  const last = monnitDate(m.LastCommunicationDate);
  if (last && Date.now() - Date.parse(last) > 6 * 3600e3) state = 'unavailable';   // silent for 6 h
  const name = String(m.SensorName || `Monnit ${m.SensorID}`).replace(new RegExp(`\\s*[-–]\\s*${m.SensorID}\\s*$`), '').trim();
  return {
    entity_id: `${kind}.monnit_${slug(name)}`, kind, name, device_name: `Monnit ${name}`, ha_area: '',
    device_class: dc, unit, on_battery: true, ...(hasPlatform ? { platform: 'monnit' } : {}),
    state, last_changed: last,
    attributes: { reading, battery_level: m.BatteryLevel, signal: m.SignalStrength, monnit_id: m.SensorID,
      ...(unit ? { unit_of_measurement: unit } : {}), ...(dc ? { device_class: dc } : {}), friendly_name: name },
  };
}
// ---- Local readings straight from the Ethernet Gateway 4 (Modbus TCP, no internet needed) ----
// The gateway keeps a 16-register block per sensor: ID, type, data age, battery, signal, Data0–7.
// Monnit doesn't publish how Data0–7 are scaled for each sensor type, so the bridge learns it: it compares the raw
// registers with iMonnit's reading for the same moment until one register + scale matches 3 times, then remembers it.

const GW_IP = String(opts.monnit_gateway_ip || '').trim();
const MODBUS_MAP_FILE = process.env.MODBUS_MAP_FILE || '/data/monnit_modbus_map.json';
let modbusMap = {}; try { modbusMap = JSON.parse(fs.readFileSync(MODBUS_MAP_FILE, 'utf8')); } catch {}
const cloudById = new Map();     // Monnit sensor ID → latest row from iMonnit
const localById = new Map();     // Monnit sensor ID → { state, at } read from the gateway
let modbusTid = 0, modbusNote = '';
// One TCP connection per round, requests sent one after another (the gateway allows few connections).
function modbusOpen(host, port) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host, port }); let buf = Buffer.alloc(0), waiting = null, closed = false;
    const fail = e => { closed = true; if (waiting) { const w = waiting; waiting = null; w.reject(e); } };
    sock.setTimeout(8000, () => { fail(new Error('gateway did not answer')); sock.destroy(); });
    sock.on('error', e => { fail(e); reject(e); });
    sock.on('close', () => fail(new Error('gateway closed the connection')));
    sock.on('data', d => {
      buf = Buffer.concat([buf, d]);
      if (!waiting || buf.length < 9) return;
      const w = waiting;
      if (buf.readUInt8(7) & 0x80) { const code = buf.readUInt8(8); waiting = null; buf = Buffer.alloc(0); return w.reject(new Error(`gateway refused the request (code ${code})`)); }
      const n = buf.readUInt8(8); if (buf.length < 9 + n) return;
      const out = Array.from({ length: n / 2 }, (_, i) => buf.readUInt16BE(9 + i * 2));
      waiting = null; buf = Buffer.alloc(0); w.resolve(out);
    });
    sock.on('connect', () => resolve({
      read(addr, count) {
        return new Promise((res, rej) => {
          if (closed) return rej(new Error('gateway closed the connection'));
          const tid = (modbusTid = (modbusTid + 1) & 0xffff), req = Buffer.alloc(12);
          req.writeUInt16BE(tid, 0); req.writeUInt16BE(0, 2); req.writeUInt16BE(6, 4); req.writeUInt8(1, 6);
          req.writeUInt8(3, 7); req.writeUInt16BE(addr, 8); req.writeUInt16BE(count, 10);
          waiting = { resolve: res, reject: rej }; sock.write(req);
        });
      },
      close() { closed = true; sock.end(); setTimeout(() => sock.destroy(), 500); },
    }));
  });
}
const s16 = v => v > 32767 ? v - 65536 : v;
const c2f = c => c * 9 / 5 + 32;
function modbusCandidates(data, cloud, unit) {
  const out = [];
  data.forEach((raw, i) => { for (const signed of [false, true]) for (const div of [1, 10, 100, 1000]) for (const f of unit === '°F' ? [false, true] : [false]) {
    let v = (signed ? s16(raw) : raw) / div; if (f) v = c2f(v);
    if (Math.abs(v - cloud) <= Math.max(0.15, Math.abs(cloud) * 0.005)) out.push(`${i}|${signed ? 1 : 0}|${div}|${f ? 1 : 0}`);
  } });
  return out;
}
function modbusValue(key, data) {
  const [i, signed, div, f] = key.split('|').map(Number);
  let v = (signed ? s16(data[i]) : data[i]) / div; if (f) v = c2f(v);
  return v;
}
let modbusConn = '';
async function modbusRound() {
  if (!GW_IP) return;
  const [host, port] = GW_IP.includes(':') ? [GW_IP.split(':')[0], +GW_IP.split(':')[1]] : [GW_IP, 502];
  let conn;
  try { conn = await modbusOpen(host, port); }
  catch (e) { if (modbusConn !== 'fail:' + e.code) { modbusConn = 'fail:' + e.code; log(`Monnit gateway at ${host}:${port}: can't connect (${e.code || e.message})`); } throw e; }
  if (modbusConn !== 'ok') { modbusConn = 'ok'; log(`Monnit gateway at ${host}:${port}: connected`); }
  const regs = [];
  try {
    const head = await conn.read(0, 5);
    const count = Math.min(Math.max(head[4] || 0, 1), 64);
    for (let slot = 0; slot < count + 4; slot += 7) regs.push(...await conn.read(100 + slot * 16, 16 * 7));
  } finally { conn.close(); }
  let seen = 0, learned = 0, applied = 0;
  for (let b = 0; b + 16 <= regs.length; b += 16) {
    const blk = regs.slice(b, b + 16), id = blk[0] * 65536 + blk[1];
    if (!id || !blk[4]) continue;
    seen++;
    const age = blk[3], data = blk.slice(8, 16), at = Date.now() - age * 1000, row = cloudById.get(String(id));
    if (!row || row.kind !== 'sensor') continue;
    const m = modbusMap[id] || (modbusMap[id] = { tries: {} });
    if (!m.key) {
      // learn only when iMonnit's reading is the same one the gateway holds (taken within ~90 s of each other)
      const cloud = parseFloat(row.state), cAt = Date.parse(row.last_changed || 0);
      if (!isNaN(cloud) && Math.abs(cAt - at) < 90e3 && m.lastLearnAt !== cAt) {
        m.lastLearnAt = cAt;
        for (const k of modbusCandidates(data, cloud, row.unit)) m.tries[k] = (m.tries[k] || 0) + 1;
        const best = Object.entries(m.tries).sort((x, y) => y[1] - x[1])[0];
        if (best && best[1] >= 3) { m.key = best[0]; m.unit = row.unit; delete m.tries; log(`Monnit gateway: learned how to read ${row.name} locally`); fs.writeFileSync(MODBUS_MAP_FILE, JSON.stringify(modbusMap)); }
      }
      continue;
    }
    learned++;
    const v = modbusValue(m.key, data), dec = (String(row.state).split('.')[1] || '').length;
    const state = v.toFixed(Math.min(dec, 2));
    const prev = localById.get(String(id));
    if (prev && prev.at >= at - 1000) continue;
    localById.set(String(id), { state, at, battery: blk[6] / 100 });
    if (Date.parse(row.last_changed || 0) >= at) continue;            // iMonnit already has this one
    applied++;
    const upd = { ...row, state, last_changed: new Date(at).toISOString(), attributes: { ...row.attributes, source: 'Monnit gateway (local)' } };
    cloudById.set(String(id), upd);
    try {
      await fetch(`${HA_API}/states/${row.entity_id}`, { method: 'POST', signal: AbortSignal.timeout(10e3),
        headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ state, attributes: { ...row.attributes, source: 'Monnit gateway (local)' } }) });
    } catch (e) { log('Could not update', row.entity_id, 'in Home Assistant:', e.message); }
    sb.from('ha_devices').update({ state, last_changed: upd.last_changed, attributes: upd.attributes }).eq('entity_id', row.entity_id).then(() => {}, () => {});
  }
  const note = `Monnit gateway: ${seen} sensors, ${learned} read locally`;
  if (note !== modbusNote) { modbusNote = note; log(note + (learned < seen ? ' (the rest are still being learned — takes about 15–30 minutes)' : '')); }
}

let monnitCount = -1;
let monnitRows = new Map();      // entity_id → Monnit sensor row (mirrored into Home Assistant; usable in automations)
async function monnitRound() {
  if (!useMonnit) return;
  const r = await fetch(process.env.MONNIT_URL || 'https://www.imonnit.com/json/SensorList', {
    method: 'POST', headers: { APIKeyID: opts.monnit_api_key_id, APISecretKey: opts.monnit_api_secret },
    signal: AbortSignal.timeout(30e3) });
  if (!r.ok) throw new Error(`iMonnit answered ${r.status}`);
  const j = await r.json();
  if (!Array.isArray(j.Result)) throw new Error('iMonnit: ' + (typeof j.Result === 'string' ? j.Result : 'unexpected answer — check the API keys'));
  const rows = j.Result.map(parseMonnit);
  // humidity sensors also report temperature ("65.9% @ 47.3° F") — give that its own reading, grouped with the sensor
  for (const x of [...rows]) {
    const t = x.device_class === 'humidity' && String(x.attributes.reading).match(/@\s*(-?\d+(?:\.\d+)?)\s*°\s*([FC])/i);
    if (!t) continue;
    const unit = `°${t[2].toUpperCase()}`;
    rows.push({ ...x, entity_id: `sensor.monnit_${slug(x.name.replace(/\s*humidity\s*/i, ' ').trim() || x.name)}_temperature`,
      name: `${x.name.replace(/\s*humidity\s*/i, ' ').trim() || x.name} temperature`, device_class: 'temperature', unit,
      state: x.state === 'unavailable' ? 'unavailable' : t[1],
      attributes: { ...x.attributes, companion: true, unit_of_measurement: unit, device_class: 'temperature', friendly_name: `${x.name} temperature` } });
  }
  // a newer local reading from the gateway wins over an older iMonnit one
  for (const x of rows) {
    if (x.attributes.companion) continue;
    const id = String(x.attributes.monnit_id), loc = localById.get(id);
    if (loc && loc.at > Date.parse(x.last_changed || 0)) { x.state = loc.state; x.last_changed = new Date(loc.at).toISOString(); x.attributes.source = 'Monnit gateway (local)'; }
    cloudById.set(id, x);
  }
  if (hasPlatform === null) hasPlatform = !(await sb.from('ha_devices').select('platform').limit(1)).error;
  monnitRows = new Map(rows.map(x => [x.entity_id, x]));
  ok(await sb.from('ha_devices').upsert(rows, { onConflict: 'entity_id' }), 'Sending Monnit sensors');
  const ex = await sb.from('ha_devices').select('entity_id');
  if (ok(ex, 'Reading Monnit list')) {
    const keep = new Set(rows.map(x => x.entity_id));
    const gone = ex.data.map(x => x.entity_id).filter(id => MONNIT_ID.test(id) && !keep.has(id));
    if (gone.length) ok(await sb.from('ha_devices').delete().in('entity_id', gone), 'Removing old Monnit sensors');
  }
  for (const x of rows) {                      // mirror into Home Assistant for automations
    try {
      await fetch(`${HA_API}/states/${x.entity_id}`, { method: 'POST', signal: AbortSignal.timeout(10e3),
        headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: x.state, attributes: { ...x.attributes, source: 'Monnit via McDonald Home Bridge' } }) });
    } catch (e) { log('Could not update', x.entity_id, 'in Home Assistant:', e.message); }
  }
  if (rows.length !== monnitCount) { monnitCount = rows.length; log(`Monnit: ${rows.length} sensors — ${rows.map(x => `${x.name} ${x.state}${x.unit}`).join(', ')}`); }
}

// ---------------------------------------------------------------- Off timers
// "Turn off the Tree House in 45 minutes": kept in /data so they survive a bridge restart,
// listed in ha_bridge_status.timers so the app can show, change and cancel them.
const TIMERS_FILE = '/data/off_timers.json';
let offTimers = [];
try { offTimers = JSON.parse(fs.readFileSync(TIMERS_FILE, 'utf8')); } catch {}
let hasTimerCol = true;
function saveTimers() {
  try { fs.writeFileSync(TIMERS_FILE, JSON.stringify(offTimers)); } catch (e) { log('Saving timers:', e.message); }
  if (hasTimerCol) sb.from('ha_bridge_status').update({ timers: offTimers }).eq('id', 1).then(r => {
    if (r.error) { if (/timers/.test(r.error.message)) { hasTimerCol = false; log('Off timers: run supabase/014_off_timers.sql so the app can show them'); } else log('Publishing timers:', r.error.message); }
  });
}
function setOffTimer(c) {
  const p = c.payload;
  if (p.cancel_timer) {
    const t = offTimers.find(x => x.id === p.cancel_timer);
    offTimers = offTimers.filter(x => x.id !== p.cancel_timer); saveTimers();
    if (t) log(`Off timer cancelled: ${t.label} (by ${c.requested_by})`);
    return t ? `Cancelled ${t.label}` : 'Timer already gone';
  }
  const ids = (p.entity_ids || []).filter(id => ['switch', 'light'].includes(catalog.get(id)?.kind));
  if (!ids.length) throw new Error('Nothing to switch');
  const label = String(p.timer.label || 'Lights').slice(0, 60);
  const t = { id: `t${Date.now().toString(36)}`, label, entity_ids: ids, by: c.requested_by, set_at: new Date().toISOString() };
  let msg;
  if (p.timer.off_at) {                                            // one-time "on at … / off at …"
    const on = p.timer.on_at ? Date.parse(p.timer.on_at) : NaN, off = Date.parse(p.timer.off_at);
    if (isNaN(off) || off <= Date.now()) throw new Error('The off time has already passed');
    if (off - Date.now() > 7 * 86400e3) throw new Error('Pick a time within the next week');
    if (!isNaN(on) && on >= off) throw new Error('The off time has to be after the on time');
    t.at = new Date(off).toISOString();
    if (!isNaN(on)) { t.on_at = new Date(on).toISOString(); t.on_done = false; }
    const hm = ms => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: haTZ });
    msg = `${label}${t.on_at ? ` on at ${hm(on)},` : ''} off at ${hm(off)}`;
  } else {
    const mins = Math.round(Number(p.timer.minutes));
    if (!(mins >= 1 && mins <= 24 * 60)) throw new Error('Pick between 1 minute and 24 hours');
    t.at = new Date(Date.now() + mins * 60e3).toISOString();
    msg = `${label} off in ${mins} min`;
  }
  offTimers = offTimers.filter(x => x.label !== label);           // one timer per place: a new one replaces the old
  offTimers.push(t);
  saveTimers();
  log(`Timer: ${msg} (${ids.length} devices, by ${c.requested_by})`);
  runOffTimers().catch(() => {});                                  // an on time that's already here runs right away
  return msg;
}
async function runOffTimers() {
  if (!haReady || !offTimers.length) return;
  let changed = false;
  for (const t of offTimers.filter(t => t.on_at && !t.on_done && Date.parse(t.on_at) <= Date.now() && Date.parse(t.at) > Date.now())) {
    const ids = t.entity_ids.filter(id => catalog.has(id));
    try {
      if (ids.length) await haCall({ type: 'call_service', domain: 'homeassistant', service: 'turn_on', target: { entity_id: ids } });
      const until = Date.now() + 60e3;
      for (const id of ids) recentBy.set(id, { by: `Timer · ${t.label}`, until });
      log(`Timer turned on: ${t.label} (${ids.length} devices)`);
    } catch (e) { log(`Timer ${t.label} couldn't turn on:`, e.message); }
    t.on_done = true; changed = true;
  }
  if (changed) saveTimers();
  const due = offTimers.filter(t => Date.parse(t.at) <= Date.now());
  if (!due.length) return;
  for (const t of due) {
    const ids = t.entity_ids.filter(id => catalog.has(id));
    try {
      if (ids.length) await haCall({ type: 'call_service', domain: 'homeassistant', service: 'turn_off', target: { entity_id: ids } });
      const until = Date.now() + 60e3;
      for (const id of ids) recentBy.set(id, { by: `Timer · ${t.label}`, until });
      log(`Off timer done: ${t.label} (${ids.length} devices)`);
    } catch (e) { log(`Off timer ${t.label} failed:`, e.message); }
  }
  offTimers = offTimers.filter(t => !due.includes(t)); saveTimers();
}

// ---------------------------------------------------------------- Housekeeping
let hasAutoInfo = true;
async function heartbeat() {
  const row = () => ({ id: 1, last_seen: new Date().toISOString(), version: VERSION, ha_version: haVersion,
    message: haReady ? `OK — ${catalog.size} devices` : 'Not connected to Home Assistant',
    ...(hasTimerCol ? { timers: offTimers } : {}), ...(hasAutoInfo ? { auto_info: autoInfo } : {}) });
  let r = await sb.from('ha_bridge_status').upsert(row());
  if (r.error && /auto_info/.test(r.error.message)) { hasAutoInfo = false; r = await sb.from('ha_bridge_status').upsert(row()); }
  if (r.error && /timers/.test(r.error.message)) { hasTimerCol = false; r = await sb.from('ha_bridge_status').upsert(row()); }
  ok(r, 'Heartbeat');
}

async function cleanup() {
  const cutoff = new Date(Date.now() - opts.keep_snapshot_days * 86400e3).toISOString();
  const r = await sb.from('ha_snapshots').select('id, path').lt('taken_at', cutoff).limit(500);
  if (!ok(r, 'Finding old snapshots') || !r.data.length) return;
  await sb.storage.from('cams').remove(r.data.map(s => s.path));
  ok(await sb.from('ha_snapshots').delete().in('id', r.data.map(s => s.id)), 'Removing old snapshots');
  log(`Removed ${r.data.length} snapshots older than ${opts.keep_snapshot_days} days`);
}

// ---------------------------------------------------------------- Activity log
// Who did what: door, garage, lights, thermostat, alarms. "Who" is the person who tapped it in the app,
// the schedule/automation that ran, or "by hand" (keypad, wall switch, the device's own app).
const runs = new Map();          // HA context id → "Schedule: Outside On" (for ~2 minutes)
const recentBy = new Map();      // entity_id → { by, until } set when the app carries out a command
let activityQ = [], hasActivity = true;
function rememberRun(ev) {
  const name = ev.data?.name || ev.data?.entity_id || '';
  if (!name || !ev.context?.id) return;
  const label = /^(Scene|Schedule|Automation): /.test(name) ? name : /^Routine: /.test(name) ? null : `Automation: ${name}`;
  if (!label) return;
  const parent = ev.context.parent_id && runs.get(ev.context.parent_id);   // a schedule that ran a scene script → "Schedule: …"
  runs.set(ev.context.id, parent && parent.until > Date.now() ? { ...parent } : { label, until: Date.now() + 120e3 });
  if (runs.size > 300) for (const [k, v] of runs) if (v.until < Date.now()) runs.delete(k);
}
function attribute(entity_id, ctx) {
  const r = recentBy.get(entity_id);
  if (r && r.until > Date.now()) return r.by;
  for (const id of [ctx?.id, ctx?.parent_id]) { const x = id && runs.get(id); if (x && x.until > Date.now()) return x.label; }
  if (ctx?.user_id) return 'Home Assistant';
  return '';
}
const BY_HAND = { lock: 'Keypad / by hand / Schlage app', cover: 'Garage remote / wall button', switch: 'Wall switch / Kasa app',
  light: 'Wall switch / Kasa app', climate: 'At the thermostat / Google Home', binary_sensor: '' };
const LOG_BINARY = new Set(['door', 'window', 'garage_door', 'opening', 'moisture', 'smoke', 'carbon_monoxide', 'gas', 'plug']);
function noteActivity(entity_id, old_state, new_state) {
  const row = catalog.get(entity_id);
  if (!row || !old_state || !hasActivity) return;
  const bad = st => !st || ['unavailable', 'unknown'].includes(st);
  const o = old_state.state, n = new_state.state;
  let event = '';
  if (row.kind === 'lock') {
    if (o !== n && !bad(o) && ['locked', 'unlocked', 'jammed', 'open'].includes(n)) event = { locked: 'Locked', unlocked: 'Unlocked', jammed: 'JAMMED', open: 'Opened' }[n];
  } else if (row.kind === 'cover') {
    if (o !== n && !bad(o) && ['open', 'closed'].includes(n)) event = n === 'open' ? 'Opened' : 'Closed';
  } else if (row.kind === 'switch' || row.kind === 'light') {
    if (o !== n && !bad(o) && ['on', 'off'].includes(n)) event = n === 'on' ? 'Turned on' : 'Turned off';
  } else if (row.kind === 'binary_sensor') {
    if (o !== n && !bad(o) && LOG_BINARY.has(row.device_class) && ['on', 'off'].includes(n)) {
      const t = { door: ['Opened', 'Closed'], window: ['Opened', 'Closed'], garage_door: ['Opened', 'Closed'], opening: ['Opened', 'Closed'],
        moisture: ['Water detected', 'Dry again'], smoke: ['SMOKE', 'Clear'], carbon_monoxide: ['CARBON MONOXIDE', 'Clear'], gas: ['GAS', 'Clear'], plug: ['Plugged in', 'Unplugged'] }[row.device_class];
      event = t[n === 'on' ? 0 : 1];
    }
  } else if (row.kind === 'climate') {
    const oa = old_state.attributes || {}, na = new_state.attributes || {};
    const MODES = { off: 'Off', heat: 'Heat', cool: 'Cool', heat_cool: 'Heat·Cool', auto: 'Auto' };
    const deg = v => `${Math.round(+v)}°`;
    if (o !== n && !bad(o) && !bad(n)) event = `Mode: ${MODES[n] || n}`;
    else if (oa.preset_mode !== na.preset_mode && na.preset_mode != null && oa.preset_mode != null) event = /eco/i.test(na.preset_mode) ? 'Eco on' : 'Eco off';
    else if (na.temperature != null && oa.temperature != null && +na.temperature !== +oa.temperature) event = `Set to ${deg(na.temperature)}`;
    else if (na.target_temp_low != null && (+na.target_temp_low !== +oa.target_temp_low || +na.target_temp_high !== +oa.target_temp_high)) event = `Set to ${deg(na.target_temp_low)}–${deg(na.target_temp_high)}`;
  }
  if (!event) return;
  const by = attribute(entity_id, new_state.context) || BY_HAND[row.kind] || '';
  activityQ.push({ at: new_state.last_changed || new Date().toISOString(), entity_id, name: row.name, kind: row.kind, event, by_who: by });
}
function logActivity(rowIn) { if (hasActivity) activityQ.push({ at: new Date().toISOString(), ...rowIn }); }
async function flushActivity() {
  if (!activityQ.length || !hasActivity) return;
  const batch = activityQ.splice(0, 200);
  const r = await sb.from('ha_activity').insert(batch);
  if (r.error) {
    if (/ha_activity/.test(r.error.message) && /exist|schema cache/i.test(r.error.message)) { hasActivity = false; activityQ = []; log('Activity log is off until supabase/013_history_activity.sql is run'); }
    else { log('Saving activity:', r.error.message); if (activityQ.length < 2000) activityQ.unshift(...batch); }
  }
}

// ---------------------------------------------------------------- History (for charts)
// Every 10 minutes: one reading per temperature / humidity / weather sensor and thermostat.
let hasReadings = true;
async function recordReadings() {
  if (!hasReadings) return;
  const r = await sb.from('ha_devices').select('entity_id, kind, state, device_class, attributes').eq('enabled', true).in('kind', ['sensor', 'climate']);
  if (!ok(r, 'Reading sensors for history')) return;
  const at = new Date(Math.floor(Date.now() / 600e3) * 600e3).toISOString();
  const rows = [];
  for (const d of r.data) {
    const v = d.kind === 'climate' ? parseFloat(d.attributes?.current_temperature) : d.device_class === 'timestamp' ? NaN : parseFloat(d.state);
    if (Number.isFinite(v)) rows.push({ entity_id: d.entity_id, at, value: v });
  }
  for (let i = 0; i < rows.length; i += 500) {
    const w = await sb.from('ha_readings').upsert(rows.slice(i, i + 500), { onConflict: 'entity_id,at', ignoreDuplicates: true });
    if (w.error) {
      if (/ha_readings/.test(w.error.message) && /exist|schema cache/i.test(w.error.message)) { hasReadings = false; log('History is off until supabase/013_history_activity.sql is run'); }
      else log('Saving history:', w.error.message);
      return;
    }
  }
}
async function cleanupHistory() {
  if (hasReadings) await sb.from('ha_readings').delete().lt('at', new Date(Date.now() - 90 * 86400e3).toISOString());
  if (hasActivity) await sb.from('ha_activity').delete().lt('at', new Date(Date.now() - 180 * 86400e3).toISOString());
  if (autoTable) await sb.from('ha_automation_runs').delete().lt('at', new Date(Date.now() - 60 * 86400e3).toISOString());
}

// ---------------------------------------------------------------- Generator alerts
// Phone alerts from the Generac: running (power is probably out), stopped again, warnings/alarms, low battery.
let genHash = '';
async function syncGeneratorAlerts() {
  const gen = [...catalog.values()].filter(r => r.platform === 'generac' && settings.get(r.entity_id)?.enabled !== false);
  const status = gen.find(r => r.kind === 'sensor' && /_status$/.test(r.entity_id)) || gen.find(r => r.kind === 'sensor' && /status/.test(r.entity_id));
  const batt = gen.find(r => r.kind === 'sensor' && /batter/.test(r.entity_id));
  const warns = gen.filter(r => r.kind === 'binary_sensor' && /warning|alarm|fault|maintenance/.test(r.entity_id));
  const aid = 'mh_generator_alerts';
  const senseMain = [...catalog.values()].find(r => r.platform === 'sense' && r.kind === 'sensor' && r.device_class === 'power' && /energy_usage|active_usage|usage$/i.test(r.entity_id) && !/production/i.test(r.entity_id))?.entity_id;
  const hash = JSON.stringify([status?.entity_id, batt?.entity_id, warns.map(w => w.entity_id), notifyTargets(), senseMain, 'boost1']);
  if (hash === genHash) return;
  if (!status && !batt && !warns.length) { genHash = hash; return; }
  const send = (title, message, extra = {}) => notifyTargets().map(t => ({ action: `notify.${t}`, data: { title, message,
    data: { tag: 'mh_generator', priority: 'high', ttl: 0, channel: 'Home alerts', clickAction: `${APP_URL}/`, url: `${APP_URL}/`, ...extra } } }));
  const triggers = [], choose = [];
  if (status) {
    const st = `states('${status.entity_id}') | lower`;
    triggers.push({ trigger: 'template', value_template: `{{ 'running' in ${st} }}`, for: '00:02:00', id: 'running' });
    triggers.push({ trigger: 'template', value_template: `{{ ['warning', 'alarm', 'fault', 'stopped', 'off', 'communication'] | select('in', ${st}) | list | count > 0 }}`, for: '00:15:00', id: 'trouble' });
    triggers.push({ trigger: 'state', entity_id: status.entity_id, id: 'changed' });
    choose.push({ conditions: [{ condition: 'trigger', id: 'running' }], sequence: send('⚡ Generator is running', 'The power is probably out at home. The generator has been running 2 minutes.') });
    choose.push({ conditions: [{ condition: 'trigger', id: 'trouble' }], sequence: send('⚠️ Generator needs attention', `Mobile Link says: {{ states('${status.entity_id}') }}`) });
    choose.push({ conditions: [{ condition: 'trigger', id: 'changed' }, { condition: 'template', value_template: `{{ 'running' in (trigger.from_state.state | lower) and 'ready' in (trigger.to_state.state | lower) }}` }],
      sequence: send('✅ Generator stopped', 'It is back to Ready — the power should be back on.') });
  }
  for (const w of warns) {
    triggers.push({ trigger: 'state', entity_id: w.entity_id, to: 'on', id: `w_${w.entity_id}` });
    choose.push({ conditions: [{ condition: 'trigger', id: `w_${w.entity_id}` }], sequence: /show_warning/.test(w.entity_id) ? send('🔧 Generator reminder', 'Mobile Link is showing a reminder (often maintenance due). Check the Mobile Link app.')
      : send('⚠️ Generator warning', `${w.entity_id.replace(/^.*?generac_\d+_?/i, '').replace(/_/g, ' ')} — check Mobile Link.`) });
  }
  if (batt) {
    triggers.push({ trigger: 'numeric_state', entity_id: batt.entity_id, below: 12.2, for: '00:30:00', id: 'battery' });
    choose.push({ conditions: [{ condition: 'trigger', id: 'battery' }], sequence: send('🔋 Generator battery low', `Battery reads {{ states('${batt.entity_id}') }} V. It may not start when the power goes out.`) });
  }
  // Outage Boost (Generac integration 0.6+): poll Mobile Link every 2 min for 30 min when the power looks like it went out —
  // Sense stops reporting or reads ~0 W, or Home Assistant just started (an outage restarts the Pi).
  const sense = [...catalog.values()].filter(r => r.platform === 'sense' && r.kind === 'sensor' && r.device_class === 'power');
  const main = sense.find(r => /energy_usage|active_usage|usage$/i.test(r.entity_id) && !/production/i.test(r.entity_id));
  const boostTriggers = [{ trigger: 'homeassistant', event: 'start' }];
  if (main) {
    boostTriggers.push({ trigger: 'state', entity_id: main.entity_id, to: ['unavailable', 'unknown'], for: '00:01:00' });
    boostTriggers.push({ trigger: 'numeric_state', entity_id: main.entity_id, below: 20, for: '00:00:30' });
  }
  await haConfig('POST', 'automation', 'mh_generator_boost', { id: 'mh_generator_boost', alias: 'Generator: Outage boost', mode: 'single',
    description: 'Made by the McDonald Home app — when the power looks out, ask Generac Mobile Link for updates every 2 minutes for 30 minutes.',
    triggers: boostTriggers, conditions: [], actions: [{ action: 'generac.boost_polling', data: { duration_minutes: 30 }, continue_on_error: true }] });
  await haConfig('POST', 'automation', aid, { id: aid, alias: 'Alert: Generator', mode: 'queued',
    description: 'Made by the McDonald Home app — generator running / stopped / warnings / low battery.', triggers, conditions: [], actions: [{ choose }] });
  genHash = hash;
  log(`Generator alerts + outage boost saved (${[status && 'status', batt && 'battery', warns.length && `${warns.length} warnings`].filter(Boolean).join(', ')})`);
}

// ---------------------------------------------------------------- Solar alerts
// SolarEdge Modbus inverters: phone alert when one stops making power while the sun is up, stops answering,
// or reports a problem. Paused with the "Solar alerts" switch (More > Alert settings), which the bridge creates.
const seProblems = new Map();
let solarHash = '', solarHelperTried = false;
async function syncSolarAlerts() {
  const inv = new Map();
  for (const r of catalog.values()) {
    if (r.platform !== 'solaredge_modbus' || r.kind !== 'sensor' || r.device_class !== 'power') continue;
    if (/meter|batter|storage/i.test(r.entity_id + ' ' + r.device_name)) continue;
    const k = r.device_name || r.entity_id; if (!inv.has(k)) inv.set(k, r.entity_id);
  }
  const aid = 'mh_solar_alerts';
  const hash = JSON.stringify([[...inv], [...seProblems], notifyTargets()]);
  if (hash === solarHash) return;
  if (!inv.size) { solarHash = hash; return; }
  if (!catalog.has('input_boolean.solar_alerts') && !solarHelperTried) {
    solarHelperTried = true;
    await haCall({ type: 'input_boolean/create', name: 'Solar alerts', icon: 'mdi:solar-power', initial: true }).catch(e => log('Making the Solar alerts switch:', e.message));
    scheduleCatalog(5e3);
  }
  const send = (title, message, tag) => notifyTargets().map(t => ({ action: `notify.${t}`, data: { title, message,
    data: { tag, priority: 'high', ttl: 0, channel: 'Home alerts', clickAction: `${APP_URL}/energy`, url: `${APP_URL}/energy` } } }));
  const sunUp = `state_attr('sun.sun', 'elevation') | float(0) > 10`;
  const w = id => `states('${id}') | float(0) * (1000 if 'k' in (state_attr('${id}', 'unit_of_measurement') or '') | lower else 1)`;
  const triggers = [], choose = [], list = [...inv];
  for (const [name, id] of list) {
    const others = list.filter(([, o]) => o !== id).map(([, o]) => o);
    const key = id.replace(/\W/g, '_');
    // stopped: no power while the other inverter is clearly working (so clouds and snow don't set it off)
    if (others.length) {
      triggers.push({ trigger: 'template', value_template: `{{ ${sunUp} and (${w(id)}) < 50 and ${others.map(o => `(${w(o)}) > 1000`).join(' and ')} }}`, for: '00:30:00', id: `stop_${key}` });
      choose.push({ conditions: [{ condition: 'trigger', id: `stop_${key}` }], sequence: send(`☀️ ${name} stopped making power`, `It's been at 0 W for 30 minutes while the other inverter is producing. Check the inverter's light and switch.`, `mh_solar_${key}`) });
    }
    // not answering in the daytime (it is normal for the inverters to go quiet at night)
    triggers.push({ trigger: 'template', value_template: `{{ ${sunUp} and states('${id}') in ['unavailable', 'unknown'] }}`, for: '00:30:00', id: `off_${key}` });
    choose.push({ conditions: [{ condition: 'trigger', id: `off_${key}` }], sequence: send(`☀️ ${name} isn't answering`, `Home Assistant hasn't heard from it for 30 minutes during daylight. It may be off, or its Wi-Fi dropped.`, `mh_solar_${key}`) });
  }
  // everything at 0 for an hour in good daylight
  triggers.push({ trigger: 'template', value_template: `{{ state_attr('sun.sun', 'elevation') | float(0) > 15 and ${list.map(([, id]) => `(${w(id)}) < 50`).join(' and ')} }}`, for: '01:00:00', id: 'all_stop' });
  choose.push({ conditions: [{ condition: 'trigger', id: 'all_stop' }], sequence: send('☀️ Solar isn\'t producing', 'Every inverter has been at 0 W for an hour in daylight. Check the inverters and the solar breaker.', 'mh_solar_all') });
  for (const [id, name] of seProblems) {
    const key = id.replace(/\W/g, '_');
    triggers.push({ trigger: 'state', entity_id: id, to: 'on', for: '00:10:00', id: `prob_${key}` });
    choose.push({ conditions: [{ condition: 'trigger', id: `prob_${key}` }], sequence: send(`⚠️ ${name || 'Inverter'} reports a problem`, 'The inverter is showing a fault. Check its light, or the SolarEdge app for the error.', `mh_solar_p_${key}`) });
  }
  await haConfig('POST', 'automation', aid, { id: aid, alias: 'Alert: Solar inverters', mode: 'queued',
    description: 'Made by the McDonald Home app — an inverter stopped, stopped answering, or reports a problem. Pause with the Solar alerts switch.',
    triggers, conditions: [{ condition: 'template', value_template: "{{ not is_state('input_boolean.solar_alerts', 'off') }}" }], actions: [{ choose }] });
  solarHash = hash;
  log(`Solar alerts saved (${inv.size} inverters${seProblems.size ? `, ${seProblems.size} problem sensors` : ''})`);
}

// ---------------------------------------------------------------- Camera battery alerts
// Battery cameras (Ring): phone alert when the battery drops below 20%, and again below 10%.
// Paused with the "Battery alerts" switch (More > Alert settings), which the bridge creates.
const camBatteries = new Map();
let battHash = '', battHelperTried = false;
async function syncBatteryAlerts() {
  const aid = 'mh_camera_battery_alerts';
  const list = [...camBatteries];
  const hash = JSON.stringify([list, notifyTargets()]);
  if (hash === battHash) return;
  if (!list.length) { battHash = hash; return; }
  if (!catalog.has('input_boolean.battery_alerts') && !battHelperTried) {
    battHelperTried = true;
    await haCall({ type: 'input_boolean/create', name: 'Battery alerts', icon: 'mdi:battery-alert', initial: true }).catch(e => log('Making the Battery alerts switch:', e.message));
    scheduleCatalog(5e3);
  }
  const triggers = [], choose = [];
  for (const [id, name] of list) {
    const key = id.replace(/\W/g, '_'), cam = String(name).replace(/\s*(live view|camera)$/i, '').trim() || 'A camera';
    for (const lvl of [20, 10]) {
      triggers.push({ trigger: 'numeric_state', entity_id: id, below: lvl, for: '00:10:00', id: `b${lvl}_${key}` });
      choose.push({ conditions: [{ condition: 'trigger', id: `b${lvl}_${key}` }], sequence: notifyTargets().map(t => ({ action: `notify.${t}`, data: {
        title: `🔋 ${cam} camera battery ${lvl === 10 ? 'is almost dead' : 'is low'}`,
        message: `It's at {{ states('${id}') | int(0) }}%. ${lvl === 10 ? 'It will stop recording soon — charge or swap the battery.' : 'Charge or swap the battery soon.'}`,
        data: { tag: `mh_batt_${key}`, priority: 'high', ttl: 0, channel: 'Home alerts', clickAction: `${APP_URL}/cameras`, url: `${APP_URL}/cameras` } } })) });
    }
  }
  await haConfig('POST', 'automation', aid, { id: aid, alias: 'Alert: Camera batteries', mode: 'queued',
    description: 'Made by the McDonald Home app — battery cameras below 20% and 10%. Pause with the Battery alerts switch.',
    triggers, conditions: [{ condition: 'template', value_template: "{{ not is_state('input_boolean.battery_alerts', 'off') }}" }], actions: [{ choose }] });
  battHash = hash;
  log(`Camera battery alerts saved (${list.length}: ${list.map(([, n]) => n).join(', ')})`);
}

// ---------------------------------------------------------------- Smoke / CO alerts
// Any smoke, carbon monoxide or gas alarm in Home Assistant (the ZEN55 on the hardwired Kidde alarms): a critical
// phone alert to EVERY phone with the Home Assistant app, all lights on (not heaters, fans or the boiler),
// and an "Unlock front door" button on the alert. Nothing unlocks by itself. The garage is left alone.
// No pause switch on purpose. Runs on the Pi, so it works without internet (phones need some connection).
const SMOKE_CLASSES = ['smoke', 'carbon_monoxide', 'gas'];
const NOT_A_LIGHT = /heat|heater|boiler|fan|circulat|alert|pump|sprinkl|valve|charg|tesla|freezer|humidor|dehumid|outlet strip|wall connector/i;
let smokeHash = '';
async function syncSmokeAlerts() {
  const aid = 'mh_smoke_co_alerts', bid = 'mh_unlock_from_smoke_alert';
  const on = r => settings.get(r.entity_id)?.enabled !== false;
  const alarms = [...catalog.values()].filter(r => r.kind === 'binary_sensor' && SMOKE_CLASSES.includes(r.device_class));
  const lights = [...catalog.values()].filter(r => on(r) && r.platform !== 'rachio' &&
    (r.kind === 'light' || (r.kind === 'switch' && r.entity_id.startsWith('switch.') && !NOT_A_LIGHT.test(`${r.entity_id} ${r.name}`))))
    .map(r => r.entity_id).sort();
  const allLocks = [...catalog.values()].filter(r => r.kind === 'lock' && on(r));
  const front = allLocks.filter(r => /front/i.test(`${r.entity_id} ${r.name}`));
  const locks = (front.length ? front : allLocks).map(r => r.entity_id);
  const phones = [...new Set([...autoInfo.phones.map(p => p.service), ...notifyTargets()])];
  const hash = JSON.stringify([alarms.map(a => [a.entity_id, a.device_class]), lights, locks, phones, 'v1']);
  if (hash === smokeHash) return;
  if (!alarms.length || !phones.length) { smokeHash = hash; return; }
  // Android: alarm_stream channel rings through Do Not Disturb. iPhone: critical alert at full volume.
  const loud = { tag: 'mh_smoke_co', priority: 'high', ttl: 0, channel: 'alarm_stream', importance: 'high', sticky: 'true',
    clickAction: `${APP_URL}/emergency`, url: `${APP_URL}/emergency`, push: { sound: { name: 'default', critical: 1, volume: 1.0 }, 'interruption-level': 'critical' } };
  const button = locks.length ? { actions: [{ action: 'MH_UNLOCK_FRONT_DOOR', title: 'Unlock front door' }] } : {};
  const send = (title, message, extra = {}) => phones.map(t => ({ action: `notify.${t}`, continue_on_error: true, data: { title, message, data: { ...loud, ...extra } } }));
  const where = "{{ state_attr(trigger.entity_id, 'friendly_name') or trigger.entity_id }}";
  const triggers = [], choose = [];
  for (const dc of SMOKE_CLASSES) {
    const ids = alarms.filter(a => a.device_class === dc).map(a => a.entity_id);
    if (!ids.length) continue;
    triggers.push({ trigger: 'state', entity_id: ids, to: 'on', id: dc });
    triggers.push({ trigger: 'state', entity_id: ids, from: 'on', to: 'off', id: `${dc}_clear` });
    const [title, msg] = { smoke: ['🔥 SMOKE ALARM', 'The smoke alarms are going off at home. Get everyone out and call 911.'],
      carbon_monoxide: ['☠️ CARBON MONOXIDE ALARM', 'CO detected at home. Get everyone and the dogs outside into fresh air and call 911.'],
      gas: ['⚠️ GAS ALARM', 'Gas detected at home. Get out — don\'t flip switches — and call 911 from outside.'] }[dc];
    choose.push({ conditions: [{ condition: 'trigger', id: dc }], sequence: [
      ...send(title, `${msg} (${where})`, button),
      ...(lights.length ? [{ action: 'homeassistant.turn_on', target: { entity_id: lights }, continue_on_error: true }] : []) ] });
    choose.push({ conditions: [{ condition: 'trigger', id: `${dc}_clear` }], sequence: [
      { condition: 'template', value_template: `{{ ${JSON.stringify(ids)} | select('is_state', 'on') | list | count == 0 }}` },
      ...send('✅ Alarm cleared', `The ${dc === 'carbon_monoxide' ? 'CO' : dc} alarm is clear again. The lights were left on.`,
        { channel: 'Home alerts', importance: 'default', sticky: 'false', push: {} }) ] });
  }
  await haConfig('POST', 'automation', aid, { id: aid, alias: 'Alert: Smoke / CO', mode: 'queued',
    description: 'Made by the McDonald Home app — smoke, CO or gas alarm: alert every phone, turn on the lights. Change it in the app code, not here.',
    triggers, conditions: [], actions: [{ choose }] });
  if (locks.length) await haConfig('POST', 'automation', bid, { id: bid, alias: 'Unlock front door from smoke/CO alert', mode: 'single',
    description: 'Made by the McDonald Home app — the Unlock front door button on the smoke/CO alert.',
    triggers: [{ trigger: 'event', event_type: 'mobile_app_notification_action', event_data: { action: 'MH_UNLOCK_FRONT_DOOR' } }],
    conditions: [], actions: [{ action: 'lock.unlock', target: { entity_id: locks } },
      ...locks.map(l => ({ event: 'mcdonald_home_command', event_data: { entity_id: l, action: 'unlock', by: 'the smoke/CO alert', name: catalog.get(l)?.name || l } }))] });
  else await haConfig('DELETE', 'automation', bid).catch(() => {});
  smokeHash = hash;
  log(`Smoke/CO alerts saved: ${alarms.map(a => a.name).join(', ')} → ${phones.length} phone(s) (${phones.join(', ')}); ` +
      `${lights.length} lights on (${lights.join(', ')}); unlock button for ${locks.join(', ') || 'no lock'}`);
}

// ---------------------------------------------------------------- Routines
// "Heading out" / "Home for the night": when the Tesla is unplugged or plugged in (Wall Connector), the phone
// gets an alert that opens the checklist in the app. Saved into Home Assistant as automations.
const ROUTINE_FILE = process.env.ROUTINE_FILE || '/data/routines.json';
const APP_URL = String(opts.app_url || 'https://mcdonald-home-organizer.netlify.app').replace(/\/$/, '');
let routinesHash = '', routinesWarned = false;
function wallConnectorPlug() {
  return [...catalog.values()].find(r => r.kind === 'binary_sensor' && r.platform === 'tesla_wall_connector' && r.device_class === 'plug')?.entity_id
    || [...catalog.values()].find(r => r.kind === 'binary_sensor' && r.device_class === 'plug' && /tesla|wall connector|vehicle/i.test(r.entity_id + ' ' + r.name))?.entity_id;
}
async function loadRoutines() {
  const r = await sb.from('ha_routines').select('*').order('sort');
  if (r.error) { if (!routinesWarned && !/ha_routines/.test(r.error.message)) log('Reading routines:', r.error.message); routinesWarned = true; return; }
  if (!haReady) return;
  const plug = wallConnectorPlug();
  const covers = [...catalog.values()].filter(x => x.kind === 'cover' && settings.get(x.entity_id)?.enabled).map(x => x.entity_id);
  const hash = JSON.stringify([r.data, plug, covers, notifyTargets()]);
  if (hash === routinesHash) return;
  let prev = [];
  try { prev = JSON.parse(fs.readFileSync(ROUTINE_FILE, 'utf8')); } catch {}
  const made = [];
  for (const rt of r.data) {
    const trig = rt.trigger_entity || plug;
    if (!rt.enabled || !trig) continue;
    const aid = `mh_routine_${short(rt.id)}`, url = `${APP_URL}/routine/${rt.id}`;
    const items = (rt.items || []).slice(0, 4).join(', ');
    const actions = notifyTargets().map(t => ({ action: `notify.${t}`, data: { title: rt.name, message: `Tap for your checklist${items ? ` — ${items}${(rt.items || []).length > 4 ? '…' : ''}` : ''}`,
      data: { clickAction: url, url, tag: aid, priority: 'high', ttl: 0, channel: 'Routines' } } }));
    if (rt.garage_nag && covers.length) actions.push(
      { delay: '00:05:00' },
      { condition: 'state', entity_id: covers, state: 'open', match: 'any' },
      ...notifyTargets().map(t => ({ action: `notify.${t}`, data: { title: '🚗 Garage is still open', message: `It's been 5 minutes since you unplugged.`,
        data: { tag: 'mh_garage_open', priority: 'high', ttl: 0, channel: 'Home alerts', clickAction: `${APP_URL}/`, url: `${APP_URL}/`,
          actions: [{ action: 'MH_CLOSE_GARAGE', title: 'Close garage' }] } } })));
    const [sh, sm] = String(rt.start_time).split(':'), [eh, em] = String(rt.end_time).split(':');
    const conditions = [{ condition: 'time', after: `${sh}:${sm}:00`, before: `${eh}:${em}:59` }];
    if (Array.isArray(rt.days) && rt.days.length && rt.days.length < 7) conditions[0].weekday = rt.days.map(d => DAYS[d]);
    await haConfig('POST', 'automation', aid, { id: aid, alias: `Routine: ${rt.name}`, mode: 'single',
      description: 'Made by the McDonald Home app — change it in the app (More > Routines), not here.',
      triggers: [{ trigger: 'state', entity_id: trig, from: rt.trigger_to === 'on' ? 'off' : 'on', to: rt.trigger_to }],
      conditions, actions });
    made.push(aid);
  }
  // the "Close garage" button on the garage alert
  if (covers.length) {
    const aid = 'mh_close_garage_from_alert';
    await haConfig('POST', 'automation', aid, { id: aid, alias: 'Close garage from phone alert', mode: 'single',
      description: 'Made by the McDonald Home app — the Close garage button on the "Garage is still open" alert.',
      triggers: [{ trigger: 'event', event_type: 'mobile_app_notification_action', event_data: { action: 'MH_CLOSE_GARAGE' } }],
      conditions: [], actions: [{ action: 'cover.close_cover', target: { entity_id: covers } },
        ...covers.map(c => ({ event: 'mcdonald_home_command', event_data: { entity_id: c, action: 'close', by: 'the phone alert', name: catalog.get(c)?.name || c } }))] });
    made.push(aid);
  }
  for (const id of prev.filter(x => !made.includes(x))) await haConfig('DELETE', 'automation', id);
  fs.writeFileSync(ROUTINE_FILE, JSON.stringify(made));
  routinesHash = hash;
  log(`Routines saved: ${r.data.filter(x => x.enabled).map(x => x.name).join(', ') || 'none'}${plug ? '' : ' (no Tesla Wall Connector found yet — add it in Home Assistant with an Area)'}`);
}

// ---------------------------------------------------------------- Heat control (Chicken Heat)
// The app sets "on below / off above" (and optional hours). Saved into Home Assistant as one automation per
// heater, so the lamp keeps working on the Pi when the internet is down.
const HEAT_FILE = process.env.HEAT_FILE || '/data/heat.json';
let heatHash = '', heatWarned = false;
async function haConfigGet(kind, id) {
  const r = await fetch(`${HA_API}/config/${kind}/config/${id}`, { signal: AbortSignal.timeout(20e3), headers: { Authorization: `Bearer ${TOKEN}` } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Home Assistant answered ${r.status} for ${kind} ${id}`);
  return r.json();
}
// First run: copy the numbers already set in Home Assistant into the app, so nothing changes by surprise
async function heatFromHa(h) {
  const cfg = h.ha_automation_id ? await haConfigGet('automation', h.ha_automation_id) : null;
  const upd = { from_ha: true };
  const ents = t => [].concat(t.entity_id || []);
  for (const t of cfg ? (cfg.triggers || cfg.trigger || []) : []) {
    if ((t.trigger || t.platform) !== 'numeric_state' || !ents(t).includes(h.sensor_entity)) continue;
    if (t.below != null && !isNaN(+t.below)) upd.on_below = +t.below;
    if (t.above != null && !isNaN(+t.above)) upd.off_above = +t.above;
  }
  if (upd.on_below != null && upd.off_above != null && upd.off_above <= upd.on_below) { delete upd.on_below; delete upd.off_above; }
  const r = await sb.from('ha_heat_controls').update(upd).eq('id', h.id);
  if (!ok(r, 'Saving heat settings from Home Assistant')) return false;
  Object.assign(h, upd);
  log(`${h.name}: copied from Home Assistant — on below ${h.on_below}°, off above ${h.off_above}°`);
  return true;
}
async function syncHeat() {
  const r = await sb.from('ha_heat_controls').select('*').order('name');
  if (r.error) { if (!heatWarned && !/ha_heat_controls/.test(r.error.message)) log('Reading heat settings:', r.error.message); heatWarned = true; return; }
  if (!haReady) return;
  for (const h of r.data.filter(x => !x.from_ha)) await heatFromHa(h);
  const hash = JSON.stringify(r.data.map(h => [h.id, h.switch_entity, h.sensor_entity, h.ha_automation_id, h.on_below, h.off_above, h.use_hours, h.start_time, h.end_time, h.enabled]));
  if (hash === heatHash) return;
  let prev = [];
  try { prev = JSON.parse(fs.readFileSync(HEAT_FILE, 'utf8')); } catch {}
  const made = [];
  for (const h of r.data) {
    const aid = h.ha_automation_id || `mh_heat_${short(h.id)}`;
    if (!h.enabled) continue;
    const T = h.sensor_entity, SW = h.switch_entity, dom = SW.split('.')[0] === 'light' ? 'light' : 'homeassistant';
    const lo = Number(h.on_below), hi = Number(h.off_above);
    const hm = t => String(t).slice(0, 5) + ':00';
    const inHours = { condition: 'time', after: hm(h.start_time), before: hm(h.end_time) };
    const triggers = [
      { trigger: 'numeric_state', entity_id: T, below: lo },
      { trigger: 'numeric_state', entity_id: T, above: hi },
      { trigger: 'time_pattern', minutes: '/15' },
      { trigger: 'homeassistant', event: 'start' }];
    const choose = [];
    if (h.use_hours) {
      triggers.push({ trigger: 'time', at: hm(h.start_time) }, { trigger: 'time', at: hm(h.end_time) });
      choose.push({ conditions: [{ condition: 'not', conditions: [inHours] }, { condition: 'state', entity_id: SW, state: 'on' }],
        sequence: [{ action: `${dom}.turn_off`, target: { entity_id: SW } }] });
    }
    choose.push(
      { conditions: [{ condition: 'numeric_state', entity_id: T, below: lo }, ...(h.use_hours ? [inHours] : []), { condition: 'state', entity_id: SW, state: 'off' }],
        sequence: [{ action: `${dom}.turn_on`, target: { entity_id: SW } }] },
      { conditions: [{ condition: 'numeric_state', entity_id: T, above: hi }, { condition: 'state', entity_id: SW, state: 'on' }],
        sequence: [{ action: `${dom}.turn_off`, target: { entity_id: SW } }] });
    const hours = h.use_hours ? ` Only between ${String(h.start_time).slice(0, 5)} and ${String(h.end_time).slice(0, 5)} (off the rest of the day).` : '';
    await haConfig('POST', 'automation', aid, { id: aid, alias: `${h.name} by ${/coop/i.test(T) ? 'coop' : ''} temperature`.replace('by  ', 'by '), mode: 'single',
      description: `On below ${lo}°, off above ${hi}°.${hours} Re-checks every 15 minutes and after a restart. Made by the McDonald Home app — change it in the app (More > ${h.name}), not here.`,
      triggers, conditions: [], actions: [{ choose }] });
    made.push(aid);
  }
  // a heater switched off in the app: remove its automation (including the original one set up in Home Assistant)
  const gone = [...new Set([...prev, ...r.data.filter(h => !h.enabled && h.ha_automation_id).map(h => h.ha_automation_id)])].filter(x => !made.includes(x));
  for (const id of gone) await haConfig('DELETE', 'automation', id);
  fs.writeFileSync(HEAT_FILE, JSON.stringify(made));
  heatHash = hash;
  log(`Heat control saved: ${r.data.map(h => h.enabled ? `${h.name} on below ${h.on_below}° / off above ${h.off_above}°${h.use_hours ? ` (${String(h.start_time).slice(0, 5)}–${String(h.end_time).slice(0, 5)})` : ''}` : `${h.name} off (by hand only)`).join(', ') || 'none'}`);
}

// ---------------------------------------------------------------- Automations (More > Automations in the app)
// "When → Only if → Do" automations made in the app. Each is saved into Home Assistant as "Automation: <name>" so it
// runs on the Pi even when the internet is down. The master switch (and each automation's own switch) removes them from
// Home Assistant while off, so nothing can run. If the app's tables are removed (017_automations_undo.sql), every
// automation the bridge made is taken out of Home Assistant too.
const AUTO_FILE = process.env.AUTO_FILE || '/data/automations.json';
let autoHash = '', autoTable = true, autoWarned = false, autoList = [];
const autoRunsDone = new Map();     // automation id → run_request.at already handled
const autoTested = new Map();       // automation id → when a test run started (its own "ran" isn't logged twice)
const missingTable = e => /ha_automation/.test(e?.message || '') && /exist|schema cache|could not find/i.test(e?.message || '');
function autoCtx() {
  const sense = [...catalog.values()].filter(r => r.platform === 'sense' && r.kind === 'sensor' && r.device_class === 'power');
  const houseUse = sense.find(r => /energy_usage|active_usage|usage$/i.test(r.entity_id) && !/production/i.test(r.entity_id));
  const inv = [...catalog.values()].filter(r => r.platform === 'solaredge_modbus' && r.kind === 'sensor' && r.device_class === 'power' && !/meter|batter|storage/i.test(r.entity_id + ' ' + r.device_name));
  const byDev = new Map(); for (const r of inv) if (!byDev.has(r.device_name)) byDev.set(r.device_name, r);
  const gen = [...catalog.values()].filter(r => r.platform === 'generac' && r.kind === 'sensor');
  return {
    catalog: new Map([...catalog, ...monnitRows].filter(([id]) => settings.get(id)?.enabled !== false)),
    camEvents, presence: autoInfo.presence, calendars: autoInfo.calendars.map(c => c.entity_id),
    phones: autoInfo.phones.map(p => p.service), defaultPhones: notifyTargets(), scenes, appUrl: APP_URL,
    speakers: (autoInfo.speakers || []).map(s => s.entity_id), tts: (autoInfo.tts || []).find(t => /google_translate/.test(t)) || (autoInfo.tts || [])[0] || null,
    solar: [...byDev.values()].map(r => ({ entity_id: r.entity_id, unit: r.unit })), houseUse: houseUse ? { entity_id: houseUse.entity_id, unit: houseUse.unit } : null,
    generator: (gen.find(r => /_status$/.test(r.entity_id)) || gen.find(r => /status/.test(r.entity_id)))?.entity_id || null,
  };
}
// Entities used by the app's automations; null = couldn't be read
async function automationDevices() {
  const r = await sb.from('ha_automations').select('triggers, conditions, actions');
  if (!r.error) return usedEntities(r.data);
  return missingTable(r.error) ? new Set() : null;
}
// An automation that can't run (its sensor is gone or hidden for 5 minutes, or a leak sensor is offline for 30)
// → one phone alert, and another when it works again. Quiet while the master switch is off or paused.
let autoOn = false;
const autoTold = new Map();      // automation id → { kind, since, told }
async function automationHealth() {
  if (!haReady || !catalog.size || !autoHash) return;
  if (!autoOn) { autoTold.clear(); return; }
  const ctx = autoCtx(), now = Date.now(), live = new Set();
  const send = async (a, title, message) => {   // true once at least one phone got it (otherwise it's tried again)
    let sent = false;
    for (const t of notifyTargets())
      await haCall({ type: 'call_service', domain: 'notify', service: t, service_data: { title, message,
        data: { tag: `mh_autohealth_${a.id}`, priority: 'high', ttl: 0, channel: 'Home alerts', clickAction: `${APP_URL}/automations`, url: `${APP_URL}/automations` } } })
        .then(() => { sent = true; }, e => log(`Automation alert to ${t}:`, e.message));
    return sent;
  };
  for (const a of autoList) {
    if (!a.enabled) continue;
    live.add(a.id);
    const bad = troubleOf(a, ctx), was = autoTold.get(a.id);
    if (!bad) {
      autoTold.delete(a.id);
      if (was?.told) { log(`Automation working again: ${a.name}`); await send(a, '✅ Automation working again', `"${a.name}" can run again.`); }
      continue;
    }
    const t = was?.kind === bad.kind ? was : { kind: bad.kind, since: now, told: was?.told || false };
    autoTold.set(a.id, t);
    if (!t.told && now - t.since >= bad.wait * 60e3) {
      log(`Automation can't run: ${a.name} — ${bad.text}`);
      t.told = await send(a, "⚠️ An automation isn't working", `"${a.name}": ${bad.text}`);
    }
  }
  for (const id of [...autoTold.keys()]) if (!live.has(id)) autoTold.delete(id);
}
async function syncAutomations() {
  let list = [], master = { enabled: false };
  const [a, m] = await Promise.all([sb.from('ha_automations').select('*').order('created_at'), sb.from('ha_automation_master').select('*').eq('id', 1).maybeSingle()]);
  if (a.error || m.error) {
    const e = a.error || m.error;
    if (!missingTable(e)) { if (!autoWarned) log('Reading automations:', e.message); autoWarned = true; return; }   // a network hiccup: change nothing
    if (autoTable) log('Automations are not set up in the app (supabase/017_automations.sql) — none in Home Assistant');
    autoTable = false;
  } else { autoTable = true; autoWarned = false; list = a.data; master = m.data || { enabled: true }; }
  autoList = list;
  if (!haReady || !catalog.size) return;   // the device list isn't loaded yet — don't take anything out by mistake
  const on = !!master.enabled && !(master.paused_until && Date.parse(master.paused_until) > Date.now());
  autoOn = on;
  const ctx = autoCtx();
  const hash = JSON.stringify([on, list.map(x => [x.id, x.name, x.enabled, x.triggers, x.conditions, x.actions, x.cooldown_min]),
    [...ctx.catalog.keys()].sort(), [...camEvents], ctx.presence.map(p => p.entity_id), ctx.calendars, ctx.phones, ctx.speakers, ctx.tts, [...scenes.keys()], notifyTargets()]);
  if (hash !== autoHash) {
    let prev = [];
    try { prev = JSON.parse(fs.readFileSync(AUTO_FILE, 'utf8')); } catch {}
    const made = [], notes = [];
    for (const x of list) {
      if (!on || !x.enabled) continue;
      const b = buildAutomation(x, ctx);
      if (b.problems.length) notes.push({ automation_id: x.id, result: 'problem', note: b.problems.join(' · ').slice(0, 500) });
      if (!b.ready) continue;
      await haConfig('POST', 'automation', b.id, b.config);
      made.push(b.id);
    }
    // the "Lock doors" button on an automation's alert ("Close garage" is kept with the routines)
    const locks = [...ctx.catalog.values()].filter(r => r.kind === 'lock').map(r => r.entity_id);
    if (made.length && locks.length && list.some(x => (x.actions || []).some(s => s.type === 'alert' && s.button === 'lock_doors'))) {
      const hid = 'mh_lock_from_alert';
      await haConfig('POST', 'automation', hid, { id: hid, alias: 'Lock doors from phone alert', mode: 'single',
        description: 'Made by the McDonald Home app — the Lock doors button on an automation alert.',
        triggers: [{ trigger: 'event', event_type: 'mobile_app_notification_action', event_data: { action: 'MH_LOCK_DOORS' } }],
        conditions: [], actions: [{ action: 'lock.lock', target: { entity_id: locks } },
          ...locks.map(l => ({ event: 'mcdonald_home_command', event_data: { entity_id: l, action: 'lock', by: 'the phone alert', name: catalog.get(l)?.name || l } }))] });
      made.push(hid);
    }
    for (const id of prev.filter(x => !made.includes(x))) await haConfig('DELETE', 'automation', id);
    fs.writeFileSync(AUTO_FILE, JSON.stringify(made));
    if (notes.length && autoTable) await sb.from('ha_automation_runs').insert(notes);
    autoHash = hash; autoEntity.clear();
    log(`Automations saved: ${on ? `${made.length} running${list.length - made.length ? `, ${list.length - made.length} off or incomplete` : ''}` : `master switch off${master.paused_until ? ` until ${master.paused_until}` : ''} — none running`}`);
  }
  await runAutomationRequests(list, on);
}
// "Test it now" / "Run now" from the app
const autoEntity = new Map();       // HA automation config id → entity id (automation.automation_…)
async function automationEntity(cfgId) {
  if (!autoEntity.size) for (const e of await haCall({ type: 'config/entity_registry/list' })) if (e.platform === 'automation' && e.unique_id) autoEntity.set(e.unique_id, e.entity_id);
  return autoEntity.get(cfgId);
}
async function runAutomationRequests(list, on) {
  for (const x of list) {
    const rq = x.run_request; if (!rq?.at || autoRunsDone.get(x.id) === rq.at) continue;
    autoRunsDone.set(x.id, rq.at);
    let result = { at: new Date().toISOString(), ok: false, text: '' };
    if (Date.now() - Date.parse(rq.at) > 2 * 60e3) result.text = 'Too late — the house was offline';
    else if (!on) result.text = 'The master switch is off';
    else if (!x.enabled) result.text = 'This automation is off — turn it on first';
    else {
      const eid = await automationEntity(autoId(x.id)).catch(() => null);
      if (!eid) result.text = "It isn't in Home Assistant yet — check for problems below";
      else {
        try {
          await haCall({ type: 'call_service', domain: 'automation', service: 'trigger', service_data: { skip_condition: rq.skip_conditions !== false }, target: { entity_id: eid } });
          result = { ...result, ok: true, text: rq.skip_conditions !== false ? 'Ran the steps (skipping "Only if")' : 'Ran' };
          autoTested.set(x.id, Date.now());
          ok(await sb.from('ha_automation_runs').insert({ automation_id: x.id, result: 'test', note: `${result.text} — asked by ${rq.by}` }), 'Saving automation run');
        } catch (e) { result.text = e.message; }
      }
    }
    log(`Automation ${x.name}: run asked by ${rq.by} — ${result.text}`);
    ok(await sb.from('ha_automations').update({ run_request: null, run_result: result }).eq('id', x.id), 'Saving run result');
  }
}
// what each automation did, from the events its steps fire in Home Assistant
function noteAutomationRun(d) {
  if (!autoTable || !d?.id || !autoList.some(x => x.id === d.id)) return;
  const result = ['ran', 'asked', 'approved', 'declined', 'expired'].includes(d.result) ? d.result : 'ran';
  if (result === 'ran' && Date.now() - (autoTested.get(d.id) || 0) < 15e3) return;
  sb.from('ha_automation_runs').insert({ automation_id: d.id, result, note: String(d.note || '').slice(0, 300) })
    .then(r => ok(r, 'Saving automation run'));
  if (result === 'ran') logActivity({ entity_id: null, name: autoList.find(x => x.id === d.id)?.name || 'Automation', kind: 'automation', event: 'Ran', by_who: 'Automation' });
}

// ---------------------------------------------------------------- Emergency page alerts
// The "emergency" Edge Function logs every open of the fire/EMS page (and repeated wrong codes, and fire mode
// turning on) in emergency_views. Rows marked notify become a phone alert here. Quiet if 020 isn't installed.
let emergencyOff = false;
async function emergencyAlerts() {
  if (emergencyOff || !haReady) return;
  const { data, error } = await sb.from('emergency_views').select('id, at, event, ip, agent').eq('notify', true).eq('notified', false).order('id').limit(10);
  if (error) { if (/emergency_views|does not exist|schema cache/i.test(error.message)) emergencyOff = true; else log('Emergency alerts:', error.message); return; }
  for (const v of data || []) {
    const when = new Date(v.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' });
    const [title, message] = v.event === 'fire_on' ? ['🔥 Fire mode is on', `${v.agent || 'A smoke/CO alarm'} went off at ${when}. The emergency page now opens without the code.`]
      : v.event === 'fire_open' ? ['🚒 Emergency page opened', `Someone opened the house emergency page at ${when} (fire mode, no code).`]
      : v.event === 'failed' ? ['⚠️ Wrong emergency codes', `Three wrong codes were tried on the house emergency page at ${when}.`]
      : ['🚒 Emergency page opened', `Someone opened the house emergency page with the code at ${when}.`];
    for (const t of notifyTargets()) {
      await haCall({ type: 'call_service', domain: 'notify', service: t, service_data: { title, message,
        data: { tag: `mh_emergency_${v.id}`, priority: 'high', ttl: 0, channel: 'Home alerts', clickAction: `${APP_URL}/emergency`, url: `${APP_URL}/emergency` } } })
        .catch(e => log(`Emergency alert to ${t}:`, e.message));
    }
    ok(await sb.from('emergency_views').update({ notified: true }).eq('id', v.id), 'Marking emergency alert sent');
    log(`Emergency page alert sent: ${v.event}`);
  }
}

// ---------------------------------------------------------------- Unlock PIN lockouts
// 022_unlock_pin.sql logs 5 wrong unlock PINs in a row in pin_alerts. Each becomes a phone alert. Quiet if 022 isn't installed.
let pinOff = false;
async function pinAlerts() {
  if (pinOff || !haReady) return;
  const { data, error } = await sb.from('pin_alerts').select('id, at, email').eq('notified', false).order('id').limit(10);
  if (error) { if (/pin_alerts|does not exist|schema cache/i.test(error.message)) pinOff = true; else log('PIN alerts:', error.message); return; }
  for (const v of data || []) {
    const when = new Date(v.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' });
    for (const t of notifyTargets()) {
      await haCall({ type: 'call_service', domain: 'notify', service: t, service_data: { title: '⚠️ Wrong unlock PINs',
        message: `5 wrong PINs were entered for ${v.email} at ${when}. Unlocking is blocked for that person for 15 minutes.`,
        data: { tag: `mh_pin_${v.id}`, priority: 'high', ttl: 0, channel: 'Home alerts', clickAction: `${APP_URL}/activity`, url: `${APP_URL}/activity` } } })
        .catch(e => log(`PIN alert to ${t}:`, e.message));
    }
    ok(await sb.from('pin_alerts').update({ notified: true }).eq('id', v.id), 'Marking PIN alert sent');
    log(`Unlock PIN lockout alert sent for ${v.email}`);
  }
}

// ---------------------------------------------------------------- Tools on loan (024_tool_loans.sql)
// One phone alert when borrowed tools are past due (9 am to 8 pm), again every 7 days while they're still out. Quiet if 024 isn't installed.
async function toolAlerts() {
  if (!haReady) return;
  const local = o => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', ...o }).format(new Date());
  const hour = Number(local({ hour: '2-digit', hourCycle: 'h23' })), today = local({ year: 'numeric', month: '2-digit', day: '2-digit' });
  if (hour < 9 || hour >= 20) return;
  const { data, error } = await sb.from('tool_loans').select('id, borrower, due_on, overdue_notified_on, tools(name, code)').is('returned_at', null).lt('due_on', today).order('due_on').limit(100);
  if (error) { if (!/does not exist|schema cache/i.test(error.message)) log('Tool alerts:', error.message); return; }
  const days = d => Math.round((Date.parse(today) - Date.parse(d)) / 864e5);
  const list = (data || []).filter(l => l.tools && (!l.overdue_notified_on || days(l.overdue_notified_on) >= 7));
  if (!list.length) return;
  const line = l => `${l.borrower} has ${l.tools.name}, ${days(l.due_on)} day${days(l.due_on) === 1 ? '' : 's'} overdue`;
  const path = list.length === 1 ? `/t/${list[0].tools.code}` : '/tools';
  let sent = 0;
  for (const t of notifyTargets()) {
    await haCall({ type: 'call_service', domain: 'notify', service: t, service_data: { title: list.length === 1 ? '🔧 Tool overdue' : `🔧 ${list.length} tools overdue`,
      message: list.map(line).join('\n'), data: { tag: 'mh_tools_overdue', channel: 'Home alerts', clickAction: `${APP_URL}${path}`, url: `${APP_URL}${path}` } } })
      .then(() => { sent++; }, e => log(`Tool alert to ${t}:`, e.message));
  }
  if (!sent) return;
  ok(await sb.rpc('tool_loans_alerted', { loan_ids: list.map(l => l.id), sent_on: today }), 'Marking tool alert sent');
  log(`Overdue tool alert sent: ${list.length}`);
}

const every = (ms, fn) => setInterval(() => fn().catch(e => log(e.message)), ms);

// ---------------------------------------------------------------- Start
log(`McDonald Home Bridge ${VERSION} starting`);
if (!TOKEN) log('No Home Assistant token found — check that the add-on has Home Assistant API access.');
await signIn();
await startHa();
every(2e3, pollCommands);
every(3e3, flush);
every(60e3, heartbeat);
every(15e3, runOffTimers);
every(60e3, loadSettings);
every(60e3, snapshotRound);
every(3600e3, cleanup);
every(3e3, flushActivity);
every(600e3, recordReadings);
setTimeout(() => recordReadings().catch(e => log('History:', e.message)), 20e3);
every(6 * 3600e3, cleanupHistory);
every(3600e3, async () => { if (haReady) await buildCatalog(); });
setTimeout(async () => { try { await seedScenes(); await loadScenes(); } catch (e) { log('Scenes:', e.message); } }, 5000);
every(30e3, loadScenes);
every(30e3, loadRoutines);
setTimeout(() => loadRoutines().catch(e => log('Routines:', e.message)), 8000);
every(30e3, syncHeat);
every(15e3, syncAutomations);
every(60e3, automationHealth);
every(10e3, emergencyAlerts);
every(10e3, pinAlerts);
every(10 * 60e3, toolAlerts);
setTimeout(() => toolAlerts().catch(e => log('Tool alerts:', e.message)), 30e3);
setTimeout(() => syncAutomations().catch(e => log('Automations:', e.message)), 12000);
setTimeout(() => syncHeat().catch(e => log('Heat control:', e.message)), 10000);
if (useMonnit) { monnitRound().catch(e => log('Monnit:', e.message)); every(5 * 60e3, monnitRound); }
if (GW_IP) { let fails = 0;
  every(60e3, () => modbusRound().then(() => { fails = 0; }, e => { if (++fails === 3) log(`Monnit gateway at ${GW_IP}: ${e.message} — is the MODBUS interface turned on and the IP right?`); }));
  setTimeout(() => modbusRound().catch(e => log(`Monnit gateway at ${GW_IP}:`, e.message)), 15e3); }
else log('Monnit not set up (add the iMonnit API key ID and secret on the Configuration tab to turn it on)');
heartbeat().catch(() => {});
