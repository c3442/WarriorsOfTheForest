/* Classes & Treeling Coins — a small persistent progression shared by the lobby
   CLASSES tree house (the wolf shop) and the game itself. Earn treeling coins by
   killing foes; spend them in the lobby to unlock a class. The selected class
   tweaks your stats & kit when you play. All state lives in localStorage. */
(function () {
  const W = (window.WOTF = window.WOTF || {});
  const LS = window.localStorage;
  const KEY_COINS = 'wotf_treelings', KEY_OWNED = 'wotf_classes', KEY_SEL = 'wotf_class', KEY_LVLS = 'wotf_classlvls';
  let OWNER = false; try { OWNER = LS.getItem('wotf_owner') === 'lin8up'; } catch (e) {}   // the maker has infinite coins

  // Class definitions. `villager` is the free default everyone starts with.
  function automaticClass(id, name, emoji, extra = {}) {
    return {
      id, name, emoji, stars: 5, cost: 0, hidden: true, automatic: true,
      blurb: 'Automatically active while your name is ' + name + '.',
      ...extra,
      perks: [...(extra.perks || []), '5× movement speed', '10× weapon damage', '5× health (500 HP)', 'Keeps all three equipment slots free'],
      speedMult: 5, spawnHealth: 500, weaponMult: 10,
    };
  }

  const DEFS = {
    villager: {
      id: 'villager', stars: 2, name: 'Survivor', emoji: '🪓', cost: 0, free: true,
      blurb: 'The hardy woodsman — balanced stats, and a 50% chance to cheat death when killed.',
      perks: ['Balanced health & speed', '50% chance to revive on death ✨'],
      reviveChance: 0.5,
    },
    dragon: {
      id: 'dragon', name: 'Dragon Warrior', stars: 5, emoji: '🐉', cost: 0, free: true,
      spawnHealth: 190, speedMult: 1.9, weaponMult: 1.9,
      blurb: 'Wield the Dragon Spear. E toggles abilities 1–5. Shift+E eats food.',
      perks: ['190 HP · 1.9× speed and damage', '1 · Fury — triple your next swing (10s)',
        '2 · Flash — dash 20 units forward (16s)', '3 · Hundred Jabs — aim 100 rapid spear thrusts (30s)',
        '4 · Dragon Shield — block the next strike (60s)', '5 · Cavalry — mount up and rally up to 50 riders (5 min)'],
    },
    berserker: {
      id: 'berserker', stars: 3, name: 'Berserker', emoji: '🪓', cost: 0, free: true,
      blurb: 'Fight harder as your health falls. One guaranteed revive per run.',
      perks: ['Dual axes · swing right and left in turn', '1.5× movement speed', '50 max HP at every level · +1% damage per 1% HP missing', 'Revive once at half HP', 'Co-op teammates deal 20% more damage', 'Lv3 · T to leap high · WASD to steer in midair · Shift+T to tame'],
      spawnHealth: 50, speedMult: 1.5, axe: true,
    },
    gunslinger: {
      id: 'gunslinger', stars: 3, name: 'Gunslinger', emoji: '🤠', cost: 0, free: true,
      blurb: 'Hold attack to fire alternating pistols.',
      perks: ['75 HP · 1.5× movement speed', 'Dual pistols · 30 body damage · 40 headshot damage', '30 loaded · 420 spare · 450 total · 1.9s reload', 'Lv3 · 50% faster pistols', 'Lv3 · T for 3× pistol speed for 10 seconds · 15s cooldown from activation · Shift+T to tame'],
      spawnHealth: 75, speedMult: 1.5, deagle: 450,
    },
    soldier: {
      id: 'soldier', stars: 2, name: 'Soldier', emoji: '🪖', cost: 50,
      blurb: 'A trained rifleman with a computer-perfect trigger finger — tough, but no sprinter.',
      perks: ['Starts with a rifle (120 rounds)', '🎯 AIMBOT — shots auto-lock to the nearest foe', '❤️ 2× health (200)', '🐢 0.5× move speed'],
      rifle: 120, aimbot: true, spawnHealth: 200, speedMult: 0.5,
    },
    scout: {
      id: 'scout', stars: 1, name: 'Scout', emoji: '🏃', cost: 10,
      blurb: 'Light and quick — sees far across the woods, but fragile.',
      perks: ['+35% move speed', 'Sees much farther', 'Less health (60)'],
      speedMult: 1.35, spawnHealth: 60, sightMult: 1.6,
    },
    king: {
      id: 'king', stars: 3, name: 'King', emoji: '👑', cost: 500,
      blurb: 'Summon 50 loyal knights to fight for you. Regal but slow.',
      perks: ['Summons 50 knights that guard & fight for you', '−25% move speed', 'Commands the battlefield'],
      speedMult: 0.75, knights: 50,
    },
    hunter: {
      id: 'hunter', stars: 5, name: 'Hunter', emoji: '🔫', cost: 2500,
      blurb: 'A beastmaster marksman — commands alpha wolves & falcons, and rarely wastes a bullet.',
      perks: ['Starts with a rifle (120 rounds)', '🐺 Starts with an ALPHA WOLF (5× a normal wolf) — +1 per 5 wolf kills', '🦅 +1 Falcon every night you survive (dive-bombs foes)', '🎯 Lv2: 50% chance to recover the bullet on a hit', 'Can still tame bears 🐻'],
      rifle: 120, tameBears: true, hunterPets: true,
    },
    ranger: {
      id: 'ranger', stars: 3, name: 'Ranger', emoji: '🎯', cost: 250,
      blurb: 'A crack shot with a bottomless revolver and iron constitution.',
      perks: ['Revolver with ∞ rounds (9,999,999)', '+100 max health (200 total)', 'Spawns locked & loaded'],
      spawnHealth: 200, deagle: 9999999,
    },
    juggernaut: {
      id: 'juggernaut', stars: 4, name: 'Juggernaut', emoji: '🔨', cost: 1000,
      blurb: 'An unstoppable tank — crushes foes with a huge spiked mace and shrugs off almost anything, but heavy and slow.',
      perks: ['Starts with a spiked mace 🔨', '10,000 health — nearly unkillable', 'Heavy hits (50 dmg)', '−50% move speed'],
      spawnHealth: 10000, speedMult: 0.5, mace: true, attackDmg: 50,
    },
    ninja: {
      id: 'ninja', stars: 4, name: 'Ninja', emoji: '🥷', cost: 1000,
      blurb: 'A blur of shadow — blindingly fast and deadly with shuriken, but frail.',
      perks: ['10× move speed', 'Throw ninja stars with F ⭐', 'Fragile — only 50 health'],
      spawnHealth: 50, speedMult: 10, ninja: true,
    },
    vampire: {
      id: 'vampire', stars: 4, name: 'Vampire', emoji: '🧛', cost: 1000,
      blurb: 'Reaps souls with a lifesteal scythe — frail in daylight, monstrous at night.',
      perks: ['🌾 Vampire Scythe: slow, but hits for 250', '🩸 Lifesteal — heal for the damage you deal (5× at night)', '☀️ Day: 5,000 hp · 2× speed · burns in sun (−100 hp/sec)', '🌙 Night: 15,000 hp · 10× speed'],
      spawnHealth: 5000, speedMult: 2, attackDmg: 250, vampire: true, scythe: true,
    },
    werewolf: {
      id: 'werewolf', stars: 3, name: 'Werewolf', emoji: '🐺', cost: 500,
      blurb: 'A cursed shapeshifter — pitifully weak by day, an unstoppable monster once the moon rises.',
      perks: ['☀️ Day: 0.5× all stats — fragile & weak', '🌙 Night: 10× all stats + 30,000 HP', '⬆️ Level scales night power: Lv1 10× · Lv2 11× · Lv3 15×', '🩸 Leveling boosts HP, speed & damage'],
      werewolf: true,
    },
    paladin: {
      id: 'paladin', stars: 2, name: 'Paladin', emoji: '🛡️', cost: 50,
      blurb: 'A holy knight — smites foes with a radiant blade, quick on his feet and hardy.',
      perks: ['✨ Holy Blade — 50 dmg · 100 on a headshot', '❤️ 500 health', '🏃 1.5× move speed'],
      spawnHealth: 500, speedMult: 1.5, blade: true, attackDmg: 50,
    },
    medic: {
      id: 'medic', stars: 5, name: 'Medic', emoji: '⛑️', cost: 0, free: true,
      blurb: 'Revive nearby allies, patch wounds and heal the whole team with a mist grenade.',
      perks: ['B · 2 bandages (+35 HP each)', 'V · 1 medkit (+99 HP)', 'Both prioritize a fallen ally within 4 m, then an injured ally within 6 m, then you',
        'H · 1 team mist (+2 HP every half second for 10s)', 'Lv2 · Medic Rush gives 30× speed for 30s when an ally falls nearby',
        'Lv3 · Start with an extra medkit and team mist', '50 starting HP · No starting axe · Half melee damage'],
      medic: true, spawnHealth: 50, noAxe: true, startBandaids: 2, dmgMult: 0.5,
    },
    valkyrie: {
      id: 'valkyrie', stars: 4, name: 'Valkyrie', emoji: '🪽', cost: 2500,
      blurb: 'A winged shieldmaiden — takes flight, cheats death three times, and cleaves foes with a mighty Valkyrie blade.',
      perks: ['🪽 Press B to fly (low altitude)', '✨ Revive downed teammates 3× (co-op — swoop near them)', '❤️ 2,500 health', '⚔️ Valkyrie Blade — 500 body · 1,000 head'],
      spawnHealth: 2500, blade: true, attackDmg: 500, canFly: true, teamRevives: 3,
    },
    huss: automaticClass('huss', 'HUSS', '⚡'),
    godisreal: automaticClass('godisreal', 'GOD IS REAL', '✨'),
    kawaii: automaticClass('kawaii', 'Kawaii Fighter', '💕', {
      blurb: 'A secret cupid warrior — endless love, and enemies who just can’t fight back. 💖',
      perks: ['💘 Cupid’s Bow — unlimited heart arrows', '💫 Heart arrows STUN foes for 2s', '💗 Hearts pop overhead & drop their defense 5s'],
      kawaii: true,
    }),
    catmaster: automaticClass('catmaster', 'Cat Master', '🐱', {
      blurb: 'A secret feline commander — press K to conjure cats. Every cat makes you hit harder… but they’re fragile. 🐾',
      perks: ['🐱 Press K to spawn a cat (5s cooldown)', '💪 The more cats you have, the stronger you hit', '💔 Cats are fragile — foes one-shot them'],
      catmaster: true,
    }),
    engineer: {
      id: 'engineer', stars: 4, name: 'Engineer', emoji: '🛠️', cost: 1000,
      blurb: 'Master of defense — your base loads in pre-fortified with barbed wire, spikes and auto-sentries.',
      perks: ['Base pre-built with barbed wire & spikes', 'Auto-firing sentry turrets 🗼', 'All defenses are walk-through for you'],
      engineer: true,
    },
    president: {
      id: 'president', stars: 5, name: 'President', emoji: '🎩', cost: 5000,
      blurb: 'Commands 50 loyal soldiers and rules from a heavily-fortified base — the ultimate commander.',
      perks: ['🪖 50 soldiers march & fight for you', '🏰 Base loads in fully fortified — barbed wire, spikes & auto-sentries', 'Press 0 to command your troops'],
      knights: 50, engineer: true,
    },
    ares: {
      id: 'ares', stars: 5, name: 'Ares', emoji: '⚔️', cost: 5000,
      blurb: 'The God of War — 10,000 health, grows stronger with every kill, and marshals an endless Spartan phalanx that fights, shields and knocks foes flying.',
      perks: ['⚔️ 10,000 health', '🏃 5× move speed', '💪 Every kill makes your strikes stronger', '🛡️ Spartans: 150 hp · 50 spear dmg · shield · knockback ✨', '🔺 +1 Spartan per kill — up to 500 strong'],
      spawnHealth: 10000, ares: true, spartans: 500, attackDmg: 120, speedMult: 5,
    },
    mage: {
      id: 'mage', stars: 4, name: 'Mage', emoji: '🧙', cost: 1000,
      blurb: 'An arcane spellcaster — wields a scepter that fires endless magic bolts.',
      perks: ['🪄 Starts with an Arcane Scepter', '🔮 50 dmg per bolt · 150 on a headshot', '♾️ Infinite magic — never runs out'],
      scepter: true,
    },
    hades: {
      id: 'hades', divine: true, stars: 5, name: 'Hades', emoji: '💀', cost: 10000,
      blurb: 'God of the Underworld — DIVINE rank. Press N to arm ability mode, then 1 / 2 / 3 to unleash them.',
      perks: [
        '💀 100,000 HP · 5× speed · 10× damage · grows stronger per kill',
        '🌙 UNKILLABLE at night — health never drops below 1',
        '🪄 Starts with the Arcane Scepter (no auto-shoot)',
        '🌑 [1] Helm of Darkness — INVISIBLE & invulnerable until you attack (6s cd)',
        '🩸 [2] Wrath — 10s of lifesteal, 2× at night (10s cd)',
        '🐕‍🦺 [3] CERBERUS — a 100,000-HP three-headed guardian: tanks every hit, 25,000 dmg/strike, 1 min (5 min cd)',
        '⌨️ Cooldowns start when the ability ends',
      ],
      spawnHealth: 100000, speedMult: 5, scepter: true, hades: true, attackDmg: 500, dmgMult: 10,
    },
    lubu: {
      id: 'lubu', divine: true, stars: 5, name: 'Lü Bu', emoji: '🐎', cost: 10000,
      blurb: 'The mightiest warrior under heaven — DIVINE rank. Rides the Red Hare, sweeps foes with the Sky Piercer halberd. Press N to arm abilities, then 1 / 2.',
      perks: [
        '🌌 Sky Piercer halberd — devastating polearm (2× on a headshot)',
        '🏹 War Bow — 500 body · 5,000 headshot',
        '🐎 Red Hare gallops with you & kicks foes — ride at 10× speed (press H to drop to 2×)',
        '🌀 [1] Sweep — whirl the halberd: 2,000 dmg/sec to all nearby foes for 15s',
        '💪 [2] Unrivaled Strength — 10× melee damage & guns fire 80% faster for 10s (30s cd)',
        '🩸 +20 bow damage while below 25% HP',
        '🛡️ 30% defence · ⚡ +25% attack speed',
        '🚩 Leads a RED ARMY — spearmen, crossbow archers & mounted cavalry that fight for you',
        '🐻 Any warrior who slays 3 bears earns the 呂 banner (bigger, tougher)',
      ],
      spawnHealth: 10000, halberd: true, attackDmg: 350, bowBody: 500, bowHead: 5000,
      redHare: true, lubu: true, rideSpeed: 10, defence: 0.30, atkSpeed: 1.25, lubuArmy: 60,
    },
    lumberjack: {
      id: 'lumberjack', stars: 3, name: 'Lumberjack', emoji: '🪓', cost: 250,
      blurb: 'A burly woodsman whose axe is an absolute monster — it one-shots most foes and fells trees in a single swing.',
      perks: ['Starts with an OP mega-axe 🪓', 'Massive melee damage (one-shots most foes)', 'Fells any tree in one hit'],
      axe: true, attackDmg: 500, axeLevel: 40,
    },
  };
  const ORDER = ['dragon', 'berserker', 'gunslinger', 'medic'];

  function num(k, d) { const v = parseInt(LS.getItem(k), 10); return isNaN(v) ? d : v; }
  function ownedSet() { try { return new Set(JSON.parse(LS.getItem(KEY_OWNED) || '[]')); } catch (e) { return new Set(); } }
  function saveOwned(s) { LS.setItem(KEY_OWNED, JSON.stringify([...s])); }

  // --- Multiclass: equip up to 3 classes at once (slots) ----------------------
  const KEY_SLOTS = 'wotf_classslots', MAX_SLOTS = 3;
  const secretNames = { kawaii: 'sophia', catmaster: 'vivian', huss: 'huss', godisreal: 'god is real' };
  let curName = null;
  function secretOk(id) {
    if (!DEFS[id]?.hidden) return true;
    const name = curName ?? W.net?.myName ?? '';
    return name.trim().toLowerCase() === secretNames[id];
  }
  function rawSlots() {
    let a; try { a = JSON.parse(LS.getItem(KEY_SLOTS) || 'null'); } catch (e) { a = null; }
    if (!Array.isArray(a)) { const s = LS.getItem(KEY_SEL); a = [s && DEFS[s] ? s : null, null, null]; }   // migrate from the old single-select
    a = a.slice(0, MAX_SLOTS); while (a.length < MAX_SLOTS) a.push(null);
    return a;
  }
  function saveSlots(a) { LS.setItem(KEY_SLOTS, JSON.stringify(a.slice(0, MAX_SLOTS))); LS.setItem(KEY_SEL, a[0] || 'villager'); }

  // Merge several class defs into one, "upgrade wins": for every stat take the BEST
  // value (a class that doesn't touch a stat contributes its neutral default), and
  // OR together all the boolean powers. Single class in → that class's values out.
  function mergeDefs(ids) {
    const defs = ids.map((id) => DEFS[id]).filter(Boolean);
    if (!defs.length) return DEFS.villager;
    const m = { id: ids[0], perks: [], multi: defs.length > 1, parts: ids.slice() };
    const MULT = ['speedMult', 'sightMult', 'dmgMult', 'atkSpeed'];         // 1 = neutral
    const NUM = ['spawnHealth', 'rifle', 'deagle', 'katana', 'teamRevives', 'startBandaids', 'attackDmg', 'axeLevel', 'knights', 'reviveChance', 'spartans', 'bowBody', 'bowHead', 'rideSpeed', 'defence'];
    const BOOL = ['aimbot', 'mace', 'scythe', 'blade', 'canFly', 'hades', 'scepter', 'vampire', 'kawaii', 'catmaster', 'werewolf', 'medic', 'axe', 'tameBears', 'hunterPets', 'engineer', 'ares', 'halberd', 'lubu', 'redHare', 'divine'];
    for (const k of MULT) { let has = false, best = -Infinity; for (const d of defs) { const v = (d[k] != null) ? d[k] : 1; if (d[k] != null) has = true; if (v > best) best = v; } if (has) m[k] = best; }
    for (const k of NUM) { let has = false, best = -Infinity; for (const d of defs) if (d[k] != null) { has = true; if (d[k] > best) best = d[k]; } if (has) m[k] = best; }
    for (const k of BOOL) { for (const d of defs) if (d[k]) { m[k] = true; break; } }
    m.noAxe = defs.every((d) => d.noAxe);   // "no axe" is a downgrade — only sticks if EVERY class forbids it
    m.emoji = ids.map((id) => DEFS[id].emoji).join('');
    m.name = ids.map((id) => DEFS[id].name).join(' + ');
    m.blurb = defs.length > 1 ? ('Multiclass — powers stacked, best of every stat.') : defs[0].blurb;
    m._level = Math.max.apply(null, ids.map((id) => classes.level(id)));   // scale by the highest equipped level
    return m;
  }
  // the weapon a class starts holding (used to pick the primary slot's weapon)
  function classWeapon(id) {
    const d = DEFS[id]; if (!d) return null;
    if (d.halberd) return 'halberd'; if (d.scepter) return 'scepter'; if (d.scythe) return 'scythe'; if (d.blade) return 'blade';
    if (d.mace) return 'mace'; if (d.katana) return 'katana'; if (d.kawaii) return 'bow';
    if (d.rifle && !d.hunterPets) return 'rifle'; if (d.deagle) return 'deagle'; if (d.axe) return 'axe';
    return null;
  }

  // start with no coins — earn them all by killing bandits (5 kills = 1 coin)
  if (LS.getItem(KEY_COINS) == null) LS.setItem(KEY_COINS, '0');

  // Keep retired classes and their saved progress dormant.
  const available = id => id === 'villager' || ORDER.includes(id) || (DEFS[id]?.hidden && secretOk(id));

  const classes = (W.classes = {
    DEFS, ORDER,
    coins() { return OWNER ? 999999999 : num(KEY_COINS, 0); },   // owner: effectively infinite
    setCoins(n) { LS.setItem(KEY_COINS, String(Math.max(0, n | 0))); },
    addCoins(n) { const v = classes.coins() + (n | 0); classes.setCoins(v); return v; },
    owned(id) {
      if (!available(id)) return false;
      if (id === 'villager' || DEFS[id].free || DEFS[id].hidden) return true;   // free starter class
      if (OWNER) return true;                                 // the maker owns every class
      return ownedSet().has(id);                              // otherwise: only what you bought/were granted
    },
    setName(n) { curName = n || ''; },                 // lobby feeds the live name box here
    secretUnlocked() { return classes.secretList().length > 0; },
    secretList() { return Object.keys(secretNames).filter(secretOk); },
    // --- class levels: Lv1 base, Lv2 = 2x price, Lv3 = 5x price, each way stronger ---
    level(id) { if (id === 'president') return 3; let m; try { m = JSON.parse(LS.getItem(KEY_LVLS) || '{}'); } catch (e) { m = {}; } return Math.max(1, Math.min(3, m[id] || 1)); },   // 👑 President is always max level
    upgradeCost(id) { const d = DEFS[id]; if (!d) return null; const lv = classes.level(id); if (lv >= 3) return null; if (d.free && ORDER.includes(id)) return 0; const base = d.cost || 100; return base * (lv === 1 ? 2 : 5); },
    upgrade(id) {
      const d = DEFS[id]; if (!d) return { ok: false, reason: 'unknown' };
      if (!classes.owned(id)) return { ok: false, reason: 'notowned' };
      const lv = classes.level(id); if (lv >= 3) return { ok: false, reason: 'maxed' };
      const cost = classes.upgradeCost(id), c = classes.coins();
      if (c < cost) return { ok: false, reason: 'poor', need: cost - c };
      classes.setCoins(c - cost);
      let m; try { m = JSON.parse(LS.getItem(KEY_LVLS) || '{}'); } catch (e) { m = {}; }
      m[id] = lv + 1; LS.setItem(KEY_LVLS, JSON.stringify(m));
      return { ok: true, level: lv + 1 };
    },
    // --- multiclass slots: equip up to 3 classes at once ---
    activeSlot: 0,
    setActiveSlot(i) { classes.activeSlot = Math.max(0, Math.min(MAX_SLOTS - 1, i | 0)); },
    slots() { return rawSlots().map((id) => (id && DEFS[id] && !DEFS[id].automatic && classes.owned(id) && secretOk(id)) ? id : null); },   // sanitized
    equippedIds() {
      const ids = [...new Set(classes.slots().filter(Boolean))];
      for (const id of classes.secretList()) {
        if (DEFS[id].automatic && !ids.includes(id)) ids.push(id);
      }
      return ids;
    },
    slotOf(id) { return classes.slots().indexOf(id); },
    isEquipped(id) { return classes.equippedIds().includes(id); },
    setSlot(i, id) {
      i = Math.max(0, Math.min(MAX_SLOTS - 1, i | 0));
      if (id && (!classes.owned(id) || !secretOk(id))) return false;
      if (DEFS[id]?.automatic) return true;
      const a = rawSlots();
      if (id) for (let k = 0; k < a.length; k++) if (a[k] === id && k !== i) a[k] = null;   // a class can't sit in two slots
      a[i] = id || null;
      saveSlots(a);
      return true;
    },
    clearSlot(i) { return classes.setSlot(i, null); },
    selected() { const a = classes.slots(); const s = a[0] || classes.equippedIds()[0]; return s && DEFS[s] ? s : 'villager'; },   // primary (slot 0) — back-compat
    select(id) { if (!classes.owned(id) || !secretOk(id)) return false; return classes.setSlot(classes.activeSlot, id); },   // equip into the active slot
    // Try to buy a class. Returns {ok, reason, need}.
    buy(id) {
      const d = DEFS[id]; if (!d) return { ok: false, reason: 'unknown' };
      if (!secretOk(id)) return { ok: false, reason: 'locked' };   // never buy/persist a secret class for a non-matching name
      if (classes.owned(id)) { classes.select(id); return { ok: true, already: true }; }
      const c = classes.coins();
      if (c < d.cost) return { ok: false, reason: 'poor', need: d.cost - c };
      classes.setCoins(c - d.cost);
      const s = ownedSet(); s.add(id); saveOwned(s); classes.select(id);
      return { ok: true };
    },
    // Unlock a class for FREE (used by the lobby gifting system — the giver already paid).
    grant(id) { if (!available(id)) return false; const s = ownedSet(); s.add(id); saveOwned(s); return true; },
    // Apply the selected class to a freshly-initialised player object.
    applyToPlayer(p) {
      if (!p) return null;
      let ids = W.dragon?.testing ? ['dragon'] : classes.equippedIds();
      if (!ids.length) ids = ['villager'];
      const d = mergeDefs(ids);       // merged, "upgrade wins"; single class -> that class's values
      p.multiClasses = ids.slice();   // the classes you actually have equipped
      p.playerClass = d.id;
      p.isDragon = ids.includes('dragon');
      p.berserkerLevel = ids.includes('berserker') ? classes.level('berserker') : 0;
      p.gunslingerLevel = ids.includes('gunslinger') ? classes.level('gunslinger') : 0;
      p.rageRevive = !!p.berserkerLevel;
      p.rapidUntil = 0;
      p.rapidReadyAt = 0;
      p.nextLeft = false;
      p.leftAxeSwing = true; // first accepted swing toggles to the right
      p.pistolHeld = false;
      if (d.id !== 'villager') p.skin = d.id;   // every class wears its own skin (villager keeps the boy/girl pick)
      p.speedMult = d.speedMult || 1;
      p.sightMult = d.sightMult || 1;
      // Berserker keeps its health penalty even when paired with Gunslinger.
      p.maxHealth = p.berserkerLevel ? DEFS.berserker.spawnHealth : (d.spawnHealth || 100);
      p.health = p.maxHealth;
      if (d.rifle) { p.hasRifle = true; p.rounds = d.rifle; if (!d.hunterPets) p.currentWeapon = 'rifle'; }
      p.aimbot = !!d.aimbot;   // Soldier: shots auto-lock to the nearest foe
      if (d.deagle) { p.hasDeagle = true; p.deagleRounds = d.deagle; }   // Ranger: bottomless Deagle
      if (d.katana) { p.hasKatana = true; p.currentWeapon = 'katana'; }  // (legacy) starts with a katana
      if (d.mace) { p.hasMace = true; p.currentWeapon = 'mace'; }        // Juggernaut: starts with a spiked mace
      if (d.scythe) { p.hasScythe = true; p.currentWeapon = 'scythe'; }  // Vampire: soul-reaping scythe
      if (d.blade) { p.hasBlade = true; p.currentWeapon = 'blade'; }     // Paladin / Valkyrie: blade
      p.lubu = !!d.lubu;                            // Lü Bu: ability mode (N) + Red Hare + Sky Piercer
      if (d.halberd) { p.hasHalberd = true; p.currentWeapon = 'halberd'; }   // Lü Bu: Sky Piercer halberd
      if (d.lubu) {                                  // Lü Bu also carries the War Bow (500 body / 5,000 head)
        p.hasBow = true; p.arrowCount = 999999; p.bowBodyDmg = d.bowBody || 500; p.bowHeadDmg = d.bowHead || 5000;
        p.redHare = true; p.rideSpeed = d.rideSpeed || 10; p.lubuRideFast = true; p.speedMult = p.rideSpeed;
      }
      if (d.lubuArmy) p.lubuArmySize = d.lubuArmy;   // Lü Bu's red army: spearmen, crossbow archers & cavalry
      if (d.defence) p.defenceReduction = d.defence;   // Lü Bu: 30% incoming-damage reduction
      if (d.atkSpeed) p.attackSpeedMult = d.atkSpeed;  // Lü Bu: +25% attack speed
      p.canFly = !!d.canFly;                        // Valkyrie: press B to fly
      p.teammateRevives = d.teamRevives || 0;       // Valkyrie: revive downed teammates N times
      p.hades = !!d.hades;                          // Hades: ability mode (N) + Cerberus, etc.
      if (d.hades) { p.autoShoot = false; }   // no auto-shoot; the 10× lives in dmgMult so multiclass merges it (upgrade wins)
      if (d.scepter) { p.hasScepter = true; p.currentWeapon = 'scepter'; p.skin = 'mage'; }  // Mage: arcane scepter + wizard skin
      p.isVampire = !!d.vampire;
      p.isKawaii = !!d.kawaii;
      p.isCatMaster = !!d.catmaster;   // 🐱 secret: K spawns cats that buff you
      p.isWerewolf = !!d.werewolf;     // 🐺 weak by day, monstrous at night (scales with level)
      if (d.werewolf) p._wwBaseDmg = 150;
      p.isMedic = !!d.medic;
      p.medicLevel = p.isMedic ? classes.level('medic') : 0;
      p.medkits = p.medMists = p.medicLevel === 3 ? 2 : Number(p.isMedic);
      p._medicRushT = p._mistRegenT = p._mistTick = 0;
      p._medicWasDown = false;
      p.noAxe = !!d.noAxe;
      p.classDmgMult = d.dmgMult || 1;
      if (d.startBandaids) p.bandaids = (p.bandaids || 0) + d.startBandaids;
      if (d.kawaii) {                                                     // Kawaii Fighter: Cupid's Bow + endless heart arrows
        p.hasBow = true; p.currentWeapon = 'bow'; p.arrowCount = 999999;
        p.bowColor = 0xff5aa0; p.arrowColor = 0xff4f97;
        if (p.bowLimbMat) p.bowLimbMat.color.setHex(0xff5aa0);
        if (p.bowArrowMat) p.bowArrowMat.color.setHex(0xff4f97);
      }
      if (d.axe) { p.hasAxe = true; p.currentWeapon = 'axe'; }           // Lumberjack: starts with the axe
      if (d.attackDmg) p.attackDmg = d.attackDmg;                        // OP melee damage
      if (d.axeLevel) p.axeLevel = d.axeLevel;                           // fells trees fast
      p.canTameBears = !!d.tameBears;
      p.isHunter = !!d.hunterPets;                  // Hunter: alpha-wolf pack + falcons + bullet recovery
      p.knightSummons = d.knights || 0;
      p.treelingCoins = classes.coins();   // seed the in-game counter from the saved wallet
      if (OWNER) { p.wood = 999999; p.ownerInfinite = true; }   // maker perk: effectively infinite wood (shown as ∞)
      p.reviveChance = p.berserkerLevel ? 0 : (d.reviveChance || 0);         // Survivor: chance to cheat death
      p.isEngineer = !!d.engineer;                  // Engineer: fortify the base on spawn
      p.isAres = !!d.ares;                          // Ares: war-god who grows per kill + Spartan phalanx
      p.spartanCap = d.spartans || 0;              // max Spartans Ares can field
      // --- level scaling: Lv2/Lv3 make the class way better ---
      const lvl = d._level || classes.level(d.id); p.classLevel = lvl;
      if (lvl > 1) {
        const hb = lvl === 2 ? 1.8 : 3.2;           // health & summon boost
        const sb = lvl === 2 ? 1.3 : 1.7;           // speed boost
        if (!p.berserkerLevel && !p.gunslingerLevel) p.maxHealth = Math.round(p.maxHealth * hb);
        p.health = p.maxHealth;
        if (p.speedMult && !p.berserkerLevel && !p.gunslingerLevel) p.speedMult *= sb;
        if (p.knightSummons) p.knightSummons = Math.round(p.knightSummons * hb);
        if (p.spartanCap) p.spartanCap = Math.round(p.spartanCap * hb);
        if (p.rounds) p.rounds = Math.round(p.rounds * hb);
        if (p.reviveChance) p.reviveChance = Math.min(1, p.reviveChance + (lvl - 1) * 0.22);
        if (p.attackDmg) p.attackDmg = Math.round(p.attackDmg * (lvl === 2 ? 1.6 : 2.5));
      }
      // Apply automatic class stats after level scaling and class health penalties.
      p.weaponMult = 1;
      if (p.isDragon) {
        p.maxHealth = p.health = DEFS.dragon.spawnHealth;
        p.speedMult = DEFS.dragon.speedMult;
        p.weaponMult = DEFS.dragon.weaponMult;
      }
      const automatic = ids.map(id => DEFS[id]).find(def => def.automatic && def.weaponMult);
      if (automatic) {
        p.health = p.maxHealth = automatic.spawnHealth;
        p.speedMult = automatic.speedMult;
        p.weaponMult = automatic.weaponMult;
      }
      p.classSpeedMult = p.speedMult;
      if (p.isVampire) { const vm = lvl === 1 ? 1 : (lvl === 2 ? 1.8 : 3.2); p._vampDayHp = Math.round(5000 * vm); p._vampNightHp = Math.round(15000 * vm); }
      // multiclass: start holding the PRIMARY (slot-1) class's weapon if it grants one
      const pw = p.isDragon ? 'spear' : classWeapon(ids[0]) || (p.gunslingerLevel ? 'deagle' : null); if (pw) p.currentWeapon = pw;
      return d;
    },
  });
})();

