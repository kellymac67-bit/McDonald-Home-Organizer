// McDonald Home Bridge — turns an automation made in the app ("When → Only if → Do") into a Home Assistant automation.
// Pure translation, no network: bridge.js calls buildAutomation() and saves the result into Home Assistant.
//
// Safety rule, enforced here (and again by the database): an automation may LOCK the door and CLOSE the garage on its
// own, but never unlock or open them. The only way to unlock/open is an "ask" step: a phone alert with a button that
// works for a few minutes and then expires.

export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export const short = id => String(id).replace(/-/g, '');
export const autoId = id => `mh_auto_${short(id)}`;

// user text never becomes a Home Assistant template
const plain = (s, max = 200) => String(s ?? '').replace(/[{}%#]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
const num = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
const hms = min => { const m = Math.max(0, Math.round(Math.abs(min))); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:00`; };
const clock = t => /^\d{1,2}:\d{2}$/.test(String(t || '')) ? `${String(t).padStart(5, '0')}:00` : null;
const days = d => Array.isArray(d) ? [...new Set(d.map(Number).filter(x => x >= 0 && x <= 6))].sort() : [];
const forOf = m => { const v = num(m, 0, 1440); return v ? { for: hms(v) } : {}; };
const NOT_BAD = ['unavailable', 'unknown'];
// buttons an alert can carry — both only lock or close (the bridge keeps a small automation for each)
export const BUTTONS = { close_garage: { action: 'MH_CLOSE_GARAGE', title: 'Close garage' }, lock_doors: { action: 'MH_LOCK_DOORS', title: 'Lock doors' } };

// ctx: { catalog: Map(entity_id → row), camEvents: Map(camera entity → [{ entity_id, domain, dc }]), presence: [{ entity_id, kind }],
//        calendars: [entity_id], phones: [notify service], defaultPhones: [notify service], scenes: Map(id → scene),
//        solar: [{ entity_id, unit }], houseUse: { entity_id, unit } | null, generator: entity_id | null, appUrl }
export function buildAutomation(a, ctx) {
  const problems = [];
  const has = (id, kinds) => { const r = ctx.catalog.get(id); return !!r && (!kinds || kinds.includes(r.kind)); };
  const nameOf = id => ctx.catalog.get(id)?.name || id;
  const aid = autoId(a.id), name = plain(a.name, 60) || 'Automation';
  const by = `Automation: ${name}`;
  const phones = list => { const ok = (Array.isArray(list) ? list : []).filter(p => ctx.phones.includes(p)); return ok.length ? ok : ctx.defaultPhones; };
  const valTpl = "{{ (trigger.to_state.state | float | round(0) | int) if (trigger is defined and trigger.to_state is defined and trigger.to_state and trigger.to_state.state | is_number) else (trigger.to_state.state if (trigger is defined and trigger.to_state is defined and trigger.to_state) else '') }}";
  let whereTpl = "{{ 'test run' }}";   // [where] = the name of the trigger that started it (set below)
  const fill = s => plain(s, 300).replace(/\[value\]/gi, valTpl).replace(/\[time\]/gi, "{{ now().strftime('%-I:%M %p') }}").replace(/\[where\]/gi, () => whereTpl);
  const event = (result, note = '') => ({ event: 'mcdonald_home_automation', event_data: { id: a.id, result, note } });

  // ---------- When
  const triggers = [], perTrigger = [];
  (a.triggers || []).forEach((t, i) => {
    const id = `t${i}`; let out = [];
    const onlyDays = d => { const dd = days(d); if (dd.length && dd.length < 7) perTrigger.push({ id, cond: { condition: 'time', weekday: dd.map(x => DAYS[x]) } }); };
    switch (t.type) {
      case 'time': { const at = clock(t.at); if (at) { out = [{ trigger: 'time', at }]; onlyDays(t.days); } break; }
      case 'sun': {
        if (!['sunset', 'sunrise'].includes(t.event)) break;
        const off = num(t.offset ?? 0, -240, 240) ?? 0;
        out = [{ trigger: 'sun', event: t.event, offset: `${off < 0 ? '-' : ''}${hms(off)}` }]; onlyDays(t.days); break;
      }
      case 'presence': {
        const persons = ctx.presence.filter(p => p.kind === 'person').map(p => p.entity_id);
        const to = t.to === 'away' ? 'away' : 'home';
        if (t.who === 'first' || t.who === 'last')
          out = [{ trigger: 'numeric_state', entity_id: 'zone.home', ...(t.who === 'first' ? { above: 0 } : { below: 1 }), ...forOf(t.for_min) }];
        else {
          const ents = t.who === 'anyone' ? persons : ctx.presence.some(p => p.entity_id === t.who) ? [t.who] : [];
          if (ents.length) out = [to === 'home'
            ? { trigger: 'state', entity_id: ents, to: 'home', not_from: NOT_BAD, ...forOf(t.for_min) }
            : { trigger: 'state', entity_id: ents, from: 'home', not_to: NOT_BAD, ...forOf(t.for_min) }];
        }
        break;
      }
      case 'state': {
        const ok = ['on', 'off', 'open', 'closed', 'locked', 'unlocked'];
        if (has(t.entity) && ok.includes(t.to)) out = [{ trigger: 'state', entity_id: t.entity, to: t.to, not_from: NOT_BAD, ...forOf(t.for_min) }];
        break;
      }
      case 'reading': {
        const v = num(t.value, -1e6, 1e6);
        if (has(t.entity, ['sensor', 'climate']) && v != null && ['below', 'above'].includes(t.op)) {
          const climate = ctx.catalog.get(t.entity).kind === 'climate';
          out = [{ trigger: 'numeric_state', entity_id: t.entity, ...(climate ? { attribute: 'current_temperature' } : {}), [t.op]: v, ...forOf(t.for_min) }];
        }
        break;
      }
      case 'camera': {
        const ev = ctx.camEvents.get(t.camera) || [];
        const events = dc => ev.filter(e => e.domain === 'event' && e.dc === dc).map(e => e.entity_id);
        const bins = ev.filter(e => e.domain === 'binary_sensor').map(e => e.entity_id);
        const act = ev.filter(e => e.domain === 'sensor').map(e => e.entity_id);
        if (t.what === 'doorbell') { const d = events('doorbell'); if (d.length) out = [{ trigger: 'state', entity_id: d, not_from: NOT_BAD, not_to: NOT_BAD }]; }
        else if (t.what === 'still') {
          const m = num(t.for_min, 1, 1440) || 30, mot = events('motion');
          if (bins.length) out.push({ trigger: 'state', entity_id: bins, to: 'off', for: hms(m) });
          else if (mot.length || act.length) out.push({ trigger: 'state', entity_id: mot.length ? mot : act, to: null, for: hms(m) });
        } else {
          const mot = events('motion');
          if (mot.length) out.push({ trigger: 'state', entity_id: mot, not_from: NOT_BAD, not_to: NOT_BAD });
          if (bins.length) out.push({ trigger: 'state', entity_id: bins, to: 'on' });
          if (!out.length && act.length) out.push({ trigger: 'state', entity_id: act, not_from: NOT_BAD, not_to: NOT_BAD });
        }
        break;
      }
      case 'generator': {
        if (!ctx.generator) break;
        const st = `states('${ctx.generator}') | lower`;
        out = [{ trigger: 'template', value_template: t.to === 'stopped' ? `{{ 'ready' in ${st} }}` : `{{ 'running' in ${st} }}`, for: '00:01:00' }];
        break;
      }
      case 'surplus': {
        const w = num(t.watts, 50, 100000);
        if (!ctx.solar.length || !ctx.houseUse || w == null) break;
        const W = e => `(states('${e.entity_id}') | float(0)${/kw/i.test(e.unit || '') ? ' * 1000' : ''})`;
        const tpl = `{{ (${ctx.solar.map(W).join(' + ')}) - ${W(ctx.houseUse)} ${t.op === 'below' ? '<' : '>'} ${w} }}`;
        out = [{ trigger: 'template', value_template: tpl, ...forOf(t.for_min ?? 10) }];
        break;
      }
      case 'calendar': {
        if (!ctx.calendars.includes(t.entity)) break;
        const off = num(t.offset ?? 0, -10080, 10080) ?? 0;
        out = [{ trigger: 'calendar', event: t.event === 'end' ? 'end' : 'start', entity_id: t.entity, offset: `${off < 0 ? '-' : ''}${hms(off)}` }];
        const kw = String(t.contains || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').trim().slice(0, 40);
        if (kw) perTrigger.push({ id, cond: { condition: 'template', value_template: `{{ '${kw}' in (trigger.calendar_event.summary | default('') | lower) }}` } });
        break;
      }
    }
    if (!out.length) problems.push(`"When" #${i + 1} (${t.type}) — device or setting not found`);
    for (const o of out) triggers.push({ ...o, id });
  });

  const quote = s => String(s).replace(/['"\\]/g, '').trim();
  const where = (a.triggers || []).map((t, i) => [`t${i}`, quote(plain(t.call, 40) || plain(nameOf(t.entity || t.camera || ''), 40))]).filter(([, v]) => v);
  if (where.length) whereTpl = `{{ {${where.map(([k, v]) => `'${k}': '${v}'`).join(', ')}}.get(trigger.id, 'test run') if trigger is defined and trigger.id is defined else 'test run' }}`;

  // ---------- Only if
  const condOf = (c, where) => {
    switch (c.type) {
      case 'sun': return c.is === 'light' ? { condition: 'sun', after: 'sunrise', before: 'sunset' }
        : { condition: 'or', conditions: [{ condition: 'sun', after: 'sunset' }, { condition: 'sun', before: 'sunrise' }] };
      case 'time': {
        const x = { condition: 'time' }, af = clock(c.after), bf = clock(c.before), dd = days(c.days);
        if (af) x.after = af; if (bf) x.before = bf; if (dd.length && dd.length < 7) x.weekday = dd.map(d => DAYS[d]);
        return Object.keys(x).length > 1 ? x : null;
      }
      case 'state': return has(c.entity) && ['on', 'off', 'open', 'closed', 'locked', 'unlocked'].includes(c.is) ? { condition: 'state', entity_id: c.entity, state: c.is } : null;
      case 'reading': {
        const v = num(c.value, -1e6, 1e6);
        if (!has(c.entity, ['sensor', 'climate']) || v == null || !['below', 'above'].includes(c.op)) return null;
        return { condition: 'numeric_state', entity_id: c.entity, ...(ctx.catalog.get(c.entity).kind === 'climate' ? { attribute: 'current_temperature' } : {}), [c.op]: v };
      }
      case 'presence': {
        if (c.who === 'someone' || c.who === 'nobody') return { condition: 'numeric_state', entity_id: 'zone.home', ...(c.who === 'someone' ? { above: 0 } : { below: 1 }) };
        if (!ctx.presence.some(p => p.entity_id === c.who)) return null;
        const home = { condition: 'state', entity_id: c.who, state: 'home' };
        return c.is === 'away' ? { condition: 'not', conditions: [home] } : home;
      }
    }
    problems.push(`${where} — unknown`); return null;
  };
  const conditions = [];
  (a.conditions || []).forEach((c, i) => { const x = condOf(c, `"Only if" #${i + 1}`); if (x) conditions.push(x); else problems.push(`"Only if" #${i + 1} (${c.type}) — device or setting not found`); });
  for (const { id, cond } of perTrigger)
    conditions.push({ condition: 'or', conditions: [{ condition: 'not', conditions: [{ condition: 'trigger', id }] }, cond] });

  // ---------- Do
  const actions = [event('ran', "{{ trigger.description if trigger is defined and trigger.description is defined else 'Run from the app' }}")];
  let did = 0;
  (a.actions || []).forEach((s, i) => {
    const before = actions.length, n = i + 1;
    switch (s.type) {
      case 'switch': {
        const ids = (s.entities || []).filter(id => has(id, ['switch', 'light']));
        if (ids.length) actions.push({ action: `homeassistant.turn_${s.to === 'off' ? 'off' : 'on'}`, target: { entity_id: ids } });
        break;
      }
      case 'flash': {
        const ids = (s.entities || []).filter(id => has(id, ['switch', 'light'])), times = num(s.times ?? 3, 1, 10) || 3;
        if (ids.length) actions.push({ repeat: { count: times, sequence: [
          { action: 'homeassistant.toggle', target: { entity_id: ids } }, { delay: '00:00:01' },
          { action: 'homeassistant.toggle', target: { entity_id: ids } }, { delay: '00:00:01' }] } });
        break;
      }
      case 'scene': {
        const sc = ctx.scenes.get(s.scene_id), btn = sc?.mode === 'single' ? 'run' : s.btn === 'off' ? 'off' : 'on';
        if (sc) actions.push({ action: 'script.turn_on', target: { entity_id: `script.mh_scene_${short(sc.id)}_${btn}` } });
        break;
      }
      case 'thermostat': {
        const row = ctx.catalog.get(s.entity);
        if (!row || row.kind !== 'climate') break;
        const t = num(s.temperature, 40, 90);
        if (t != null) actions.push({ action: 'climate.set_temperature', target: { entity_id: s.entity }, data: { temperature: t } });
        if (s.preset === 'eco' || s.preset === 'none') {
          const eco = (row.attributes?.preset_modes || []).find(p => /eco/i.test(p));
          if (s.preset === 'none' || eco) actions.push({ action: 'climate.set_preset_mode', target: { entity_id: s.entity }, data: { preset_mode: s.preset === 'eco' ? eco : 'none' } });
        }
        break;
      }
      case 'lock': case 'close': {
        const kind = s.type === 'lock' ? 'lock' : 'cover';
        if (!has(s.entity, [kind])) break;
        actions.push({ action: s.type === 'lock' ? 'lock.lock' : 'cover.close_cover', target: { entity_id: s.entity } },
          { event: 'mcdonald_home_command', event_data: { entity_id: s.entity, action: s.type, by, name: nameOf(s.entity) } });
        break;
      }
      case 'ask': {
        const kind = s.what === 'unlock' ? 'lock' : s.what === 'open' ? 'cover' : null;
        if (!kind || !has(s.entity, [kind])) break;
        const yes = `MH_ASK_${short(a.id)}_${n}_YES`, no = `MH_ASK_${short(a.id)}_${n}_NO`, tag = `mh_ask_${short(a.id)}_${n}`;
        const wait = num(s.wait_min ?? 10, 1, 60) || 10, verb = s.what === 'unlock' ? 'Unlock' : 'Open';
        const q = plain(s.question, 120) || `${verb} ${nameOf(s.entity)}?`;
        actions.push(
          ...phones(s.to).map(p => ({ action: `notify.${p}`, data: { title: q, message: `${name} is asking. This button works for ${wait} minutes.`,
            data: { tag, priority: 'high', ttl: 0, channel: 'Home alerts', clickAction: `${ctx.appUrl}/`, url: `${ctx.appUrl}/`,
              actions: [{ action: yes, title: verb, authenticationRequired: true }, { action: no, title: 'No' }] } } })),
          event('asked', q),
          { wait_for_trigger: [{ trigger: 'event', event_type: 'mobile_app_notification_action', event_data: { action: yes } },
                               { trigger: 'event', event_type: 'mobile_app_notification_action', event_data: { action: no } }],
            timeout: hms(wait), continue_on_timeout: true },
          { choose: [
            { conditions: [{ condition: 'template', value_template: `{{ wait.trigger is not none and wait.trigger.event.data.action == '${yes}' }}` }],
              sequence: [{ action: s.what === 'unlock' ? 'lock.unlock' : 'cover.open_cover', target: { entity_id: s.entity } },
                { event: 'mcdonald_home_command', event_data: { entity_id: s.entity, action: s.what, by: `${by} (you tapped ${verb})`, name: nameOf(s.entity) } },
                event('approved', `${verb} ${nameOf(s.entity)}`)] },
            { conditions: [{ condition: 'template', value_template: `{{ wait.trigger is not none }}` }], sequence: [event('declined', q)] }],
            default: [event('expired', q), ...phones(s.to).map(p => ({ action: `notify.${p}`, data: { message: 'clear_notification', data: { tag } } }))] });
        break;
      }
      case 'alert': {
        const msg = fill(s.message); if (!msg) break;
        actions.push(...phones(s.to).map(p => ({ action: `notify.${p}`, data: { title: fill(s.title) || name, message: msg,
          data: { tag: `mh_auto_${short(a.id)}`, priority: 'high', ttl: 0, channel: 'Automations', clickAction: `${ctx.appUrl}/automation/${a.id}`, url: `${ctx.appUrl}/automation/${a.id}`,
            ...(BUTTONS[s.button] ? { actions: [BUTTONS[s.button]] } : {}) } } })));
        break;
      }
      case 'speak': {
        const spk = (s.speakers || []).filter(x => (ctx.speakers || []).includes(x)), msg = fill(s.message);
        if (!spk.length || !msg) break;
        if (!ctx.tts) { problems.push(`Step ${n} (speak) — no text-to-speech in Home Assistant (add "Google Translate text-to-speech")`); break; }
        const vol = num(s.volume, 10, 100);
        if (vol) actions.push({ action: 'media_player.volume_set', target: { entity_id: spk }, data: { volume_level: vol / 100 }, continue_on_error: true });
        actions.push({ action: 'tts.speak', target: { entity_id: ctx.tts }, data: { media_player_entity_id: spk, message: msg, cache: false }, continue_on_error: true });
        break;
      }
      case 'snapshot': if (has(s.camera, ['camera'])) actions.push({ event: 'mcdonald_home_snapshot', event_data: { entity_id: s.camera, by } }); break;
      case 'wait': { const m = num(s.min, 1, 720); if (m) actions.push({ delay: hms(m) }); break; }
      case 'check': { const c = s.cond && condOf(s.cond, `Step ${n}`); if (c) actions.push(c); break; }
    }
    if (actions.length === before) problems.push(`Step ${n} (${s.type}) — device or setting not found`);
    else if (!['wait', 'check'].includes(s.type)) did++;
  });
  const cool = num(a.cooldown_min, 1, 1440);
  if (cool) actions.push({ delay: hms(cool) });   // mode single: further triggers are ignored until this ends

  const ready = triggers.length > 0 && did > 0;
  return {
    id: aid, ready, problems,
    config: { id: aid, alias: by, mode: 'single', max_exceeded: 'silent',
      description: 'Made by the McDonald Home app (More > Automations) — change it in the app, not here.',
      triggers, conditions, actions },
  };
}

// Every Home Assistant entity the automations mention (triggers, conditions and steps)
export function usedEntities(list) {
  const out = new Set();
  const walk = v => {
    if (typeof v === 'string') { if (/^[a-z_]+\.[a-z0-9_]+$/.test(v)) out.add(v); }
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  for (const a of list || []) walk([a.triggers, a.conditions, a.actions]);
  return out;
}

// Why an automation can't start, or null. wait = minutes it must last before anyone is told.
export function troubleOf(a, ctx) {
  const b = buildAutomation(a, ctx);
  if (!b.ready || b.problems.some(p => p.startsWith('"When"')))
    return { kind: 'missing', wait: 5, text: 'a device it needs is missing or hidden. Check More → Home devices & cameras (Include hidden devices).' };
  const off = (a.triggers || []).map(t => ctx.catalog.get(t.entity)).find(r => r?.device_class === 'moisture' && r.state === 'unavailable');
  return off ? { kind: 'offline', wait: 30, text: `${off.name} is offline, so it can't warn you about water. Check its battery.` } : null;
}
