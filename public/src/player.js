/* First-person controller: look, movement, stats, axe + attack, eating. */
(function () {
  const W = (window.WOTF = window.WOTF || {});
  const U = W.util;
  const C = W.CONFIG;

  // Everyone starts with nothing — all your gear (axe, Deagle, meat) comes from the starter crate.
  const START_WOOD = 0;
  // the maker gets dev perks (e.g. V = warp to village). Read the ?owner param directly so it
  // works even though player.js loads before owner.js sets the localStorage flag.
  let OWNER = false;
  try {
    const code = new URLSearchParams(location.search).get('owner');
    if (code) localStorage.setItem('wotf_owner', code);
    OWNER = localStorage.getItem('wotf_owner') === 'lin8up';
  } catch (e) {}

  const player = {
    active: false,
    alive: true,
    downed: false, bleedT: 0, bandaids: 0, ghost: false, ghostT: 0,
    sleeping: false, sleepT: 0, hugStuffie: null,
    building: null, invOpen: false,
    sitting: false, _seat: null, _seatHint: false,
    hasShotgun: false, shells: 0, gunMag: {}, reloading: false, reloadT: 0, reloadW: null,
    hasRifle: false, rounds: 0,                                                // rifle is a rare 5% chest find
    hasDeagle: false, deagleRounds: 0,                                         // Desert Eagle — from your starter box (7 rounds, 150 dmg)
    hasFists: true, hasAxe: false, wolfMeat: 0, cookedMeat: 0, chips: 0,       // wolfMeat = raw (cook it), cookedMeat = edible, chips = snack (+20 hunger)
    hasBow: false, arrowCount: 0, bowColor: 0x7a4a24, arrowColor: 0xe6c54a,   // bow is chest-only; arrows are limited ammo
    saplings: 0,
    berries: 0, berryMax: 5,
    health: 100, stamina: 100, hunger: 100, thirst: 100,
    bottle: 5, bottleMax: 5,
    wood: START_WOOD, kills: 0,
    banditKills: 0, treelingCoins: 0,                 // 5 bandit kills -> 1 Treeling Coin
    attackDmg: 2, attackRange: 4.0, armor: 1.0,        // upgraded by crafting
    axeLevel: 0,
    craftOpen: false, hasArmor: false, hasSword: false, hasKatana: false, hasMace: false, hasBlade: false, hasShield: false, currentWeapon: 'fists',
    yaw: 0, pitch: 0,
    vy: 0, grounded: true,
    lastHurt: -99, lastAttack: -99,
    keys: {},
    _t: 0,
  };

  const SPEED = 5.2, SPRINT = 1.7, GRAV = 20, JUMP = 7.9;   // a bit higher: hop over barricades
  const ATTACK_CD = 0.45;
  function axeDamage(head) { return (head ? 25 : 15) + 2 * player.axeLevel + (player.isCatMaster ? (player.cats?.length || 0) * 4 : 0); }

  player.init = function (camera, dom, scene) {
    player.camera = camera;
    player.dom = dom;
    player.scene = scene;
    camera.rotation.order = 'YXZ';

    const start = { x: 0, z: 4 };
    player.pos = new THREE.Vector3(start.x, W.world.heightAt(start.x, start.z) + C.EYE_HEIGHT, start.z);

    player.arrows = [];                 // arrows currently in flight (colours chosen in the menu)
    player._dmgNums = [];               // floating Fortnite-style damage numbers

    buildFists(camera);
    buildAxe(camera);
    buildSword(camera);
    buildKatana(camera);
    buildHolyBlade(camera);
    buildHalberd(camera);
    buildMace(camera);
    buildScythe(camera);
    buildScepter(camera);
    buildShotgun(camera);
    buildRifle(camera);
    buildDeagle(camera);
    buildBow(camera);
    buildShield(camera);
    buildBottle(camera);
    buildHeldBerry(camera);
    equipWeapon('fists');               // start bare-fisted — open your starter box for the axe & Deagle
    player.dropped = [];

    // --- input: WASD move, trackpad/mouse look, click attack, etc. ---
    window.addEventListener('keydown', (e) => {
      player.keys[e.code] = true;
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      if (e.code === 'KeyQ' && !e.repeat) player.pressAttack(true);
      if (e.code === 'KeyX') player.switchWeapon();
      if (player.isDragon && W.dragon.input(e)) return;
      if (e.code === 'KeyE' && !e.repeat) player.eat();
      if (e.code === 'KeyF') player.interactF();
      if (e.code === 'KeyV' && !e.repeat) { if (player.isMedic) player.useMedkit(); else if (OWNER) player.teleportVillage(); }   // Medic: medkit · owner-only: warp to the village
      if (e.code === 'KeyO' && OWNER && player.active && W.coins) {   // owner-only: drop a treeling coin just ahead
        const d = player.camera.getWorldDirection(new THREE.Vector3()); d.y = 0; if (d.lengthSq() < 0.01) d.set(0, 0, -1); d.normalize();
        W.coins.place(player.pos.x + d.x * 2.5, player.pos.z + d.z * 2.5, 1);
        if (W.hud) W.hud.toast('🪙 Dropped a coin (owner)');
      }
      if (e.code === 'KeyG') player.grab();
      if (e.code === 'KeyH' && e.shiftKey) {
        if (!e.repeat) W.forestMist.throwMist();
      } else if (e.code === 'KeyH' && !e.repeat) { if (player.lubu) player.toggleRedHareSpeed(); else if (player.isMedic && !e.altKey) player.throwMedMist(); else player.dropBerry(); }
      if (e.code === 'KeyB' && !e.repeat) { if (player.canFly) player.toggleFly(); else player.useBandaid(); }
      if (e.code === 'KeyZ') player.zipTent();
      if (e.code === 'KeyK') {
        if (player.isCatMaster) { player.spawnCat(); }   // 🐱 Cat Master: K conjures a cat
        else if (!(W.sack && W.sack.dropFromSack && W.sack.dropFromSack())) player.sleep();   // drop a sacked item, else sleep
      }
      if (e.code === 'KeyR' && !e.repeat) player.sitOrReload();
      if (e.code === 'KeyU') player.plant();
      if (e.code === 'KeyM') player.toggleMount();
      // King / President: N mounts one of your guards on a nearby riderless horse
      if (e.code === 'KeyN' && !e.repeat && !player.buildOpen && !player.craftOpen &&
          (player.playerClass === 'king' || player.playerClass === 'president')) {
        if (player.mountGuardOnHorse && player.mountGuardOnHorse()) { e.stopImmediatePropagation(); return; }
      }
      // Hades: N arms ability mode; then 1/2/3 unleash the abilities
      if (player.hades && e.code === 'KeyN' && !e.repeat && !player.buildOpen && !player.craftOpen) { player.toggleHadesAbilities(); e.stopImmediatePropagation(); return; }
      if (player.hades && player.hadesArmed && !player.craftOpen && !player.buildOpen && /^Digit[123]$/.test(e.code)) { player.hadesCast(+e.code.slice(5)); e.stopImmediatePropagation(); return; }
      // Lü Bu: N arms ability mode; then 1/2 unleash Sweep / Unrivaled Strength
      if (player.lubu && e.code === 'KeyN' && !e.repeat && !player.buildOpen && !player.craftOpen) { player.toggleLubuAbilities(); e.stopImmediatePropagation(); return; }
      if (player.lubu && player.lubuArmed && !player.craftOpen && !player.buildOpen && /^Digit[12]$/.test(e.code)) { player.lubuCast(+e.code.slice(5)); e.stopImmediatePropagation(); return; }
      if (e.code === 'KeyT' && !e.repeat && player.active && player.alive && !player.ghost && !player.downed) {
        if (e.shiftKey || !player.useClassAbility()) W.critters.tryTame(player.pos);
      }
      if (e.code === 'KeyJ') { if (!(W.sack && W.sack.pocketLookedAt && W.sack.pocketLookedAt())) W.hud.showKeyHelp(true); }   // pocket the item you're eyeing, else show controls
      if (e.code === 'KeyI') player.toggleInventory();
      if (e.code === 'KeyC') {
        if (player.building) { player.cancelBuild(); return; }   // C also cancels a pending build
        if (!player.craftOpen && !W.world.canCraftHere(player.pos)) {
          W.hud.toast('Craft near a workbench, village house or hotel 🛠️'); return;
        }
        player.craftOpen = !player.craftOpen; W.hud.toggleCraft(player.craftOpen); refreshCraft();
      }
      if (e.code === 'KeyL') player.toggleBuildMenu();
      // King: 0 opens the knight command menu; while it's open, 1–5 pick a formation
      if (player.knights && player.knights.length && !player.craftOpen && !player.buildOpen) {
        if (e.code === 'Digit0') { player.toggleKnightMenu(); return; }
        if (player._knightMenuOpen && /^Digit[1-5]$/.test(e.code)) { player.knightCommand(+e.code.slice(5)); return; }
      }
      if (player.craftOpen) {
        if (/^Digit[0-9]$/.test(e.code)) player.craft(e.code.slice(5));
        else if (e.code === 'Minus') player.craft('tent');
        else if (e.code === 'Equal') player.craft('fire');
        else if (e.code === 'BracketLeft') player.craft('katana');
      } else if (player.buildOpen && /^Digit[1-9]$/.test(e.code)) {
        player.pickBuild(+e.code.slice(5) - 1);
      } else if (/^Digit[0-9]$/.test(e.code)) {                 // number keys pick a hotbar slot (1-9, 0)
        const d = e.code.slice(5); player.selectSlot(d === '0' ? 9 : (+d - 1));
      }
    });
    window.addEventListener('keyup', (e) => {
      player.keys[e.code] = false;
      if (e.code === 'KeyJ') W.hud.showKeyHelp(false);
      if (e.code === 'KeyQ') player.releaseAttack();      // loose the bow
    });

    // Left click = place a pending build (if any), else swing your weapon.
    // Right click = cancel a pending build.
    document.addEventListener('mousedown', (e) => {
      if (player.building) {
        if (e.button === 0) player.placeBuild();
        else if (e.button === 2) player.cancelBuild();
        return;
      }
      if (e.button === 0 && player.active) player.pressAttack(true);
    });
    document.addEventListener('mouseup', (e) => {
      if (e.button === 0) player.releaseAttack();          // loose the bow on release
    });
    window.addEventListener('blur', () => { player.pistolHeld = false; });
    window.addEventListener('contextmenu', (e) => { if (player.building) e.preventDefault(); });

    // Trackpad / mouse move = look around. Captured so you can turn freely (no edge-stop).
    document.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement == null) return;
      const s = 0.0024;
      player.yaw -= e.movementX * s;
      player.pitch = U.clamp(player.pitch - e.movementY * s, -1.55, 1.55);
    });
  };

  function buildAxe(camera) {
    const g = new THREE.Group();
    const wood = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1 });
    const metal = new THREE.MeshStandardMaterial({ color: (player.axeColor != null ? player.axeColor : 0xaeb6c2), roughness: 0.4, metalness: 0.45 });

    // Handle: hand sits at the group origin (y=0), head at the top (good swing pivot).
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.036, 1.0, 8), wood);
    handle.position.y = 0.5; g.add(handle);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), wood);
    knob.position.y = 0.02; g.add(knob);

    // Head assembly at the top of the handle.
    const head = new THREE.Group();
    head.position.y = 0.95;
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.2, 0.14), metal);   // socket around the handle
    head.add(eye);

    // Double-bit head: a curved cutting blade flaring out on BOTH sides.
    const shape = new THREE.Shape();
    shape.moveTo(0.05, -0.14);
    shape.lineTo(0.05, 0.16);
    shape.lineTo(0.30, 0.24);
    shape.quadraticCurveTo(0.46, 0, 0.30, -0.24);
    shape.lineTo(0.05, -0.14);
    const bladeGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.05, bevelEnabled: false });
    bladeGeo.translate(0, 0, -0.025);
    const blade1 = new THREE.Mesh(bladeGeo, metal);
    head.add(blade1);
    const blade2 = new THREE.Mesh(bladeGeo, metal);
    blade2.rotation.y = Math.PI; // mirror to the other side
    head.add(blade2);
    g.add(head);

    g.position.set(0.36, -0.52, -0.72);
    g.rotation.set(-0.15, -0.5, 0.2);
    g.scale.setScalar(0.46);
    camera.add(g);
    g.userData.rest = g.rotation.clone();
    g.userData.home = g.position.clone();
    player.axe = g;
    // Mirror the whole swing in camera space, keeping the same local rest pose.
    const mirror = new THREE.Group();
    mirror.scale.x = -1;
    player.leftAxe = g.clone();
    mirror.add(player.leftAxe);
    camera.add(mirror);
  }

  function buildSword(camera) {
    const g = new THREE.Group();
    const steel = new THREE.MeshStandardMaterial({ color: 0xd8dce4, roughness: 0.28, metalness: 0.55 });
    const brass = new THREE.MeshStandardMaterial({ color: 0x9a7634, roughness: 0.5, metalness: 0.4 });
    const grip = new THREE.MeshStandardMaterial({ color: 0x4a3320, roughness: 1 });
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.0, 0.02), steel); blade.position.y = 0.72; g.add(blade);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.2, 4), steel); tip.position.y = 1.31; g.add(tip);
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.06, 0.09), brass); guard.position.y = 0.2; g.add(guard);
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.24, 8), grip); handle.position.y = 0.06; g.add(handle);
    const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), brass); pommel.position.y = -0.08; g.add(pommel);
    g.position.set(0.34, -0.5, -0.7);
    g.rotation.set(-0.2, -0.4, 0.15);
    g.scale.setScalar(0.5);
    g.visible = false;
    g.userData.rest = g.rotation.clone();
    g.userData.home = g.position.clone();
    camera.add(g);
    player.sword = g;
  }

  function buildKatana(camera) {
    const g = new THREE.Group();
    const steel = new THREE.MeshStandardMaterial({ color: 0xe6ebf2, roughness: 0.18, metalness: 0.7 });
    const black = new THREE.MeshStandardMaterial({ color: 0x1c1c20, roughness: 0.8 });
    const gold = new THREE.MeshStandardMaterial({ color: 0xc9a23a, roughness: 0.5, metalness: 0.5 });
    // long slim blade, slightly curved by stacking a couple of segments
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.045, 1.3, 0.02), steel); blade.position.y = 0.92; blade.rotation.z = 0.05; g.add(blade);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.22, 4), steel); tip.position.set(0.05, 1.66, 0); tip.rotation.z = 0.05; g.add(tip);
    // circular tsuba (guard) + wrapped handle
    const tsuba = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.03, 12), gold); tsuba.rotation.x = Math.PI / 2; tsuba.position.y = 0.24; g.add(tsuba);
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.34, 8), black); handle.position.y = 0.06; g.add(handle);
    g.position.set(0.34, -0.5, -0.7);
    g.rotation.set(-0.2, -0.4, 0.12);
    g.scale.setScalar(0.5);
    g.visible = false;
    g.userData.rest = g.rotation.clone();
    g.userData.home = g.position.clone();
    camera.add(g);
    player.katana = g;
  }
  // The Paladin's Holy Blade — a broad radiant longsword with a glowing golden edge & winged guard.
  function buildHolyBlade(camera) {
    const g = new THREE.Group();
    const holy = new THREE.MeshStandardMaterial({ color: 0xfdf6d0, emissive: 0xffe27a, emissiveIntensity: 0.9, roughness: 0.25, metalness: 0.6 });
    const gold = new THREE.MeshStandardMaterial({ color: 0xd8ab3a, roughness: 0.4, metalness: 0.65 });
    const leather = new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 0.85 });
    const gem = new THREE.MeshStandardMaterial({ color: 0x6fd0ff, emissive: 0x3aa6ff, emissiveIntensity: 1.1, roughness: 0.3 });
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.075, 1.25, 0.03), holy); blade.position.y = 0.95; g.add(blade);
    const fuller = new THREE.Mesh(new THREE.BoxGeometry(0.02, 1.1, 0.035), gold); fuller.position.y = 0.95; g.add(fuller);   // golden fuller down the blade
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.22, 4), holy); tip.position.y = 1.68; g.add(tip);
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.06, 0.07), gold); guard.position.y = 0.3; g.add(guard);   // winged crossguard
    for (const sx of [-0.21, 0.21]) { const wing = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.14, 4), gold); wing.rotation.z = sx < 0 ? 1.35 : -1.35; wing.position.set(sx, 0.3, 0); g.add(wing); }
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.28, 8), leather); handle.position.y = 0.13; g.add(handle);
    const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), gold); pommel.position.y = -0.02; g.add(pommel);
    const stone = new THREE.Mesh(new THREE.OctahedronGeometry(0.035, 0), gem); stone.position.set(0, 0.3, 0.055); g.add(stone);   // holy gem in the guard
    const glow = new THREE.PointLight(0xffe27a, 0.5, 2.2); glow.position.y = 0.95; g.add(glow);
    g.position.set(0.34, -0.5, -0.7);
    g.rotation.set(-0.2, -0.4, 0.12);
    g.scale.setScalar(0.6);
    g.visible = false;
    g.userData.rest = g.rotation.clone();
    g.userData.home = g.position.clone();
    camera.add(g);
    player.blade = g;
  }
  // Lü Bu's Sky Piercer — a long crescent-bladed halberd (ji), red-tasselled.
  function buildHalberd(camera) {
    const g = new THREE.Group();
    const shaftMat = new THREE.MeshStandardMaterial({ color: 0x3a1e12, roughness: 0.9, metalness: 0.1 });
    const steel = new THREE.MeshStandardMaterial({ color: 0xd8dde4, emissive: 0x223044, emissiveIntensity: 0.25, roughness: 0.3, metalness: 0.85 });
    const gold = new THREE.MeshStandardMaterial({ color: 0xd8ab3a, roughness: 0.4, metalness: 0.7 });
    const red = new THREE.MeshStandardMaterial({ color: 0xc41e2a, roughness: 0.85 });
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 2.3, 8), shaftMat); shaft.position.y = 0.55; g.add(shaft);
    for (const wy of [0.0, 0.9]) { const band = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.06, 8), gold); band.position.y = wy; g.add(band); }
    // top spear point
    const spear = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.4, 4), steel); spear.position.y = 1.9; g.add(spear);
    // big side crescent blade (the ji fluke)
    const crescent = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.035, 16, 1, false, 0, Math.PI * 0.9), steel);
    crescent.rotation.set(Math.PI / 2, 0, 0); crescent.position.set(0.2, 1.45, 0); g.add(crescent);
    const cGuard = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.05, 0.05), gold); cGuard.position.set(0.12, 1.55, 0); g.add(cGuard);
    // small back hook
    const hook = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.22, 4), steel); hook.rotation.z = Math.PI / 2; hook.position.set(-0.16, 1.5, 0); g.add(hook);
    // red tassel where blade meets shaft
    for (let i = 0; i < 5; i++) { const t = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.22, 4), red); t.position.set((Math.random() - 0.5) * 0.09, 1.14 - Math.random() * 0.05, (Math.random() - 0.5) * 0.09); g.add(t); }
    const glow = new THREE.PointLight(0x66aaff, 0.4, 2.4); glow.position.y = 1.5; g.add(glow);
    g.position.set(0.34, -0.55, -0.75);
    g.rotation.set(-0.15, -0.35, 0.14);
    g.scale.setScalar(0.62);
    g.visible = false;
    g.userData.rest = g.rotation.clone();
    g.userData.home = g.position.clone();
    camera.add(g);
    player.halberd = g;
  }
  // A heavy spiked mace — a wooden haft topped by a studded iron ball (the Juggernaut's weapon).
  function buildMace(camera) {
    const g = new THREE.Group();
    const iron = new THREE.MeshStandardMaterial({ color: 0x70757d, roughness: 0.45, metalness: 0.65 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2a2d33, roughness: 0.7, metalness: 0.4 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 1 });
    const haft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.042, 0.92, 8), wood); haft.position.y = 0.36; g.add(haft);
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.22, 8), dark); grip.position.y = 0.02; g.add(grip);
    const ball = new THREE.Mesh(new THREE.IcosahedronGeometry(0.17, 0), iron); ball.position.y = 0.95; g.add(ball);
    const dirs = [];
    for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2, t = (i % 2 ? 0.5 : -0.5); dirs.push(new THREE.Vector3(Math.cos(a) * Math.cos(t), Math.sin(t), Math.sin(a) * Math.cos(t))); }
    dirs.push(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0.4, 0.3, 0.4));
    for (const d of dirs) { const n = d.clone().normalize(); const sp = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.17, 5), iron); sp.position.set(n.x * 0.2, 0.95 + n.y * 0.2, n.z * 0.2); sp.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n); sp.castShadow = true; g.add(sp); }
    g.position.set(0.36, -0.46, -0.66);
    g.rotation.set(-0.2, -0.3, 0.1);
    g.scale.setScalar(0.85);
    g.visible = false;
    g.userData.rest = g.rotation.clone();
    g.userData.home = g.position.clone();
    camera.add(g);
    player.mace = g;
  }
  function buildScythe(camera) {
    const g = new THREE.Group();
    const wood = new THREE.MeshStandardMaterial({ color: 0x241610, roughness: 1, flatShading: true });
    const wrap = new THREE.MeshStandardMaterial({ color: 0x120a08, roughness: 1, flatShading: true });
    const steel = new THREE.MeshStandardMaterial({ color: 0xcbd0da, roughness: 0.18, metalness: 0.85, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2a2d34, roughness: 0.5, metalness: 0.6, flatShading: true });
    const glow = new THREE.MeshStandardMaterial({ color: 0xd0204a, emissive: 0xff1a44, emissiveIntensity: 1.7, roughness: 0.3 });
    const gemMat = new THREE.MeshStandardMaterial({ color: 0x8a1030, emissive: 0xff2050, emissiveIntensity: 1.35, roughness: 0.25, metalness: 0.3 });

    // long tapered snath (shaft) with dark grip wraps + a pommel spike
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.046, 2.15, 8), wood); pole.position.y = 0.5; g.add(pole);
    for (const wy of [0.12, 0.46, 0.8]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.07, 8), wrap); w.position.y = wy; g.add(w); }
    const pommel = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.2, 6), dark); pommel.position.y = -0.62; pommel.rotation.x = Math.PI; g.add(pommel);

    // --- layered crescent blade sweeping off the TOP: dark backing + steel edge + glowing red soul-edge ---
    const bladeGrp = new THREE.Group(); bladeGrp.position.set(0, 1.6, 0);
    const back = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.06, 6, 30, Math.PI * 0.95), dark);
    back.scale.set(1, 1, 0.26); back.rotation.set(Math.PI / 2, 0, -0.35); bladeGrp.add(back);
    const edge = new THREE.Mesh(new THREE.TorusGeometry(0.66, 0.03, 6, 30, Math.PI * 0.95), steel);
    edge.scale.set(1, 1, 0.2); edge.rotation.set(Math.PI / 2, 0, -0.35); bladeGrp.add(edge);
    const soul = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.015, 5, 28, Math.PI * 0.9), glow);   // glowing red soul-line
    soul.scale.set(1, 1, 0.2); soul.rotation.set(Math.PI / 2, 0, -0.35); bladeGrp.add(soul);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.44, 4), steel);   // long wicked tip
    tip.position.set(-0.58, 0, 0.36); tip.rotation.set(Math.PI / 2, 0, 1.25); bladeGrp.add(tip);
    g.add(bladeGrp);

    // ornate spiked socket + glowing gem where the blade meets the shaft
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.18, 8), dark); hub.position.y = 1.5; g.add(hub);
    for (const sx of [-1, 1]) { const spike = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.16, 4), dark); spike.position.set(sx * 0.09, 1.56, 0); spike.rotation.z = sx * 0.9; g.add(spike); }
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.075, 0), gemMat); gem.position.set(0, 1.5, 0.02); g.add(gem);

    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.18, 8), wrap); grip.position.set(0.12, 0.55, 0); grip.rotation.z = Math.PI / 2; g.add(grip);   // hand-grip
    g.position.set(0.42, -0.62, -0.78); g.rotation.set(-0.12, -0.45, 0.16); g.scale.setScalar(0.55); g.visible = false;
    g.userData.rest = g.rotation.clone(); g.userData.home = g.position.clone();
    camera.add(g); player.scythe = g;
  }

  // Mage's arcane scepter: a dark rod topped with a glowing floating crystal.
  function buildScepter(camera) {
    const g = new THREE.Group();
    const rod = new THREE.MeshStandardMaterial({ color: 0x2a2230, roughness: 0.7, metalness: 0.3, flatShading: true });
    const gold = new THREE.MeshStandardMaterial({ color: 0xd4a83a, roughness: 0.4, metalness: 0.7, flatShading: true });
    const crystal = new THREE.MeshStandardMaterial({ color: 0x9a5cff, emissive: 0x7a2cff, emissiveIntensity: 1.7, roughness: 0.25, metalness: 0.2 });
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.036, 1.15, 8), rod); shaft.position.y = 0.2; g.add(shaft);
    for (const wy of [-0.15, 0.1, 0.35]) { const band = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.05, 8), gold); band.position.y = wy; g.add(band); }
    // ornate claw setting cradling a floating crystal
    const setting = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.05, 0.14, 6), gold); setting.position.y = 0.83; g.add(setting);
    for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2; const claw = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.16, 4), gold); claw.position.set(Math.cos(a) * 0.07, 0.92, Math.sin(a) * 0.07); claw.rotation.x = Math.cos(a) * 0.5; claw.rotation.z = -Math.sin(a) * 0.5; g.add(claw); }
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), crystal); gem.position.y = 1.02; g.add(gem); player._scepterGem = gem;
    player._scepterMats = { rod, gold, crystal };   // kept so Hades can blacken it
    g.position.set(0.4, -0.5, -0.72); g.rotation.set(-0.1, -0.35, 0.12); g.scale.setScalar(0.62); g.visible = false;
    g.userData.rest = g.rotation.clone(); g.userData.home = g.position.clone();
    camera.add(g); player.scepter = g;
  }

  function buildShotgun(camera) {
    const g = new THREE.Group();
    const metal = new THREE.MeshStandardMaterial({ color: 0x55585e, roughness: 0.4, metalness: 0.55 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 1 });
    const barrels = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.1, 0.7), metal); barrels.position.set(0, 0, -0.35); g.add(barrels);
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.14, 0.32), wood); stock.position.set(0, -0.03, 0.12); g.add(stock);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.18, 0.1), wood); grip.position.set(0, -0.13, 0.02); grip.rotation.x = -0.4; g.add(grip);
    g.position.set(0.28, -0.3, -0.52);   // raised & closer so it's easy to see
    g.rotation.set(-0.05, 0, 0);
    g.scale.setScalar(1.05);
    g.visible = false;
    g.userData.rest = g.rotation.clone();
    g.userData.home = g.position.clone();
    camera.add(g);
    player.shotgun = g;
  }

  // A rifle: long barrel, wooden stock, scope + magazine — a rare chest find.
  // An 1899 lever-action rifle (Winchester/Savage era): a long blued barrel over a
  // full walnut fore-end, blued receiver, iron sights, exposed hammer, a lever loop
  // and a crescent buttplate. All wood & blued steel — no magazine, no plastic.
  function buildRifle(camera) {
    // A WWI-era military bolt-action (Mauser/Springfield): a long full-length walnut
    // stock covering most of the barrel, exposed blued muzzle with a front sight,
    // barrel bands, a ladder rear sight, and a round bolt-handle knob out the right.
    const g = new THREE.Group();
    const steel = new THREE.MeshStandardMaterial({ color: 0x30353d, roughness: 0.4, metalness: 0.72, flatShading: true });   // blued steel
    const wood = new THREE.MeshStandardMaterial({ color: 0x6b4525, roughness: 0.85, flatShading: true });    // weathered walnut
    const woodDk = new THREE.MeshStandardMaterial({ color: 0x4a3018, roughness: 0.85, flatShading: true });
    const mk = (w, h, d, m, x, y, z, rx) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); if (rx) o.rotation.x = rx; g.add(o); return o; };
    const cylZ = (r, len, m, x, y, z) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 8), m); o.rotation.x = Math.PI / 2; o.position.set(x, y, z); g.add(o); return o; };

    // blued barrel running the full length (mostly hidden by wood, exposed at the muzzle)
    cylZ(0.019, 1.04, steel, 0, 0.05, -0.52);
    // muzzle cap + hooded front sight
    mk(0.05, 0.05, 0.08, steel, 0, 0.05, -1.0);              // muzzle / nose cap
    mk(0.024, 0.06, 0.06, steel, 0, 0.09, -0.9);             // front-sight base
    mk(0.008, 0.032, 0.014, steel, 0, 0.135, -0.9);          // front-sight blade
    // long lower fore-stock: walnut running almost to the muzzle
    mk(0.082, 0.11, 0.9, wood, 0, 0.004, -0.46);            // fore-end (covers the barrel underside)
    // upper handguard: a wood strip over the mid barrel
    mk(0.055, 0.05, 0.52, woodDk, 0, 0.088, -0.44);
    // two steel barrel bands
    mk(0.098, 0.13, 0.05, steel, 0, 0.03, -0.36);
    mk(0.098, 0.13, 0.05, steel, 0, 0.03, -0.74);
    // blued receiver + charger bridge
    mk(0.1, 0.13, 0.34, steel, 0, 0.02, 0.03);
    mk(0.088, 0.06, 0.15, steel, 0, 0.09, -0.02);            // receiver ring / bridge
    // ladder rear sight, hinged up just ahead of the receiver
    const rear = mk(0.06, 0.02, 0.15, steel, 0, 0.11, -0.13); rear.rotation.x = -0.5;
    // bolt handle angling out the right side, capped by a round knob
    const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.17, 8), steel);
    bolt.rotation.z = Math.PI / 2 - 0.32; bolt.position.set(0.1, 0.0, 0.15); g.add(bolt);
    const boltKnob = new THREE.Mesh(new THREE.SphereGeometry(0.034, 10, 8), steel);
    boltKnob.position.set(0.2, -0.05, 0.15); g.add(boltKnob);
    // trigger + a rounded trigger-guard loop
    const guard = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.011, 6, 16), steel);
    guard.rotation.y = Math.PI / 2; guard.position.set(0, -0.105, 0.15); g.add(guard);
    mk(0.013, 0.045, 0.016, steel, 0, -0.08, 0.15);          // trigger
    // wrist + walnut buttstock with a drop comb, and a dark buttplate
    mk(0.072, 0.12, 0.22, wood, 0, -0.02, 0.31);            // wrist / small of the stock
    mk(0.088, 0.2, 0.34, wood, 0, -0.03, 0.53);             // comb / butt
    mk(0.09, 0.22, 0.045, woodDk, 0, -0.03, 0.71);          // steel buttplate
    // sling swivels under the fore-end and butt
    const sw1 = new THREE.Mesh(new THREE.TorusGeometry(0.02, 0.006, 5, 10), steel); sw1.rotation.x = Math.PI / 2; sw1.position.set(0, -0.065, -0.64); g.add(sw1);
    const sw2 = new THREE.Mesh(new THREE.TorusGeometry(0.02, 0.006, 5, 10), steel); sw2.rotation.x = Math.PI / 2; sw2.position.set(0, -0.14, 0.5); g.add(sw2);

    g.position.set(0.28, -0.28, -0.52);   // raised & closer so it's easy to see
    g.rotation.set(-0.04, 0, 0);
    g.scale.setScalar(1.05);
    g.visible = false;
    g.userData.rest = g.rotation.clone();
    g.userData.home = g.position.clone();
    camera.add(g);
    player.rifle = g;
  }

  // Bare fists — a simple gloved hand shown when you carry no weapon.
  function buildFists(camera) {
    const g = new THREE.Group();
    const skin = new THREE.MeshStandardMaterial({ color: 0xd6a878, roughness: 1 });
    const sleeve = new THREE.MeshStandardMaterial({ color: 0x5a7a3a, roughness: 1 });
    const fist = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.18, 0.24), skin); fist.position.set(0, 0, -0.06); g.add(fist);
    for (let i = 0; i < 4; i++) { const kn = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.05, 0.06), skin); kn.position.set(-0.07 + i * 0.047, 0.05, -0.19); g.add(kn); }
    const wrist = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.18), sleeve); wrist.position.set(0, -0.02, 0.12); g.add(wrist);
    g.position.set(0.34, -0.42, -0.5);
    g.rotation.set(-0.1, -0.1, 0);
    g.visible = false;
    g.userData.rest = g.rotation.clone();
    g.userData.home = g.position.clone();
    camera.add(g);
    player.fists = g;
  }

  // A six-shooter revolver — a western wheel-gun (your starter-box sidearm).
  function buildDeagle(camera) {
    const g = new THREE.Group();
    const steel = new THREE.MeshStandardMaterial({ color: 0x3a3e46, roughness: 0.4, metalness: 0.7, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x23262c, roughness: 0.5, metalness: 0.5 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x6b4326, roughness: 0.85, flatShading: true });
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.1, 0.24), steel); frame.position.set(0, 0.0, -0.06); g.add(frame);
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.14, 8), steel); cyl.rotation.x = Math.PI / 2; cyl.position.set(0, 0.0, -0.08); g.add(cyl);   // rotating chamber
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.34), steel); barrel.position.set(0, 0.03, -0.32); g.add(barrel);
    const bore = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.34, 8), dark); bore.rotation.x = Math.PI / 2; bore.position.set(0, 0.03, -0.32); g.add(bore);
    const front = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.03, 0.02), dark); front.position.set(0, 0.07, -0.48); g.add(front);   // front sight
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.24, 0.11), wood); grip.position.set(0, -0.17, 0.06); grip.rotation.x = 0.4; g.add(grip);   // wooden grip
    const hammer = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.06, 0.03), dark); hammer.position.set(0, 0.07, 0.06); hammer.rotation.x = -0.3; g.add(hammer);
    const guard = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.013, 6, 12), dark); guard.position.set(0, -0.06, -0.02); g.add(guard);
    const trig = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.05, 0.02), dark); trig.position.set(0, -0.06, -0.02); g.add(trig);
    g.position.set(0.26, -0.26, -0.48);   // raised & closer so it's easy to see
    g.rotation.set(-0.03, 0, 0);
    g.scale.setScalar(1.2);
    g.visible = false;
    g.userData.rest = g.rotation.clone();
    g.userData.home = g.position.clone();
    camera.add(g);
    player.deagle = g;
    const left = player.leftPistol = g.clone();
    left.position.x *= -1;
    left.userData.home = left.position.clone();
    left.userData.rest = left.rotation.clone();
    camera.add(left);
  }

  function buildBow(camera) {
    const g = new THREE.Group();
    const bcol = (player.bowColor != null ? player.bowColor : 0x7a4a24);
    const limbMat = new THREE.MeshStandardMaterial({ color: bcol, roughness: 0.55, metalness: 0.1, flatShading: false });
    player.bowLimbMat = limbMat;

    // recurve limbs: a smooth curve through the riser that flips back at the tips
    const V = (y, z) => new THREE.Vector3(0, y, z);
    const curve = new THREE.CatmullRomCurve3([
      V(0.40, 0.05), V(0.34, -0.05), V(0.20, -0.14), V(0.07, -0.07),
      V(0, -0.05), V(-0.07, -0.07), V(-0.20, -0.14), V(-0.34, -0.05), V(-0.40, 0.05),
    ]);
    const body = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.014, 8, false), limbMat);
    g.add(body);
    // limb tip caps + a leather grip wrap in the middle
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.22, 10), new THREE.MeshStandardMaterial({ color: 0x2c1d12, roughness: 1 }));
    grip.position.set(0, 0, -0.045); g.add(grip);
    const riser = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.16, 0.05), limbMat);
    riser.position.set(0, 0, -0.06); g.add(riser);

    // bowstring drawn back to the nock (forms a shallow V toward the camera)
    const strMat = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.5, emissive: 0x222222 });
    const nockPt = V(0, 0.10);
    const strU = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, V(0.40, 0.05).distanceTo(nockPt), 4), strMat);
    strU.position.copy(V(0.40, 0.05).clone().lerp(nockPt, 0.5)); strU.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), V(0.40, 0.05).clone().sub(nockPt).normalize()); g.add(strU);
    const strL = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, V(-0.40, 0.05).distanceTo(nockPt), 4), strMat);
    strL.position.copy(V(-0.40, 0.05).clone().lerp(nockPt, 0.5)); strL.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), V(-0.40, 0.05).clone().sub(nockPt).normalize()); g.add(strL);

    // nocked arrow ready to loose (coloured), pointing forward (-Z)
    const aMat = new THREE.MeshStandardMaterial({ color: (player.arrowColor != null ? player.arrowColor : 0xe6c54a), roughness: 0.7, flatShading: true });
    player.bowArrowMat = aMat;
    const nock = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.74, 6), aMat); shaft.rotation.x = Math.PI / 2; nock.add(shaft);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.026, 0.09, 6), new THREE.MeshStandardMaterial({ color: 0xb9c0c9, roughness: 0.35, metalness: 0.5 }));
    tip.rotation.x = -Math.PI / 2; tip.position.z = -0.42; nock.add(tip);
    const fMat = new THREE.MeshStandardMaterial({ color: (player.arrowColor != null ? player.arrowColor : 0xe6c54a), roughness: 1, side: THREE.DoubleSide });
    for (const r of [0, Math.PI / 2, Math.PI]) { const fin = new THREE.Mesh(new THREE.PlaneGeometry(0.07, 0.1), fMat); fin.position.z = 0.3; fin.rotation.z = r; fin.rotation.y = Math.PI / 2; nock.add(fin); }
    nock.position.copy(nockPt); g.add(nock);
    player.bowNock = nock;
    player._nockHome = nock.position.clone();   // resting nock position (for the draw animation)

    g.position.set(0.22, -0.24, -0.62);
    g.rotation.set(0.05, 0.18, 0.0);
    g.scale.setScalar(1.0);
    g.visible = false;
    g.userData.rest = g.rotation.clone();
    g.userData.home = g.position.clone();
    camera.add(g);
    player.bow = g;
  }

  // A coloured arrow that flies through the world (points along its local -Z).
  function buildFlyingArrow() {
    const g = new THREE.Group();
    const acol = (player.arrowColor != null ? player.arrowColor : 0xe6c54a);
    const aMat = new THREE.MeshStandardMaterial({ color: acol, roughness: 0.7, flatShading: true });
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.72, 6), aMat); shaft.rotation.x = Math.PI / 2; g.add(shaft);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.11, 6), new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.4, metalness: 0.4 }));
    tip.rotation.x = -Math.PI / 2; tip.position.z = -0.41; g.add(tip);
    const fMat = new THREE.MeshStandardMaterial({ color: acol, roughness: 1, side: THREE.DoubleSide });
    for (const r of [0, Math.PI * 2 / 3, Math.PI * 4 / 3]) {
      const fin = new THREE.Mesh(new THREE.PlaneGeometry(0.09, 0.13), fMat);
      fin.position.z = 0.32; fin.rotation.z = r; fin.rotation.y = Math.PI / 2; g.add(fin);
    }
    return g;
  }

  function buildShield(camera) {
    const g = new THREE.Group();
    const wood = new THREE.MeshStandardMaterial({ color: 0x7a5230, roughness: 1, flatShading: true });
    const rim = new THREE.MeshStandardMaterial({ color: 0xb9c0c9, roughness: 0.5, metalness: 0.35 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.06, 10), wood);
    body.rotation.x = Math.PI / 2; g.add(body);
    const boss = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), rim); boss.position.z = 0.05; g.add(boss);
    g.position.set(-0.52, -0.32, -0.62);
    g.rotation.set(0, 0.3, 0);
    g.visible = false;
    camera.add(g);
    player.shield3d = g;
  }

  const WEAPON_OBJ = () => ({ spear: player.spear, fists: player.fists, axe: player.axe, sword: player.sword, katana: player.katana, blade: player.blade, halberd: player.halberd, mace: player.mace, scythe: player.scythe, scepter: player.scepter, shotgun: player.shotgun, rifle: player.rifle, deagle: player.deagle, bow: player.bow });
  function equipWeapon(which) {
    if (player.isDragon && W.dragon.barrage()) which = 'spear';
    const have = { spear: player.isDragon, fists: true, axe: !!player.hasAxe, bow: !!player.hasBow, sword: !!player.hasSword, katana: !!player.hasKatana, blade: !!player.hasBlade, halberd: !!player.hasHalberd, mace: !!player.hasMace, scythe: !!player.hasScythe, scepter: !!player.hasScepter, shotgun: !!player.hasShotgun, rifle: !!player.hasRifle, deagle: !!player.hasDeagle };
    if (!have[which]) which = player.hasAxe ? 'axe' : 'fists';
    player._bowDrawing = false; player._bowCharge = 0; player._bowSnap = undefined;   // cancel any draw
    if (player.bowNock && player._nockHome) { player.bowNock.visible = true; player.bowNock.position.copy(player._nockHome); }
    const objs = WEAPON_OBJ();
    if (player.spear) player.spear.visible = which === 'spear';
    if (player.fists) player.fists.visible = which === 'fists';
    if (player.katana) player.katana.visible = which === 'katana';
    if (player.mace) player.mace.visible = which === 'mace';
    if (player.scythe) player.scythe.visible = which === 'scythe';
    if (player.blade) player.blade.visible = which === 'blade';
    if (player.halberd) player.halberd.visible = which === 'halberd';
    if (player.scepter) player.scepter.visible = which === 'scepter';
    if (player.hades && player.scepter && !player._scepterBlack && player._scepterMats) {
      // Hades wields a black scepter with a red-hot core instead of the mage's purple crystal.
      player._scepterBlack = true;
      const m = player._scepterMats;
      m.rod.color.setHex(0x0a0a0c); m.rod.emissive.setHex(0x330008); m.rod.emissiveIntensity = 0.3;
      m.gold.color.setHex(0x1a1a1e); m.gold.metalness = 0.9;
      m.crystal.color.setHex(0x140016); m.crystal.emissive.setHex(0xff1030); m.crystal.emissiveIntensity = 2.2;
    }
    player.axe.visible = which === 'axe';
    player.leftAxe.visible = player.axe.visible && !!player.berserkerLevel;
    player.leftAxe.rotation.copy(player.axe.userData.rest);
    player.leftAxe.position.copy(player.axe.userData.home);
    if (player.sword) player.sword.visible = which === 'sword';
    if (player.shotgun) player.shotgun.visible = which === 'shotgun';
    if (player.rifle) player.rifle.visible = which === 'rifle';
    if (player.deagle) player.deagle.visible = which === 'deagle';
    player.pistolHeld = false;
    player.leftPistol.visible = which === 'deagle' && !!player.gunslingerLevel;
    if (player.bow) player.bow.visible = which === 'bow';
    const w = objs[which];
    player.weapon = w;
    player.weaponRest = w.userData.rest;
    player.weaponHome = w.userData.home;
    player.currentWeapon = which;
    if (capacity(which)) player.lastGun = which;
    // Load once on first equip so the HUD shows the actual split before firing.
    if (capacity(which) && player.gunMag[which] == null) fillMag(which);
    player.swing = undefined;
    w.rotation.copy(w.userData.rest);
    w.position.copy(w.userData.home);
  }

  // Equip whatever weapon a class handed us (called once after the class is applied).
  player.equipCurrent = function () { equipWeapon(player.currentWeapon || 'fists'); };

  // X cycles through the weapons you own (bow → axe → sword → shotgun).
  player.switchWeapon = function () {
    const order = ['fists'];
    if (player.isDragon) order.push('spear');
    if (player.hasBow) order.push('bow');
    if (player.hasAxe) order.push('axe');
    if (player.hasSword) order.push('sword');
    if (player.hasKatana) order.push('katana');
    if (player.hasBlade) order.push('blade');
    if (player.hasHalberd) order.push('halberd');
    if (player.hasMace) order.push('mace');
    if (player.hasScythe) order.push('scythe');
    if (player.hasScepter) order.push('scepter');
    if (player.hasShotgun) order.push('shotgun');
    if (player.hasRifle) order.push('rifle');
    if (player.hasDeagle) order.push('deagle');
    if (order.length === 1) { W.hud.toast('Open your starter box (F) for the Revolver & axe'); return; }
    const i = order.indexOf(player.currentWeapon);
    equipWeapon(order[(i + 1) % order.length]);
    if (W.sfx) W.sfx.select();
    W.hud.toast({ spear: '🐉 Dragon Spear', fists: '👊 Fists', bow: '🏹 Bow', axe: player.berserkerLevel ? '🪓 Dual axes' : '🪓 Axe', sword: '⚔️ Sword', katana: '🗡️ Katana', blade: '⚔️ Blade', halberd: '🌌 Sky Piercer', mace: '🔨 Spiked Mace', scythe: '🌾 Vampire Scythe', scepter: '🪄 Arcane Scepter', shotgun: '🔫 Sawed-off shotgun', rifle: '🎯 Rifle', deagle: player.gunslingerLevel ? '🔫 Dual pistols' : '🔫 Revolver' }[player.currentWeapon] + ' equipped');
  };

  // --- 10-slot number-key hotbar (press 1-9,0) --------------------------------
  // Fixed layout: sack (opens the bag/inventory), then your weapons. Slots for
  // gear you haven't found yet are locked/dimmed. Resource counts (wood etc.)
  // live in the inventory (press I).
  const SACK = { key: 'sack', ic: '🎒', name: 'Sack' };
  const WEAPONS = [
    { key: 'spear', ic: '🔱', name: 'Dragon Spear' },
    { key: 'axe', ic: '🪓', name: 'Axe' },
    { key: 'deagle', ic: '🔫', name: 'Revolver' },
    { key: 'bow', ic: '🏹', name: 'Bow' },
    { key: 'shotgun', ic: '🔫', name: 'Shotgun' },
    { key: 'rifle', ic: '🎯', name: 'Rifle' },
    { key: 'sword', ic: '⚔️', name: 'Sword' },
    { key: 'katana', ic: '🗡️', name: 'Katana' },
    { key: 'scythe', ic: '🌾', name: 'Vampire Scythe' },
    { key: 'halberd', ic: '🌌', name: 'Sky Piercer' },
    { key: 'mace', ic: '🔨', name: 'Spiked Mace' },
    { key: 'scepter', ic: '🪄', name: 'Arcane Scepter' },
  ];
  const OWN_FLAG = { spear: 'isDragon', axe: 'hasAxe', deagle: 'hasDeagle', bow: 'hasBow', shotgun: 'hasShotgun', rifle: 'hasRifle', sword: 'hasSword', katana: 'hasKatana', blade: 'hasBlade', halberd: 'hasHalberd', scythe: 'hasScythe', mace: 'hasMace', scepter: 'hasScepter' };
  // Pack owned gear into the EARLIEST free slots — no fixed gaps: slot 1 = sack,
  // then each weapon you actually own fills 2, 3, 4… in order (nothing lands on
  // slot 6/8 while earlier slots sit empty).
  function packedHotbar() {
    const list = [];   // sack removed — open the bag with I instead
    for (const w of WEAPONS) if (player[OWN_FLAG[w.key]]) list.push(w);
    return list;
  }
  Object.defineProperty(player, 'hotbar', { configurable: true, get: packedHotbar });
  player.slotOwned = (s) => !!s;                                            // only owned gear is in the packed list
  player.selectSlot = function (i) {
    const s = packedHotbar()[i]; if (!s) return;
    if (s.key === 'sack') { player.toggleInventory(); return; }            // slot 1: open the bag / see your wood etc.
    equipWeapon(s.key); if (W.sfx) W.sfx.select();
  };

  const BOTTLE_HOME = new THREE.Vector3(-0.42, -0.4, -0.7);
  function buildBottle(camera) {
    const g = new THREE.Group();
    const glass = new THREE.MeshStandardMaterial({ color: 0xc6e8ff, transparent: true, opacity: 0.26, roughness: 0.12 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.088, 0.26, 12), glass);
    g.add(body);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.08, 10), glass);
    neck.position.y = 0.16; g.add(neck);
    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.05, 0.05, 10),
      new THREE.MeshStandardMaterial({ color: 0x7a5a3a, roughness: 1 }),
    );
    cap.position.y = 0.22; g.add(cap);

    // Water inside, anchored at the bottom so it drains downward as you sip.
    const fullH = 0.23;
    const wGeo = new THREE.CylinderGeometry(0.066, 0.078, fullH, 12);
    wGeo.translate(0, fullH / 2, 0);
    const water = new THREE.Mesh(wGeo, new THREE.MeshStandardMaterial({ color: 0x2f8fd8, transparent: true, opacity: 0.92, roughness: 0.2 }));
    water.position.y = -0.115;
    g.add(water);
    player.bottleWater = water;

    g.position.copy(BOTTLE_HOME);
    g.rotation.set(0, 0.3, 0.12);
    g.scale.setScalar(0.95);
    camera.add(g);
    player.bottle3d = g;
    player.bottleRest = g.rotation.clone();
    updateBottleWater();
  }

  function updateBottleWater() {
    const w = player.bottleWater;
    if (!w) return;
    w.visible = player.bottle > 0;                 // empty bottle shows no water
    w.scale.y = Math.max(0.03, player.bottle / player.bottleMax);
  }

  // Press/release routing: the bow draws on hold & looses on release; everything
  // else swings/fires immediately on press.
  player.useClassAbility = function () {
    const chant = player.multiClasses?.includes('huss') === true;
    const leap = player.berserkerLevel >= 3;
    const rapid = player.gunslingerLevel >= 3;
    if (leap && player.grounded && !player.sleeping && !player.sitting) {
      player.vy = JUMP * 2.4;
      player.grounded = false;
    }
    if (rapid && player._t < player.rapidReadyAt) {
      W.hud.toast('Quick Draw ready in ' + Math.ceil(player.rapidReadyAt - player._t) + 's');
    } else if (rapid) {
      player.rapidReadyAt = player._t + 15;
      player.rapidUntil = player._t + 10;
      W.hud.banner('🤠 QUICK DRAW', '3× pistol fire for 10 seconds', '#ffcf5c');
    }
    if (chant) W.sfx.huss();
    return chant || leap || rapid;
  };

  function damageMultiplier() {
    const ally = W.net && (W.net.role === 'host'
      ? Object.values(W.net.remote).some(r => r.pose && r.pose.berserker)
      : W.net.role === 'client' && W.net.allyBerserker);
    const rage = player.berserkerLevel ? 2 - U.clamp(player.health / player.maxHealth, 0, 1) : 1;
    return (player.weaponMult || 1) * (player.teamMult || 1) * rage * (ally ? 1.2 : 1);
  }

  player.combatMultiplier = damageMultiplier;
  player.pressAttack = function (held) {
    if (!player.alive || !player.active || player.ghost) return;   // ghosts can't attack
    if (player.currentWeapon === 'bow') player.startDraw();
    else {
      if (held && player.gunslingerLevel && player.currentWeapon === 'deagle') player.pistolHeld = true;
      player.attack();
    }
  };
  player.releaseAttack = function () {
    player.pistolHeld = false;
    if (player.currentWeapon === 'bow') player.releaseDraw();
  };

  // Begin pulling the bowstring back (charges while held).
  player.startDraw = function () {
    if (!player.alive || !player.active || player.currentWeapon !== 'bow') return;
    if (player._bowDrawing || player._bowSnap !== undefined) return;
    if (player._t - player.lastAttack < 0.15) return;
    player._bowDrawing = true; player._bowCharge = 0;
    if (player.bowNock) { player.bowNock.visible = true; player.bowNock.position.copy(player._nockHome); }
  };
  // Release the string: the arrow flies with power scaled by how far you drew.
  player.releaseDraw = function () {
    if (!player._bowDrawing) return;
    player._bowDrawing = false;
    const charge = player._bowCharge || 0;
    player._bowCharge = 0;
    if (charge >= 0.12) {                 // too short a draw fizzles (no shot)
      if (!player.isKawaii && (player.arrowCount || 0) <= 0) {   // limited ammo — out of arrows (Kawaii's are endless)
        if (player.bowNock) player.bowNock.visible = false;
        if (player._t - (player._noAmmoT || 0) > 1.2) { player._noAmmoT = player._t; W.hud.toast('Out of arrows! 🏹 Find more in chests'); }
        return;
      }
      if (!player.isKawaii) player.arrowCount -= 1;
      player.lastAttack = player._t;
      if (W.sfx) W.sfx.bow();
      fireArrow(charge);
      if (player.bowNock) player.bowNock.visible = false;
      player._bowSnap = 0;                // release recoil (HUD ammo refreshes each frame)
    }
  };

  player.attack = function () {
    if (!player.alive || !player.active) return;
    if (player.isDragon && W.dragon.barrage()) return;
    const now = player._t;
    let cd = player.currentWeapon === 'scythe' ? 1.1 : ATTACK_CD;   // the scythe swings slow but hits like a truck
    if (player.currentWeapon === 'deagle' && player.gunslingerLevel) {
      cd = player.gunslingerLevel >= 3 ? 0.2 : 0.3;
      if (now < player.rapidUntil) cd /= 3;
    }
    cd /= (player.attackSpeedMult || 1);                  // Lü Bu: permanent +25% attack speed
    if ((player.unrivaledT || 0) > 0) cd /= 1.8;          // Unrivaled Strength: swing/fire 80% faster
    if (now - player.lastAttack + 1e-9 < cd) return;
    player.lastAttack = now;
    if (player.currentWeapon === 'axe' && player.berserkerLevel) {
      player.leftAxeSwing = !player.leftAxeSwing;
    }
    player.swing = 0; // drives the swing / recoil animation

    if (player.currentWeapon === 'shotgun') { fireShotgun(); return; }
    if (player.currentWeapon === 'rifle') { fireRifle(); return; }
    if (player.currentWeapon === 'deagle') { fireDeagle(); return; }
    if (player.currentWeapon === 'scepter') { fireScepter(); return; }

    const fury = player.isDragon ? W.dragon.swing() : 1;
    // melee swing whoosh (heavier for the mace / scythe)
    if (W.sfx) { const heavy = player.currentWeapon === 'mace' || player.currentWeapon === 'scythe'; W.sfx[heavy ? 'heavySwing' : 'swing'](); }

    const ray = new THREE.Raycaster();
    ray.setFromCamera({ x: 0, y: 0 }, player.camera);
    ray.far = player.currentWeapon === 'spear' ? 6 : player.currentWeapon === 'fists' ? 2.6 : player.attackRange;

    const targets = [];
    W.world.trees.forEach((t) => { if (t.userData.alive) targets.push(t); });
    W.enemies.list.forEach((e) => { if (e.alive) targets.push(e.group); });
    if (W.world.villagerGroups) W.world.villagerGroups().forEach((g) => targets.push(g));   // villagers are targetable too

    const hits = ray.intersectObjects(targets, true);
    if (!hits.length) return;
    const root = findRoot(hits[0].object);
    if (!root) return;

    if (root.userData.type === 'enemy') {
      // can't strike a wolf through a tent wall (same cover rule as their bite)
      if (W.world.wallBetween(player.pos.x, player.pos.z, root.position.x, root.position.z)) return;
      const e = W.enemies.list.find((x) => x.group === root);
      const headY = root.position.y + (W.enemies.headY ? W.enemies.headY(e) : 1.7);
      const head = Math.abs(hits[0].point.y - headY) < 0.45;          // struck the head
      let dmg;
      const meleeBuff = (player.unrivaledT || 0) > 0 ? 10 : 1;   // Lü Bu Unrivaled Strength: 10× melee
      const mult = meleeBuff * (player.headMult || 1) * damageMultiplier() * (player.classDmgMult || 1);
      if (player.currentWeapon === 'spear') {
        dmg = Math.round((head ? 25 : 15) * mult);
      } else if (player.currentWeapon === 'axe') {
        dmg = Math.round(axeDamage(head) * mult);
      } else if (player.currentWeapon === 'blade' || player.currentWeapon === 'halberd') {
        dmg = Math.round(player.attackDmg * (head ? 2 : 1) * mult);
      } else {
        dmg = player.attackDmg * mult;
        if (head) dmg = Math.round(dmg * 2.2);
      }
      dmg *= fury;
      if (W.net && W.net.role === 'client') {
        W.net.sendHit(root.userData.id, dmg);  // host resolves the damage
      } else {
        const killed = W.enemies.damage(root, dmg, player.pos);
        if (killed) player.creditKill(root.userData.kind);
      }
      // Vampire lifesteal: heal for the damage dealt (2x at night)
      if (player.isVampire) { player.health = Math.min(player.maxHealth, player.health + dmg * ((W.world.isNight && W.world.isNight()) ? 5 : 1)); }
      if (player.wrathT > 0) player.health = Math.min(player.maxHealth, player.health + dmg * (player.wrathMult || 1));   // Hades Wrath lifesteal
      if (player.invisible) player.invisible = false;   // dealing damage breaks stealth
      player.popDamage(root.position, dmg, head);
      if (W.sfx) { if (head) W.sfx.headshot(); else if (player.currentWeapon === 'mace' && W.sfx.maceHit) W.sfx.maceHit(); else W.sfx.hit(); }
      if (head) { W.hud.toast('🎯 HEADSHOT! ' + dmg); onHeadshot(); }
    } else if (root.userData.type === 'villager') {
      hitVillager(root, fury * Math.max(10, Math.round((player.attackDmg || 20) * (player.weaponMult || 1))));
    } else if (root.userData.type === 'tree') {
      const dmg = fury * (10 + player.axeLevel * 5);                 // sharper axe = bigger chips
      if (W.sfx) W.sfx.chop();
      const wood = W.world.chopTree(root, dmg);
      showTreeHealth(root, dmg);                            // floating damage + a health bar
      if (wood) {
        // the felled tree's wood drops on the ground — look at it & press J to sack it
        if (W.sack && W.sack.dropWoodAt) { W.sack.dropWoodAt(root.position.x, root.position.z, wood); W.hud.toast('🪵 Timber! ' + wood + ' wood on the ground — look & press J'); }
        else { player.wood += wood; W.hud.toast('+' + wood + ' wood'); }
        if (W.net && W.net.role) W.net.sendChop(W.world.treeIndex(root));
        const sap = rollSaplings();                         // each felled tree may drop saplings
        if (sap > 0) { player.saplings += sap; W.hud.toast('🌱 +' + sap + ' sapling' + (sap === 1 ? '' : 's') + (sap >= 100 ? ' JACKPOT!! 🎉' : '')); }
      }
    }
  };

  // Sapling drop roll per felled tree: 25% for 1, 10% for 2, 5% for 3, 1% for 4,
  // 0.5% for 5, and 0.00000000000000001% for a jackpot of 100.
  function rollSaplings() {
    const r = Math.random();
    if (r < 1e-19) return 100;
    if (r < 0.005) return 5;
    if (r < 0.015) return 4;
    if (r < 0.065) return 3;
    if (r < 0.165) return 2;
    if (r < 0.415) return 1;
    return 0;
  }

  // Show the damage dealt and the tree's remaining health when you chop it.
  function showTreeHealth(tree, dmg) {
    player.popDamage(tree.position, dmg);                  // floating damage number
    if (!player._treeBars) player._treeBars = [];
    let s = tree.userData._hpBar;
    if (!s) {
      const cv = document.createElement('canvas'); cv.width = 140; cv.height = 36;
      s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), depthTest: false, transparent: true }));
      s.userData.cv = cv; s.scale.set(2.4, 0.62, 1); s.renderOrder = 997;
      tree.userData._hpBar = s; player.scene.add(s);
      player._treeBars.push(tree);
    }
    const hp = Math.max(0, tree.userData.hp), max = tree.userData.maxHp, frac = hp / max;
    const cv = s.userData.cv, ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, 140, 36);
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(8, 8, 124, 18);
    ctx.fillStyle = frac > 0.5 ? '#6fdc54' : (frac > 0.25 ? '#f2c33a' : '#e5483a');
    ctx.fillRect(10, 10, 120 * frac, 14);
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.strokeRect(8, 8, 124, 18);
    ctx.font = "bold 14px 'Trebuchet MS', sans-serif"; ctx.fillStyle = '#fff';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(Math.ceil(hp) + ' / ' + max, 70, 17);
    s.material.map.needsUpdate = true;
    s.position.set(tree.position.x, tree.position.y + (tree.userData.big ? 9.5 : 6.2), tree.position.z);
    s.material.opacity = 1;
    tree.userData._hpBarT = player._t;
  }
  function updateTreeBars() {
    if (!player._treeBars) return;
    for (let i = player._treeBars.length - 1; i >= 0; i--) {
      const tree = player._treeBars[i], s = tree.userData._hpBar;
      if (!s) { player._treeBars.splice(i, 1); continue; }
      const age = player._t - tree.userData._hpBarT;
      if (!tree.userData.alive || age > 2.5) s.material.opacity = Math.max(0, 1 - (age - 2.5) / 0.6);
      if (!tree.userData.alive || age > 3.1) {
        player.scene.remove(s);
        if (s.material.map) s.material.map.dispose();
        s.material.dispose();
        tree.userData._hpBar = null; player._treeBars.splice(i, 1);
      }
    }
  }

  // The sawed-off shotgun: a hard-hitting short-range blast with buckshot splash.
  function applyShot(root, dmg) {
    if (W.net && W.net.role === 'client') W.net.sendHit(root.userData.id, dmg);
    else { const killed = W.enemies.damage(root, dmg, player.pos); if (killed) player.creditKill(root.userData.kind); }
    player.popDamage(root.position, dmg);
  }
  // --- Magazines & reloading: revolver 6 · rifle 30 · shotgun 8 · dual pistols 30 ----
  const MAG = { deagle: 6, rifle: 30, shotgun: 8 };
  const RELOAD_SEC = 3.2;
  function gunReserve(w) { return w === 'deagle' ? player.deagleRounds : w === 'rifle' ? player.rounds : player.shells; }
  function setGunReserve(w, v) { if (w === 'deagle') player.deagleRounds = v; else if (w === 'rifle') player.rounds = v; else player.shells = v; }
  function capacity(w) { return w === 'deagle' && player.gunslingerLevel ? 30 : MAG[w]; }
  function magCount(w) { const m = player.gunMag || (player.gunMag = {}); return m[w] | 0; }
  function fillMag(w) {                                   // instant top-up from the spare reserve
    const m = player.gunMag || (player.gunMag = {});
    const take = Math.min(capacity(w) - (m[w] | 0), gunReserve(w));
    if (take <= 0) return false;
    m[w] = (m[w] | 0) + take; setGunReserve(w, gunReserve(w) - take); return true;
  }
  // true if a round is chambered (the first mag loads free); otherwise kicks off a reload
  function readyToFire(w) {
    if (player.reloading) return false;
    const m = player.gunMag || (player.gunMag = {});
    if (m[w] == null) fillMag(w);                         // first draw of this gun: load the mag for free
    if ((m[w] | 0) > 0) return true;
    player.reload();                                      // empty mag -> begin reload
    return false;
  }
  function spendRound(w) { const m = player.gunMag; m[w] = (m[w] | 0) - 1; }
  function refundRound(w) { const m = player.gunMag || (player.gunMag = {}); m[w] = Math.min(capacity(w), (m[w] | 0) + 1); }
  function ammoLabel(w) { return magCount(w) + '/' + capacity(w) + (gunReserve(w) > 0 ? '  (' + gunReserve(w) + ' spare)' : ''); }
  player.ammoWeapon = function () {
    if (capacity(player.currentWeapon)) return player.currentWeapon;
    if (player[OWN_FLAG[player.lastGun]]) return player.lastGun;
    return Object.keys(MAG).find(w => player[OWN_FLAG[w]]);
  };
  player.ammoStatus = function () {
    const w = player.ammoWeapon();
    if (!w) return '';
    const loading = player.reloading && player.reloadW === w;
    return (loading ? 'Reloading' : 'Loaded') + ' ' + magCount(w) + '/' + capacity(w) + '   ·   Spare ' + gunReserve(w);
  };
  player.reload = function () {
    const w = player.currentWeapon; if (!capacity(w) || player.reloading) return;
    if (magCount(w) >= capacity(w)) { if (W.hud) W.hud.toast('Magazine full 🔫'); return; }
    if (gunReserve(w) <= 0) { if (W.hud) W.hud.toast('No spare ammo to reload 🔫'); return; }
    player.reloading = true; player.reloadT = w === 'deagle' && player.gunslingerLevel ? 1.9 : RELOAD_SEC; player.reloadW = w;
    if (W.sfx && W.sfx.select) W.sfx.select();
    if (W.hud) W.hud.toast('🔄 Reloading… (' + player.reloadT + 's)');
  };
  player.stepReload = function (dt) {
    if (!player.reloading) return;
    player.reloadT -= dt;
    if (player.reloadT <= 0) {
      const w = player.reloadW; player.reloading = false; fillMag(w);
      if (W.sfx && W.sfx.select) W.sfx.select();
      if (W.hud) W.hud.toast('🔫 Reloaded — ' + ammoLabel(w));
    }
  };

  function fireShotgun() {
    if (!readyToFire('shotgun')) return;
    spendRound('shotgun');
    if (W.sfx) W.sfx.shotgun();
    const ray = new THREE.Raycaster();
    ray.setFromCamera({ x: 0, y: 0 }, player.camera);
    ray.far = 22;
    const targets = [];
    W.enemies.list.forEach((e) => { if (e.alive) targets.push(e.group); });
    if (W.world.villagerGroups) W.world.villagerGroups().forEach((g) => targets.push(g));   // villagers are targetable too
    const hits = ray.intersectObjects(targets, true);
    const dmg = 9 * (player.gunDmgMult || 1) * (player.headMult || 1) * damageMultiplier();
    let hitPos = null, hitRoot = null;
    if (hits.length) { hitRoot = findRoot(hits[0].object); hitPos = hits[0].point; }
    if (hitRoot && hitRoot.userData.type === 'enemy') { applyShot(hitRoot, dmg); if (player.bulletRefund && Math.random() < player.bulletRefund) refundRound('shotgun'); }
    else if (hitRoot && hitRoot.userData.type === 'villager') hitVillager(hitRoot, dmg);
    if (hitPos) {                              // buckshot splash to nearby foes
      for (const e of W.enemies.list) {
        if (!e.alive || e.group === hitRoot) continue;
        if (Math.hypot(e.group.position.x - hitPos.x, e.group.position.z - hitPos.z) < 3) applyShot(e.group, 4);
      }
    }
  }

  // The rifle: a fast, long-range precision shot — single target, high damage, with a muzzle tracer.
  function fireRifle() {
    if (!readyToFire('rifle')) return;
    spendRound('rifle');
    if (W.sfx && W.sfx.gun) W.sfx.gun();
    const ray = new THREE.Raycaster();
    ray.setFromCamera({ x: 0, y: 0 }, player.camera);
    ray.far = 90;
    if (player.aimbot) {                                    // Soldier: auto-lock the shot to the nearest foe
      let best = null, bd = 90 * 90;
      const cam = player.camera.getWorldPosition(new THREE.Vector3());
      const fwd = player.camera.getWorldDirection(new THREE.Vector3());
      for (const e of W.enemies.list) {
        if (!e.alive) continue;
        const dx = e.group.position.x - cam.x, dz = e.group.position.z - cam.z, dd = dx * dx + dz * dz;
        if (dd > bd) continue;
        const len = Math.hypot(dx, dz) || 1;
        if ((dx / len) * fwd.x + (dz / len) * fwd.z < 0.1) continue;   // only foes roughly in front of you
        if (W.world.wallBetween && W.world.wallBetween(cam.x, cam.z, e.group.position.x, e.group.position.z)) continue;   // needs line of sight
        bd = dd; best = e;
      }
      if (best) { const aim = best.group.position.clone(); aim.y += (W.enemies.headY ? W.enemies.headY(best) : 1.7); ray.set(cam, aim.sub(cam).normalize()); }   // lock onto the head
    }
    const targets = [];
    W.enemies.list.forEach((e) => { if (e.alive) targets.push(e.group); });
    if (W.world.villagerGroups) W.world.villagerGroups().forEach((g) => targets.push(g));   // villagers are targetable too
    const hits = ray.intersectObjects(targets, true);
    if (hits.length) {
      const root = findRoot(hits[0].object);
      if (root && root.userData.type === 'enemy') {
        const e = W.enemies.list.find((x) => x.group === root);
        const headY = root.position.y + (W.enemies.headY ? W.enemies.headY(e) : 1.7);
        const head = Math.abs(hits[0].point.y - headY) < 0.5;
        let dmg = 18 * (player.gunDmgMult || 1) * (player.headMult || 1) * damageMultiplier(); if (head) dmg = Math.round(dmg * 2.2);
        if (W.net && W.net.role === 'client') W.net.sendHit(root.userData.id, dmg);
        else { const killed = W.enemies.damage(root, dmg, player.pos); if (killed) player.creditKill(root.userData.kind); }
        player.popDamage(root.position, dmg, head);
        if (head) { if (W.hud) W.hud.toast('🎯 HEADSHOT! ' + dmg); onHeadshot(); }
        const _rifleRefund = Math.max(player.bulletRefund || 0, (player.isHunter && (player.classLevel || 1) >= 2) ? 0.5 : 0);   // Hunter Lv2 or Gunslinger talent
        if (_rifleRefund && Math.random() < _rifleRefund) { refundRound('rifle'); if (W.hud) W.hud.toast('🎯 Bullet recovered!'); }
      } else if (root && root.userData.type === 'villager') { hitVillager(root, 18); }
    }
    // muzzle tracer down the barrel line (follows the aimbot lock when active)
    const dir = player.aimbot ? ray.ray.direction.clone() : player.camera.getWorldDirection(new THREE.Vector3());
    const start = player.camera.getWorldPosition(new THREE.Vector3()).addScaledVector(dir, 0.7);
    const tracer = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 30),
      new THREE.MeshBasicMaterial({ color: 0xfff0b0, transparent: true, opacity: 0.6, fog: false }));
    tracer.position.copy(start.clone().addScaledVector(dir, 15));
    tracer.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), dir.clone().normalize());
    player.scene.add(tracer);
    setTimeout(() => player.scene.remove(tracer), 70);
  }

  // The Mage's arcane scepter: an infinite magic bolt — 50 dmg, 150 on a headshot.
  function fireScepter() {
    if (W.sfx) { const s = W.sfx.magic || W.sfx.blast || W.sfx.pew; if (s) s(); }   // arcane bolt
    const ray = new THREE.Raycaster();
    ray.setFromCamera({ x: 0, y: 0 }, player.camera);
    ray.far = 90;
    const targets = [];
    W.enemies.list.forEach((e) => { if (e.alive) targets.push(e.group); });
    if (W.world.villagerGroups) W.world.villagerGroups().forEach((g) => targets.push(g));
    const hits = ray.intersectObjects(targets, true);
    if (hits.length) {
      const root = findRoot(hits[0].object);
      if (root && root.userData.type === 'enemy') {
        const e = W.enemies.list.find((x) => x.group === root);
        const headY = root.position.y + (W.enemies.headY ? W.enemies.headY(e) : 1.7);
        const head = Math.abs(hits[0].point.y - headY) < 0.5;
        const dmg = (head ? 150 : 50) * (player.headMult || 1) * damageMultiplier() * (player.classDmgMult || 1);
        if (W.net && W.net.role === 'client') W.net.sendHit(root.userData.id, dmg);
        else { const killed = W.enemies.damage(root, dmg, player.pos); if (killed) player.creditKill(root.userData.kind); }
        if (player.wrathT > 0) player.health = Math.min(player.maxHealth, player.health + dmg * (player.wrathMult || 1));   // Hades Wrath lifesteal
        if (player.invisible) player.invisible = false;   // dealing damage breaks stealth
        player.popDamage(root.position, dmg, head);
        if (head) { if (W.hud) W.hud.toast('🔮 ARCANE HEADSHOT! ' + dmg); onHeadshot(); }
      } else if (root && root.userData.type === 'villager') { hitVillager(root, 50); }
    }
    // glowing purple bolt down the aim line
    const dir = player.camera.getWorldDirection(new THREE.Vector3());
    const start = player.camera.getWorldPosition(new THREE.Vector3()).addScaledVector(dir, 0.7);
    const bolt = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 30),
      new THREE.MeshBasicMaterial({ color: player.hades ? 0xff1030 : 0x9a5cff, transparent: true, opacity: 0.75, fog: false }));
    bolt.position.copy(start.clone().addScaledVector(dir, 15));
    bolt.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), dir.clone().normalize());
    player.scene.add(bolt);
    setTimeout(() => player.scene.remove(bolt), 80);
  }

  // The Desert Eagle — a hard-hitting hitscan pistol (150 dmg, 7-round mag).
  function fireDeagle() {
    if (!readyToFire('deagle')) return;
    spendRound('deagle');
    if (player.gunslingerLevel) {
      const pistol = player.nextLeft ? player.leftPistol : player.deagle;
      pistol.userData.shotAt = player._t;
      player.nextLeft = !player.nextLeft;
    }
    if (W.sfx) (W.sfx.deagle || W.sfx.gun)();
    const ray = new THREE.Raycaster();
    ray.setFromCamera({ x: 0, y: 0 }, player.camera);
    ray.far = 80;
    const targets = [];
    W.enemies.list.forEach((e) => { if (e.alive) targets.push(e.group); });
    if (W.world.villagerGroups) W.world.villagerGroups().forEach((g) => targets.push(g));   // villagers are targetable too
    const hits = ray.intersectObjects(targets, true);
    if (hits.length) {
      const root = findRoot(hits[0].object);
      if (root && root.userData.type === 'enemy') {
        const e = W.enemies.list.find((x) => x.group === root);
        const headY = root.position.y + (W.enemies.headY ? W.enemies.headY(e) : 1.7);
        const head = Math.abs(hits[0].point.y - headY) < 0.5;
        const base = player.gunslingerLevel ? (head ? 40 : 30) : (head ? 225 : 150);
        let dmg = base * (player.gunDmgMult || 1) * (player.headMult || 1) * damageMultiplier();
        if (head) dmg = Math.round(dmg);
        if (W.net && W.net.role === 'client') W.net.sendHit(root.userData.id, dmg);
        else { const killed = W.enemies.damage(root, dmg, player.pos); if (killed) player.creditKill(root.userData.kind); }
        player.popDamage(root.position, dmg, head);
        if (head) { if (W.hud) W.hud.toast('🎯 HEADSHOT! ' + dmg); onHeadshot(); }
        if (player.bulletRefund && Math.random() < player.bulletRefund) refundRound('deagle');   // Gunslinger refund
      } else if (root && root.userData.type === 'villager') { hitVillager(root, Math.round((player.gunslingerLevel ? 30 : 150) * (player.gunDmgMult || 1))); }
    }
    const dir = player.camera.getWorldDirection(new THREE.Vector3());
    const start = player.camera.getWorldPosition(new THREE.Vector3()).addScaledVector(dir, 0.6);
    const tracer = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.035, 24),
      new THREE.MeshBasicMaterial({ color: 0xfff0b0, transparent: true, opacity: 0.65, fog: false }));
    tracer.position.copy(start.clone().addScaledVector(dir, 12));
    tracer.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), dir.clone().normalize());
    player.scene.add(tracer);
    setTimeout(() => player.scene.remove(tracer), 70);
  }

  // The bow: looses a coloured arrow that flies and hits a foe.
  const ARROW_FWD = new THREE.Vector3(0, 0, -1);
  // A pink cupid heart that flies instead of an arrow (Kawaii Fighter).
  function buildHeartArrow() {
    const g = new THREE.Group();
    const pink = new THREE.MeshStandardMaterial({ color: 0xff5aa0, emissive: 0xff2a80, emissiveIntensity: 0.55, roughness: 0.5, flatShading: true });
    for (const sx of [-0.06, 0.06]) { const lobe = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), pink); lobe.position.set(sx, 0.05, 0); g.add(lobe); }
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.2, 4), pink); tip.rotation.x = Math.PI; tip.position.set(0, -0.09, 0); g.add(tip);
    return g;
  }
  function fireArrow(charge) {
    const c = charge == null ? 1 : U.clamp(charge, 0, 1);
    const dir = player.camera.getWorldDirection(new THREE.Vector3());
    const start = player.camera.getWorldPosition(new THREE.Vector3()).addScaledVector(dir, 0.6);
    start.y -= 0.14;                                   // leaves from the bow, just under the crosshair
    const kawaii = !!player.isKawaii;
    const arrow = kawaii ? buildHeartArrow() : buildFlyingArrow();
    arrow.position.copy(start);
    if (!kawaii) arrow.quaternion.setFromUnitVectors(ARROW_FWD, dir.clone().normalize());
    player.scene.add(arrow);
    const speed = 38 + c * 40;                         // buffed: fuller draw → faster, flatter arrow
    player.arrows.push({ mesh: arrow, vel: dir.clone().multiplyScalar(speed), life: 0, pow: c, heart: kawaii });
  }
  function applyArrow(root, pow, head) {
    const c = pow == null ? 1 : pow;
    let dmg;
    if (player.bowBodyDmg) {   // Lü Bu War Bow: fixed 500 body / 5,000 head (+bonus while low)
      dmg = ((head ? (player.bowHeadDmg || 5000) : player.bowBodyDmg) + (player.bowDmgBonus || 0)) * (player.headMult || 1) * damageMultiplier();
      dmg = Math.round(dmg);
    } else {
      dmg = (Math.round(9 + c * 15) + (player.bowDmgBonus || 0)) * (player.headMult || 1) * damageMultiplier();    // buffed: fuller draw hits much harder
      if (head) dmg = Math.round(dmg * 2.2);                           // headshot!
    }
    // Kawaii heart arrows: stun the foe 2s, pop hearts overhead & drop their defense 5s.
    if (player.isKawaii && W.enemies.kawaiiStun) W.enemies.kawaiiStun(root, 2, 5);
    if (W.net && W.net.role === 'client') W.net.sendHit(root.userData.id, dmg);
    else { const killed = W.enemies.damage(root, dmg, player.pos); if (killed) { player.creditKill(root.userData.kind); if (player.isKawaii && player.spawnCupid) player.spawnCupid(); } }   // Kawaii bow kill -> a cupid
    player.popDamage(root.position, dmg, head);
    if (W.sfx) { if (head) W.sfx.headshot(); else W.sfx.hit(); }
    if (head) { W.hud.toast('🎯 HEADSHOT! ' + dmg); onHeadshot(); }
  }

  // --- Floating damage numbers (Fortnite-style) -------------------------------
  function makeDamageSprite(amount, color) {
    const cv = document.createElement('canvas'); cv.width = 128; cv.height = 96;
    const ctx = cv.getContext('2d');
    ctx.font = "900 60px 'Trebuchet MS', sans-serif";
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 8; ctx.strokeStyle = 'rgba(0,0,0,0.9)'; ctx.lineJoin = 'round';
    ctx.strokeText(amount, 64, 50); ctx.fillStyle = color; ctx.fillText(amount, 64, 50);
    const tex = new THREE.CanvasTexture(cv); tex.anisotropy = 2;
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
    spr.renderOrder = 998;
    return spr;
  }
  player.popDamage = function (pos, amount, head) {
    if (!player._dmgNums) player._dmgNums = [];
    const big = head || amount >= 9;
    const spr = makeDamageSprite(Math.round(amount), head ? '#ff5a5a' : (big ? '#ffd23a' : '#ffffff'));
    spr.position.set(pos.x + (Math.random() - 0.5) * 0.7, pos.y + (head ? 2.4 : 1.9), pos.z + (Math.random() - 0.5) * 0.7);
    player.scene.add(spr);
    player._dmgNums.push({ spr, t: 0, vx: (Math.random() - 0.5) * 0.8, vy: 1.5, big });
  };
  function updateDamageNums(dt) {
    for (let i = player._dmgNums.length - 1; i >= 0; i--) {
      const d = player._dmgNums[i]; d.t += dt;
      d.spr.position.y += d.vy * dt; d.spr.position.x += d.vx * dt; d.vy *= (1 - dt * 1.5);
      const k = d.t / 1.2;
      const pop = 1 + Math.min(d.t * 5, 0.5) - Math.max(0, k - 0.5) * 0.45;   // pop in, then shrink
      const base = d.big ? 1.05 : 0.78;
      d.spr.scale.set(base * pop, base * 0.75 * pop, 1);
      d.spr.material.opacity = k < 0.65 ? 1 : Math.max(0, 1 - (k - 0.65) / 0.35);
      if (d.t > 1.2) {
        player.scene.remove(d.spr);
        if (d.spr.material.map) d.spr.material.map.dispose();
        d.spr.material.dispose();
        player._dmgNums.splice(i, 1);
      }
    }
  }
  // advance arrows in flight; hit foes or expire
  function updateArrows(dt) {
    for (let i = player.arrows.length - 1; i >= 0; i--) {
      const a = player.arrows[i];
      a.life += dt;
      a.vel.y -= 9.8 * dt * 0.45;                       // gentle gravity drop
      a.mesh.position.addScaledVector(a.vel, dt);
      if (a.heart) { a.mesh.rotation.z += dt * 7; a.mesh.rotation.y += dt * 2; }   // hearts tumble prettily
      else a.mesh.quaternion.setFromUnitVectors(ARROW_FWD, a.vel.clone().normalize());
      let done = false;
      for (const e of W.enemies.list) {
        if (!e.alive) continue;
        const ep = e.group.position;
        const hd = Math.hypot(a.mesh.position.x - ep.x, a.mesh.position.z - ep.z);
        if (hd < 1.0 && a.mesh.position.y > ep.y - 0.2 && a.mesh.position.y < ep.y + 2.9) {
          const headY = ep.y + (W.enemies.headY ? W.enemies.headY(e) : 1.7);
          const head = Math.abs(a.mesh.position.y - headY) < 0.42;     // arrow struck the head
          applyArrow(e.group, a.pow, head); done = true; break;
        }
      }
      const groundY = W.world.heightAt(a.mesh.position.x, a.mesh.position.z);
      if (done || a.life > 3.5 || a.mesh.position.y < groundY - 0.1) {
        player.scene.remove(a.mesh); player.arrows.splice(i, 1);
      }
    }
  }

  // Teleport to the village — owner-only dev perk (press V). Handy for visiting the archers & houses.
  player.teleportVillage = function () {
    if (!OWNER) return;                                       // owner-only
    const vp = W.world.villagePos;
    if (!vp) { if (W.hud && W.hud.toast) W.hud.toast('No village on this map'); return; }
    const gx = vp.x, gz = vp.z + 15;                          // arrive just outside the plaza
    if (player._mount) player.toggleMount && player.toggleMount();
    player.pos.set(gx, W.world.heightAt(gx, gz) + C.EYE_HEIGHT, gz);
    player.vy = 0; player.grounded = true;
    if (W.hud && W.hud.toast) W.hud.toast('🏹 Teleported to the village');
    if (W.hud && W.hud.banner) W.hud.banner('THE VILLAGE', 'Guarded by archers', '#cfe8b6');
  };

  // Reward for a kill (used locally, and by net for remote-credited kills).
  player.creditKill = function (kind) {
    player.kills += 1;
    if (W.sfx) W.sfx.kill();
    // Bandits (raiders, outlaws & the bandit boss) pay out: every 5 killed = 1 Treeling Coin.
    if (kind === 'bandit' || kind === 'outlaw') {
      player.banditKills += 1;
      if (player.banditKills % 5 === 0) {
        player.treelingCoins = W.classes ? W.classes.addCoins(1) : player.treelingCoins + 1;   // persist to the wallet
        if (W.sfx && W.sfx.coin) W.sfx.coin();
        W.hud.toast('🪙 +1 Treeling Coin! (' + player.treelingCoins + ')');
      } else {
        W.hud.toast('🗡️ Bandit down — ' + (player.banditKills % 5) + '/5 to a 🪙');
      }
    }
    const bonus = kind === 'werewolf' ? 2 : 1;
    if (Math.random() < 0.6) player.wood += bonus;
    // wolves & their kin drop RAW meat into your sack — cook it at a fire before it feeds you
    const meat = { wolf: 1, werewolf: 2, bear: 3 }[kind] || 0;
    if (meat) { player.wolfMeat += meat; W.hud.toast('🥩 +' + meat + ' raw wolf meat — cook it at a fire'); }
    // Ares: the God of War grows stronger with every kill, and each kill rallies +1 Spartan
    if (player.isAres) {
      player.attackDmg = (player.attackDmg || 120) + 4;          // war-god rage: stronger strikes
      if (player.spawnSpartan) player.spawnSpartan();            // +1 Spartan (capped)
    }
    if (player.hades) { player.classDmgMult = (player.classDmgMult || 10) + 0.5; player.attackDmg = (player.attackDmg || 500) + 20; }   // Hades grows stronger per kill
    // Hunter: every 5 wolves killed rallies another alpha wolf to the pack
    if (player.isHunter && kind === 'wolf') {
      player._wolfKills = (player._wolfKills || 0) + 1;
      if (player._wolfKills % 5 === 0 && player.spawnAlphaWolf) player.spawnAlphaWolf();
    }
  };

  function findRoot(obj) {
    let o = obj;
    while (o) {
      if (o.userData && o.userData.type) return o;
      o = o.parent;
    }
    return null;
  }

  // Hurt a town civilian (villagers are mortal — you can attack them).
  function hitVillager(root, dmg) {
    if (!W.world.damageVillager) return;
    const killed = W.world.damageVillager(root, dmg, player.pos);
    if (player.popDamage) player.popDamage(root.position, dmg, false);
    if (W.sfx && W.sfx.hit) W.sfx.hit();
    if (killed && W.hud) W.hud.toast('🩸 A villager falls…');
  }

  // "Go for the Head" talent: every headshot permanently DOUBLES your total damage.
  function onHeadshot() {
    if (!player.headDoubles) return;
    player.headMult = (player.headMult || 1) * 2;
    if (W.hud && W.hud.toast) W.hud.toast('💥 DAMAGE DOUBLED! ×' + player.headMult);
  }

  // --- your personal STARTER BOX: spawns at your feet with your name; press F to open ---
  let boxPromptEl = null;
  function boxPrompt() {
    if (boxPromptEl) return boxPromptEl;
    boxPromptEl = document.createElement('div');
    boxPromptEl.id = 'starterBoxPrompt';
    boxPromptEl.style.cssText = 'position:fixed;left:50%;bottom:120px;transform:translateX(-50%);z-index:9;display:none;' +
      'background:rgba(12,16,10,.82);border:2px solid #ffd873;border-radius:10px;padding:8px 16px;' +
      "font:bold 15px 'Trebuchet MS',sans-serif;color:#ffe9b0;text-shadow:0 1px 2px #000;pointer-events:none;white-space:nowrap;";
    document.body.appendChild(boxPromptEl);
    return boxPromptEl;
  }
  function makeStarterBoxMesh(name) {
    const g = new THREE.Group();
    const wood = new THREE.MeshStandardMaterial({ color: 0x9c6631, roughness: 0.9, flatShading: true });
    const woodDk = new THREE.MeshStandardMaterial({ color: 0x6f4622, roughness: 1, flatShading: true });
    const gold = new THREE.MeshStandardMaterial({ color: 0xffcf4a, emissive: 0xffb020, emissiveIntensity: 0.5, roughness: 0.4, metalness: 0.5 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.7, 0.9), wood); body.position.y = 0.35; body.castShadow = true; g.add(body);
    const lid = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.16, 0.98), woodDk); lid.position.y = 0.78; g.add(lid);
    for (const sx of [-0.45, 0.45]) for (const sz of [-0.45, 0.45]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.72, 0.08), woodDk); p.position.set(sx, 0.36, sz); g.add(p); }
    const lock = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.06), gold); lock.position.set(0, 0.5, 0.47); g.add(lock);
    const cv = document.createElement('canvas'); cv.width = 320; cv.height = 84;
    const c = cv.getContext('2d');
    c.fillStyle = 'rgba(20,24,14,.92)'; c.fillRect(6, 8, 308, 68);
    c.strokeStyle = '#ffd873'; c.lineWidth = 4; c.strokeRect(6, 8, 308, 68);
    c.font = "bold 22px 'Trebuchet MS',sans-serif"; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillStyle = '#ffe9b0'; c.fillText('📦 ' + name, 160, 30);
    c.font = "bold 15px 'Trebuchet MS',sans-serif"; c.fillStyle = '#bcd48a'; c.fillText('press F to open', 160, 56);
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthTest: false }));
    spr.scale.set(1.7, 0.45, 1); spr.position.y = 1.45; g.add(spr);
    g.userData.tag = spr;
    return g;
  }
  player.spawnStarterBox = function (name) {
    // No more crates — you simply START with your kit: an axe, 5 cooked meat, and 4 chips.
    if (player.starterBox && player.starterBox.group) player.scene.remove(player.starterBox.group);
    player.cookedMeat = (player.cookedMeat || 0) + 5;
    player.chips = (player.chips || 0) + 4;                   // 4 chips, 20 hunger each (eat with E)
    player.starterBox = { opened: true };                    // mark done so the F-prompt never shows
    if (player.noAxe) {                                       // ⛑️ Medic: no axe — fists only, keeps their bandages
      equipWeapon('fists');
      if (W.hud) { W.hud.banner('⛑️ MEDIC KIT', 'B bandage · V medkit · H team mist', '#8fd36a'); W.hud.toast('Treat nearby teammates first, then yourself'); }
      return;
    }
    player.hasAxe = true;
    if (player.isDragon) { equipWeapon('spear'); return; }
    if (player.isKawaii && player.currentWeapon === 'bow') {
      equipWeapon('bow');
      W.hud.toast('Cupid’s Bow · Unlimited heart arrows');
      return;
    }
    if (player.gunslingerLevel && player.currentWeapon === 'deagle') {
      equipWeapon('deagle');
      W.hud.toast('Dual pistols · Axe · 5 cooked meat · 4 chips');
      return;
    }
    equipWeapon('axe');
    if (player.berserkerLevel) {
      W.hud.toast('Dual axes · 5 cooked meat · 4 chips');
      return;
    }
    if (W.hud) { W.hud.banner('🎒 STARTER KIT', 'Axe · 5 Cooked Meat · 4 Chips', '#ffd873'); W.hud.toast('🪓 Axe  ·  🍖 x5 cooked meat  ·  🍟 x4 chips (E to eat)'); }
    return;
  };
  player._legacyStarterBox = function (name) {
    if (player.starterBox && player.starterBox.group) player.scene.remove(player.starterBox.group);
    const nm = (name || 'You').toString().slice(0, 12);
    const dir = new THREE.Vector3(); player.camera.getWorldDirection(dir); dir.y = 0;
    if (dir.lengthSq() < 0.01) dir.set(0, 0, -1); dir.normalize();
    const bx = player.pos.x + dir.x * 2.0, bz = player.pos.z + dir.z * 2.0;
    const g = makeStarterBoxMesh(nm);
    g.position.set(bx, W.world.heightAt(bx, bz), bz);
    player.scene.add(g);
    player.starterBox = { group: g, x: bx, z: bz, opened: false };
  };
  function openStarterBox() {
    const b = player.starterBox; if (!b || b.opened) return;
    b.opened = true;
    player.hasDeagle = true; player.deagleRounds += 7;
    player.hasAxe = true;
    player.cookedMeat += 5;                                   // 5 ready-to-eat cooked meat (eat with E)
    equipWeapon('deagle');
    if (W.sfx) (W.sfx.openbox || W.sfx.select)();
    if (player.gunslingerLevel) W.hud.banner('📦 STARTER KIT', '+7 pistol rounds · Axe · 5 Cooked Meat', '#ffd873');
    else if (W.hud) { W.hud.banner('📦 STARTER KIT', 'Revolver · Axe · 5 Cooked Meat', '#ffd873'); W.hud.toast('🔫 Revolver (7)  ·  🪓 Axe  ·  🍖 x5 cooked meat'); }
    if (boxPromptEl) boxPromptEl.style.display = 'none';
    player.scene.remove(b.group);
  }
  function nearCampfire() {
    const fires = W.world && W.world.campfires; if (!fires) return false;
    for (const f of fires) if (Math.hypot(player.pos.x - f.x, player.pos.z - f.z) < 3.2) return true;
    return false;
  }
  function cookMeat() {
    const n = player.wolfMeat; if (n <= 0) return;
    player.wolfMeat = 0; player.cookedMeat += n;
    if (W.sfx) (W.sfx.sizzle || W.sfx.eat)();
    if (W.hud) W.hud.toast('🍖🔥 Cooked ' + n + ' wolf meat — eat with E');
  }
  player.interactF = function () {
    const b = player.starterBox;
    if (b && !b.opened && Math.hypot(player.pos.x - b.x, player.pos.z - b.z) < 3.0) { openStarterBox(); return; }
    if (player.playerClass === 'ninja') { player.throwNinjaStar(); return; }   // Ninja: F hurls a shuriken
    if (player.wolfMeat > 0 && nearCampfire()) { cookMeat(); return; }
    player.drink();
  };

  // --- Ninja stars (shuriken) ------------------------------------------------
  function makeNinjaStar() {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: 0x8b93a2, metalness: 0.7, roughness: 0.3, flatShading: true });
    for (let a = 0; a < 4; a++) { const blade = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.02, 0.09), mat); blade.rotation.y = a * (Math.PI / 4); blade.castShadow = true; g.add(blade); }   // 8-point star
    g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.04, 8), new THREE.MeshStandardMaterial({ color: 0x2a2f38, metalness: 0.6, roughness: 0.4 })));
    return g;
  }
  player.throwNinjaStar = function () {
    if (!player.alive || !player.active) return;
    if ((player._starCD || 0) > 0) return;
    player._starCD = 0.24;                                    // rapid throws
    const dir = player.camera.getWorldDirection(new THREE.Vector3());
    const start = player.camera.getWorldPosition(new THREE.Vector3()).addScaledVector(dir, 0.6); start.y -= 0.1;
    const star = makeNinjaStar(); star.position.copy(start); player.scene.add(star);
    if (!player._stars) player._stars = [];
    player._stars.push({ mesh: star, vel: dir.clone().multiplyScalar(34), life: 0 });
    if (W.sfx && W.sfx.star) W.sfx.star();
  };
  function updateStars(dt) {
    if (player._starCD > 0) player._starCD -= dt;
    const ss = player._stars; if (!ss || !ss.length) return;
    for (let i = ss.length - 1; i >= 0; i--) {
      const s = ss[i]; s.life += dt;
      s.vel.y -= 9.8 * dt * 0.18;                             // slight drop
      s.mesh.position.addScaledVector(s.vel, dt);
      s.mesh.rotation.y += dt * 34;                           // spin
      let done = false;
      for (const e of W.enemies.list) {
        if (!e.alive) continue;
        const ep = e.group.position, hd = Math.hypot(s.mesh.position.x - ep.x, s.mesh.position.z - ep.z);
        if (hd < 1.0 && s.mesh.position.y > ep.y - 0.2 && s.mesh.position.y < ep.y + 2.9) {
          const dmg = 16;
          if (W.net && W.net.role === 'client') W.net.sendHit(e.group.userData.id, dmg);
          else { const killed = W.enemies.damage(e.group, dmg, player.pos); if (killed) player.creditKill(e.group.userData.kind); }
          player.popDamage(e.group.position, dmg);
          if (W.sfx && W.sfx.hit) W.sfx.hit();
          done = true; break;
        }
      }
      const groundY = W.world.heightAt(s.mesh.position.x, s.mesh.position.z);
      if (done || s.life > 2.6 || s.mesh.position.y < groundY - 0.1) { player.scene.remove(s.mesh); ss.splice(i, 1); }
    }
  }

  player.eat = function () {
    if (!player.alive || !player.active) return;
    if (player.hunger >= 100) { W.hud.toast("You're full — can't eat 🍖"); return; }   // don't waste food at full hunger
    // harvest a ripe crop from a nearby farm plot first
    if (W.world.plots) {
      for (const plot of W.world.plots) {
        if (plot.ripe && U.dist2(player.pos.x, player.pos.z, plot.x, plot.z) < 2.6) {
          plot.ripe = false; plot.t = 0;
          player.hunger = U.clamp(player.hunger + 45, 0, 100);
          if (W.sfx) W.sfx.eat();
          W.hud.toast('Harvested a crop 🥕 +45 food');
          return;
        }
      }
    }
    let best = null, bestD = 3.0;
    for (const b of W.world.bushes) {
      if (!b.ready) continue;
      const d = U.dist2(player.pos.x, player.pos.z, b.x, b.z);
      if (d < bestD) { bestD = d; best = b; }
    }
    if (!best) {
      if (player.chips > 0) {                              // munch a chip: +20 hunger
        player.chips -= 1;
        player.hunger = U.clamp(player.hunger + 20, 0, 100);
        if (W.sfx) W.sfx.eat();
        W.hud.toast('Ate chips 🍟 +20 food (' + player.chips + ' left)');
      } else if (player.cookedMeat > 0) {                  // eat COOKED meat from your pack (raw won't feed you)
        player.cookedMeat -= 1;
        player.hunger = U.clamp(player.hunger + 40, 0, 100);
        if (W.sfx) W.sfx.eat();
        W.hud.toast('Ate cooked meat 🍖 +40 food (' + player.cookedMeat + ' left)');
      } else if (player.wolfMeat > 0) {
        W.hud.toast('🥩 Raw meat — cook it at a campfire first (stand by a fire & press F)');
      }
      return;
    }
    best.ready = false;
    best.mesh.userData.berries.forEach((berry) => { berry.visible = false; });
    player.hunger = U.clamp(player.hunger + 35, 0, 100);
    if (W.sfx) W.sfx.eat();
    W.hud.toast('+35 food 🍓');
    setTimeout(() => {
      best.ready = true;
      best.mesh.userData.berries.forEach((berry) => { berry.visible = true; });
    }, 25000);
  };

  function buildHeldBerry(camera) {
    const g = new THREE.Group();
    const berry = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 10),
      new THREE.MeshStandardMaterial({ color: 0xd23a4a, roughness: 0.45, emissive: 0x320000 }));
    g.add(berry);
    const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.05, 4),
      new THREE.MeshStandardMaterial({ color: 0x3a7a35, roughness: 1 }));
    leaf.position.y = 0.06; leaf.rotation.x = 0.4; g.add(leaf);
    g.position.set(0.0, -0.26, -0.42);
    g.visible = false;
    camera.add(g);
    player.heldBerry = g;
  }

  function makeGroundBerry() {
    const g = new THREE.Group();
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 10),
      new THREE.MeshStandardMaterial({ color: 0xd23a4a, roughness: 0.45, emissive: 0x320000 }));
    b.castShadow = true; g.add(b);
    const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.07, 4),
      new THREE.MeshStandardMaterial({ color: 0x3a7a35, roughness: 1 }));
    leaf.position.y = 0.09; leaf.rotation.x = 0.4; g.add(leaf);
    return g;
  }

  // G: pick up the bandit's dropped shotgun, or a berry from the ground / a bush.
  player.grab = function () {
    if (!player.alive || !player.active) return;
    // open a nearby lootable chest first
    if (W.world.openChestNear) {
      const loot = W.world.openChestNear(player.pos, 2.6);
      if (loot) { player.applyLoot(loot); return; }
    }
    if (W.world.takeShotgunNear && W.world.takeShotgunNear(player.pos, 2.6)) {
      player.hasShotgun = true; player.shells += 8; equipWeapon('shotgun');
      W.hud.toast('Picked up the sawed-off shotgun! 🔫 (X to switch)');
      return;
    }
    if (player.berries >= player.berryMax) { W.hud.toast('Hands full (5/5)'); return; }
    // nearest dropped berry first
    let best = -1, bestD = 2.5;
    for (let i = 0; i < player.dropped.length; i++) {
      const g = player.dropped[i];
      const d = U.dist2(player.pos.x, player.pos.z, g.position.x, g.position.z);
      if (d < bestD) { bestD = d; best = i; }
    }
    if (best >= 0) {
      player.scene.remove(player.dropped[best]);
      player.dropped.splice(best, 1);
    } else {
      // otherwise pick one off a nearby bush
      let fromBush = false;
      for (const bush of W.world.bushes) {
        if (bush.ready && U.dist2(player.pos.x, player.pos.z, bush.x, bush.z) < 3.0) { fromBush = true; break; }
      }
      if (!fromBush) {
        if (player.tryFish()) return;            // by a lake with nothing to grab → cast a line
        W.hud.toast('No berries nearby'); return;
      }
    }
    player.berries += 1;
    player.heldBerry.visible = true;
    W.hud.toast('Picked a berry 🍓 (' + player.berries + '/' + player.berryMax + ')');
  };

  // Loot from a chest into your pack.
  player.applyLoot = function (loot) {
    const parts = [];
    if (loot.wood) { player.wood += loot.wood; parts.push('+' + loot.wood + ' 🪵'); }
    if (loot.berries) { player.berries = U.clamp(player.berries + loot.berries, 0, player.berryMax); if (player.heldBerry) player.heldBerry.visible = player.berries > 0; parts.push('+' + loot.berries + ' 🍓'); }
    if (loot.bandaids) { player.bandaids += loot.bandaids; parts.push('+' + loot.bandaids + ' 🩹'); }
    if (loot.shells && player.hasShotgun) { player.shells += loot.shells; parts.push('+' + loot.shells + ' 🔫'); }
    if (loot.food) { player.hunger = U.clamp(player.hunger + loot.food, 0, 100); parts.push('+' + loot.food + ' 🍖'); }
    // rare: a RIFLE with a full box of 120 rounds
    if (loot.rifle) {
      player.rounds += (loot.rounds || 120);
      if (!player.hasRifle) { player.hasRifle = true; equipWeapon('rifle'); parts.push('🎯 a RIFLE!'); }
      parts.push('+' + (loot.rounds || 120) + ' rounds 🎯');
    }
    // every chest holds a bundle of arrows; the first chest also contains the BOW itself
    const arrows = U.randInt(5, 12);
    player.arrowCount = (player.arrowCount || 0) + arrows;
    if (!player.hasBow) { player.hasBow = true; if (!loot.rifle) equipWeapon('bow'); parts.push('🏹 a BOW!'); }   // a rifle in the same chest takes priority
    parts.push('+' + arrows + ' arrows 🏹');
    if (loot.rifle) equipWeapon('rifle');   // ensure the shiny new rifle is the one in hand
    W.hud.toast('Looted a chest! ' + parts.join('  '));
  };

  // --- Fishing: cast a line by a lake, wait, reel in a fish for food ----------
  function nearWater() {
    if (W.world.isWater(player.pos.x, player.pos.z)) return true;
    for (let a = 0; a < 6.28; a += 0.7) {
      if (W.world.isWater(player.pos.x + Math.cos(a) * 2.8, player.pos.z + Math.sin(a) * 2.8)) return true;
    }
    return false;
  }
  player.tryFish = function () {
    if (player._fishUntil) { W.hud.toast('Already fishing… hold still 🎣'); return true; }
    if (!nearWater()) return false;
    player._fishUntil = player._t + U.rand(1.8, 3.6);
    W.hud.toast('Casting a line… 🎣 (hold still)');
    return true;
  };

  // --- Mounts: hop on a horse to gallop around (M) ----------------------------
  player.toggleMount = function () {
    if (!player.alive || !player.active) return;
    if (player._mount) {                          // dismount: drop the horse beside you
      const h = player._mount; h.ridden = false; player._mount = null;
      const sx = Math.cos(player.yaw), sz = Math.sin(player.yaw);
      h.group.position.set(player.pos.x + sx * 1.8, W.world.heightAt(player.pos.x, player.pos.z), player.pos.z + sz * 1.8);
      W.hud.toast('Dismounted 🐴');
      return;
    }
    const h = W.world.nearestHorse && W.world.nearestHorse(player.pos, 3.4);
    if (!h) { W.hud.toast('No horse nearby to ride 🐴'); return; }
    if (player._fishUntil) player._fishUntil = 0;
    h.ridden = true; player._mount = h;
    W.hud.toast('Giddy-up! 🐴 — Space to jump · M to dismount');
  };

  // K: drop one carried berry onto the ground in front of you.
  player.dropBerry = function () {
    if (!player.alive || !player.active) return;
    if (player.berries <= 0) { W.hud.toast('No berries to drop'); return; }
    const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
    const fx = player.pos.x + (-sin) * 1.0;
    const fz = player.pos.z + (-cos) * 1.0;
    const g = makeGroundBerry();
    g.position.set(fx, W.world.heightAt(fx, fz) + 0.09, fz);
    player.scene.add(g);
    player.dropped.push(g);
    player.berries -= 1;
    player.heldBerry.visible = player.berries > 0;
    W.hud.toast('Dropped a berry 🍓 (' + player.berries + '/' + player.berryMax + ')');
  };

  // --- Crafting / upgrades ----------------------------------------------------
  const axeCost = () => 8 + player.axeLevel * 4;     // each upgrade costs more

  function refreshCraft() {
    W.hud.updateCraft({
      wood: player.wood,
      axeLevel: player.axeLevel, axeCost: axeCost(),
      armor: player.hasArmor, sword: player.hasSword, shield: player.hasShield,
    });
  }

  // Placeables go into "hologram" build mode; everything else crafts instantly.
  const BUILDABLES = {
    '1': { kind: 'barricade', cost: 5, dist: 1.7, name: 'Barricade' },
    '4': { kind: 'barbed', cost: 8, dist: 1.7, name: 'Barbed wire' },
    '5': { kind: 'logs', cost: 4, dist: 1.5, name: 'Logs' },
    '8': { kind: 'farm', cost: 12, dist: 2.0, name: 'Farm plot' },
    '9': { kind: 'table', cost: 15, dist: 2.0, name: 'Crafting table' },
    'tent': { kind: 'tent', cost: 25, dist: 3.2, name: 'Tent' },
    'fire': { kind: 'campfire', cost: 12, dist: 2.4, name: 'Campfire' },
  };
  // Base structures can be built anywhere so you can set up a camp away from spawn.
  const NO_TABLE_NEEDED = { '9': 1, tent: 1, fire: 1 };

  player.craft = function (id) {
    if (!player.alive || !player.active) return;
    // most recipes need a crafting spot (workbench / village house / hotel); base structures don't
    if (!NO_TABLE_NEEDED[id] && !W.world.canCraftHere(player.pos)) {
      W.hud.toast('Craft near a workbench, house or hotel 🛠️');
      return;
    }
    const pay = (c) => {
      if (player.wood < c) { W.hud.toast('Need ' + c + ' wood (have ' + player.wood + ')'); return false; }
      player.wood -= c; return true;
    };

    const b = BUILDABLES[id];
    if (b) {                                 // enter placement mode (pay on placing)
      if (player.wood < b.cost) { W.hud.toast('Need ' + b.cost + ' wood (have ' + player.wood + ')'); return; }
      startBuild(id, b);
      return;
    }

    if (id === '2') {                        // Upgrade Axe (repeatable weapon)
      if (!pay(axeCost())) return;
      player.axeLevel += 1; player.attackDmg += 2;
      W.hud.toast('Axe upgraded! ⚔️ Lv ' + player.axeLevel + ' · Body ' + axeDamage(false) + ' · Head ' + axeDamage(true));
    } else if (id === '3') {                 // Wooden Armor (one-time defence)
      if (player.hasArmor) { W.hud.toast('Already have armor'); return; }
      if (!pay(10)) return;
      player.hasArmor = true; player.armor *= 0.6;
      W.hud.toast('Wooden armor on 🛡️ less damage');
    } else if (id === '6') {                 // Sword (one-time weapon)
      if (player.hasSword) { W.hud.toast('Already have a sword'); return; }
      if (!pay(12)) return;
      player.hasSword = true; player.attackDmg += 3; equipWeapon('sword');
      W.hud.toast('Sword forged! ⚔️ +damage · press X to switch');
    } else if (id === 'katana') {            // Katana (one-time, stronger blade)
      if (player.hasKatana) { W.hud.toast('Already have a katana'); return; }
      if (!pay(20)) return;
      player.hasKatana = true; player.attackDmg += 6; player.attackRange += 0.6; equipWeapon('katana');
      W.hud.toast('Katana forged! 🗡️ sharp & long · press X to switch');
    } else if (id === '7') {                 // Shield (one-time defence)
      if (player.hasShield) { W.hud.toast('Already have a shield'); return; }
      if (!pay(10)) return;
      player.hasShield = true; player.armor *= 0.65;
      if (player.shield3d) player.shield3d.visible = true;
      W.hud.toast('Shield ready 🛡️ blocks more');
    } else if (id === '0') {                 // Bandaid (revive / heal)
      if (!pay(6)) return;
      player.bandaids += 1;
      W.hud.toast('Bandaid crafted 🩹 (' + player.bandaids + ')');
    } else { return; }
    if (W.sfx) W.sfx.craft();
    refreshCraft();
  };

  // --- Build placement: aim a green hologram, click to place -----------------

  function buildAheadPos(dist) {
    const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
    return { x: player.pos.x + (-sin) * dist, z: player.pos.z + (-cos) * dist };
  }

  function startBuild(id, b) {
    if (player.building) player.cancelBuild();
    player.craftOpen = false; W.hud.toggleCraft(false);
    const ghost = W.world.makeGhost(b.kind);
    player.scene.add(ghost);
    player.building = { id, kind: b.kind, cost: b.cost, dist: b.dist, name: b.name, ghost };
    W.hud.showBuildHint(true, b.name);
  }

  player.placeBuild = function () {
    const b = player.building;
    if (!b) return;
    if (player.wood < b.cost) { W.hud.toast('Need ' + b.cost + ' wood'); player.cancelBuild(); return; }
    player.wood -= b.cost;
    const gx = b.ghost.position.x, gz = b.ghost.position.z, yaw = player.yaw;
    W.world.buildById(b.id, gx, gz, yaw);
    if (W.net && W.net.role && W.net.sendBuild) W.net.sendBuild(b.id, gx, gz, yaw);
    W.hud.toast('Placed a ' + b.name.toLowerCase() + ' ✅');
    player.scene.remove(b.ghost);
    player.building = null; W.hud.showBuildHint(false);
    refreshCraft();
  };

  player.cancelBuild = function () {
    if (!player.building) return;
    player.scene.remove(player.building.ghost);
    player.building = null; W.hud.showBuildHint(false);
    W.hud.toast('Build cancelled');
  };

  // --- Build menu (L): place structures & building pieces ANYWHERE ------------
  const BUILD_PIECES = [
    { id: 'floor', cost: 4, dist: 2.2, name: 'Wood Floor', ic: '🟫' },
    { id: 'wall', cost: 5, dist: 2.2, name: 'Wall', ic: '🧱' },
    { id: 'doorway', cost: 5, dist: 2.2, name: 'Doorway', ic: '🚪' },
    { id: 'window', cost: 5, dist: 2.2, name: 'Window Wall', ic: '🪟' },
    { id: 'roof', cost: 6, dist: 2.4, name: 'Roof', ic: '🔺' },
    { id: 'pillar', cost: 3, dist: 1.6, name: 'Pillar', ic: '🪵' },
    { id: 'table', cost: 15, dist: 2.0, name: 'Crafting Table', ic: '🛠️' },
    { id: 'tent', cost: 25, dist: 3.2, name: 'Tent', ic: '⛺' },
    { id: 'fire', cost: 12, dist: 2.4, name: 'Campfire', ic: '🔥' },
  ];
  let buildPanelEl = null;
  function ensureBuildPanel() {
    if (buildPanelEl) return buildPanelEl;
    const el = document.createElement('div');
    el.id = 'buildPanel';
    Object.assign(el.style, {
      position: 'fixed', right: '16px', top: '84px', width: '252px', display: 'none',
      background: 'rgba(12,14,10,.72)', borderRadius: '10px', padding: '12px 14px',
      zIndex: 6, font: "13px 'Trebuchet MS',sans-serif", color: '#e9e4d6', backdropFilter: 'blur(2px)',
    });
    document.body.appendChild(el);
    buildPanelEl = el;
    return el;
  }
  function renderBuildPanel() {
    const el = ensureBuildPanel();
    let html = '<div style="font-size:15px;color:#cfe8b6;margin-bottom:8px;letter-spacing:.5px">🏗️ BUILD &nbsp;·&nbsp; Wood <b style="color:#fff">' + player.wood + '</b></div>';
    BUILD_PIECES.forEach((p, i) => {
      html += '<div style="padding:5px 7px;border-radius:6px;background:rgba(0,0,0,.28);margin-bottom:5px">'
        + '<b style="display:inline-block;width:16px;text-align:center;background:#3a4a2a;border-radius:4px;color:#dfeec8">' + (i + 1) + '</b> '
        + p.ic + ' ' + p.name + '<i style="color:#ffce9a;font-style:normal;float:right">' + p.cost + ' 🪵</i></div>';
    });
    html += '<div style="color:#8fae74;font-size:11px;margin-top:4px">press a number · aim &amp; click to place · <b>L</b> to close</div>';
    el.innerHTML = html;
  }
  player.toggleBuildMenu = function () {
    if (!player.alive || !player.active) return;
    if (player.building) player.cancelBuild();
    player.buildOpen = !player.buildOpen;
    if (player.buildOpen && player.craftOpen) { player.craftOpen = false; W.hud.toggleCraft(false); }
    if (player.buildOpen) renderBuildPanel();
    ensureBuildPanel().style.display = player.buildOpen ? 'block' : 'none';
  };
  player.pickBuild = function (idx) {
    const p = BUILD_PIECES[idx];
    if (!p) return;
    if (player.wood < p.cost) { W.hud.toast('Need ' + p.cost + ' wood (have ' + player.wood + ')'); return; }
    player.buildOpen = false; ensureBuildPanel().style.display = 'none';
    startBuild(p.id, { kind: p.id, cost: p.cost, dist: p.dist, name: p.name });
  };

  // --- Inventory --------------------------------------------------------------

  player.toggleInventory = function () {
    player.invOpen = !player.invOpen;
    W.hud.toggleInventory(player.invOpen);
  };

  // R prioritizes standing up and nearby seats over reloading.
  const SIT_EYE = 0.85;
  player.sitOrReload = function () {
    if (!player.alive || player.downed || player.ghost || !player.active) return;
    if (player.sitting) { player.standUp(); return; }
    if (player.building) player.cancelBuild();
    const s = W.world.nearestSeat(player.pos, 1.8);
    if (!s) {
      if (capacity(player.currentWeapon)) player.reload();
      else W.hud.toast('No seat nearby 🪑');
      return;
    }
    player.sitting = true; player._seat = s;
    player.pos.set(s.x, s.y + SIT_EYE, s.z);
    player.yaw = s.yaw;
    W.hud.toast('Took a seat 🪑 — R or move to stand');
  };
  player.standUp = function () {
    if (!player.sitting) return;
    player.sitting = false; player._seat = null;
    W.hud.toast('Stood up');
  };

  // P: plant a sapling on the ground ahead of you; it grows into a tree.
  player.plant = function () {
    if (!player.alive || !player.active) return;
    if (player.saplings <= 0) { W.hud.toast('No saplings — chop trees to find some 🌱'); return; }
    const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
    const x = player.pos.x + (-sin) * 2.2, z = player.pos.z + (-cos) * 2.2;
    if (W.world.isWater(x, z)) { W.hud.toast("Can't plant in water 💧"); return; }
    player.saplings -= 1;
    W.world.plantSapling(x, z);
    W.hud.toast('🌱 Planted a sapling (' + player.saplings + ' left)');
  };

  player.drink = function () {
    if (!player.alive || !player.active) return;
    const full = player.thirst >= 100;
    if (W.world.isWater(player.pos.x, player.pos.z)) {
      if (full && player.bottle >= player.bottleMax) { W.hud.toast("You're not thirsty & your bottle is full 💧"); return; }
      if (!full) player.thirst = 100;                    // only drink if you're actually thirsty
      player.bottle = player.bottleMax;                  // refilling the bottle is always allowed
      if (W.sfx) W.sfx.drink();
      W.hud.toast(full ? 'Filled your bottle 💧' : 'Drank deeply & filled bottle 💧');
      player._drink = 0;
    } else if (full) {
      W.hud.toast("You're not thirsty 💧");              // don't waste water at full thirst
    } else if (player.bottle > 0) {
      player.bottle -= 1;
      player.thirst = U.clamp(player.thirst + 35, 0, 100);
      if (W.sfx) W.sfx.drink();
      W.hud.toast('Sip 💧 (' + player.bottle + '/' + player.bottleMax + ')');
      player._drink = 0;
    } else {
      W.hud.toast('Bottle empty — find a lake');
    }
  };

  function canTreat() {
    return player.active && player.alive && !player.ghost && !player.downed && !player.sleeping;
  }
  function medicHealOrRevive(kit) {
    if (!canTreat() || !player.isMedic) return;
    const stock = kit ? 'medkits' : 'bandaids';
    const label = kit ? 'Medkit' : 'Bandage';
    if (!player[stock]) { W.hud.toast(label + ' supply empty'); return; }
    let result = W.net?.useAid(player.pos, kit);
    if (!result) {
      const amount = Math.min(kit ? 99 : 35, player.maxHealth - player.health);
      if (amount <= 0) { W.hud.toast('Already at full health'); return; }
      player.health += amount;
      result = '+' + Math.round(amount) + ' HP';
      if (W.sfx?.drink) W.sfx.drink();
    }
    player[stock]--;
    W.hud.toast('⛑️ ' + label + ' · ' + result + ' · ' + player[stock] + ' left');
  }
  player.useMedkit = () => medicHealOrRevive(true);

  // H is a limited team-wide heal. Shift+H still throws the area-based Forest Mist.
  const _mists = [];
  player.throwMedMist = function () {
    if (!canTreat() || !player.isMedic || !player.scene) return;
    if (!player.medMists) { W.hud.toast('No team mist left'); return; }
    if (player._mistRegenT > 0) { W.hud.toast('Team mist already active'); return; }
    player.medMists--;
    const d = player.camera.getWorldDirection(new THREE.Vector3()); d.y = 0; if (d.lengthSq() < 0.01) d.set(0, 0, -1); d.normalize();
    const x = player.pos.x + d.x * 6, z = player.pos.z + d.z * 6, y = W.world.heightAt(x, z);
    const cloud = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: 0x8fffb0, transparent: true, opacity: 0.35, depthWrite: false });
    for (let i = 0; i < 7; i++) { const b = new THREE.Mesh(new THREE.SphereGeometry(U.rand(1.0, 1.7), 10, 8), mat); b.position.set(U.rand(-1.8, 1.8), U.rand(0.6, 1.8), U.rand(-1.8, 1.8)); cloud.add(b); }
    const cross = new THREE.Mesh(new THREE.BoxGeometry(0.25, 1.2, 0.25), new THREE.MeshBasicMaterial({ color: 0x65ffbb })); cross.position.y = 3; cloud.add(cross);
    const cross2 = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.25, 0.25), new THREE.MeshBasicMaterial({ color: 0x65ffbb })); cross2.position.y = 3; cloud.add(cross2);
    cloud.position.set(x, y, z); player.scene.add(cloud);
    _mists.push({ g: cloud, t: 0 });
    player.startMistRegen(10);                                   // the Medic heals too
    if (W.net && W.net.role && W.net.sendMist) W.net.sendMist(); // ...and every teammate
    if (W.sfx && W.sfx.drink) W.sfx.drink();
    W.hud.banner('🌫️ TEAM MIST', 'Whole team +2 HP every ½s for 10s', '#8fffb0');
    W.hud.toast('🌫️ Team mist thrown (' + player.medMists + ' left)');
  };
  // receive (or start) a 10s team regen: +2 HP every 0.5s
  player.startMistRegen = function (sec) { player._mistRegenT = Math.max(player._mistRegenT || 0, sec || 10); player._mistTick = 0; };
  function stepMedMist(dt) {
    if ((player._mistRegenT || 0) > 0) {
      const elapsed = Math.min(dt, player._mistRegenT);
      player._mistRegenT -= elapsed;
      player._mistTick += elapsed;
      while (player._mistTick >= 0.5 - 1e-9) {
        player._mistTick -= 0.5;
        if (player.alive && !player.downed && !player.ghost && player.health > 0)
          player.health = Math.min(player.maxHealth, player.health + 2);
      }
    }
    for (let i = _mists.length - 1; i >= 0; i--) {
      const m = _mists[i]; m.t += dt; m.g.rotation.y += dt * 0.4;
      const k = m.t / 10; m.g.children.forEach((c) => { if (c.material) c.material.opacity = Math.max(0, 0.35 * (1 - k)); });
      if (m.t >= 10) {
        player.scene.remove(m.g);
        const materials = new Set();
        for (const c of m.g.children) { c.geometry.dispose(); materials.add(c.material); }
        for (const mat of materials) mat.dispose();
        _mists.splice(i, 1);
      }
    }
  }
  player._stepMedMist = stepMedMist;

  // B: revive a downed teammate (co-op) or patch yourself up with a bandaid.
  player.useBandaid = function () {
    if (!canTreat()) return;
    if (player.isMedic) return medicHealOrRevive(false);
    if (player.bandaids <= 0) { W.hud.toast('No bandaids — craft one (C → 0)'); return; }
    if (W.net?.role && W.net.anyDownedNear(player.pos, 2.8)) {
      player.bandaids--;
      W.net.sendRevive();
      W.hud.toast('Revived a teammate! 🩹');
      return;
    }
    if (player.health >= player.maxHealth) { W.hud.toast('Already full health'); return; }
    player.bandaids--;
    player.health = Math.min(player.health + 50, player.maxHealth);
    W.hud.toast('Patched up 🩹');
  };

  // Z: zip the nearest tent shut (works from outside too). Nothing can get in.
  player.zipTent = function () {
    if (!player.alive || !player.active) return;
    const res = W.world.toggleTentZip(player.pos);
    if (!res) { W.hud.toast('Get closer to a tent to zip it 🏕️'); return; }
    if (res.zipped) {
      W.hud.toast(W.world.isNight() ? 'Zipped shut 🤐 — press K to sleep 💤' : 'Tent zipped shut 🤐 — nothing gets in');
    } else { W.hud.toast('Tent opened'); }
    if (W.net && W.net.role && W.net.sendZip) W.net.sendZip(res.idx, res.zipped);
  };

  // K: lie down in a tent. Takes ~5s; you may hug a stuffie for a cosy bonus.
  // The night only skips once you're done (and in co-op, any 2 teammates are asleep).
  player.sleep = function () {
    if (!player.alive || player.downed || !player.active) return;
    if (player.sleeping) { player.wake(true); return; }   // press again to get up early
    if (W.fire && !W.fire.lit()) { W.hud.toast('🔥 The fire is out — feed it wood before you can sleep'); return; }
    if (!W.world.canSleep(player.pos)) { W.hud.toast('Get in a tent or hotel to sleep 🛏️'); return; }
    if (W.world.stuffiesBroken) {
      const left = 5 - (W.world._dayCount - W.world._stuffieBreakDay);
      W.hud.toast('🧸 Your stuffies are wrecked — no sleep for ' + left + ' more day' + (left === 1 ? '' : 's'));
      return;
    }
    if (!W.world.isNight()) { W.hud.toast('You can only sleep at night 🌙'); return; }
    if (W.enemies.anyHostileNear && W.enemies.anyHostileNear(player.pos, 5)) {
      W.hud.toast('Too dangerous to sleep — a hostile is within 5m!'); return;
    }
    if (player.building) player.cancelBuild();
    player.sleeping = true; player.sleepT = 0; player.hugStuffie = null;
    W.hud.showSleep(true);
  };

  // Pick a stuffie to hug while sleeping (cosy +health on waking).
  player.hug = function (kind) {
    if (!player.sleeping) return;
    player.hugStuffie = kind;
    W.hud.markHug(kind);
  };

  // True once this player has finished their 5s of sleep (used to sync co-op).
  player.sleepReady = function () { return player.sleeping && player.sleepT >= 5; };

  // Wake up: `early` = got up before dawn (no bonus); otherwise dawn + cosy bonus.
  player.wake = function (early) {
    if (!player.sleeping) return;
    if (!early && player.hugStuffie) {
      player.health = U.clamp(player.health + 20, 0, player.maxHealth || 100);
      W.hud.toast('Slept cosy with a stuffie 🧸 +20 health');
    }
    player.sleeping = false; player.sleepT = 0; player.hugStuffie = null;
    W.hud.showSleep(false);
    if (early) W.hud.toast('You got up');
  };

  player.revive = function () {
    if (!player.downed) return;
    player.downed = false; player.bleedT = 0;
    player.health = 50; player.active = true;
    W.hud.banner('REVIVED!', 'Back on your feet', '#8fd36a');
  };

  // Valkyrie: press B to take flight (low altitude — Space up, Shift down, B to land).
  player.toggleFly = function () {
    if (!player.canFly || !player.alive || !player.active) return;
    player._flying = !player._flying;
    if (player._flying) { player.vy = 0; player.grounded = false; }
    if (W.sfx && (W.sfx.whoosh || W.sfx.jump)) (W.sfx.whoosh || W.sfx.jump)();
    if (W.hud && W.hud.toast) W.hud.toast(player._flying ? '🪽 Flight ON — Space up · Shift down · B to land' : '🪽 Flight OFF');
  };

  // --- HADES: ability mode (N) + Helm of Darkness / Wrath / Cerberus ----------
  player.toggleHadesAbilities = function () {
    if (!player.hades || !player.alive || !player.active) return;
    player.hadesArmed = !player.hadesArmed;
    if (W.sfx && (W.sfx.portal || W.sfx.select)) (W.sfx.portal || W.sfx.select)();
    if (W.hud && W.hud.toast) W.hud.toast(player.hadesArmed ? '💀 ABILITY MODE — press 1 · 2 · 3' : 'Ability mode off');
  };
  player.hadesCast = function (n) {
    if (!player.hades || !player.alive) return;
    const cd = player._hadesCD || (player._hadesCD = {});
    if ((cd[n] || 0) > 0) { if (W.hud) W.hud.toast('⏳ Ability ' + n + ' on cooldown (' + Math.ceil(cd[n]) + 's)'); return; }
    if (n === 1) {
      if (player.invisible) return;
      player.invisible = true; player._invisWas = true;
      if (W.hud && W.hud.banner) W.hud.banner('🌑 HELM OF DARKNESS', 'Invisible & untouchable — until you attack', '#9a5cff');
      if (W.sfx && W.sfx.whoosh) W.sfx.whoosh();
    } else if (n === 2) {
      if (player.wrathT > 0) return;
      const night = W.world.isNight && W.world.isNight();
      player.wrathT = 10; player.wrathMult = night ? 2 : 1;
      if (W.hud && W.hud.banner) W.hud.banner('🩸 WRATH', 'Lifesteal for 10s' + (night ? ' — DOUBLED at night!' : ''), '#c0202a');
      if (W.sfx && W.sfx.roar) W.sfx.roar();
    } else if (n === 3) {
      if (player.cerberus) return;
      player.spawnCerberus();
    }
  };
  player.breakStealth = function () { if (player.invisible) player.invisible = false; };   // dealing/taking damage reveals Hades

  function makeCerberus() {
    const g = new THREE.Group();
    const fur = new THREE.MeshStandardMaterial({ color: 0x201a24, roughness: 1, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x120e15, roughness: 1, flatShading: true });
    const eye = new THREE.MeshStandardMaterial({ color: 0xff3010, emissive: 0xff2000, emissiveIntensity: 1.6, roughness: 0.4 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.0, 2.2), fur); body.position.y = 1.1; body.castShadow = true; g.add(body);
    for (const [lx, lz] of [[-0.4, 0.8], [0.4, 0.8], [-0.4, -0.8], [0.4, -0.8]]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.1, 0.28), dark); leg.position.set(lx, 0.55, lz); leg.castShadow = true; g.add(leg); }
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 0.9), fur); tail.position.set(0, 1.3, -1.3); tail.rotation.x = 0.6; g.add(tail);
    for (const hx of [-0.42, 0, 0.42]) {   // three heads
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.62, 0.62), fur); head.position.set(hx, 1.55, 1.25); head.castShadow = true; g.add(head);
      const snout = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.3, 0.4), dark); snout.position.set(hx, 1.44, 1.6); g.add(snout);
      for (const sx of [-0.13, 0.13]) { const ey = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 5), eye); ey.position.set(hx + sx, 1.62, 1.55); g.add(ey); }
      for (const ex of [-0.2, 0.2]) { const ear = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.3, 4), fur); ear.position.set(hx + ex, 1.9, 1.15); g.add(ear); }
    }
    g.scale.setScalar(1.6);
    return g;
  }
  player.spawnCerberus = function () {
    if (!player.scene || player.cerberus) return;
    const g = makeCerberus();
    g.position.set(player.pos.x + 2, W.world.heightAt(player.pos.x, player.pos.z), player.pos.z + 2);
    player.scene.add(g);
    player.cerberus = { g, hp: 100000, maxHp: 100000, atk: 0, t: 0, life: 60 };
    if (W.hud && W.hud.banner) W.hud.banner('🐕‍🦺 CERBERUS RISES', 'The three-headed guardian fights for you — 1 minute!', '#ff6a3a');
    if (W.sfx && W.sfx.boom) W.sfx.boom();
  };
  player.stepCerberus = function (dt) {
    const c = player.cerberus; if (!c) return;
    c.t += dt; c.life -= dt; c.atk -= dt;
    const g = c.g;
    // expire -> vanish, start the 5-min cooldown
    if (c.life <= 0 || c.hp <= 0) {
      if (g.parent) g.parent.remove(g); player.cerberus = null;
      (player._hadesCD || (player._hadesCD = {}))[3] = 300;
      if (W.hud && W.hud.toast) W.hud.toast('🐕‍🦺 Cerberus returns to the Underworld (5 min cooldown)');
      return;
    }
    const foes = (W.enemies && W.enemies.list) || [];
    let tgt = null, bd = 40 * 40;
    for (const e of foes) { if (!e.alive) continue; const dx = e.group.position.x - g.position.x, dz = e.group.position.z - g.position.z; const d = dx * dx + dz * dz; if (d < bd) { bd = d; tgt = e; } }
    let tx, tz;
    if (tgt) { tx = tgt.group.position.x; tz = tgt.group.position.z; } else { tx = player.pos.x + Math.cos(c.t * 0.5) * 3; tz = player.pos.z + Math.sin(c.t * 0.5) * 3; }
    const dx = tx - g.position.x, dz = tz - g.position.z, d = Math.hypot(dx, dz) || 1;
    if (d > 2.2) { const sp = 14 * dt; g.position.x += (dx / d) * sp; g.position.z += (dz / d) * sp; g.rotation.y = Math.atan2(dx, dz); }
    else if (tgt && c.atk <= 0) { c.atk = 0.5; const host = !(W.net && W.net.role === 'client'); if (host && W.enemies.damage) { const killed = W.enemies.damage(tgt.group, 25000, { x: g.position.x, z: g.position.z }); if (killed && player.creditKill) player.creditKill(tgt.group.userData.kind); } if (W.sfx && W.sfx.roar) W.sfx.roar(); }
    g.position.y = W.world.heightAt(g.position.x, g.position.z);
  };
  player.stepHades = function (dt) {
    if (!player.hades) return;
    const cd = player._hadesCD || (player._hadesCD = {});
    for (const k of [1, 2, 3]) if ((cd[k] || 0) > 0) cd[k] = Math.max(0, cd[k] - dt);
    if (player._invisWas && !player.invisible) { player._invisWas = false; cd[1] = 6; }   // stealth broke -> 6s cd
    if (player.wrathT > 0) { player.wrathT -= dt; if (player.wrathT <= 0) { player.wrathT = 0; cd[2] = 10; } }   // wrath ended -> 10s cd
    if (player.cerberus) player.stepCerberus(dt);
  };

  // ===== Lü Bu — Red Hare mount + Sweep / Unrivaled Strength ====================
  player.toggleRedHareSpeed = function () {
    if (!player.lubu) return;
    player.lubuRideFast = !player.lubuRideFast;
    player.speedMult = player.lubuRideFast ? (player.rideSpeed || 10) : 2;
    if (W.sfx && W.sfx.select) W.sfx.select();
    if (W.hud && W.hud.toast) W.hud.toast(player.lubuRideFast ? '🐎 Red Hare gallops — 10× speed' : '🐎 Reined in — 2× speed');
  };
  player.toggleLubuAbilities = function () {
    if (!player.lubu || !player.alive || !player.active) return;
    player.lubuArmed = !player.lubuArmed;
    if (W.sfx && (W.sfx.portal || W.sfx.select)) (W.sfx.portal || W.sfx.select)();
    if (W.hud && W.hud.toast) W.hud.toast(player.lubuArmed ? '🐎 ABILITY MODE — press 1 · 2' : 'Ability mode off');
  };
  player.lubuCast = function (n) {
    if (!player.lubu || !player.alive) return;
    const cd = player._lubuCD || (player._lubuCD = {});
    if ((cd[n] || 0) > 0) { if (W.hud) W.hud.toast('⏳ Ability ' + n + ' on cooldown (' + Math.ceil(cd[n]) + 's)'); return; }
    if (n === 1) {
      if ((player.sweepT || 0) > 0) return;
      player.sweepT = 15; player._sweepTick = 0;
      if (W.hud && W.hud.banner) W.hud.banner('🌀 SWEEP', 'Whirlwind of steel — 2,000 dmg/sec for 15s', '#66aaff');
      if (W.sfx && W.sfx.heavySwing) W.sfx.heavySwing();
    } else if (n === 2) {
      if ((player.unrivaledT || 0) > 0) return;
      player.unrivaledT = 10;
      if (W.hud && W.hud.banner) W.hud.banner('💪 UNRIVALED STRENGTH', '10× melee · guns 80% faster — 10s', '#ffb020');
      if (W.sfx && W.sfx.roar) W.sfx.roar();
    }
  };
  function makeRedHare() {
    const g = new THREE.Group();
    const coat = new THREE.MeshStandardMaterial({ color: 0xb02318, roughness: 0.85, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x6a140d, roughness: 0.9, flatShading: true });
    const mane = new THREE.MeshStandardMaterial({ color: 0x2a0a06, roughness: 1, flatShading: true });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.95, 2.0), coat); body.position.y = 1.45; body.castShadow = true; g.add(body);
    const chest = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.8, 0.7), coat); chest.position.set(0, 1.5, 0.9); g.add(chest);
    const neck = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.9, 0.5), coat); neck.position.set(0, 1.95, 1.05); neck.rotation.x = -0.5; g.add(neck);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.42, 0.85), coat); head.position.set(0, 2.35, 1.5); g.add(head);
    const maneR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.9, 0.55), mane); maneR.position.set(0, 2.05, 0.98); maneR.rotation.x = -0.5; g.add(maneR);
    for (const [lx, lz] of [[-0.3, 0.75], [0.3, 0.75], [-0.3, -0.75], [0.3, -0.75]]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.4, 0.24), dark); leg.position.set(lx, 0.7, lz); leg.castShadow = true; g.add(leg); }
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.9), mane); tail.position.set(0, 1.5, -1.15); tail.rotation.x = 0.7; g.add(tail);
    return g;
  }
  player.spawnRedHare = function () {
    if (!player.scene || player.redHareMob) return;
    const g = makeRedHare();
    g.position.set(player.pos.x + 2, W.world.heightAt(player.pos.x, player.pos.z), player.pos.z + 2);
    player.scene.add(g);
    player.redHareMob = { g, atk: 0, t: 0 };
  };
  player.stepRedHare = function (dt) {
    const c = player.redHareMob; if (!c) { if (player.redHare) player.spawnRedHare(); return; }
    c.t += dt; c.atk -= dt;
    const g = c.g;
    const foes = (W.enemies && W.enemies.list) || [];
    let tgt = null, bd = 26 * 26;
    for (const e of foes) { if (!e.alive) continue; const dx = e.group.position.x - g.position.x, dz = e.group.position.z - g.position.z; const d = dx * dx + dz * dz; if (d < bd) { bd = d; tgt = e; } }
    let tx, tz;
    if (tgt) { tx = tgt.group.position.x; tz = tgt.group.position.z; }
    else { tx = player.pos.x + Math.cos(c.t * 0.6) * 3.5; tz = player.pos.z + Math.sin(c.t * 0.6) * 3.5; }   // trot beside you
    const dx = tx - g.position.x, dz = tz - g.position.z, d = Math.hypot(dx, dz) || 1;
    if (d > 2.0) { const sp = 18 * dt; g.position.x += (dx / d) * sp; g.position.z += (dz / d) * sp; g.rotation.y = Math.atan2(dx, dz); }
    else if (tgt && c.atk <= 0) {   // rear up & kick
      c.atk = 0.8; const host = !(W.net && W.net.role === 'client');
      if (host && W.enemies.damage) { const killed = W.enemies.damage(tgt.group, 1200, { x: g.position.x, z: g.position.z }); if (killed && player.creditKill) player.creditKill(tgt.group.userData.kind); }
      if (W.sfx && W.sfx.hit) W.sfx.hit();
    }
    g.position.y = W.world.heightAt(g.position.x, g.position.z);
  };
  // ===== Lü Bu's RED ARMY — spearmen, crossbow archers & mounted cavalry =====
  function makeLubuMinion(type) {
    const g = new THREE.Group();
    const armor = new THREE.MeshStandardMaterial({ color: 0x2a2a2e, roughness: 0.7, metalness: 0.3, flatShading: true });
    const red = new THREE.MeshStandardMaterial({ color: 0x8f2b24, roughness: 0.9, flatShading: true });
    const gold = new THREE.MeshStandardMaterial({ color: 0xc9a23a, roughness: 0.5, metalness: 0.5, flatShading: true });
    const skin = new THREE.MeshStandardMaterial({ color: 0xe2b48c, roughness: 1 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x5a3a1e, roughness: 1 });
    const steel = new THREE.MeshStandardMaterial({ color: 0xb8c0c8, roughness: 0.4, metalness: 0.6, flatShading: true });
    const cav = type === 'cavalry';
    const yb = cav ? 1.15 : 0;   // the rider sits up on the horse
    const legs = [];
    if (cav) {
      const hide = new THREE.MeshStandardMaterial({ color: 0x4a3526, roughness: 1, flatShading: true });
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.7, 1.5), hide); body.position.y = 1.05; body.castShadow = true; g.add(body);
      const neck = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.6, 0.4), hide); neck.position.set(0, 1.4, 0.75); neck.rotation.x = -0.5; g.add(neck);
      const hh = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.36, 0.6), hide); hh.position.set(0, 1.7, 1.02); hh.rotation.x = 0.3; g.add(hh);
      for (const lz of [0.55, -0.55]) for (const lx of [-0.22, 0.22]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.9, 0.14), hide); leg.position.set(lx, 0.45, lz); leg.castShadow = true; g.add(leg); legs.push(leg); }
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.5, 0.1), hide); tail.position.set(0, 1.0, -0.82); tail.rotation.x = 0.5; g.add(tail);
    }
    for (const sx of [-0.13, 0.13]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.6, 0.18), armor); l.position.set(sx, yb + 0.32, 0); l.castShadow = true; g.add(l); if (!cav) legs.push(l); }
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.7, 0.32), armor); torso.position.y = yb + 1.0; torso.castShadow = true; g.add(torso);
    const scarf = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.14, 0.36), red); scarf.position.y = yb + 1.3; g.add(scarf);
    const emblem = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.3, 0.34), gold); emblem.position.set(0, yb + 1.06, 0.02); g.add(emblem);
    for (const sx of [-0.32, 0.32]) { const a = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.48, 0.16), armor); a.position.set(sx, yb + 1.02, 0.02); g.add(a); }
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 0.28), skin); head.position.y = yb + 1.52; head.castShadow = true; g.add(head);
    const helm = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.28, 6), armor); helm.position.y = yb + 1.74; g.add(helm);
    const plume = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.26, 0.06), red); plume.position.y = yb + 1.94; g.add(plume);
    if (type === 'archer') {
      const bow = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.03, 5, 12, Math.PI * 1.25), wood); bow.rotation.y = Math.PI / 2; bow.position.set(0.34, yb + 1.05, 0.14); g.add(bow);
    } else {
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.2, 6), wood); shaft.position.set(0.36, yb + 1.15, 0.12); g.add(shaft);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.34, 4), steel); tip.position.set(0.36, yb + 2.32, 0.12); g.add(tip);
    }
    g.userData.legs = legs;
    if (W.util.solidify) W.util.solidify(g);
    return g;
  }
  // the 呂 promotion banner (red flag) planted on a veteran's back
  function makeLubuBanner() {
    const g = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.7, 6), new THREE.MeshStandardMaterial({ color: 0x4a3018, roughness: 1 })); pole.position.y = 0.85; g.add(pole);
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 96;
    const c = cv.getContext('2d'); c.fillStyle = '#9f1f1f'; c.fillRect(0, 0, 64, 96); c.strokeStyle = '#ffd24a'; c.lineWidth = 4; c.strokeRect(3, 3, 58, 90);
    c.fillStyle = '#ffd24a'; c.font = "bold 58px 'Songti SC','SimSun',serif"; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('呂', 32, 50);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.92), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), side: THREE.DoubleSide })); flag.position.set(0.34, 1.25, 0); g.add(flag);
    g.position.set(0, 0, -0.22); g.rotation.x = 0.15;   // slung across the back
    return g;
  }
  function promoteLubu(k) {
    k.banner = true; k.hp += 200; k.maxHp += 200; k.dmg = Math.round(k.dmg * 1.6);
    k.g.scale.multiplyScalar(1.35);
    k.g.add(makeLubuBanner());
    if (W.hud && W.hud.toast) W.hud.toast('🐻→🚩 A warrior slew 3 bears — awarded the 呂 banner!');
    if (W.sfx && W.sfx.levelup) W.sfx.levelup();
  }
  function lubuArrow(g, tgt) {
    const start = new THREE.Vector3(g.position.x, g.position.y + 1.3, g.position.z);
    const end = new THREE.Vector3(tgt.group.position.x, tgt.group.position.y + 1.0, tgt.group.position.z);
    const dir = end.clone().sub(start); const len = Math.min(dir.length() || 1, 22); dir.normalize();
    const arrow = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, len, 4), new THREE.MeshStandardMaterial({ color: 0x6a4a2a, flatShading: true }));
    arrow.position.copy(start).addScaledVector(dir, len / 2); arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    player.scene.add(arrow); setTimeout(() => { if (arrow.parent) arrow.parent.remove(arrow); }, 70);
  }
  player.summonLubuArmy = function () {
    const n = player.lubuArmySize || 0; if (!n || !player.scene) return;
    player.lubuArmy = [];
    for (let i = 0; i < n; i++) {
      const type = (i % 3 === 0) ? 'archer' : (i % 3 === 1) ? 'cavalry' : 'spear';
      const a = (i / n) * Math.PI * 2, r = 3 + (i % 8) * 1.1;
      const kx = player.pos.x + Math.cos(a) * r, kz = player.pos.z + Math.sin(a) * r;
      const g = makeLubuMinion(type); g.position.set(kx, W.world.heightAt(kx, kz), kz); player.scene.add(g);
      const hp = type === 'cavalry' ? 220 : (type === 'archer' ? 90 : 150);
      player.lubuArmy.push({ g, type, t: U.rand(0, 6), atk: U.rand(0, 0.8), a, r, hp, maxHp: hp, bearKills: 0, banner: false, dmg: type === 'cavalry' ? 70 : (type === 'archer' ? 45 : 55) });
    }
    if (W.hud && W.hud.banner) W.hud.banner('🚩 THE RED ARMY', n + ' warriors rally to Lü Bu — spearmen · crossbows · cavalry!', '#d94a3a');
  };
  player.stepLubuArmy = function (dt) {
    const ks = player.lubuArmy; if (!ks || !ks.length) return;
    const foes = (W.enemies && W.enemies.list) || [];
    const host = !(W.net && W.net.role === 'client');
    let died = false;
    for (let i = ks.length - 1; i >= 0; i--) {
      const k = ks[i], g = k.g; k.t += dt;
      // perf: re-acquire a target only ~2-3×/sec (staggered), and cache it between scans
      k._retgt = (k._retgt || 0) - dt;
      if (k._retgt <= 0 || !k.tgt || !k.tgt.alive) {
        k._retgt = 0.4 + Math.random() * 0.25;
        let best = null, bd = 42 * 42;
        for (const e of foes) { if (!e.alive) continue; const dx = e.group.position.x - g.position.x, dz = e.group.position.z - g.position.z; const d = dx * dx + dz * dz; if (d < bd) { bd = d; best = e; } }
        k.tgt = best;
      }
      const tgt = (k.tgt && k.tgt.alive) ? k.tgt : null;
      const archer = k.type === 'archer';
      const reach = tgt ? (archer ? 15 : 1.9) : (2.5 + k.r * 0.25);
      let tx, tz;
      if (tgt) { tx = tgt.group.position.x; tz = tgt.group.position.z; }
      else { tx = player.pos.x + Math.cos(k.a + player._t * 0.15) * k.r; tz = player.pos.z + Math.sin(k.a + player._t * 0.15) * k.r; }
      const dx = tx - g.position.x, dz = tz - g.position.z, d = Math.hypot(dx, dz) || 1;
      if (d > reach) {
        const base = k.type === 'cavalry' ? 11 : (archer ? 6.5 : 8);
        const sp = base * (tgt ? 1.15 : 1) * dt; g.position.x += (dx / d) * sp; g.position.z += (dz / d) * sp;
        g.rotation.y = Math.atan2(dx, dz);
        const sw = Math.sin(k.t * 11) * 0.5, lg = g.userData.legs; if (lg) for (let j = 0; j < lg.length; j++) lg[j].rotation.x = (j % 2 ? -sw : sw);
      } else if (tgt) {
        g.rotation.y = Math.atan2(dx, dz); k.atk -= dt;
        if (k.atk <= 0) {
          k.atk = archer ? U.rand(0.8, 1.3) : 0.6;
          if (archer) lubuArrow(g, tgt);
          if (host && W.enemies.damage) {
            const killed = W.enemies.damage(tgt.group, k.dmg, { x: g.position.x, z: g.position.z });
            if (killed) { const kind = tgt.group.userData.kind; if (player.creditKill) player.creditKill(kind); if (kind === 'bear' && !k.banner) { k.bearKills++; if (k.bearKills >= 3) promoteLubu(k); } }
          }
        }
        if (!archer || d < 2.2) { k.hp -= (tgt.dmg || 8) * dt * 0.4; if (k.hp <= 0) k.dead = true; }
      }
      g.position.y = W.world.heightAt(g.position.x, g.position.z) + Math.abs(Math.sin(k.t * 9)) * 0.04;
      if (k.dead) { if (g.parent) g.parent.remove(g); ks.splice(i, 1); died = true; }
    }
    if (died && W.hud && W.hud.toast && player._t - (player._lubuFellT || 0) > 3) { player._lubuFellT = player._t; W.hud.toast('🚩 A warrior has fallen — ' + ks.length + ' hold the line'); }
  };

  player.stepLubu = function (dt) {
    if (!player.lubu) return;
    const cd = player._lubuCD || (player._lubuCD = {});
    for (const k of [1, 2]) if ((cd[k] || 0) > 0) cd[k] = Math.max(0, cd[k] - dt);
    // Sweep: whirlwind — 2,000 dmg/sec to every foe within ~5m, for 15s
    if ((player.sweepT || 0) > 0) {
      player.sweepT -= dt; player._sweepTick = (player._sweepTick || 0) + dt;
      if (player._sweepTick >= 0.25) {   // tick 4×/sec → 500 each = 2,000/sec
        player._sweepTick = 0;
        const host = !(W.net && W.net.role === 'client');
        const foes = (W.enemies && W.enemies.list) || [];
        for (const e of foes) { if (!e.alive) continue; const dx = e.group.position.x - player.pos.x, dz = e.group.position.z - player.pos.z; if (dx * dx + dz * dz < 25) { if (host && W.enemies.damage) { const killed = W.enemies.damage(e.group, 500, player.pos); if (killed && player.creditKill) player.creditKill(e.group.userData.kind); } else if (W.net && W.net.sendHit) W.net.sendHit(e.group.userData.id, 500); player.popDamage(e.group.position, 500, false); } }
      }
      if (player.sweepT <= 0) { player.sweepT = 0; cd[1] = 8; }
    }
    // Unrivaled Strength buff timer
    if ((player.unrivaledT || 0) > 0) { player.unrivaledT -= dt; if (player.unrivaledT <= 0) { player.unrivaledT = 0; cd[2] = 30; } }
    // +20 bow damage while below 25% HP
    player.bowDmgBonus = (player.health < player.maxHealth * 0.25) ? 20 : 0;
    if (player.redHare) player.stepRedHare(dt);
  };

  player.takeDamage = function (amount, environmental = false) {
    if (!player.alive || player.downed || player.ghost) return;   // ghosts are invulnerable
    if (player.invisible) return;   // Hades Helm of Darkness: invulnerable while invisible (only your own attacks break it)
    if (!environmental && amount > 0 && player.isDragon && W.dragon.block()) return;
    if (player.sleeping) player.wake(true);     // a hit jolts you awake
    amount *= player.armor;          // wooden armor reduces incoming damage
    if (player.defenceReduction) amount *= (1 - player.defenceReduction);   // Lü Bu: 30% defence
    player.health -= amount;
    // Hades is UNKILLABLE at night — health can never fall below 1
    if (player.hades && player.health < 1 && W.world.isNight && W.world.isNight()) player.health = 1;
    player.lastHurt = player._t;
    W.hud.flashDamage(U.clamp(amount / 14, 0.25, 0.9));
    if (W.sfx) { if (player.health <= 0) W.sfx.die(); else W.sfx.hurt(); }
    if (player.health <= 0) {
      player.health = 0;
      if (player._flying) player._flying = false;   // fall out of the sky on death
      // Survivor class: chance to cheat death — spring back up instead of dying
      if (player.rageRevive || ((player.reviveChance || 0) > 0 && Math.random() < player.reviveChance)) {
        player.rageRevive = false;
        player.health = Math.round((player.maxHealth || 100) * 0.5);
        player.lastHurt = player._t;
        if (W.hud && W.hud.banner) W.hud.banner(player.berserkerLevel ? '🪓 LAST STAND' : '✨ SURVIVOR!', 'You cheated death and sprang back up!', '#8fe6ff');
        if (W.sfx && W.sfx.revive) W.sfx.revive();
        return;
      }
      if (W.net && W.net.role) {
        // co-op: turn into a ghost — reach a teammate within 15s to revive
        player.enterGhost();
      } else {
        player.alive = false;
        W.onDeath && W.onDeath();
      }
    }
  };

  // --- Ghost form (co-op death): float to a teammate within 15s to revive ----
  const GHOST_TIME = 15;
  player.enterGhost = function () {
    player.ghost = true; player.ghostT = 0; player.health = 0; player.active = true;
    if (W.net && W.net.sendGhost) W.net.sendGhost(true);
    showGhostHud(true);
    W.hud.banner('YOU DIED 👻', 'Ghost form — touch a teammate within 15s to revive!', '#bcd4ff');
  };
  player.reviveGhost = function () {
    player.ghost = false; player.ghostT = 0; player.health = 50; player.alive = true; player.active = true;
    if (W.net && W.net.sendGhost) W.net.sendGhost(false);
    showGhostHud(false);
    W.hud.banner('REVIVED! 👻➡️🧍', 'A teammate brought you back', '#8fd36a');
  };
  let ghostHud = null;
  function showGhostHud(show) {
    if (!ghostHud && show) {
      ghostHud = document.createElement('div');
      ghostHud.style.cssText = 'position:fixed;inset:0;z-index:8;pointer-events:none;display:flex;flex-direction:column;'
        + 'align-items:center;justify-content:flex-start;padding-top:18%;text-align:center;'
        + 'background:radial-gradient(circle at 50% 45%,rgba(120,160,220,.10),rgba(20,30,60,.45));'
        + "font-family:'Trebuchet MS',sans-serif;text-shadow:0 2px 10px #000;";
      ghostHud.innerHTML = '<div style="font-size:34px;font-weight:bold;letter-spacing:2px;color:#cfe0ff">👻 GHOST FORM</div>'
        + '<div style="font-size:15px;color:#aac4ee;margin-top:4px">Reach a teammate to revive</div>'
        + '<div class="gc" style="font-size:60px;font-weight:bold;color:#fff;margin-top:6px">15</div>';
      document.body.appendChild(ghostHud);
    }
    if (ghostHud) ghostHud.style.display = show ? 'flex' : 'none';
  }
  function updateGhost(dt) {
    player.ghostT += dt;
    const k = player.keys;
    // free-fly movement (no collisions), look with arrows + mouse as usual
    if (k.ArrowLeft) player.yaw += 2.0 * dt;
    if (k.ArrowRight) player.yaw -= 2.0 * dt;
    if (k.ArrowUp) player.pitch = U.clamp(player.pitch + 2.0 * dt, -1.45, 1.45);
    if (k.ArrowDown) player.pitch = U.clamp(player.pitch - 2.0 * dt, -1.45, 1.45);
    let fwd = (k.KeyW ? 1 : 0) - (k.KeyS ? 1 : 0);
    let str = (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0);
    const len = Math.hypot(fwd, str) || 1; fwd /= len; str /= len;
    const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw), sp = 8.5;   // glide a bit faster
    player.pos.x += ((-sin) * fwd + cos * str) * sp * dt;
    player.pos.z += ((-cos) * fwd + (-sin) * str) * sp * dt;
    const fly = W.world.heightAt(player.pos.x, player.pos.z) + C.EYE_HEIGHT + 0.7;
    player.pos.y += (fly - player.pos.y) * Math.min(1, dt * 4);
    player.camera.position.copy(player.pos);
    player.camera.rotation.y = player.yaw; player.camera.rotation.x = player.pitch;
    // countdown HUD
    const remain = Math.max(0, GHOST_TIME - player.ghostT);
    if (ghostHud) { const gc = ghostHud.querySelector('.gc'); if (gc) gc.textContent = Math.ceil(remain); }
    // reach a teammate → revive
    const tm = W.net && W.net.nearestTeammate && W.net.nearestTeammate(player.pos);
    if (tm && Math.hypot(tm.x - player.pos.x, tm.z - player.pos.z) < 2.8) { player.reviveGhost(); return; }
    if (player.ghostT >= GHOST_TIME) { player.ghost = false; showGhostHud(false); player.alive = false; W.onDeath && W.onDeath(); }
  }

  // --- Knights of the King: a summoned royal guard that follows you & fights ---
  function makeKnight() {
    const g = new THREE.Group();
    const steel = new THREE.MeshStandardMaterial({ color: 0x9098a4, metalness: 0.5, roughness: 0.5, flatShading: true });
    const cloth = new THREE.MeshStandardMaterial({ color: 0x9a2b2b, roughness: 1, flatShading: true });    // royal red tabard
    const skin = new THREE.MeshStandardMaterial({ color: 0xd6a878, roughness: 1 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.6, metalness: 0.4 });
    const blade = new THREE.MeshStandardMaterial({ color: 0xd8dde6, metalness: 0.6, roughness: 0.3 });
    const legs = [];
    for (const sx of [-0.11, 0.11]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.6, 0.16), dark); l.position.set(sx, 0.3, 0); l.castShadow = true; g.add(l); legs.push(l); }
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.6, 0.28), steel); torso.position.y = 0.9; torso.castShadow = true; g.add(torso);
    const tab = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.5, 0.31), cloth); tab.position.set(0, 0.86, 0.0); g.add(tab);
    for (const sx of [-0.3, 0.3]) { const a = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.5, 0.13), steel); a.position.set(sx, 0.9, 0.02); g.add(a); legs.push(a); }
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.24), skin); head.position.y = 1.36; g.add(head);
    const helm = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.18, 0.28), steel); helm.position.y = 1.46; g.add(helm);
    const plume = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.2, 0.05), cloth); plume.position.set(0, 1.62, -0.02); g.add(plume);
    const sword = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.62, 0.05), blade); sword.position.set(0.34, 1.06, 0.14); g.add(sword);
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.05, 0.05), dark); guard.position.set(0.34, 0.78, 0.14); g.add(guard);
    // left-arm heraldic shield — steel plate, red cross, shiny centre boss
    const shieldMat = new THREE.MeshStandardMaterial({ color: 0x707784, metalness: 0.55, roughness: 0.45, flatShading: true });
    const shield = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.5, 0.06), shieldMat); shield.position.set(-0.36, 0.98, 0.16); shield.rotation.y = 0.18; shield.castShadow = true; g.add(shield);
    const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.42, 0.02), cloth); crossV.position.set(-0.36, 0.98, 0.2); crossV.rotation.y = 0.18; g.add(crossV);
    const crossH = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.08, 0.02), cloth); crossH.position.set(-0.36, 1.0, 0.2); crossH.rotation.y = 0.18; g.add(crossH);
    const boss = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), blade); boss.position.set(-0.36, 0.98, 0.22); g.add(boss);
    g.userData.legs = legs;
    W.util.solidify(g);
    return g;
  }
  // The President's troops: sharp secret-service agents (black suit, shades, rifle) — distinct from the village guards.
  function makeSoldier() {
    const g = new THREE.Group();
    const suit = new THREE.MeshStandardMaterial({ color: 0x1c1f26, roughness: 0.8, flatShading: true });
    const shirt = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.9, flatShading: true });
    const skin = new THREE.MeshStandardMaterial({ color: 0xe2b48c, roughness: 1 });
    const shade = new THREE.MeshStandardMaterial({ color: 0x0a0a0c, roughness: 0.3, metalness: 0.3 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x2c3036, roughness: 0.5, metalness: 0.5, flatShading: true });
    const tieMat = new THREE.MeshStandardMaterial({ color: 0x9a2b2b, roughness: 1, flatShading: true });
    const legs = [];
    for (const sx of [-0.12, 0.12]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.62, 0.18), suit); l.position.set(sx, 0.31, 0); l.castShadow = true; g.add(l); legs.push(l); }
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.62, 0.3), suit); torso.position.y = 0.92; torso.castShadow = true; g.add(torso);
    const chest = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.5, 0.32), shirt); chest.position.set(0, 0.92, 0.01); g.add(chest);
    const tie = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.34, 0.34), tieMat); tie.position.set(0, 0.86, 0); g.add(tie);
    for (const sx of [-0.31, 0.31]) { const a = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.52, 0.14), suit); a.position.set(sx, 0.92, 0.02); g.add(a); legs.push(a); }
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.26, 0.26), skin); head.position.y = 1.36; head.castShadow = true; g.add(head);
    const hair = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.08, 0.28), new THREE.MeshStandardMaterial({ color: 0x2a2018, roughness: 1, flatShading: true })); hair.position.y = 1.5; g.add(hair);
    const glasses = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.07, 0.04), shade); glasses.position.set(0, 1.37, 0.14); g.add(glasses);
    const earpiece = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.05, 0.04), shirt); earpiece.position.set(0.14, 1.34, 0.02); g.add(earpiece);
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, 0.4), metal); stock.position.set(0.22, 0.98, 0.16); g.add(stock);
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.05, 0.55), metal); barrel.position.set(0.22, 1.0, 0.5); g.add(barrel);
    g.userData.legs = legs;
    W.util.solidify(g);
    return g;
  }
  player.summonKnights = function () {
    const n = player.knightSummons || 0; if (!n || !player.scene) return;
    player.knights = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, r = 2.4 + (i % 6) * 0.85;
      const kx = player.pos.x + Math.cos(a) * r, kz = player.pos.z + Math.sin(a) * r;
      const g = (player.playerClass === 'president') ? makeSoldier() : makeKnight();
      g.position.set(kx, W.world.heightAt(kx, kz), kz);
      player.scene.add(g);
      player.knights.push({ g, t: U.rand(0, 6), atk: U.rand(0, 0.8), a, r, hp: 26, maxHp: 26, gun: player.playerClass === 'president' });
    }
    player.knightMode = 'follow';
    if (W.hud && W.hud.banner) {
      const pres = player.playerClass === 'president';
      W.hud.banner(pres ? '🎖️ PRESIDENTIAL GUARD' : '👑 KNIGHTS OF THE KING', n + (pres ? ' soldiers' : ' knights') + ' rally! Press 0 for commands', '#ffe08a');
    }
    if (player.playerClass === 'king' || player.playerClass === 'president') player.mountRoyalSteed();   // the royal rides in on a horse
  };

  // Royals ride in already mounted on their own steed.
  player.mountRoyalSteed = function () {
    if (player._mount || !W.world) return;
    const rec = W.world.spawnHorseAt ? W.world.spawnHorseAt(player.pos.x, player.pos.z, player.scene) : null;
    if (!rec) return;
    rec.ridden = true; player._mount = rec;
    if (W.hud && W.hud.toast) W.hud.toast('🐴 You ride your royal steed — M to dismount · press N by a horse to seat a guard');
  };

  // King / President: seat one of your guards on the nearest riderless horse (N).
  player.mountGuardOnHorse = function () {
    if (!player.alive || !player.active) return false;
    const ks = player.knights; if (!ks || !ks.length) { if (W.hud) W.hud.toast('No guards to ride 🐴'); return true; }
    const h = W.world.nearestHorse && W.world.nearestHorse(player.pos, 5.5);
    if (!h) { if (W.hud) W.hud.toast('No riderless horse nearby 🐴'); return true; }
    let best = null, bd = Infinity;
    for (const k of ks) { if (k.horse) continue; const d = Math.hypot(k.g.position.x - h.group.position.x, k.g.position.z - h.group.position.z); if (d < bd) { bd = d; best = k; } }
    if (!best) { if (W.hud) W.hud.toast('All your guards are already mounted 🐴'); return true; }
    h.ridden = true; h.knightRider = best; best.horse = h;
    if (W.sfx && W.sfx.select) W.sfx.select();
    if (W.hud) W.hud.toast((player.playerClass === 'president' ? '🪖 A soldier' : '⚔️ A knight') + ' mounts up! 🐴');
    return true;
  };

  // --- Knight command menu (press 0) + formations ---------------------------
  function buildKnightMenu() {
    const d = document.createElement('div');
    d.id = 'knightMenu';
    d.style.cssText = 'position:fixed;left:50%;bottom:120px;transform:translateX(-50%);z-index:9;display:none;' +
      'background:rgba(20,16,6,.93);border:2px solid #ffe08a;border-radius:12px;padding:12px 16px;' +
      "font:bold 14px 'Trebuchet MS',sans-serif;color:#ffe6a8;text-shadow:0 1px 2px #000;text-align:center;box-shadow:0 10px 34px rgba(0,0,0,.6);";
    const opts = ['1 · Follow', '2 · Teleport to me', '3 · Line', '4 · Circle', '5 · Square'];
    d.innerHTML = '<div style="font-size:16px;color:#ffd24a;margin-bottom:9px;letter-spacing:1px;">👑 KNIGHT COMMANDS</div>' +
      '<div style="display:flex;gap:9px;flex-wrap:wrap;justify-content:center;">' +
      opts.map((t) => '<span style="background:rgba(255,224,138,.14);border:1px solid #7a6a3a;border-radius:7px;padding:7px 11px;">' + t + '</span>').join('') +
      '</div><div style="font-size:11px;color:#c9b98a;margin-top:8px;">press <b>1–5</b> to command · <b>0</b> to close</div>';
    document.body.appendChild(d);
    player._knightMenuEl = d;
  }
  player.toggleKnightMenu = function () {
    if (!player._knightMenuEl) buildKnightMenu();
    player._knightMenuOpen = !player._knightMenuOpen;
    player._knightMenuEl.style.display = player._knightMenuOpen ? 'block' : 'none';
  };
  player.closeKnightMenu = function () { player._knightMenuOpen = false; if (player._knightMenuEl) player._knightMenuEl.style.display = 'none'; };
  player.knightCommand = function (nkey) {
    if (nkey === 2) {                                            // teleport all knights to the King
      const ks = player.knights || [];
      for (const k of ks) { const a = Math.random() * Math.PI * 2, r = 1.4 + Math.random() * 1.8; const kx = player.pos.x + Math.cos(a) * r, kz = player.pos.z + Math.sin(a) * r; k.g.position.set(kx, W.world.heightAt(kx, kz), kz); }
      if (W.hud) W.hud.toast('👑 Knights teleported to you!');
    } else {
      const modes = { 1: 'follow', 3: 'line', 4: 'circle', 5: 'square' };
      if (modes[nkey]) { player.knightMode = modes[nkey]; if (W.hud) W.hud.toast('👑 Knights: ' + modes[nkey] + (nkey === 1 ? '' : ' formation')); }
    }
    player.closeKnightMenu();
  };
  // A secret-agent guard fires their rifle at a foe: muzzle flash + tracer + hitscan damage.
  function fireSoldierShot(g, tgt, host) {
    const c = Math.cos(g.rotation.y), s = Math.sin(g.rotation.y);
    const start = new THREE.Vector3(g.position.x + 0.22 * c + 0.5 * s, g.position.y + 1.0, g.position.z - 0.22 * s + 0.5 * c);
    const headY = (W.enemies && W.enemies.headY) ? W.enemies.headY(tgt) : 1.6;
    const end = new THREE.Vector3(tgt.group.position.x, tgt.group.position.y + headY * 0.7, tgt.group.position.z);
    const dir = end.clone().sub(start); const len = dir.length() || 1; dir.multiplyScalar(1 / len);
    const tracer = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, len), new THREE.MeshBasicMaterial({ color: 0xfff2a0, transparent: true, opacity: 0.9 }));
    tracer.position.copy(start).addScaledVector(dir, len / 2);
    tracer.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    player.scene.add(tracer); setTimeout(() => player.scene.remove(tracer), 60);
    const flash = new THREE.Mesh(new THREE.SphereGeometry(0.11, 6, 6), new THREE.MeshBasicMaterial({ color: 0xffd24a }));
    flash.position.copy(start); player.scene.add(flash); setTimeout(() => player.scene.remove(flash), 45);
    // sound throttled — 50 agents firing shouldn't deafen; only nearby shots, sometimes
    if (W.sfx && W.sfx.gun && Math.hypot(start.x - player.pos.x, start.z - player.pos.z) < 34 && Math.random() < 0.18) W.sfx.gun();
    if (host && W.enemies && W.enemies.damage) W.enemies.damage(tgt.group, 14, { x: g.position.x, z: g.position.z });
  }
  player.stepKnights = function (dt) {
    const ks = player.knights; if (!ks || !ks.length) return;
    const foes = (W.enemies && W.enemies.list) || [];
    const host = !(W.net && W.net.role === 'client');
    const n = ks.length, mode = player.knightMode || 'follow';
    const yaw = player.yaw || 0;
    const fdx = -Math.sin(yaw), fdz = -Math.cos(yaw), rdx = -fdz, rdz = fdx;   // King's forward + right
    for (let i = 0; i < n; i++) {
      const k = ks[i]; k.t += dt; const g = k.g;
      // in follow mode knights sweep the field (20m); in formation they only stab adjacent foes
      let tgt = null, bd = (mode === 'follow') ? 36 : 5;   // aggressive: hunt foes from much farther
      for (const e of foes) { if (!e.alive) continue; const d = Math.hypot(e.group.position.x - g.position.x, e.group.position.z - g.position.z); if (d < bd) { bd = d; tgt = e; } }
      let tx, tz;
      if (tgt) { tx = tgt.group.position.x; tz = tgt.group.position.z; }
      else if (mode === 'circle') { const R = Math.max(4, n * 0.145), ang = (i / n) * Math.PI * 2; tx = player.pos.x + Math.cos(ang) * R; tz = player.pos.z + Math.sin(ang) * R; }
      else if (mode === 'square') { const S = Math.max(4, n * 0.23), half = S / 2, per = (i / n) * 4, seg = Math.floor(per), f = per - seg; let sx, sz; if (seg === 0) { sx = -half + f * S; sz = -half; } else if (seg === 1) { sx = half; sz = -half + f * S; } else if (seg === 2) { sx = half - f * S; sz = half; } else { sx = -half; sz = half - f * S; } tx = player.pos.x + sx; tz = player.pos.z + sz; }
      else if (mode === 'line') { const side = (i - (n - 1) / 2) * 0.8; tx = player.pos.x + rdx * side + fdx * 3; tz = player.pos.z + rdz * side + fdz * 3; }
      else { tx = player.pos.x + Math.cos(k.a + player._t * 0.15) * k.r; tz = player.pos.z + Math.sin(k.a + player._t * 0.15) * k.r; }   // follow: gentle orbit
      const dx = tx - g.position.x, dz = tz - g.position.z, d = Math.hypot(dx, dz) || 1;
      const reach = tgt ? (k.gun ? 17 : 1.7) : 0.4;        // agents hold & fire from range; knights close in to stab
      if (d > reach) {
        const sp = (tgt ? 9.0 : 5.0) * (k.horse ? 1.9 : 1) * dt; g.position.x += (dx / d) * sp; g.position.z += (dz / d) * sp;
        g.rotation.y = Math.atan2(dx, dz);
        const sw = Math.sin(k.t * 11) * 0.5, lg = g.userData.legs;
        if (lg) { lg[0].rotation.x = sw; lg[1].rotation.x = -sw; lg[2].rotation.x = -sw; lg[3].rotation.x = sw; }
      } else if (tgt) {
        g.rotation.y = Math.atan2(dx, dz);
        k.atk -= dt;
        if (k.gun) {                                        // secret-agent guard: fire the rifle
          if (k.atk <= 0) { k.atk = U.rand(0.7, 1.15); fireSoldierShot(g, tgt, host); }
        } else if (k.atk <= 0) {                            // knight: melee stab
          k.atk = 0.5; if (host && W.enemies.damage) W.enemies.damage(tgt.group, 11, { x: g.position.x, z: g.position.z });
        }
      } else if (mode !== 'follow') {
        g.rotation.y = Math.atan2(g.position.x - player.pos.x, g.position.z - player.pos.z);   // hold: face outward
      }
      // a foe right next to a guard fights back — melee knights, or an agent that got rushed
      if (tgt && d < 2.2) { k.hp -= (tgt.dmg || 8) * dt * 0.45; if (k.hp <= 0) k.dead = true; }
      g.position.y = W.world.heightAt(g.position.x, g.position.z) + Math.abs(Math.sin(k.t * 8)) * 0.04;
      // a mounted guard: place their horse under them, sit them up on the saddle, gallop the horse
      if (k.horse) {
        const gy = W.world.heightAt(g.position.x, g.position.z);
        k.horse.group.position.set(g.position.x, gy, g.position.z);
        k.horse.group.rotation.y = g.rotation.y + Math.PI;
        g.position.y = gy + 1.5;
        const gait = (d > reach) ? Math.sin(k.t * 13) * 0.55 : 0.05, hl = k.horse.group.userData.legs;
        if (hl) { hl[0].rotation.x = gait; hl[3].rotation.x = gait; hl[1].rotation.x = -gait; hl[2].rotation.x = -gait; }
        const lg = g.userData.legs; if (lg) { lg[0].rotation.x = 0.9; lg[1].rotation.x = 0.9; lg[2].rotation.x = 0.9; lg[3].rotation.x = 0.9; }   // sit astride
      }
    }
    // clear out any knights that fell in battle
    if (ks.some((k) => k.dead)) {
      for (const k of ks) { if (k.dead) { if (k.horse) { k.horse.ridden = false; k.horse.knightRider = null; k.horse = null; } if (k.g.parent) k.g.parent.remove(k.g); } }
      player.knights = ks.filter((k) => !k.dead);
      if (W.hud && W.hud.toast && player._t - (player._knightFellT || 0) > 2.5) {
        player._knightFellT = player._t; W.hud.toast('⚔️ Knights are falling! ' + player.knights.length + ' hold the line');
      }
    }
  };

  // --- Ares: a Spartan phalanx that grows with every kill (up to 500) ----------
  function makeSpartan() {
    const g = new THREE.Group();
    const bronze = new THREE.MeshStandardMaterial({ color: 0xb87333, metalness: 0.6, roughness: 0.45, flatShading: true });
    const bronzeD = new THREE.MeshStandardMaterial({ color: 0x7a4a1e, metalness: 0.5, roughness: 0.55, flatShading: true });
    const skin = new THREE.MeshStandardMaterial({ color: 0xd6a878, roughness: 1 });
    const crimson = new THREE.MeshStandardMaterial({ color: 0xb01515, roughness: 1, flatShading: true });   // Spartan red
    const wood = new THREE.MeshStandardMaterial({ color: 0x5a3a1e, roughness: 1, flatShading: true });
    const steel = new THREE.MeshStandardMaterial({ color: 0xd8dde6, metalness: 0.6, roughness: 0.3 });
    const legs = [];
    for (const sx of [-0.11, 0.11]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.6, 0.16), bronzeD); l.position.set(sx, 0.3, 0); l.castShadow = true; g.add(l); legs.push(l); }
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.24, 0.3), crimson); skirt.position.y = 0.62; g.add(skirt);   // pteruges
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.56, 0.28), bronze); torso.position.y = 0.98; torso.castShadow = true; g.add(torso);
    const cape = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.7, 0.05), crimson); cape.position.set(0, 0.92, -0.17); g.add(cape);   // crimson cloak
    // right arm holds the spear (a pivot group we can thrust)
    const rArm = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.5, 0.13), skin); rArm.position.set(0.3, 0.98, 0.02); g.add(rArm); legs.push(rArm);
    const lArm = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.5, 0.13), skin); lArm.position.set(-0.3, 0.98, 0.02); g.add(lArm); legs.push(lArm);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.24), skin); head.position.y = 1.42; g.add(head);
    const helm = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.26, 0.28), bronze); helm.position.y = 1.5; g.add(helm);       // Corinthian helm
    const face = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.16, 0.06), bronzeD); face.position.set(0, 1.42, 0.15); g.add(face);   // nose guard
    const crest = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 0.34), crimson); crest.position.set(0, 1.68, 0); g.add(crest);   // transverse crest
    // spear (dory) — long, in a pivot so it can jab
    const arm = new THREE.Group(); arm.position.set(0.34, 1.0, 0.14);
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 2.2), wood); shaft.position.set(0, 0, 0.9); arm.add(shaft);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.32, 4), steel); tip.rotation.x = Math.PI / 2; tip.position.set(0, 0, 2.06); arm.add(tip);
    g.add(arm); g.userData.arm = arm;
    // round hoplite shield (aspis) on the left
    const shield = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.07, 16), bronze); shield.rotation.x = Math.PI / 2; shield.position.set(-0.34, 0.98, 0.16); shield.castShadow = true; g.add(shield);
    const boss = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), bronzeD); boss.position.set(-0.34, 0.98, 0.22); g.add(boss);
    const lam = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.02), crimson); lam.position.set(-0.34, 0.98, 0.21); g.add(lam);   // lambda emblem-ish
    g.userData.legs = legs;
    W.util.solidify(g);
    return g;
  }
  // lightweight ⭐ pop when a Spartan's spear lands (bounded so 500 of them stays cheap)
  const spartanStars = [];
  let _starCanvas = null;
  function starSprite() {
    if (!_starCanvas) { _starCanvas = document.createElement('canvas'); _starCanvas.width = 64; _starCanvas.height = 64; const c = _starCanvas.getContext('2d'); c.font = '52px serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('⭐', 32, 36); }
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(_starCanvas), depthTest: false, transparent: true }));
    spr.renderOrder = 998; return spr;
  }
  function spartanStar(x, y, z) {
    if (spartanStars.length > 20 || !player.scene) return;   // cap active stars for perf
    const s = starSprite(); s.position.set(x, y, z); s.scale.set(0.6, 0.6, 1); player.scene.add(s);
    spartanStars.push({ spr: s, t: 0 });
  }
  function stepSpartanStars(dt) {
    for (let i = spartanStars.length - 1; i >= 0; i--) {
      const f = spartanStars[i]; f.t += dt; f.spr.position.y += dt * 1.4;
      f.spr.material.opacity = Math.max(0, 1 - f.t / 0.5); const sc = 0.6 + f.t; f.spr.scale.set(sc, sc, 1);
      if (f.t >= 0.5) { player.scene.remove(f.spr); if (f.spr.material.map) f.spr.material.map.dispose(); f.spr.material.dispose(); spartanStars.splice(i, 1); }
    }
  }
  player._addSpartan = function () {
    const list = player.spartans; if (!list || !player.scene) return;
    if (list.length >= (player.spartanCap || 0)) return;
    const a = Math.random() * Math.PI * 2, r = 2.6 + (list.length % 8) * 0.8;
    const sx = player.pos.x + Math.cos(a) * r, sz = player.pos.z + Math.sin(a) * r;
    const g = makeSpartan(); g.position.set(sx, W.world.heightAt(sx, sz), sz); player.scene.add(g);
    list.push({ g, t: U.rand(0, 6), atk: U.rand(0, 0.8), a, r, hp: 150, maxHp: 150 });
  };
  player.summonSpartans = function () {
    if (!player.scene) return;
    player.spartans = [];
    const start = Math.min(24, player.spartanCap || 0);
    for (let i = 0; i < start; i++) player._addSpartan();
    if (W.hud && W.hud.banner) W.hud.banner('⚔️ THE SPARTAN PHALANX', start + ' Spartans answer Ares — MORE rally with every kill (up to ' + (player.spartanCap || 0) + ')', '#ffcf7a');
  };
  player.spawnSpartan = function () { if (player.spartans) player._addSpartan(); };
  player.stepSpartans = function (dt) {
    stepSpartanStars(dt);
    const ks = player.spartans; if (!ks || !ks.length) return;
    const foes = (W.enemies && W.enemies.list) || [];
    const host = !(W.net && W.net.role === 'client');
    const n = ks.length;
    for (let i = 0; i < n; i++) {
      const k = ks[i]; k.t += dt; const g = k.g;
      let tgt = null, bd = 40;
      for (const e of foes) { if (!e.alive || e.isSeal) continue; const d = Math.hypot(e.group.position.x - g.position.x, e.group.position.z - g.position.z); if (d < bd) { bd = d; tgt = e; } }
      let tx, tz;
      if (tgt) { tx = tgt.group.position.x; tz = tgt.group.position.z; }
      else { tx = player.pos.x + Math.cos(k.a + player._t * 0.15) * k.r; tz = player.pos.z + Math.sin(k.a + player._t * 0.15) * k.r; }   // follow: gentle orbit
      const dx = tx - g.position.x, dz = tz - g.position.z, d = Math.hypot(dx, dz) || 1;
      const reach = tgt ? 2.3 : 0.4;                        // spear outreaches a sword
      if (d > reach) {
        const sp = (tgt ? 9.5 : 5.0) * dt; g.position.x += (dx / d) * sp; g.position.z += (dz / d) * sp;
        g.rotation.y = Math.atan2(dx, dz);
        const sw = Math.sin(k.t * 11) * 0.5, lg = g.userData.legs;
        if (lg) { lg[0].rotation.x = sw; lg[1].rotation.x = -sw; }
        if (g.userData.arm) g.userData.arm.rotation.x = -0.15;   // spear at the ready
      } else if (tgt) {
        g.rotation.y = Math.atan2(dx, dz);
        k.atk -= dt;
        if (g.userData.arm) g.userData.arm.rotation.x = -0.15 + Math.max(0, Math.sin(k.t * 16)) * -0.5;   // jab
        if (k.atk <= 0) {
          k.atk = 0.7;
          if (host && W.enemies.damage) {
            const killed = W.enemies.damage(tgt.group, 50, { x: g.position.x, z: g.position.z });   // 50 spear damage
            const kx = tgt.group.position.x - g.position.x, kz = tgt.group.position.z - g.position.z, kd = Math.hypot(kx, kz) || 1;
            if (!tgt.buffBoss && !tgt.isBoss) { tgt.group.position.x += (kx / kd) * 2.4; tgt.group.position.z += (kz / kd) * 2.4; }   // strong knockback
            spartanStar(tgt.group.position.x, tgt.group.position.y + 1.2, tgt.group.position.z);
            if (killed && player.creditKill) player.creditKill(tgt.group.userData.kind);
          }
          if (W.sfx) { if (W.sfx.star) W.sfx.star(); else if (W.sfx.hit) W.sfx.hit(); }
        }
      }
      // a foe next to a Spartan chips its health — the shield soaks most of it
      if (tgt && d < 2.0) { k.hp -= (tgt.dmg || 8) * dt * 0.2; if (k.hp <= 0) k.dead = true; }
      g.position.y = W.world.heightAt(g.position.x, g.position.z) + Math.abs(Math.sin(k.t * 8)) * 0.04;
    }
    if (ks.some((k) => k.dead)) {
      for (const k of ks) { if (k.dead && k.g.parent) k.g.parent.remove(k.g); }
      player.spartans = ks.filter((k) => !k.dead);
    }
  };

  // --- Kawaii Fighter: every BOW KILL summons a flying cupid that shoots foes for 60s ---
  const cupidShots = [];
  function makeCupid() {
    const g = new THREE.Group();
    const mat = (c, o) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.75, flatShading: true }, o || {}));
    const skin = mat(0xffdcc4), cheekM = mat(0xff9db0, { roughness: 0.85 }), hairM = mat(0xffdf8a);
    const featherM = mat(0xfdfdff, { roughness: 0.55 }), togaM = mat(0xfff2f7, { roughness: 0.7 });
    const gold = mat(0xffe066, { emissive: 0xffcf5a, emissiveIntensity: 1.1, metalness: 0.3, roughness: 0.3 });
    const bowM = mat(0xff7ab0, { roughness: 0.55 }), darkM = mat(0x3a2a34, { roughness: 0.5 });
    const heartM = mat(0xff4f92, { emissive: 0xff2f80, emissiveIntensity: 0.5 });

    // chubby cherub body + a little draped toga
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), skin); body.scale.set(1, 0.92, 1); body.castShadow = true; g.add(body);
    const toga = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.235, 0.15, 12), togaM); toga.position.y = -0.05; toga.rotation.z = 0.12; g.add(toga);
    for (const sx of [-0.1, 0.1]) { const leg = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), skin); leg.position.set(sx, -0.22, 0.03); leg.scale.set(1, 1.1, 1); g.add(leg); }
    // arms — the front one holds the little bow
    const armL = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), skin); armL.position.set(-0.24, 0.02, 0.06); armL.scale.set(1, 1.6, 1); armL.rotation.z = 0.5; g.add(armL);
    const armR = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), skin); armR.position.set(0.22, 0.02, 0.1); armR.scale.set(1, 1.6, 1); armR.rotation.z = -0.6; g.add(armR);

    // big cute head
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), skin); head.position.y = 0.36; head.castShadow = true; g.add(head);
    for (const sx of [-0.09, 0.09]) { const eye = new THREE.Mesh(new THREE.SphereGeometry(0.032, 8, 8), darkM); eye.position.set(sx, 0.37, 0.18); g.add(eye);
      const gleam = new THREE.Mesh(new THREE.SphereGeometry(0.012, 6, 6), featherM); gleam.position.set(sx + 0.012, 0.385, 0.2); g.add(gleam); }
    for (const sx of [-0.13, 0.13]) { const ch = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), cheekM); ch.position.set(sx, 0.31, 0.16); ch.scale.set(1, 0.7, 0.5); g.add(ch); }
    const smile = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.012, 6, 10, Math.PI), darkM); smile.position.set(0, 0.3, 0.18); smile.rotation.z = Math.PI; g.add(smile);
    // golden curls
    for (const [hx, hy, hz, s] of [[0, 0.52, 0.02, 0.11], [-0.11, 0.48, 0.03, 0.09], [0.11, 0.48, 0.03, 0.09], [-0.05, 0.5, -0.1, 0.08], [0.06, 0.5, -0.1, 0.08]]) {
      const curl = new THREE.Mesh(new THREE.SphereGeometry(s, 8, 6), hairM); curl.position.set(hx, hy, hz); g.add(curl);
    }
    // halo
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.022, 8, 18), gold); halo.rotation.x = Math.PI / 2 - 0.25; halo.position.y = 0.62; g.add(halo);

    // feathered wings (3 layered feathers each), grouped so they can flap
    const wings = [];
    for (const side of [-1, 1]) {
      const w = new THREE.Group();
      for (let i = 0; i < 4; i++) {
        const f = new THREE.Mesh(new THREE.ConeGeometry(0.075 - i * 0.011, 0.36 - i * 0.05, 6), featherM);
        f.position.set(0, 0.02 + i * 0.055, -0.03 - i * 0.03); f.rotation.x = Math.PI * 0.5 + 0.35; f.scale.set(1, 1, 0.45); f.castShadow = true; w.add(f);
      }
      w.position.set(side * 0.2, 0.05, -0.13); w.rotation.y = side * 0.5; g.add(w); wings.push(w);
    }

    // little bow + a heart-tipped arrow held out front
    const bow = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.018, 6, 12, Math.PI), bowM); bow.position.set(-0.02, 0.03, 0.24); bow.rotation.y = Math.PI / 2; g.add(bow);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.24, 5), mat(0xe9c07a)); shaft.rotation.x = Math.PI / 2; shaft.position.set(0, 0.03, 0.3); g.add(shaft);
    for (const sx of [-0.03, 0.03]) { const lobe = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), heartM); lobe.position.set(sx, 0.05, 0.42); g.add(lobe); }
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.07, 6), heartM); tip.rotation.x = -Math.PI / 2; tip.position.set(0, 0.02, 0.45); g.add(tip);

    g.userData.wings = wings;
    W.util.solidify(g);
    return g;
  }
  player.spawnCupid = function () {
    if (!player.scene) return;
    if (!player.cupids) player.cupids = [];
    if (player.cupids.length >= 10) return;                        // cap the swarm
    const g = makeCupid();
    const a = Math.random() * Math.PI * 2;
    g.position.set(player.pos.x + Math.cos(a) * 1.6, W.world.heightAt(player.pos.x, player.pos.z) + 2.4, player.pos.z + Math.sin(a) * 1.6);
    player.scene.add(g);
    player.cupids.push({ g, born: player._t, t: Math.random() * 6, shootCD: 0.4, a });
    if (W.hud && W.hud.toast) W.hud.toast('💘 A cupid joins the fight! (60s · ' + player.cupids.length + ')');
  };
  function cupidShoot(from, tgt) {
    const heart = buildHeartArrow();
    const dir = new THREE.Vector3(tgt.group.position.x - from.x, (tgt.group.position.y + 1.0) - from.y, tgt.group.position.z - from.z).normalize();
    heart.position.copy(from); player.scene.add(heart);
    cupidShots.push({ mesh: heart, vel: dir.multiplyScalar(26), life: 0 });
  }
  player.stepCupids = function (dt) {
    const cs = player.cupids; if (!cs || !cs.length) { if (cupidShots.length) stepCupidShots(dt); return; }
    const foes = (W.enemies && W.enemies.list) || [];
    for (let i = cs.length - 1; i >= 0; i--) {
      const c = cs[i], g = c.g; c.t += dt;
      if (player._t - c.born > 60) { if (g.parent) g.parent.remove(g); cs.splice(i, 1); continue; }   // gone after a minute
      let tgt = null, bd = 24;
      for (const e of foes) { if (!e.alive) continue; const d = Math.hypot(e.group.position.x - g.position.x, e.group.position.z - g.position.z); if (d < bd) { bd = d; tgt = e; } }
      let hx, hz;
      if (tgt && bd > 8) { hx = tgt.group.position.x; hz = tgt.group.position.z; }
      else { hx = player.pos.x + Math.cos(c.a + player._t * 0.4) * 2.4; hz = player.pos.z + Math.sin(c.a + player._t * 0.4) * 2.4; }
      const dx = hx - g.position.x, dz = hz - g.position.z, d = Math.hypot(dx, dz) || 1;
      const sp = 6.0 * dt; if (d > 0.4) { g.position.x += (dx / d) * sp; g.position.z += (dz / d) * sp; }
      g.position.y = W.world.heightAt(g.position.x, g.position.z) + 2.4 + Math.sin(c.t * 2.5) * 0.15;    // flies, bobbing
      if (tgt) g.rotation.y = Math.atan2(tgt.group.position.x - g.position.x, tgt.group.position.z - g.position.z);
      const wg = g.userData.wings; if (wg) { const fl = Math.sin(c.t * 22) * 0.5; wg[0].rotation.z = fl; wg[1].rotation.z = -fl; }
      c.shootCD -= dt;
      if (tgt && bd < 22 && c.shootCD <= 0) { c.shootCD = 0.75; cupidShoot(g.position, tgt); }
    }
    stepCupidShots(dt);
  };
  function stepCupidShots(dt) {
    const host = !(W.net && W.net.role === 'client');
    const foes = (W.enemies && W.enemies.list) || [];
    for (let i = cupidShots.length - 1; i >= 0; i--) {
      const s = cupidShots[i]; s.life += dt; s.mesh.position.addScaledVector(s.vel, dt); s.mesh.rotation.z += dt * 8;
      let hit = false;
      for (const e of foes) {
        if (!e.alive) continue; const ep = e.group.position;
        if (Math.hypot(s.mesh.position.x - ep.x, s.mesh.position.z - ep.z) < 1.2 && s.mesh.position.y > ep.y - 0.3 && s.mesh.position.y < ep.y + 2.6) {
          if (host && W.enemies.damage) { const killed = W.enemies.damage(e.group, 16, { x: s.mesh.position.x, z: s.mesh.position.z }); if (killed && player.creditKill) player.creditKill(e.group.userData.kind); }
          hit = true; break;
        }
      }
      if (hit || s.life > 2.5) { if (s.mesh.parent) s.mesh.parent.remove(s.mesh); cupidShots.splice(i, 1); }
    }
  }

  // --- Cat Master (secret, name = Vivian): K conjures cats. Each cat buffs your ---
  // melee damage; cats bite foes (fox-strength), but a foe that reaches one one-shots it.
  function makeCat() {
    const g = new THREE.Group();
    const coats = [0x3a3a40, 0xd9a24a, 0xf2f2f2, 0x8a5a2e, 0x2a2a2e];
    const fur = new THREE.MeshStandardMaterial({ color: coats[(Math.random() * coats.length) | 0], roughness: 1, flatShading: true });
    const pink = new THREE.MeshStandardMaterial({ color: 0xff9ab0, roughness: 1 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1a1616, roughness: 1 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.24, 0.56), fur); body.position.y = 0.3; body.castShadow = true; g.add(body);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.24, 0.24), fur); head.position.set(0, 0.44, 0.36); head.castShadow = true; g.add(head);
    const snout = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, 0.08), pink); snout.position.set(0, 0.4, 0.5); g.add(snout);
    for (const sx of [-0.09, 0.09]) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.12, 4), fur); ear.position.set(sx, 0.6, 0.34); g.add(ear);
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.028, 6, 6), dark); eye.position.set(sx * 0.7, 0.47, 0.48); g.add(eye);
    }
    const legGeo = new THREE.BoxGeometry(0.07, 0.22, 0.07); const legs = [];
    for (const [lx, lz] of [[-0.09, 0.18], [0.09, 0.18], [-0.09, -0.18], [0.09, -0.18]]) { const leg = new THREE.Mesh(legGeo, fur); leg.position.set(lx, 0.11, lz); leg.castShadow = true; g.add(leg); legs.push(leg); }
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.4), fur); tail.position.set(0, 0.42, -0.34); tail.rotation.x = -0.7; g.add(tail);
    g.userData = { legs };
    W.util.solidify(g);
    return g;
  }
  function recomputeCatBuff() {
    if (player._catBaseDmg == null) player._catBaseDmg = player.attackDmg || 2;
    const n = player.cats ? player.cats.length : 0;
    player.attackDmg = player._catBaseDmg + n * 4;            // 🐱 more cats -> harder hits
  }
  player.spawnCat = function () {
    if (!player.alive || !player.active) return;
    if ((player._catCD || 0) > 0) { if (W.hud) W.hud.toast('🐱 Cat on cooldown… (' + Math.ceil(player._catCD) + 's)'); return; }
    if (!player.cats) player.cats = [];
    if (player.cats.length >= 40) { if (W.hud) W.hud.toast('🐱 Your cat army is at full strength (40)!'); return; }
    player._catCD = 5;                                        // 5s cooldown
    const a = Math.random() * Math.PI * 2, r = 1.2 + Math.random() * 0.8;
    const cx = player.pos.x + Math.cos(a) * r, cz = player.pos.z + Math.sin(a) * r;
    const g = makeCat(); g.position.set(cx, W.world.heightAt(cx, cz), cz); player.scene.add(g);
    player.cats.push({ g, t: Math.random() * 6, lastBite: -99 });
    recomputeCatBuff();
    if (W.sfx && W.sfx.select) W.sfx.select();
    if (W.hud) W.hud.toast('🐱 A cat joins you! (' + player.cats.length + ' — +' + (player.cats.length * 4) + ' dmg)');
  };
  player.stepCats = function (dt) {
    if (player._catCD > 0) player._catCD -= dt;
    const cs = player.cats; if (!cs || !cs.length) return;
    const foes = (W.enemies && W.enemies.list) || [];
    const host = !(W.net && W.net.role === 'client');
    let died = false;
    for (let i = cs.length - 1; i >= 0; i--) {
      const c = cs[i], g = c.g; c.t += dt;
      let foe = null, fd = 9;
      for (const e of foes) { if (!e.alive) continue; const d = Math.hypot(e.group.position.x - g.position.x, e.group.position.z - g.position.z); if (d < fd) { fd = d; foe = e; } }
      if (foe && fd < 1.0) { if (g.parent) g.parent.remove(g); cs.splice(i, 1); died = true; continue; }   // a foe reached the cat -> one-shot
      let moving = false;
      if (foe) {
        const ex = foe.group.position.x - g.position.x, ez = foe.group.position.z - g.position.z, ed = Math.hypot(ex, ez) || 1;
        g.rotation.y = Math.atan2(ex, ez);
        if (ed > 1.35) { g.position.x += (ex / ed) * 4.4 * dt; g.position.z += (ez / ed) * 4.4 * dt; moving = true; }   // close to just outside kill range
        else if (c.t - c.lastBite > 0.7) { c.lastBite = c.t; if (host && W.enemies.damage) W.enemies.damage(foe.group, 1, g.position); }   // fox-strength bite
      } else {
        const dx = player.pos.x - g.position.x, dz = player.pos.z - g.position.z, d = Math.hypot(dx, dz) || 1;
        if (d > 2.2) { g.position.x += (dx / d) * 3.8 * dt; g.position.z += (dz / d) * 3.8 * dt; g.rotation.y = Math.atan2(dx, dz); moving = true; }
        else { g.rotation.y += dt * 0.6; }
      }
      g.position.y = W.world.heightAt(g.position.x, g.position.z) + Math.abs(Math.sin(c.t * 11)) * 0.03;
      const L = g.userData.legs; if (L && moving) { const sw = Math.sin(c.t * 12) * 0.5; L[0].rotation.x = sw; L[3].rotation.x = sw; L[1].rotation.x = -sw; L[2].rotation.x = -sw; }
    }
    if (died) { recomputeCatBuff(); if (W.hud && player._t - (player._catFellT || 0) > 1.5) { player._catFellT = player._t; W.hud.toast('💔 A cat fell! (' + cs.length + ' left)'); } }
  };

  // --- Hunter: an ALPHA WOLF pack that hunts foes for you ---------------------
  function makeWolfPet() {
    const g = new THREE.Group();
    const fur = new THREE.MeshStandardMaterial({ color: 0x6b7078, roughness: 1, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x3a3f47, roughness: 1, flatShading: true });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 1.1), fur); body.position.y = 0.6; body.castShadow = true; g.add(body);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.42), fur); head.position.set(0, 0.72, 0.66); g.add(head);
    const snout = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.26), dark); snout.position.set(0, 0.66, 0.9); g.add(snout);
    for (const sx of [-0.13, 0.13]) { const ear = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.2, 4), fur); ear.position.set(sx, 0.98, 0.6); g.add(ear); }
    for (const sx of [-0.1, 0.1]) { const eye = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 5), new THREE.MeshStandardMaterial({ color: 0xff3020, emissive: 0xff2010, emissiveIntensity: 1.3 })); eye.position.set(sx, 0.78, 0.86); g.add(eye); }
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.5), fur); tail.position.set(0, 0.74, -0.68); tail.rotation.x = 0.5; g.add(tail);
    const legs = [];
    for (const [lx, lz] of [[-0.17, 0.4], [0.17, 0.4], [-0.17, -0.4], [0.17, -0.4]]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.55, 0.13), dark); leg.position.set(lx, 0.28, lz); leg.castShadow = true; g.add(leg); legs.push(leg);
    }
    g.userData.legs = legs; g.scale.setScalar(1.35);   // alphas are big
    W.util.solidify(g);
    return g;
  }
  player.spawnAlphaWolf = function () {
    if (!player.scene) return;
    if (!player.wolves) player.wolves = [];
    if (player.wolves.length >= 8) return;                         // pack cap
    const a = Math.random() * Math.PI * 2, r = 2.0 + Math.random() * 1.5;
    const wx = player.pos.x + Math.cos(a) * r, wz = player.pos.z + Math.sin(a) * r;
    const g = makeWolfPet(); g.position.set(wx, W.world.heightAt(wx, wz), wz); player.scene.add(g);
    player.wolves.push({ g, t: Math.random() * 6, atk: 0, a, hp: 60, maxHp: 60 });
    if (W.hud && W.hud.toast) W.hud.toast('🐺 An ALPHA WOLF joins your pack! (' + player.wolves.length + ')');
  };
  player.stepWolves = function (dt) {
    const ws = player.wolves; if (!ws || !ws.length) return;
    const foes = (W.enemies && W.enemies.list) || [];
    const host = !(W.net && W.net.role === 'client');
    for (let i = 0; i < ws.length; i++) {
      const w = ws[i], g = w.g; w.t += dt;
      let tgt = null, bd = 34;
      for (const e of foes) { if (!e.alive) continue; const d = Math.hypot(e.group.position.x - g.position.x, e.group.position.z - g.position.z); if (d < bd) { bd = d; tgt = e; } }
      let tx, tz;
      if (tgt) { tx = tgt.group.position.x; tz = tgt.group.position.z; }
      else { tx = player.pos.x + Math.cos(w.a + player._t * 0.2) * 2.6; tz = player.pos.z + Math.sin(w.a + player._t * 0.2) * 2.6; }   // trot around the hunter
      const dx = tx - g.position.x, dz = tz - g.position.z, d = Math.hypot(dx, dz) || 1;
      const reach = tgt ? 1.5 : 0.5;
      if (d > reach) {
        const sp = (tgt ? 11 : 7) * dt; g.position.x += (dx / d) * sp; g.position.z += (dz / d) * sp;
        g.rotation.y = Math.atan2(dx, dz);
        const sw = Math.sin(w.t * 13) * 0.5, lg = g.userData.legs;
        if (lg) { lg[0].rotation.x = sw; lg[1].rotation.x = -sw; lg[2].rotation.x = -sw; lg[3].rotation.x = sw; }
      } else if (tgt) {
        g.rotation.y = Math.atan2(dx, dz);
        w.atk -= dt;
        if (w.atk <= 0) { w.atk = 0.6; if (host && W.enemies.damage) { const killed = W.enemies.damage(tgt.group, 30, { x: g.position.x, z: g.position.z }); if (killed && player.creditKill) player.creditKill(tgt.group.userData.kind); } }   // 5× a normal wolf's bite
        w.hp -= (tgt.dmg || 8) * dt * 0.3;
        if (w.hp <= 0) w.dead = true;
      }
      g.position.y = W.world.heightAt(g.position.x, g.position.z) + Math.abs(Math.sin(w.t * 9)) * 0.03;
    }
    if (ws.some((w) => w.dead)) {
      for (const w of ws) { if (w.dead && w.g.parent) w.g.parent.remove(w.g); }
      player.wolves = ws.filter((w) => !w.dead);
      if (W.hud && W.hud.toast) W.hud.toast('🐺 An alpha wolf fell! ' + player.wolves.length + ' left');
    }
  };

  // --- Hunter: FALCONS that dive-bomb foes and peel away (hit & run) -----------
  function makeFalcon() {
    const g = new THREE.Group();
    const body = new THREE.MeshStandardMaterial({ color: 0x8a6a44, roughness: 1, flatShading: true });
    const light = new THREE.MeshStandardMaterial({ color: 0xd8c39a, roughness: 1, flatShading: true });
    const beak = new THREE.MeshStandardMaterial({ color: 0xf0b030, roughness: 0.6, flatShading: true });
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), body); b.scale.set(1, 0.9, 1.5); g.add(b);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), body); head.position.set(0, 0.06, 0.22); g.add(head);
    const bk = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.14, 4), beak); bk.rotation.x = Math.PI / 2; bk.position.set(0, 0.04, 0.34); g.add(bk);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.03, 0.28), light); tail.position.set(0, 0, -0.3); g.add(tail);
    const wings = [];
    for (const sx of [-1, 1]) { const w = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.03, 0.24), light); w.position.set(sx * 0.32, 0.02, 0); g.add(w); wings.push(w); }
    g.userData.wings = wings; g.scale.setScalar(1.2);
    return g;
  }
  player.spawnFalcon = function () {
    if (!player.scene) return;
    if (!player.falcons) player.falcons = [];
    if (player.falcons.length >= 6) return;                        // sky cap
    const a = Math.random() * Math.PI * 2;
    const g = makeFalcon();
    g.position.set(player.pos.x + Math.cos(a) * 2, W.world.heightAt(player.pos.x, player.pos.z) + 4.5, player.pos.z + Math.sin(a) * 2);
    player.scene.add(g);
    player.falcons.push({ g, t: Math.random() * 6, a, mode: 'orbit', cd: 0 });
    if (W.hud && W.hud.toast) W.hud.toast('🦅 A falcon joins the hunt! (' + player.falcons.length + ')');
  };
  player.stepFalcons = function (dt) {
    const fs = player.falcons; if (!fs || !fs.length) return;
    const foes = (W.enemies && W.enemies.list) || [];
    const host = !(W.net && W.net.role === 'client');
    for (const f of fs) {
      const g = f.g; f.t += dt; f.cd -= dt;
      let tgt = null, bd = 30;
      for (const e of foes) { if (!e.alive) continue; const d = Math.hypot(e.group.position.x - g.position.x, e.group.position.z - g.position.z); if (d < bd) { bd = d; tgt = e; } }
      const wg = g.userData.wings; if (wg) { const fl = Math.sin(f.t * 26) * 0.7; wg[0].rotation.z = fl; wg[1].rotation.z = -fl; }
      if (f.mode === 'dive' && tgt) {                               // strike run: swoop onto the foe
        const ep = tgt.group.position;
        const dx = ep.x - g.position.x, dy = (ep.y + 1.4) - g.position.y, dz = ep.z - g.position.z, d = Math.hypot(dx, dy, dz) || 1;
        const sp = 24 * dt; g.position.x += (dx / d) * sp; g.position.y += (dy / d) * sp; g.position.z += (dz / d) * sp;
        g.rotation.y = Math.atan2(dx, dz);
        if (d < 1.3) {                                              // hit! then peel away
          if (host && W.enemies.damage) { const killed = W.enemies.damage(tgt.group, 22, { x: g.position.x, z: g.position.z }); if (killed && player.creditKill) player.creditKill(tgt.group.userData.kind); }
          if (player.popDamage) player.popDamage(tgt.group.position, 22, false);
          if (W.sfx && W.sfx.screech) W.sfx.screech();
          f.mode = 'retreat'; f.cd = 1.0;
        }
      } else {                                                      // orbit high, then dive again when ready
        const hx = player.pos.x + Math.cos(f.a + player._t * 0.7) * 4.5, hz = player.pos.z + Math.sin(f.a + player._t * 0.7) * 4.5;
        const dx = hx - g.position.x, dz = hz - g.position.z, ty = W.world.heightAt(g.position.x, g.position.z) + 6;
        const d = Math.hypot(dx, dz) || 1, sp = 13 * dt;
        g.position.x += (dx / d) * sp; g.position.z += (dz / d) * sp; g.position.y += (ty - g.position.y) * Math.min(1, dt * 3);
        g.rotation.y = Math.atan2(dx, dz);
        if (f.cd <= 0 && tgt) f.mode = 'dive';
      }
    }
  };
  // A survived night rewards the Hunter with a falcon (spawnFalcon toasts on its own).
  player.onNightSurvived = function () {
    if (player.isHunter) player.spawnFalcon();
  };

  // --- Engineer: fortify the base with barbed wire, spikes & sentry turrets ---
  function makeBarbedSeg() {
    const g = new THREE.Group();
    const post = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1, flatShading: true });
    const wire = new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.6, metalness: 0.4, flatShading: true });
    for (const t of [-0.9, 0, 0.9]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.75, 6), post); p.position.set(t, 0.37, 0); p.castShadow = true; g.add(p); }
    for (const hy of [0.3, 0.58]) { const w = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.03, 0.03), wire); w.position.set(0, hy, 0); g.add(w); }
    for (let i = -3; i <= 3; i++) { const b = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.13, 4), wire); b.position.set(i * 0.3, 0.44, 0); b.rotation.z = Math.PI / 4; g.add(b); }
    return g;
  }
  function makeSpikeCluster() {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: 0x7a5a34, roughness: 1, flatShading: true });
    for (let i = 0; i < 5; i++) { const s = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.9, 5), mat); s.position.set((Math.random() - 0.5) * 0.7, 0.45, (Math.random() - 0.5) * 0.7); s.rotation.set((Math.random() - 0.5) * 0.4, 0, (Math.random() - 0.5) * 0.4); s.castShadow = true; g.add(s); }
    return g;
  }
  function makeSentry() {
    const g = new THREE.Group();
    const wood = new THREE.MeshStandardMaterial({ color: 0x5a4326, roughness: 1, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x33363b, roughness: 0.6, metalness: 0.4, flatShading: true });
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 1.5, 8), wood); post.position.y = 0.75; post.castShadow = true; g.add(post);
    const head = new THREE.Group(); head.position.y = 1.6;
    head.add(new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.32, 0.5), dark));
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.7, 8), dark); barrel.rotation.x = Math.PI / 2; barrel.position.z = 0.42; head.add(barrel);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 8), new THREE.MeshStandardMaterial({ color: 0xff4a3a, emissive: 0xff2a1a, emissiveIntensity: 1.4 })); eye.position.set(0, 0.05, 0.28); head.add(eye);
    g.add(head); g.userData.head = head;
    return g;
  }
  player.fortifyBase = function () {
    const S = player.scene, W2 = W.world; if (!S || !W2) return;
    if (!W2.hazards) W2.hazards = [];
    const lvl = player.classLevel || 1;                              // Lv2/Lv3 Engineer = deadlier defenses
    const N = 44;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      let x = Math.cos(a) * 11, z = Math.sin(a) * 11;                 // barbed-wire ring (walk-through: hazard only, no collider)
      const bw = makeBarbedSeg(); bw.position.set(x, W2.heightAt(x, z), z); bw.rotation.y = a + Math.PI / 2; S.add(bw);
      W2.hazards.push({ x, z, r: 1.3, dps: 16 * lvl });
      x = Math.cos(a) * 12.3; z = Math.sin(a) * 12.3;                 // spike ring outside it
      const sp = makeSpikeCluster(); sp.position.set(x, W2.heightAt(x, z), z); S.add(sp);
      W2.hazards.push({ x, z, r: 1.1, dps: 24 * lvl });
    }
    player._sentries = [];
    const NS = 4 + lvl * 2;                                          // Lv1=6, Lv2=8, Lv3=10 sentries
    for (let i = 0; i < NS; i++) {
      const a = (i / NS) * Math.PI * 2 + 0.3, x = Math.cos(a) * 8.5, z = Math.sin(a) * 8.5, gy = W2.heightAt(x, z);
      const g = makeSentry(); g.position.set(x, gy, z); S.add(g);                // no collider -> walk-through
      player._sentries.push({ g, head: g.userData.head, x, z, y: gy + 1.6, cd: U.rand(0, 0.3) });
    }
    if (W.hud && W.hud.banner) W.hud.banner('🛠️ ENGINEER', 'Base fortified — barbed wire, spikes & ' + NS + ' sentries deployed!', '#ffd24a');
  };
  function stepSentries(dt) {
    const ss = player._sentries; if (!ss || !ss.length) return;
    const foes = (W.enemies && W.enemies.list) || [];
    const host = !(W.net && W.net.role === 'client');
    for (const t of ss) {
      t.cd -= dt;
      let best = null, bd = 28;
      for (const e of foes) { if (!e.alive) continue; const d = Math.hypot(e.group.position.x - t.x, e.group.position.z - t.z); if (d < bd) { bd = d; best = e; } }
      if (best) {
        t.head.rotation.y = Math.atan2(best.group.position.x - t.x, best.group.position.z - t.z);
        if (t.cd <= 0) {
          t.cd = 0.32;                                                // rapid fire
          const sdmg = 20 * (player.classLevel || 1);                 // sentries hit harder at higher Engineer levels
          if (host && W.enemies.damage) { const killed = W.enemies.damage(best.group, sdmg, { x: t.x, z: t.z }); if (player.popDamage) player.popDamage(best.group.position, sdmg); if (killed && player.creditKill) player.creditKill(best.kind); }
        }
      }
    }
  }

  // Vampire sunburn shade test: cast a ray straight up from the eyes — if a tree
  // canopy (or any structure) is overhead, the vampire is out of direct sun and safe.
  const _sunRay = new THREE.Raycaster(); const _sunEye = new THREE.Vector3(); const _sunUp = new THREE.Vector3(0, 1, 0);
  function vampInShade() {
    if (!W.world || !W.world.trees) return false;
    player.camera.getWorldPosition(_sunEye);
    _sunRay.set(_sunEye, _sunUp); _sunRay.far = 60;
    const cover = W.world.trees.filter((t) => t.userData.alive);
    return _sunRay.intersectObjects(cover, true).length > 0;
  }

  player.update = function (dt) {
    player._t += dt;
    if (player.pistolHeld && !player.ghost && !player.downed && !player.building && !player.reloading) player.attack();
    // Vampire: 5,000 hp / 2× speed by day (burns 100 hp/sec in DIRECT sun — nerf); 15,000 hp / 10× speed at night
    if (player.isVampire && player.alive) {
      const night = W.world.isNight && W.world.isNight();
      player.maxHealth = night ? (player._vampNightHp || 15000) : (player._vampDayHp || 5000);
      if (player.health > player.maxHealth) player.health = player.maxHealth;
      player.speedMult = night ? 10 : 2;                                    // day 2×, night 10×
      if (!night && player.active) { player._sunT = (player._sunT || 0) + dt; if (player._sunT >= 1) { player._sunT = 0; if (!vampInShade()) player.takeDamage(100); } }
    }
    // Werewolf CLASS: 0.5× & fragile by day; at night 10×/11×/15× (by level) all stats + huge HP
    // Medic Lv2+: when a teammate goes DOWN, blaze at 30× speed for 30s to reach them
    if (player.medicLevel >= 2 && player.alive && !player.ghost) {
      const down = W.net.fallenNearby(player.pos);
      if (down && !player._medicWasDown) { player._medicRushT = 30; if (W.hud && W.hud.banner) W.hud.banner('⛑️ MEDIC RUSH', '30× speed for 30s — reach the fallen!', '#8fd36a'); }
      player._medicWasDown = down;
      player._medicRushT = Math.max(0, player._medicRushT - dt);
    }
    if (player.isWerewolf && player.alive) {
      const night = W.world.isNight && W.world.isNight();
      const lvl = player.classLevel || 1;
      const nightMult = lvl >= 3 ? 15 : (lvl === 2 ? 11 : 10);   // Lv1 10× · Lv2 11× · Lv3 15×
      player.speedMult = night ? nightMult : 0.5;
      player.attackDmg = (player._wwBaseDmg || 150) * (night ? nightMult : 0.5);
      const wantHp = night ? 3000 * nightMult : 100;             // night: Lv1 30k · Lv2 33k · Lv3 45k; day: fragile
      if (player.maxHealth !== wantHp) {
        const wasNight = player._wwNight;
        player.maxHealth = wantHp;
        if (night && !wasNight) { player.health = wantHp; if (W.sfx && W.sfx.howl) W.sfx.howl(); if (W.hud && W.hud.banner) W.hud.banner('🐺 WEREWOLF UNLEASHED', nightMult + '× all stats · ' + wantHp.toLocaleString() + ' HP — hunt!', '#c9d6ff'); }
        else if (!night && wasNight && W.hud && W.hud.banner) { W.hud.banner('☀️ HUMAN AGAIN', 'Dawn saps your power — stay hidden until night', '#ffce9a'); }
        player._wwNight = night;
      }
      if (player.health > player.maxHealth) player.health = player.maxHealth;
    }
    // Valkyrie: swoop near a downed teammate to revive them — 3 charges (co-op only)
    if ((player.teammateRevives || 0) > 0 && W.net && W.net.role && W.net.anyDownedNear) {
      player._reviveCD = (player._reviveCD || 0) - dt;
      if (player._reviveCD <= 0 && W.net.anyDownedNear(player.pos, 4)) {
        W.net.sendRevive(); player.teammateRevives -= 1; player._reviveCD = 2;
        if (W.hud && W.hud.banner) W.hud.banner("🪽 VALKYRIE'S GRACE", 'Revived a teammate! ' + player.teammateRevives + ' revive' + (player.teammateRevives === 1 ? '' : 's') + ' left', '#8fe6ff');
        if (W.sfx && W.sfx.revive) W.sfx.revive();
      }
    }
    if (player.hades) player.stepHades(dt);   // Hades ability timers + Cerberus
    if (player.lubu) player.stepLubu(dt);     // Lü Bu: Sweep / Unrivaled Strength + Red Hare
    if (player.lubuArmySize > 0 && !player.lubuArmy && player.active) player.summonLubuArmy();   // rally the Red Army once
    if (player.lubuArmy) player.stepLubuArmy(dt);
    // Team Play talent: +25% damage per teammate on your co-op squad
    if (player.teamPlay) {
      const team = 1 + ((W.net && W.net.remote) ? Object.keys(W.net.remote).length : 0);
      player.teamMult = 1 + (team - 1) * 0.25;
    }
    // Werewolf talent: +5,000 max health at night (not for vampires, who have their own night HP)
    if (player.nightHpBonus && player.alive && !player.isVampire) {
      const night = W.world.isNight && W.world.isNight();
      if (night && !player._nightBonusOn) {
        player._nightBonusOn = true; player.maxHealth += player.nightHpBonus; player.health += player.nightHpBonus;
        if (W.sfx && W.sfx.howl) W.sfx.howl(); if (W.hud && W.hud.banner) W.hud.banner('🐺 WEREWOLF', '+5,000 health — the night is yours!', '#8fd36a');
      } else if (!night && player._nightBonusOn) {
        player._nightBonusOn = false; player.maxHealth -= player.nightHpBonus; if (player.health > player.maxHealth) player.health = player.maxHealth;
      }
    }
    if (player.isEngineer && !player._fortified) { player._fortified = true; player.fortifyBase(); }   // build defenses once
    if (player._sentries) stepSentries(dt);
    if (player.knightSummons > 0 && !player.knights) player.summonKnights();   // rally the King's guard once
    if (player.knights) player.stepKnights(dt);
    if (player.cupids) player.stepCupids(dt);                                  // Kawaii's cupid swarm
    if (player.spartanCap > 0 && !player.spartans) player.summonSpartans();     // Ares: rally the phalanx once
    if (player.spartans) player.stepSpartans(dt);                              // Ares' Spartan phalanx
    if (player.reloading) player.stepReload(dt);
    player._stepMedMist(dt);
    if (player.cats) player.stepCats(dt);                                      // Cat Master's cat swarm
    if (player.isHunter && !player._hunterStarted) { player._hunterStarted = true; player.spawnAlphaWolf(); }   // Hunter's starting alpha wolf
    if (player.wolves) player.stepWolves(dt);                                  // Hunter's alpha-wolf pack
    if (player.falcons) player.stepFalcons(dt);                               // Hunter's falcons
    if (player.arrows && player.arrows.length) updateArrows(dt);   // arrows fly even while sitting/sleeping
    updateStars(dt);                                               // ninja stars in flight (+ throw cooldown)
    if (player._dmgNums && player._dmgNums.length) updateDamageNums(dt);
    if (player._treeBars && player._treeBars.length) updateTreeBars();
    // context [F] prompt: open your starter box, or cook raw meat at a campfire
    const box = player.starterBox;
    if (box && !box.opened && box.group.userData.tag) box.group.userData.tag.position.y = 1.45 + Math.sin(player._t * 3) * 0.06;
    let fHtml = null;
    const kb = (t) => 'Press <b style="background:#3a2f10;border:1px solid #ffd873;border-radius:5px;padding:0 7px;">F</b> ' + t;
    if (player.active && box && !box.opened && Math.hypot(player.pos.x - box.x, player.pos.z - box.z) < 3.2) {
      fHtml = kb('to open your 📦 box');
    } else if (player.active && player.wolfMeat > 0 && nearCampfire()) {
      fHtml = kb('to cook 🥩 x' + player.wolfMeat + ' at the fire');
    }
    if (fHtml) { boxPrompt().style.display = 'block'; boxPromptEl.innerHTML = fHtml; }
    else if (boxPromptEl && boxPromptEl.style.display !== 'none') { boxPromptEl.style.display = 'none'; }
    if (!player.alive) return;
    if (player.ghost) { updateGhost(dt); return; }
    if (player.downed) {
      player.bleedT += dt;
      player.camera.position.copy(player.pos); player.camera.position.y -= 0.95;
      player.camera.rotation.set(-0.55, player.yaw, 0, 'YXZ');
      if (player.bleedT > 60) { player.downed = false; player.alive = false; W.onDeath && W.onDeath(); }
      return;
    }
    if (player.sleeping) {
      // a hostile creeping within 5m jolts you awake
      if (W.enemies.anyHostileNear && W.enemies.anyHostileNear(player.pos, 5)) {
        player.wake(true); W.hud.toast('A hostile crept up — sleep interrupted!');
      } else {
        player.sleepT += dt;
        player.camera.position.copy(player.pos);
        player.camera.rotation.y = player.yaw; player.camera.rotation.x = player.pitch;
        W.hud.setSleepCount(Math.max(0, Math.ceil(5 - player.sleepT)), player.sleepT >= 5);
        return;
      }
    }
    // sitting: hold still on the chair, look around freely; any movement stands you up
    if (player.sitting) {
      const sk = player.keys;
      if (sk.KeyW || sk.KeyS || sk.KeyA || sk.KeyD || sk.Space) {
        player.standUp();
      } else {
        const L = 2.0;
        if (sk.ArrowLeft) player.yaw += L * dt;
        if (sk.ArrowRight) player.yaw -= L * dt;
        if (sk.ArrowUp) player.pitch = U.clamp(player.pitch + L * dt, -1.55, 1.55);
        if (sk.ArrowDown) player.pitch = U.clamp(player.pitch - L * dt, -1.55, 1.55);
        const s = player._seat;
        player.camera.position.set(s.x, s.y + SIT_EYE, s.z);
        player.camera.rotation.y = player.yaw; player.camera.rotation.x = player.pitch;
        animateAxe(dt, false);
        return;
      }
    }
    const k = player.keys;

    // --- look with arrow keys (works alongside trackpad/mouse) ---
    const LOOK = 2.0; // radians/sec
    if (k.ArrowLeft) player.yaw += LOOK * dt;
    if (k.ArrowRight) player.yaw -= LOOK * dt;
    if (k.ArrowUp) player.pitch = U.clamp(player.pitch + LOOK * dt, -1.55, 1.55);
    if (k.ArrowDown) player.pitch = U.clamp(player.pitch - LOOK * dt, -1.55, 1.55);

    // --- movement direction relative to yaw ---
    let fwd = (k.KeyW ? 1 : 0) - (k.KeyS ? 1 : 0);
    let str = (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0);
    const len = Math.hypot(fwd, str) || 1;
    fwd /= len; str /= len;

    const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
    // forward = (-sin, -cos); right = (cos, -sin)
    let wishX = (-sin) * fwd + (cos) * str;
    let wishZ = (-cos) * fwd + (-sin) * str;

    const moving = fwd !== 0 || str !== 0;
    const wantSprint = k.ShiftLeft && moving && fwd > 0 && player.stamina > 1;
    const speed = SPEED * (wantSprint ? SPRINT : 1) * (player._medicRushT > 0 ? 30 : player.speedMult || 1) * (player._mount ? 2.2 : 1);   // horseback = fast

    // Build Mode = spectator: fly + no-clip (move through walls, Space up / Shift down)
    const spectator = !!(W.builder && W.builder.isOn && W.builder.isOn());

    player.pos.x += wishX * speed * dt;
    player.pos.z += wishZ * speed * dt;
    if (!spectator) W.world.resolveCollision(player.pos, C.PLAYER_RADIUS, player.pos.y - C.EYE_HEIGHT);  // feet height: jump over low walls

    // keep inside the world
    const fromC = Math.hypot(player.pos.x, player.pos.z);
    if (fromC > C.WORLD_RADIUS + 6) {
      player.pos.x *= (C.WORLD_RADIUS + 6) / fromC;
      player.pos.z *= (C.WORLD_RADIUS + 6) / fromC;
    }

    // --- vertical (gravity, jump, terrain + building floors/stairs) ---
    if (spectator) {
      player.vy = 0; player.grounded = false;
      const fly = 10;
      if (k.Space) player.pos.y += fly * dt;                              // ascend
      if (k.ShiftLeft || k.ShiftRight) player.pos.y -= fly * dt;          // descend
    } else if (player._flying) {
      // Valkyrie flight: hover, Space up / Shift down — capped low so you can't soar away
      const groundEye = W.world.heightAt(player.pos.x, player.pos.z) + C.EYE_HEIGHT;
      const maxEye = groundEye + 9;
      player.vy = 0; player.grounded = false;
      const fly = 7;
      if (k.Space) player.pos.y += fly * dt;
      if (k.ShiftLeft || k.ShiftRight) player.pos.y -= fly * dt;
      if (player.pos.y > maxEye) player.pos.y = maxEye;
      if (player.pos.y <= groundEye) { player.pos.y = groundEye; player._flying = false; if (W.hud && W.hud.toast) W.hud.toast('🪽 Landed'); }
    } else {
      const feetY = player.pos.y - C.EYE_HEIGHT;
      let standY = W.world.heightAt(player.pos.x, player.pos.z);
      if (W.world.standHeight) {
        const s = W.world.standHeight(player.pos.x, player.pos.z, feetY);
        if (s > standY) standY = s;
      }
      const groundEye = standY + C.EYE_HEIGHT;
      if (player.grounded && k.Space) { player.vy = JUMP; player.grounded = false; }
      player.vy -= GRAV * dt;
      player.pos.y += player.vy * dt;
      if (player.pos.y <= groundEye) {
        if (!player.grounded && player.vy < -7 && W.sfx && W.sfx.land) W.sfx.land();   // thud on a real landing
        player.pos.y = groundEye; player.vy = 0; player.grounded = true;
      } else if (player.grounded) {
        // follow gentle slopes / steps up; fall when stepping off a ledge
        if (player.pos.y - groundEye <= 0.6) { player.pos.y = groundEye; player.vy = 0; }
        else player.grounded = false;
      }
    }

    // --- stats ---
    const atBase = W.world.nearCamp(player.pos);   // the camp is a safe haven
    const fireLit = !W.fire || W.fire.lit();        // ...but only while the camp fire is fed

    // stamina: infinite at base, otherwise drains while sprinting / recovers at rest
    if (atBase) player.stamina = 100;
    else if (wantSprint) player.stamina = U.clamp(player.stamina - 12 * dt, 0, 100);
    else player.stamina = U.clamp(player.stamina + 15 * dt, 0, 100);

    // hunger & thirst: recover fast at base (10x), otherwise tick down
    if (atBase) {
      player.hunger = U.clamp(player.hunger + 25 * dt, 0, 100);
      // thirst only recovers at camp while the fire is lit; if it's out, it drains as usual
      player.thirst = U.clamp(player.thirst + (fireLit ? 25 : -1.15) * dt, 0, 100);
    } else {
      player.hunger = U.clamp(player.hunger - 0.45 * dt, 0, 100);                   // lasts longer
      player.thirst = U.clamp(player.thirst - 1.15 * dt, 0, 100);
    }
    if (player.playerClass === 'ninja') player.thirst = 100;                        // Ninja never thirsts (F throws stars, not drink)
    if (player.hunger <= 0) player.takeDamage(2.2 * dt, true);
    if (player.thirst <= 0) player.takeDamage(2.0 * dt, true);
    if (player.hunger > 40 && player.thirst > 25 && player._t - player.lastHurt > 4) {
      player.health = U.clamp(player.health + 1.6 * dt, 0, player.maxHealth || 100);   // class cap (Scout regens to 60)
    }
    // resting at the base heals you very fast — but only while the camp fire is lit
    if (atBase && fireLit && player._t - player.lastHurt > 1.5) {
      player.health = U.clamp(player.health + 70 * dt, 0, player.maxHealth || 100);
    }

    // --- apply to camera ---
    player.camera.position.copy(player.pos);
    player.camera.rotation.y = player.yaw;
    player.camera.rotation.x = player.pitch;

    // head bob
    const bob = moving && player.grounded ? Math.sin(player._t * (wantSprint ? 14 : 9)) * 0.04 : 0;
    player.camera.position.y += bob;

    // footstep sounds, paced to the walk/run cadence
    if (moving && player.grounded && !player._mount) {
      player._stepT = (player._stepT || 0) + dt;
      if (player._stepT >= (wantSprint ? 0.30 : 0.42)) {
        player._stepT = 0; player._stepR = !player._stepR;
        if (W.sfx) W.sfx.step(player._stepR);
      }
    } else { player._stepT = 0.4; }

    // riding a horse: sit up high, place the horse under you, gallop its legs
    if (player._mount) {
      player.camera.position.y += 1.05;
      const h = player._mount.group;
      h.position.set(player.pos.x, player.pos.y - C.EYE_HEIGHT, player.pos.z);   // ride at your feet height → the horse hops when you jump (Space)
      h.rotation.y = player.yaw + Math.PI;
      const gait = moving ? Math.sin(player._t * 13) * 0.55 : Math.sin(player._t * 2) * 0.05;
      const lg = h.userData.legs;
      lg[0].rotation.x = gait; lg[3].rotation.x = gait;
      lg[1].rotation.x = -gait; lg[2].rotation.x = -gait;
    }

    // fishing: cancels if you move; otherwise reel in after the wait
    if (player._fishUntil) {
      if (moving) { player._fishUntil = 0; W.hud.toast('Line reeled in'); }
      else if (player._t >= player._fishUntil) {
        player._fishUntil = 0;
        if (U.chance(0.82)) {
          player.hunger = U.clamp(player.hunger + 26, 0, 100);
          player.fishCaught = (player.fishCaught || 0) + 1;
          W.hud.toast('Caught a fish! 🐟 +26 food'); if (W.sfx && W.sfx.fish) W.sfx.fish();
        } else W.hud.toast('It got away…');
      }
    }

    animateAxe(dt, moving);
    animateBottle(dt);
    updateBottleWater();

    // keep the build hologram floating where you're aiming
    if (player.building) {
      const a = buildAheadPos(player.building.dist);
      player.building.ghost.position.set(a.x, W.world.heightAt(a.x, a.z), a.z);
      player.building.ghost.rotation.y = player.yaw;
    }

    // contextual hint when you wander up to a chair
    const nearSeat = W.world.nearestSeat ? W.world.nearestSeat(player.pos, 1.8) : null;
    if (nearSeat && !player._seatHint) { player._seatHint = true; W.hud.toast('Press R to sit 🪑'); }
    else if (!nearSeat && player._seatHint) { player._seatHint = false; }
  };

  function animateBottle(dt) {
    const g = player.bottle3d;
    if (!g || player._drink === undefined) return;
    player._drink += dt;
    const k = player._drink / 0.6;
    if (k >= 1) {
      player._drink = undefined;
      g.rotation.copy(player.bottleRest);
      g.position.copy(BOTTLE_HOME);
    } else {
      const s = Math.sin(Math.min(k, 1) * Math.PI);
      g.rotation.x = player.bottleRest.x - s * 1.2;     // tip to mouth
      g.position.x = BOTTLE_HOME.x + s * 0.2;
      g.position.y = BOTTLE_HOME.y + s * 0.14;
    }
  }

  // Minecraft-style bow: draw the string + arrow back, loose at full draw, then re-nock.
  const DRAW_TIME = 0.7;   // seconds to reach a full draw
  function animateBow(dt, moving, w, rest, home) {
    const nock = player.bowNock, nh = player._nockHome;
    // release recoil: the bow snaps forward, then re-nocks a fresh arrow
    if (player._bowSnap !== undefined) {
      player._bowSnap += dt / 0.16;
      if (player._bowSnap >= 1) {
        player._bowSnap = undefined;
        w.rotation.copy(rest); w.position.copy(home);
        if (nock) { nock.position.copy(nh); nock.visible = true; }
        return;
      }
      const s = 1 - player._bowSnap;
      w.rotation.copy(rest); w.rotation.x = rest.x + s * 0.07;
      w.position.copy(home); w.position.z = home.z + s * 0.05;
      return;
    }
    if (player._bowDrawing) {                          // pulling the string back (held)
      player._bowCharge = Math.min(1, (player._bowCharge || 0) + dt / DRAW_TIME);
      const draw = U.smooth(player._bowCharge);
      w.position.copy(home);
      w.position.z = home.z + draw * 0.10;
      w.position.x = home.x - draw * 0.03 + (player._bowCharge >= 1 ? Math.sin(player._t * 34) * 0.004 : 0); // full-draw tension jitter
      w.rotation.copy(rest); w.rotation.x = rest.x - draw * 0.10;
      if (nock && nock.visible) nock.position.z = nh.z + draw * 0.24;  // arrow + string draw toward your eye
    } else {
      const sway = moving ? Math.sin(player._t * 9) * 0.04 : Math.sin(player._t * 2) * 0.012;
      w.rotation.copy(rest); w.rotation.z = rest.z + sway;
      w.position.copy(home);
    }
  }

  function animateAxe(dt, moving) {
    let w = player.weapon;
    if (!w) return;
    if (w === player.spear) { W.dragon.animateSpear(dt, moving); return; }
    if (w === player.axe && player.berserkerLevel) {
      const idle = player.leftAxeSwing ? player.axe : player.leftAxe;
      idle.rotation.copy(player.weaponRest);
      idle.position.copy(player.weaponHome);
      if (player.leftAxeSwing) w = player.leftAxe;
    }
    if (w === player.deagle && player.gunslingerLevel) {
      for (const pistol of [w, player.leftPistol]) {
        const { rest, home, shotAt } = pistol.userData;
        const kick = Math.max(0, 1 - (player._t - (shotAt ?? -1)) / 0.12);
        pistol.rotation.copy(rest).x += kick * 0.27;
        pistol.position.copy(home).z += kick * 0.09;
      }
      return;
    }
    const rest = player.weaponRest, home = player.weaponHome;
    if (player.currentWeapon === 'bow') { animateBow(dt, moving, w, rest, home); return; }
    if (player.swing !== undefined) {
      player.swing += dt;
      const k = Math.min(player.swing / ATTACK_CD, 1);
      if (k >= 1) { player.swing = undefined; w.rotation.copy(rest); w.position.copy(home); return; }
      const gun = player.currentWeapon === 'shotgun' || player.currentWeapon === 'rifle' || player.currentWeapon === 'deagle';
      if (gun) {
        // guns just kick back — no swing
        const r = Math.sin(Math.min(k, 1) * Math.PI);
        w.rotation.copy(rest); w.rotation.x = rest.x + r * 0.3;
        w.position.copy(home); w.position.z = home.z + r * 0.1;
      } else {
        // a real melee SWING: wind up to the upper-right, then sweep in a diagonal arc down to the lower-left
        const wind = k < 0.2 ? (k / 0.2) : 1;                 // quick raise/cock
        const sl = k < 0.2 ? 0 : (k - 0.2) / 0.8;             // then the sweep, 0..1
        const ease = sl * sl * (3 - 2 * sl);                  // smoothstep the arc
        const dip = Math.sin(ease * Math.PI);                 // forward lunge peaks mid-swing
        w.rotation.y = rest.y + wind * 0.75 - ease * 1.85;    // sweep the head from right → left
        w.rotation.z = rest.z + wind * 0.5 - ease * 1.35;     // roll the blade over through the arc
        w.rotation.x = rest.x - wind * 0.35 + dip * 0.55;     // raise, then bite downward
        w.position.x = home.x + wind * 0.11 - ease * 0.28;    // travel across the screen R → L
        w.position.z = home.z - dip * 0.13;                   // lunge forward at the contact point
        w.position.y = home.y + wind * 0.04 - dip * 0.05;
      }
    } else {
      const sway = moving ? Math.sin(player._t * 9) * 0.05 : Math.sin(player._t * 2) * 0.015;
      w.rotation.x = rest.x;
      w.rotation.z = rest.z + sway;
      w.position.copy(home);
    }
  }

  player.reset = function () {
    Object.assign(player, {
      alive: true, downed: false, bleedT: 0, bandaids: 0, ghost: false, ghostT: 0,
      sleeping: false, sleepT: 0, hugStuffie: null, building: null, invOpen: false,
      sitting: false, _seat: null, _seatHint: false,
      lastGun: null, hasShotgun: false, shells: 0, gunMag: {}, reloading: false, reloadT: 0, reloadW: null, hasRifle: false, rounds: 0, hasBow: false, arrowCount: 0, saplings: 0,
      hasDeagle: false, deagleRounds: 0, hasFists: true, hasAxe: false, wolfMeat: 0, cookedMeat: 0, chips: 0,
      health: 100, stamina: 100, hunger: 100, thirst: 100,
      bottle: 5, bottleMax: 5, berries: 0, wood: START_WOOD, kills: 0, banditKills: 0, treelingCoins: 0, vy: 0,
      attackDmg: 2, attackRange: 4.0, armor: 1.0, axeLevel: 0, hasArmor: false, hasSword: false, hasKatana: false, hasMace: false, hasShield: false, currentWeapon: 'fists',
    });
  };

  W.player = player;
})();