/* Talents — permanent perks bought from the Talented Werewolf (TALENTS tree house).
   They stack on top of your class and persist in localStorage, paid for with the
   same Treeling Coins. */
(function () {
  const W = (window.WOTF = window.WOTF || {});
  const LS = window.localStorage;
  const KEY = 'wotf_talents';
  const TDEFS = {
    gunslinger: {
      id: 'gunslinger', name: 'Gunslinger', emoji: '🔫', cost: 1000,
      blurb: 'A deadeye with firearms — every gun hits far harder and you almost never waste a bullet.',
      perks: ['🔫 Guns deal 3× damage', '🎯 99% chance to recover the bullet on a hit'],
    },
    goforthehead: {
      id: 'goforthehead', name: 'Go for the Head', emoji: '💥', cost: 2500,
      blurb: 'Every headshot permanently DOUBLES your total damage — and it stacks with no limit. Aim high.',
      perks: ['💥 Each headshot doubles your total damage', '♾️ Stacks infinitely (resets each new game)'],
    },
    werewolfnight: {
      id: 'werewolfnight', name: 'Werewolf', emoji: '🐺', cost: 2000,
      blurb: 'When the moon rises, so does your strength — swell with +5,000 health every night.',
      perks: ['🌙 +5,000 max health at night', '☀️ Returns to normal at dawn'],
    },
    teamplay: {
      id: 'teamplay', name: 'Team Play', emoji: '🤝', cost: 250,
      blurb: 'Strength in numbers — the more players on your co-op team, the harder you all hit.',
      perks: ['🤝 +25% damage per teammate', '🔥 5-player team = 2× damage', '(no effect when playing solo)'],
    },
  };
  const TORDER = ['gunslinger', 'goforthehead', 'werewolfnight', 'teamplay'];
  function ownedSet() { try { return new Set(JSON.parse(LS.getItem(KEY) || '[]')); } catch (e) { return new Set(); } }
  function save(s) { LS.setItem(KEY, JSON.stringify([...s])); }
  const talents = (W.talents = {
    TDEFS, TORDER,
    owned(id) { return ownedSet().has(id); },
    buy(id) {
      const d = TDEFS[id]; if (!d) return { ok: false, reason: 'unknown' };
      if (talents.owned(id)) return { ok: true, already: true };
      const c = W.classes.coins();
      if (c < d.cost) return { ok: false, reason: 'poor', need: d.cost - c };
      W.classes.setCoins(c - d.cost);
      const s = ownedSet(); s.add(id); save(s);
      return { ok: true };
    },
    // Stack owned talents onto the player at game start.
    applyToPlayer(p) {
      if (!p) return;
      if (talents.owned('gunslinger')) { p.gunDmgMult = 3; p.bulletRefund = 0.99; }
      if (talents.owned('goforthehead')) { p.headDoubles = true; p.headMult = 1; }   // each headshot ×2 total damage
      if (talents.owned('werewolfnight')) p.nightHpBonus = 5000;                     // +5000 max health at night
      if (talents.owned('teamplay')) p.teamPlay = true;                              // +25% damage per teammate
    },
  });
})();
