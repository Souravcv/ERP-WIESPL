// Item families: similar store items under one name (all MCBs, all copper fittings, all lugs), whatever their make, size
// or spelling. A new item gets its family from its name; people can change it on the item or on #/item-families.
import { db, tx, audit } from './db.js';
import { HttpError } from './crud.js';

// First rule that fits wins, so the special ones stand above the general ones. The spellings are those found in the store.
const RULES = [
  // names that also hold the word of another family
  ['Flooring', /curdlee|simpurity|so[mn]p?lan|welding rod.*plume|item# ?welding rod/],
  ['Welding & brazing', /^welding|brazz?ing|nozzle without/],
  ['L angles', /^l angle/],
  ['Packing material', /^packing/],
  ['C sections & C channels', /^glass support.*c section/],
  ['Cable trays, ties & casing', /cable tray|coupler plate|cover pre/],
  ['Hinges', /\bhinges?\b(?!.*screw)/],
  ['Door hardware', /^control panel.*hinge|^door (hinges|frame screw)|magneti.* lock|door lock/],
  ['Doors', /^aluminium construction/],
  ['Puf panels', /^smart p.. panel/],
  ['Refrigeration valves & parts', /expans.*(valve|coil)/],
  ['HEPA & other filters', /pre & fine/],
  ['Power supplies, transformers & PCBs', /harmonic filter/],
  ['Computers, printers & network', /zebronic|d-link/],
  ['Glass', /switchable flim/],
  ['Tools & machines', /^rivi?t gun|^silicon gun|^measuring|^megnitc|^tools? /],
  // work, not material
  ['Installation, supply & services', /^installation |^supply of|laber charges|servicing|^validation|robotic hvac|development for|automation set/],
  ['Stickers, printing & labels', /sticker|printing|^printer|label|ink ribbon|cable id printer|lable|platen roller|lamination|connector number tag|casio kl/],
  // hospital equipment and rooms
  ['Scrub sinks & parts', /scrub (sink|manual|auto|foot|mi)|bay .*scrub|surgical scrub|soap dispense|solenoid valve.*scrub|scrub water/],
  ['Pendants & OT lights', /pendant|double dome/],
  ['X-ray film viewers', /flim viewer|film viewer|x-ray.*viewer/],
  ['Pass boxes', /pass bo/],
  ['Clocks & timers', /clock|rtc\b/],
  ['MGPS sensors & parts', /mgps/],
  // digital control: before relays, sensors and wires
  ['R&D – ESP32, Raspberry Pi & modules', /\besp ?-?(32|\d|s\b|eth|board|dev|\b)|raspb|\brpi\b|^r ?\d+\b.*(crate|cable|case|robot|keyboard|usb|hdmi|etzin|retzin|bluedart|beete|petronas)|waveshare|wave share|modbus|geekw|jumper wire|mother ?board|optocoupler|channel relay module|ttl to|micro sd|sandisk|infrared sensor|relay module|wifi relay|lm\d+.* module|dev module|r ?& ?d dep/],
  ['Digital meters, PLC & controllers', /digital meter|^plc|sub-zero controller|munti function|multi ?function meter|data logger|thyristor controller|chsmart|touch switch/],
  ['Control panels & touch screens', /control panel|^touch |column panel|^key control|ss com bo|shram bo|monitor(?!ai)\b.*(inch|led|panel)|^neuro|backlight/],
  ['Computers, printers & network', /lnovo|lenovo|acer |laptop|wifi router|wireless router|d ?port switch|hdmi|usb|keyboard|cordless|computer cord|^mp hdal/],
  // air handling
  ['HEPA & other filters', /hepa(?! (pressure|studd|sensor))|(pre|fine|carbon|cassettes?)( ?& ?\w+)?( co[mb]bi)? filter|cassettes filter|filter frame|\bcover pre/],
  ['HEPA studs & pressure tubing', /hepa studd|pressure pipe/],
  ['Sensors & pressure gauges', /sensor|pressure (meter|monitor|switch)|honeywell|anemometer|indicater|thermosat|hp switch/],
  ['Fire dampers & actuators', /fire damper|damper actuator|actuators/],
  ['Duct, riser & diffuser dampers', /damper/],
  ['Grilles & diffusers', /gril|diffuser/],
  ['Plenums', /plenum/],
  ['Humidifiers & heaters', /humidif|humisteam|stram|strem|steam|heater/],
  ['Outdoor, indoor & condensing units', /out ?door unit|indoor unit|compressor|^comp /],
  ['AHU units & parts', /\bahu\b|\bcoil h|hr coil|plug fan|impeller|insulated ahu|air steriliser/],
  ['Fans & motors', /^cg|\bfan\b|mot[eo]r(?!.*(circuit|breaker))|blower|pully/],
  ['VFD drives', /vfd/],
  // refrigeration
  ['Copper fittings', /copper fitting|copper u bend|flair nut|brass fitting|nozzle brass|hose brass/],
  ['Copper pipes', /copper pipe (soft|hard)/],
  ['Insulation', /insulation(?! tape)|hitlone/],
  ['Refrigeration valves & parts', /e ?x? ?valve|thermostaic|soleniod|solenoid|sight glass|drier|charging|shut off|split valve|gauge manifold|e coil|valve nrv/],
  ['Gases & cylinders', /\bgas\b|nitrogen|cylinder o|co ?2? nozzle|butane/],
  ['Ducting material', /duct|hanging slotted|silver tape|hvac material/],
  // electrical
  ['MCB, MCCB & circuit breakers', /\bmcb (schn|legr|siem)|mcb pole|\bmcb\b(?!.*channel)|mccb|circuit breaker|gv ?2|add on block|changeover|phase preventer/],
  ['Contactors & relays', /contactor|contector|relay|overload|\bvg\b.*block|\bcfr\b|teknic relay/],
  ['Push buttons, switches & lamps', /no element|no nc top|push button|switch|indicator lamp|^cam\b|rotary handle/],
  ['Lugs', /^lugs?\b|^non[ -]*(insulated )?.*lug|^non[ -]*insul|lugs/],
  ['Connectors & terminals', /con+[ten]*[ce]c?t[eo]r|connecter|terminal|netural link|earthing link|din drill|\bpg gland|strip way|bas bar|coupler plate/],
  ['Fuses', /\bfuse/],
  ['Power supplies, transformers & PCBs', /smps|power supply|transfarmer|\bpcb|capacitor|diode|triac|\bpot k|humidity sensor|insulator|air charger|adapt[oe]r/],
  ['Wires & cables', /\bwire (cable|\d)|core .*(wire|cable)|polycab (make )?(wire|\d)|polycab.*core|ht cable|shielded|cable wire|finole/],
  ['Cable trays, ties & casing', /cable tray|cable tie|cable (cover|stand)|cassing|spiral sleeve|feru?el|condict pipe|electical pvc|electrical pvc/],
  ['Lights & chokes', /hplder|tube ?light|light|choke|\bsky\b|tube h[ol]+|patti led|\bled\b|rod somlan/],
  ['Sockets & modular plates', /socket|module plate|roma|modi|elcom/],
  // structure, sheets and panels
  ['Doors', /^door frame|swing door|hermetic|single lea[df]|construction wdd|aluminium construction|automatic hydraulic|sliding door|door glass|^glass door|hydraulic double/],
  ['Door drop seals', /drop seal/],
  ['Door hardware', /door|dorma|dorset|hinge|tower bolt|lock|floor spring/],
  ['Puf panels', /puf+ panel|panel puff|pir panel|smart pip|celling panel|control panel insert/],
  ['Puf chemicals', /polyol|puf (ch?e?a?mical|cemical)|polunate|cemical|hardener/],
  ['Coving & risers', /coving|riser|° ?(inner|outer)?|degree/],
  ['Lead sheet & lead glass', /^lead/],
  ['Acrylic sheets', /acrylic/],
  ['Glass', /glass|with logo|venetian|switchable flim|re canvas/],
  ['SS sheets', /ss sheet|sheet ss|ss ?-?304.*sheet|^ss sheet/],
  ['GI & coated sheets', /^coil - |sheet gi|gi (sheet|plate|tar)|jsw|coil (optical|front)|\bg i sheet/],
  ['Aluminium sheets & sections', /\balu\b|alu\.|alumini?um|^al /],
  ['Plywood & boards', /ply ?wood|flywood|writing board/],
  ['Flooring', /flooring|curdlee|simpurity|eco (matt|vinyl)|vinyl/],
  ['L angles', /l angle/],
  ['C sections & C channels', /\bc[ -]*(channel|section|support)/],
  ['Foundations, sections & supports', /foundation|section|secton|sup+o[r]?t|zed |^s hook|\bstorage gi|t[ -]?sect/],
  ['Rubber gaskets & profiles', /rubber|gasket|stopper|glazing|vibratio/],
  ['PVC & UPVC pipes', /upvc|pvc/],
  // fixing, tools and consumables
  ['Nuts, bolts & washers', /\bbolt|\bnut\b|washer|\bstud|wed study|thre?a?de?d? rod|he ?x? bolt|brass he|thread rod/],
  ['Screws, fasteners & rivets', /screw|fast?ner|fasner|rivi?t|rawal|clamp ms|hose clamp/],
  ['Welding & brazing', /weld|braz|mig |argon|spatter|hose .*torch|cutting torch|pana no|solder|solding/],
  ['Drill, hammering & tap bits', /bit\b|holsaw|^tap\b/],
  ['Cutting & grinding wheels', /wheel|zigsaw blade/],
  ['Packing material', /packing|air bubble|\bpacking/],
  ['Tapes', /\btape\b(?!.*measur)|two way/],
  ['Silicon, adhesives, sprays & polish', /texobond|silicon|spray|polish|colin|terpent|thinner|cleaning|silica|clear neutral/],
  ['Tools & machines', /machine|tool|gun\b|measur|distance|clamp meter|vernier|hammer|bender|duster|cutter|vaccum pump|jet pump|\bcramp/],
  ['Safety & uniforms', /\bppe\b|gloves|uniform|unifrom/],
  ['Bearings', /bearing/],
];
const PLACES = /\b(hospital)\b/g;
const CAT = { 'Raw Material': 'Other raw material' };

export function familyOf(name, category) {
  const n = ` ${String(name || '').toLowerCase()} `.replace(/[()_,;:+*"'/\\]+/g, ' ').replace(PLACES, ' ').replace(/\s+/g, ' ').trim();
  // the same name without sizes, for rules such as "bay … scrub" or "control panel"
  const bare = n.replace(/\b\d[\d.]*\s?(mm|mtr|inch|sq|x|v|w|a|amp|tr|cfm)?\b/g, ' ').replace(/\s+/g, ' ').trim();
  const hit = RULES.find(([, re]) => re.test(n)) || RULES.find(([, re]) => re.test(bare));
  return hit ? hit[0] : CAT[category] || (category ? `Other ${category}` : 'Other items');
}

// Once: every item without a family gets one. A family typed by somebody is never changed.
export function fillFamilies() {
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'item_families_v1'").get()) return 0;
  return tx(() => {
    const rows = db.prepare("SELECT id, name, category FROM items WHERE COALESCE(family, '') = ''").all(), set = db.prepare('UPDATE items SET family = ? WHERE id = ?');
    for (const r of rows) set.run(familyOf(r.name, r.category), r.id);
    db.prepare("INSERT INTO settings (key, value) VALUES ('item_families_v1', '\"1\"')").run();
    return rows.length;
  });
}

// Once (4 Dec 2026): hinges are a family of their own, so a BOQ can ask for "Hinges" and production chooses the size.
export function hingeFamily() {
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'item_family_hinges_v1'").get()) return 0;
  return tx(() => {
    const rows = db.prepare("SELECT id, name, category FROM items WHERE name LIKE '%hinge%' AND family IN ('Door hardware', 'AHU units & parts')").all().filter(r => familyOf(r.name, r.category) === 'Hinges');
    for (const r of rows) db.prepare("UPDATE items SET family = 'Hinges' WHERE id = ?").run(r.id);
    if (rows.length) audit('System', 'items', null, 'family', `${rows.length} item(s) → Hinges`);
    db.prepare("INSERT INTO settings (key, value) VALUES ('item_family_hinges_v1', '\"1\"')").run();
    return rows.length;
  });
}
export const familyList = () => db.prepare("SELECT family name, COUNT(*) items FROM items WHERE COALESCE(family, '') <> '' GROUP BY family COLLATE NOCASE ORDER BY family COLLATE NOCASE").all();
// The family as the store spells it ("hinge" → "Hinges"); null when the store has no such family.
export function familyNamed(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!t) return null;
  const all = familyList();
  return (all.find(f => f.name.toLowerCase() === t) || all.find(f => f.name.toLowerCase().replace(/s$/, '') === t.replace(/s$/, '')))?.name || null;
}

// The chosen items go into one family: used to move items, and to rename or join whole families.
export function setFamily(body, user) {
  const family = String(body?.family || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const ids = [...new Set((Array.isArray(body?.ids) ? body.ids : []).map(Number).filter(Number.isInteger))];
  if (!family) throw new HttpError(400, 'Enter the family name');
  if (!ids.length) throw new HttpError(400, 'Tick at least one item');
  // an existing family keeps its own spelling: "lugs" joins "Lugs"
  const name = db.prepare('SELECT family FROM items WHERE family = ? COLLATE NOCASE AND id NOT IN (SELECT value FROM json_each(?)) LIMIT 1').get(family, JSON.stringify(ids))?.family || family;
  return tx(() => {
    const changed = db.prepare('UPDATE items SET family = ? WHERE id IN (SELECT value FROM json_each(?)) AND COALESCE(family, \'\') <> ?').run(name, JSON.stringify(ids), name).changes;
    if (changed) audit(user.name, 'items', ids.length === 1 ? ids[0] : null, 'family', `${changed} item(s) → ${name}`);
    return { family: name, changed: Number(changed) };
  });
}
