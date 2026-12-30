/* Bootstrap: renderer, scene, camera, menu (solo/host/join), loop, day tracking. */
(function () {
  const W = window.WOTF;
  const C = W.CONFIG;

  let renderer, scene, camera, clock, composer, bloomPass, frameN = 0;
  let started = false, paused = false, built = false;
  let timeOfDay = 0.18 * C.DAY_LENGTH; // start mid-morning
  let day = 1, wasNight = false;

  function init() {
    const app = document.getElementById('app');
    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.35));   // perf: fewer pixels to shade (~40% less fill vs 1.75)
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;   // perf: we refresh shadows every other frame (see loop)
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;       // cinematic colour response
    renderer.toneMappingExposure = 0.82;   // a touch brighter & richer (ACES keeps highlights in check)
    app.appendChild(renderer.domElement);
    renderer.domElement.tabIndex = 0;
    renderer.domElement.style.outline = 'none';
    renderer.domElement.addEventListener('mousedown', () => {
      renderer.domElement.focus();
      if (started && !paused && W.player.alive && document.pointerLockElement == null) {
        renderer.domElement.requestPointerLock();
      }
    });

    scene = new THREE.Scene();
    scene.background = new THREE.Color('#0a1230');
    camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 760);   // tight far plane: cull fully-fogged distant geometry
    scene.add(camera);
    W._scene = scene; W._cam = camera;   // exposed for the start lobby (lobby.js)

    // post-processing: a soft bloom on bright areas
    composer = new THREE.EffectComposer(renderer);
    composer.addPass(new THREE.RenderPass(scene, camera));
    const bloom = new THREE.UnrealBloomPass(
      new THREE.Vector2(window.innerWidth * 0.5, window.innerHeight * 0.5), 0.22, 0.5, 0.9,   // perf: half-res bloom (~4x cheaper, glow looks the same)
    );
    bloomPass = bloom;
    composer.addPass(bloom);
    // The composer bypasses the renderer's MSAA, so multisample its targets to smooth edges.
    if (composer.renderTarget1 && 'samples' in composer.renderTarget1) {
      composer.renderTarget1.samples = 2;   // perf: 2x MSAA (was 4x) — still smooths edges
      composer.renderTarget2.samples = 2;
    }

    W.hud.init();
    W.hud.onResume(setResume);
    W.onDeath = onDeath;
    wireMenu();

    // Pointer-capture drives play/pause: captured = playing, released (Esc) = paused.
    // A double-click can briefly drop the lock; wait a moment before pausing so a fast
    // re-lock (the 2nd click) doesn't flash the pause menu — only a real Esc-out pauses.
    let _plTimer = null;
    document.addEventListener('pointerlockchange', () => {
      if (!started || !W.player.alive) return;
      if (document.pointerLockElement === renderer.domElement) {
        if (_plTimer) { clearTimeout(_plTimer); _plTimer = null; }
        setPause(false);
      } else {
        if (_plTimer) clearTimeout(_plTimer);
        _plTimer = setTimeout(() => { _plTimer = null; if (document.pointerLockElement !== renderer.domElement) setPause(true); }, 300);
      }
    });
    window.addEventListener('resize', onResize);
    clock = new THREE.Clock();
    requestAnimationFrame(loop);
  }

  // --- Menu / mode selection -------------------------------------------------

  function setStatus(html) { document.getElementById('netStatus').innerHTML = html; }

  function wireMenu() {
    const soloBtn = document.getElementById('soloBtn');
    const hostBtn = document.getElementById('hostBtn');
    const joinBtn = document.getElementById('joinBtn');
    const codeInput = document.getElementById('codeInput');
    const nameInput = document.getElementById('nameInput');
    const myName = () => (nameInput.value.trim() || 'Player').slice(0, 12);
    // you MUST pick a name before playing — returns the name, or null (and nags) if blank
    const needName = () => {
      const nm = nameInput.value.trim();
      if (!nm) {
        setStatus('✍️ Pick a name first!');
        nameInput.style.borderColor = '#ff5b6b'; nameInput.focus();
        try { nameInput.animate([{ transform: 'translateX(-4px)' }, { transform: 'translateX(4px)' }, { transform: 'translateX(0)' }], { duration: 180 }); } catch (e) {}
        return null;
      }
      return nm.slice(0, 12);
    };
    nameInput.addEventListener('input', () => { nameInput.style.borderColor = ''; });

    // --- your username is SAVED: pick it once and it sticks forever (until you change it) ---
    const NAME_KEY = 'wotf_username';
    const saveName = () => { const nm = nameInput.value.trim().slice(0, 12); try { if (nm) localStorage.setItem(NAME_KEY, nm); } catch (e) {} };
    try {
      const saved = (localStorage.getItem(NAME_KEY) || '').trim().slice(0, 12);
      if (saved && !nameInput.value.trim()) {
        nameInput.value = saved;
        if (W.classes && W.classes.setName) W.classes.setName(saved);   // secret classes follow your saved name too
      }
    } catch (e) {}
    nameInput.addEventListener('input', saveName);    // edit the box -> new name saved
    nameInput.addEventListener('change', saveName);

    // --- skin (boy/girl) + axe-colour picks ---
    W.player.skin = W.player.skin || 'boy';
    if (W.player.axeColor == null) W.player.axeColor = 0x8a8f96;
    document.querySelectorAll('#skinPick [data-skin]').forEach((b) => {
      b.onclick = () => { W.player.skin = b.dataset.skin; document.querySelectorAll('#skinPick [data-skin]').forEach((x) => x.classList.toggle('sel', x === b)); };
    });
    const axePick = document.getElementById('axePick');
    if (axePick && !axePick.childElementCount) {
      const COLORS = [['#8a8f96', 0x8a8f96], ['#202428', 0x202428], ['#d23a3a', 0xd23a3a], ['#e5352b', 0xe5352b], ['#f266b0', 0xf266b0], ['#9b4dca', 0x9b4dca], ['#25cdd6', 0x25cdd6], ['#3a6fd0', 0x3a6fd0], ['#7fc8ff', 0x7fc8ff], ['#1f3a8a', 0x1f3a8a], ['#4e9c3a', 0x4e9c3a], ['#f2f2f2', 0xf2f2f2], ['#6b4a2b', 0x6b4a2b], ['#ffd23a', 0xffd23a], ['#ff8c1a', 0xff8c1a], ['#a4e130', 0xa4e130], ['#7ef2c6', 0x7ef2c6], ['#1fb6a6', 0x1fb6a6], ['#ff7a5c', 0xff7a5c], ['#a01024', 0xa01024], ['#c9a0ff', 0xc9a0ff], ['#8fd6ff', 0x8fd6ff], ['#ff9ec4', 0xff9ec4], ['#1f9e5a', 0x1f9e5a], ['#a86b2e', 0xa86b2e], ['#ff2e9a', 0xff2e9a], ['#39ff6a', 0x39ff6a], ['#00e0d0', 0x00e0d0], ['#7a2f6b', 0x7a2f6b], ['#9aa7b4', 0x9aa7b4], ['#fff4d6', 0xfff4d6], ['#14161a', 0x14161a]];
      COLORS.forEach(([css, hex], i) => {
        const sw = document.createElement('button');
        sw.className = 'swatch' + (i === 0 ? ' sel' : '');
        sw.style.background = css;
        sw.onclick = () => { W.player.axeColor = hex; axePick.querySelectorAll('.swatch').forEach((s) => s.classList.toggle('sel', s === sw)); };
        axePick.appendChild(sw);
      });
    }

    // --- bow + arrow colour picks ---
    if (W.player.bowColor == null) W.player.bowColor = 0x7a4a24;
    if (W.player.arrowColor == null) W.player.arrowColor = 0xe6c54a;
    const mkPick = (id, palette, defHex, set) => {
      const el = document.getElementById(id);
      if (!el || el.childElementCount) return;
      palette.forEach(([css, hex]) => {
        const sw = document.createElement('button');
        sw.className = 'swatch' + (hex === defHex ? ' sel' : '');
        sw.style.background = css;
        sw.onclick = () => { set(hex); el.querySelectorAll('.swatch').forEach((s) => s.classList.toggle('sel', s === sw)); };
        el.appendChild(sw);
      });
    };
    const WOODS = [['#7a4a24', 0x7a4a24], ['#5a3a22', 0x5a3a22], ['#b5853f', 0xb5853f], ['#e5352b', 0xe5352b], ['#3a6fd0', 0x3a6fd0], ['#4e9c3a', 0x4e9c3a], ['#9b4dca', 0x9b4dca], ['#f266b0', 0xf266b0], ['#202428', 0x202428], ['#f2f2f2', 0xf2f2f2], ['#8a8f96', 0x8a8f96], ['#ffd23a', 0xffd23a], ['#ff8c1a', 0xff8c1a], ['#a4e130', 0xa4e130], ['#7ef2c6', 0x7ef2c6], ['#1fb6a6', 0x1fb6a6], ['#ff7a5c', 0xff7a5c], ['#a01024', 0xa01024], ['#c9a0ff', 0xc9a0ff], ['#8fd6ff', 0x8fd6ff], ['#ff9ec4', 0xff9ec4], ['#1f9e5a', 0x1f9e5a], ['#a86b2e', 0xa86b2e], ['#ff2e9a', 0xff2e9a], ['#39ff6a', 0x39ff6a], ['#00e0d0', 0x00e0d0], ['#7a2f6b', 0x7a2f6b], ['#9aa7b4', 0x9aa7b4], ['#fff4d6', 0xfff4d6], ['#14161a', 0x14161a]];
    const SHAFTS = [['#e6c54a', 0xe6c54a], ['#f2f2f2', 0xf2f2f2], ['#e5352b', 0xe5352b], ['#25cdd6', 0x25cdd6], ['#9b4dca', 0x9b4dca], ['#4e9c3a', 0x4e9c3a], ['#3a6fd0', 0x3a6fd0], ['#f266b0', 0xf266b0], ['#ff8c1a', 0xff8c1a], ['#202428', 0x202428], ['#ffd23a', 0xffd23a], ['#a4e130', 0xa4e130], ['#7ef2c6', 0x7ef2c6], ['#1fb6a6', 0x1fb6a6], ['#ff7a5c', 0xff7a5c], ['#a01024', 0xa01024], ['#c9a0ff', 0xc9a0ff], ['#8fd6ff', 0x8fd6ff], ['#ff9ec4', 0xff9ec4], ['#1f9e5a', 0x1f9e5a], ['#ff2e9a', 0xff2e9a], ['#39ff6a', 0x39ff6a], ['#00e0d0', 0x00e0d0], ['#7a2f6b', 0x7a2f6b], ['#9aa7b4', 0x9aa7b4], ['#fff4d6', 0xfff4d6], ['#8a8f96', 0x8a8f96], ['#14161a', 0x14161a]];
    mkPick('bowPick', WOODS, W.player.bowColor, (h) => { W.player.bowColor = h; });
    mkPick('arrowPick', SHAFTS, W.player.arrowColor, (h) => { W.player.arrowColor = h; });

    soloBtn.onclick = () => { if (!needName()) return; W.net.myName = myName(); beginGame((Math.random() * 1e9) | 0); };

    hostBtn.onclick = () => {
      if (!needName()) return;
      W.net.myName = myName();
      setStatus('Creating room…');
      W.net.host({
        onCode: (code) => setStatus('Your code: <b>' + code + '</b><br>Share it, then press ENTER FOREST. <b>Unlimited</b> friends can JOIN anytime.'),
        onStatus: (m) => setStatus(m),
        onPeer: () => W.hud.toast('A friend joined! 🧍'),
      });
      soloBtn.classList.add('hidden');
      document.querySelector('.joinrow').classList.add('hidden');
      hostBtn.textContent = 'ENTER FOREST';
      hostBtn.onclick = () => beginGame(W.net.seed);
    };

    joinBtn.onclick = () => {
      if (!needName()) return;
      const code = codeInput.value.toUpperCase().trim();
      if (code.length < 4) { setStatus('Enter the host’s 5-letter code.'); return; }
      W.net.myName = myName();
      setStatus('Connecting…');
      W.net.join(code, {
        onInit: (seed) => beginGame(seed),
        onStatus: (m) => setStatus(m),
      });
    };
    codeInput.addEventListener('keydown', (e) => { if (e.code === 'Enter') joinBtn.onclick(); });
  }

  function buildWorld(seed) {
    if (built) return;
    built = true;
    W.util.seed(seed);
    W.world.init(scene);
    W.player.init(camera, renderer.domElement, scene);
    W.enemies.init(scene);
    W.critters.init(scene);
    if (W.coins) W.coins.init(scene);
    W.net.attach(scene);
  }

  function beginGame(seed) {
    buildWorld(seed);
    if (W.net.role === 'client') { timeOfDay = W.net.time; day = W.net.day; }
    started = true; paused = false;
    W.player.active = true;
    if (W.classes) W.classes.setName(W.net.myName);
    if (W.classes) {
      const d = W.classes.applyToPlayer(W.player);
      W.dragon.init();
      W.player.equipCurrent();
      if (d && d.id !== 'villager' && !W.player.isDragon) W.hud.banner(d.emoji + ' ' + d.name.toUpperCase(), d.blurb, '#8fbfff');
    }
    if (W.talents) W.talents.applyToPlayer(W.player);   // stack bought talents (Gunslinger, …)
    if (W.player.spawnStarterBox) {                                     // personal starter box (press F: Deagle + axe + 5 wolf meat)
      const ni = document.getElementById('nameInput');
      const nm = ((ni && ni.value.trim()) || 'Player').slice(0, 12);
      W.player.spawnStarterBox(nm);
    }
    document.getElementById('startOverlay').classList.add('hidden');
    renderer.domElement.focus();
    renderer.domElement.requestPointerLock();
    if (W.player.isDragon) W.hud.banner('🐉 DRAGON WARRIOR', 'E · abilities 1–5    Shift+E · eat', '#ffcd65');
    else W.hud.banner('SURVIVE', W.net.role ? 'Co-op — survive together' : 'Chop wood by day · fight beasts by night', '#cfe8b6');
  }
  W._begin = beginGame;   // lobby party-boxes drive host/client co-op starts through this

  // --- Pause / death ---------------------------------------------------------

  function setPause(p) { paused = p; W.player.active = !p; W.hud.showPause(p); }
  function setResume() { setPause(false); renderer.domElement.focus(); renderer.domElement.requestPointerLock(); }
  function onDeath() {
    W.player.active = false;
    if (document.pointerLockElement) document.exitPointerLock();
    W.hud.showDead({ day, kills: W.player.kills, wood: W.player.wood }, () => location.reload());
  }
  function onResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    if (composer) composer.setSize(window.innerWidth, window.innerHeight);
    if (bloomPass) bloomPass.setSize(window.innerWidth * 0.5, window.innerHeight * 0.5);   // keep bloom half-res after resize
  }

  // --- Loop ------------------------------------------------------------------

  function loop() {
    requestAnimationFrame(loop);
    const dt = Math.min(clock.getDelta(), 0.05);
    const role = W.net.role; // null solo | 'host' | 'client'

    if (started && !paused && W.player.alive) {
      if (role === 'client') { timeOfDay = W.net.time; day = W.net.day; }
      else { timeOfDay += dt; }

      // sleeping in a tent/bed skips the night to dawn — but only after the full ~5s.
      // Solo: just you. Co-op: ANY 2 teammates asleep is enough (you don't need the
      // whole party), so a big lobby can still rest. The host owns the clock.
      if (role !== 'client' && W.world.isNight()) {
        const total = 1 + (role ? W.net.remoteCount() : 0);
        const sleepers = (W.player.sleepReady() ? 1 : 0) + (role ? W.net.sleepingRemoteCount() : 0);
        const need = total <= 1 ? 1 : Math.min(2, total);   // 2 sleepers skip the night
        if (sleepers >= need) {
          const base = Math.floor(timeOfDay / C.DAY_LENGTH);
          timeOfDay = (base + 0.92) * C.DAY_LENGTH;     // jump just past night's end
        }
      }
      const dayT = (timeOfDay / C.DAY_LENGTH) % 1;

      W.world.update(dt, dayT, W.player.pos);
      W.player.update(dt);
      W.dragon.update(dt);
      W.forestMist.update(dt);
      const night = W.world.isNight();

      if (role === 'client') {
        W.enemies.applySnapshot(W.net.enemySnap, dt);
      } else {
        let targets = role === 'host'
          ? W.net.hostTargets()
          : [{ pos: W.player.pos, onBite: (dmg) => W.player.takeDamage(dmg) }];
        // Hades' Cerberus taunts every foe — it takes all the hits for you
        if (W.player.cerberus) targets = [{ pos: W.player.cerberus.g.position, onBite: (dmg) => { W.player.cerberus.hp -= dmg; } }];
        W.enemies.update(dt, night, day, targets);
      }
      W.critters.update(dt, W.player.pos, night);
      if (W.coins) W.coins.update(dt, W.player.pos);

      if (role) {
        W.net.tick(dt, { x: W.player.pos.x, y: W.player.pos.y, z: W.player.pos.z, yaw: W.player.yaw }, timeOfDay, day);
        W.net.updateAvatars(dt);
      }

      if (night && !wasNight) {
        W.critters.clearWild();                 // foxes hide away for the night
        if (W.sfx && W.sfx.nightfall) W.sfx.nightfall();
        W.hud.banner('NIGHT FALLS', 'The beasts are coming — stay alive', '#ff7b7b');
      } else if (!night && wasNight) {
        if (role !== 'client') day += 1;
        if (W.player.sleeping) W.player.wake(false);   // wake with the cosy bonus
        W.critters.spawnMorning(6);             // fresh foxes each morning
        if (W.sfx && W.sfx.dawn) W.sfx.dawn();
        if (W.player.onNightSurvived) W.player.onNightSurvived();   // Hunter earns a falcon each night survived
        W.hud.banner('DAWN BREAKS', `You survived night ${(role === 'client' ? day : day - 1)}`, '#ffe08a');
      }
      wasNight = night;

      W.hud.update({
        health: Math.round(W.player.health), maxHealth: W.player.maxHealth || 100, stamina: Math.round(W.player.stamina),
        hunger: Math.round(W.player.hunger), thirst: Math.round(W.player.thirst),
        bottle: W.player.bottle, bottleMax: W.player.bottleMax,
        berries: W.player.berries, berryMax: W.player.berryMax,
        bandaids: W.player.bandaids,
        night, day,
        foes: W.enemies.list.length, wood: W.player.wood, kills: W.player.kills,
        coins: W.player.treelingCoins,
      });
    }

    frameN++;
    if (started) {
      renderer.shadowMap.needsUpdate = (frameN % 3) === 0;   // perf: re-render the shadow map every 3rd frame (~20Hz) — cheaper, barely visible
      composer.render();
    } else {
      // LOBBY: nothing moves, so render it cheaply — warm the shadow map for a few
      // frames then freeze it, and skip the bloom post-pass entirely. Big FPS win.
      renderer.shadowMap.needsUpdate = (frameN <= 3);
      renderer.render(scene, camera);
    }
  }

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
