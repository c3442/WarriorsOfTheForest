/* Start lobby — a walk-around Roblox-style forest clearing you drop into before
   playing. First-person: WASD to move, arrows/mouse to look. Five numbered JOIN
   box sits in the middle — run into it to open the start screen
   to leave. The party maker sets a countdown (2:00 max) that starts the game when
   it ends; or walk into the glowing portal (Enter) to start now.
   Renders live before the game boots, then tears itself down on start.
   Self-contained: reuses the exposed main scene/camera, touches no game files. */
(function () {
  const W = window.WOTF;
  if (!W) return;

  let scene = null, cam = null, canvas = null, group = null, hemi = null, sun = null, portal = null;
  let started = false, starting = false, raf = 0, tphase = 0, menuOpen = false, hint = null;
  let pads = [], curPad = -1, leftPad = -1;                  // 5 join squares in the middle
  let partyBar = null, partyLen = 60, partyRunning = false, partyEnd = 0;   // maker-set countdown (max 2:00)
  let partySize = 4;                                          // how many players allowed (1-5) -> active squares
  let chosenPad = -1, filled = 0;                            // the ONE shared box everyone piles into, and how many are in it
  let inBox = false, boxCount = 0, boxCountCanvas = null, boxCountTex = null;   // the infinite-capacity JOIN BOX at the back
  const BOX = { x: 0, z: -6, w: 6, d: 4 };                    // footprint of the walk-in box (removed)
  let confirmed = false, readyBox = -1, timerEl = null;      // auto-customise, then boxes open a player-count picker
  let countOpen = false, countEl = null;                     // the "how many players 1-5" picker + 30s countdown
  let lockedIn = false, joined = 0;                          // step in a box -> locked in (can't leave); press J to leave the party
  let myBox = -1, coopStarting = false, joinWait = false;    // shared party boxes: which box I'm in, whether a co-op start is underway, and if I'm waiting on a host
  const HUD_IDS = ['minimap', 'stats', 'res', 'hotbar', 'gunAmmo', 'info', 'tpVillage', 'cross', 'ownBar'];
  const hudPrev = {};
  const keys = {};
  let lobbyPlats = [];                            // walkable decks + ramps (tree houses)
  let lobbyWalls = [];                            // solid cabin-wall colliders (up on the decks)
  let bandit = null, banditPos = null, banditBaseY = 0;   // the friendly "Update Keeper" in the UPDATES house
  let nearBandit = false, updatesOpen = false, updatesPanel = null, fPrompt = null;  // his versions menu (press F)
  let wolf = null, wolfPos = null, wolfBaseY = 0, nearWolf = false, classesOpen = false, classesPanel = null;  // CLASSES house wolf shop (press F)
  let familyActors = [];   // the wolf's family living in the tree house — each idles with a little action
  let giftOpen = false, giftPanel = null, giftPick = null, giftPickName = '', giftRefreshT = 0;   // 🎁 gift a class to a lobby player (press T at the CLASSES house)
  let scholar = null, scholarPos = null, scholarBaseY = 0, nearScholar = false, chaptersOpen = false, chaptersPanel = null;  // CHAPTER house — read the story (press F)
  let were = null, werePos = null, wereBaseY = 0, nearWere = false, talentsOpen = false, talentsPanel = null, talentsView = null;  // TALENTS house — the Talented Werewolf (press F)
  // a class's power rating shown as gold ★ (filled) out of 5
  const classStars = (d) => { if (d && d.divine) return '<span style="color:#c9a8ff;font-weight:bold;letter-spacing:1px;">✦ DIVINE ✦</span>'; const n = Math.max(0, Math.min(5, (d && d.stars) || 0)); return '<span style="color:#ffd24a;">' + '★'.repeat(n) + '</span><span style="color:#3f5266;">' + '★'.repeat(5 - n) + '</span>'; };
  let vy = 0;                                     // vertical velocity for jumping in the lobby
  const EYE = 1.7;
  let yaw = 0, pitch = -0.08;
  const pos = { x: 0, y: EYE, z: 17 };            // spawn: standing back from the portal
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const HINT_HTML = '🎮 <b>WASD</b> move · <b>Space</b> jump · walk into the <b style="color:#8fe6ff">PLAY</b> box to start · visit the tree houses for classes & talents';

  // shared materials — reused across every tree so we don't allocate thousands (big perf win)
  let _barkMat = null, _leafMats = null;
  function treeMats() {
    if (!_barkMat) {
      _barkMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1, flatShading: true });
      _leafMats = [0x2f6b2a, 0x357a30, 0x3f8a38, 0x2b5f28].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 1, flatShading: true }));
    }
    return { bark: _barkMat, leaf: _leafMats[(Math.random() * 4) | 0] };
  }
  function makeTree(x, z, s) {
    const g = new THREE.Group();
    const { bark, leaf } = treeMats();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.13 * s, 0.18 * s, 1.3 * s, 6), bark);
    trunk.position.y = 0.65 * s; g.add(trunk);
    for (let i = 0; i < 3; i++) {
      const c = new THREE.Mesh(new THREE.ConeGeometry((0.95 - i * 0.2) * s, 0.95 * s, 7), leaf);
      c.position.y = (1.25 + i * 0.6) * s; g.add(c);
    }
    g.position.set(x, 0, z); g.rotation.y = rnd(0, 6.28);
    return g;
  }

  function makePortal() {
    const g = new THREE.Group();
    const glowMat = new THREE.MeshStandardMaterial({ color: 0x2bd4ff, emissive: 0x2bd4ff, emissiveIntensity: 1.5, roughness: 0.4 });
    const gold = new THREE.MeshStandardMaterial({ color: 0xc9a24a, metalness: 0.6, roughness: 0.35 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.16, 12, 30), glowMat); ring.position.y = 2.0; g.add(ring);
    const core = new THREE.Mesh(new THREE.CircleGeometry(1.42, 30), new THREE.MeshBasicMaterial({ color: 0x9ff0ff, transparent: true, opacity: 0.35, side: THREE.DoubleSide })); core.position.y = 2.0; g.add(core);
    for (const sx of [-1.5, 1.5]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.13, 2.0, 8), gold); p.position.set(sx, 1.0, 0); g.add(p); }
    // floating "PLAY" label
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 80;
    const cx2 = cv.getContext('2d'); cx2.font = "bold 52px 'Trebuchet MS',sans-serif"; cx2.textAlign = 'center'; cx2.textBaseline = 'middle';
    cx2.lineWidth = 8; cx2.strokeStyle = 'rgba(6,20,26,.9)'; cx2.strokeText('▶ PLAY', 128, 42);
    cx2.fillStyle = '#bff6ff'; cx2.fillText('▶ PLAY', 128, 42);
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthTest: false }));
    spr.scale.set(2.6, 0.8, 1); spr.position.y = 3.4; g.add(spr);
    return g;
  }

  // a wooden signboard sprite (always faces the camera)
  function makeSign(text) {
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 76;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = 'rgba(58,38,20,.94)'; ctx.fillRect(6, 10, 244, 56);
    ctx.strokeStyle = '#c9a24a'; ctx.lineWidth = 5; ctx.strokeRect(6, 10, 244, 56);
    ctx.font = "bold 34px 'Trebuchet MS',sans-serif"; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(20,12,4,.9)'; ctx.strokeText(text, 128, 40);
    ctx.fillStyle = '#ffe6a8'; ctx.fillText(text, 128, 40);
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true }));
    spr.scale.set(3.6, 1.07, 1);
    return spr;
  }

  // a friendly bandit — the "Update Keeper" who stands in the UPDATES tree house.
  // Walk up and press F and he opens the versions/updates menu.
  function makeBandit() {
    const g = new THREE.Group();
    const DS = THREE.DoubleSide;
    const skin = new THREE.MeshStandardMaterial({ color: 0xd6a878, roughness: 1, flatShading: true, side: DS });
    const coat = new THREE.MeshStandardMaterial({ color: 0x2f8f6a, roughness: 1, flatShading: true, side: DS });   // friendly green
    const trews = new THREE.MeshStandardMaterial({ color: 0x38291a, roughness: 1, flatShading: true, side: DS });
    const bandana = new THREE.MeshStandardMaterial({ color: 0x9c3b3b, roughness: 1, flatShading: true, side: DS });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1a1410, roughness: 1, flatShading: true });
    const mk = (w, h, d, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m; };
    mk(0.24, 0.72, 0.24, trews, -0.15, 0.36, 0); mk(0.24, 0.72, 0.24, trews, 0.15, 0.36, 0);   // legs
    mk(0.74, 0.82, 0.42, coat, 0, 1.13, 0);                                                     // coat / torso
    mk(0.78, 0.12, 0.46, dark, 0, 0.78, 0);                                                     // belt
    mk(0.17, 0.72, 0.19, coat, -0.46, 1.12, 0); mk(0.17, 0.72, 0.19, coat, 0.46, 1.12, 0);      // arms
    mk(0.44, 0.44, 0.44, skin, 0, 1.78, 0);                                                     // head
    mk(0.5, 0.18, 0.5, bandana, 0, 2.0, 0);                                                     // bandana cap
    mk(0.5, 0.12, 0.5, bandana, 0, 1.62, 0.0);                                                  // bandana across face
    mk(0.07, 0.07, 0.05, dark, -0.1, 1.84, 0.23); mk(0.07, 0.07, 0.05, dark, 0.1, 1.84, 0.23);  // eyes
    // floating nametag
    const cv = document.createElement('canvas'); cv.width = 340; cv.height = 76;
    const c = cv.getContext('2d');
    c.fillStyle = 'rgba(22,40,28,.92)'; c.fillRect(6, 8, 328, 60);
    c.strokeStyle = '#8fd36a'; c.lineWidth = 4; c.strokeRect(6, 8, 328, 60);
    c.font = "bold 30px 'Trebuchet MS',sans-serif"; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillStyle = '#e8ffe0'; c.fillText('🛡️ UPDATE KEEPER', 170, 38);
    const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthTest: false }));
    tag.scale.set(3.4, 0.76, 1); tag.position.y = 2.7; g.add(tag);
    return g;
  }

  // the versions / updates menu the Update Keeper opens — a list of builds with Play buttons
  function makeUpdatesPanel() {
    const p = document.createElement('div');
    p.id = 'lobbyUpdates';
    p.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:14;display:none;width:min(460px,92vw);' +
      'background:rgba(14,20,12,.96);border:2px solid #6f8a3a;border-radius:14px;padding:18px 20px;' +
      "font-family:'Trebuchet MS',sans-serif;color:#eaf4dd;box-shadow:0 16px 50px rgba(0,0,0,.6);backdrop-filter:blur(3px);";
    const versions = [
      { v: 'v1.10', tag: 'Newest', legacy: false, desc: 'The full game — classes (Ninja, Samurai, Ranger…), King\'s knights, sandbag walls, Treeling coins, bandit raids & more.', cur: true },
      { v: 'v0.0', tag: 'Original', legacy: true, desc: 'The very first build: a bare forest — no camp, just wolves & werewolves.' },
    ];
    let rows = '';
    versions.forEach((r, i) => {
      rows += '<div style="display:flex;gap:12px;align-items:center;background:rgba(0,0,0,.28);border:1px solid #3d4a2a;border-radius:10px;padding:11px 12px;margin-bottom:10px;">' +
        '<div style="flex:1;"><div style="font-size:16px;font-weight:bold;color:#cfe8b6;">' + r.v +
        ' <span style="font-size:11px;color:' + (r.cur ? '#8fe6ff' : '#ffd08a') + ';border:1px solid currentColor;border-radius:5px;padding:0 6px;margin-left:4px;">' + r.tag + '</span></div>' +
        '<div style="font-size:12px;color:#b9c6a6;margin-top:3px;line-height:1.35;">' + r.desc + '</div></div>' +
        '<button data-legacy="' + (r.legacy ? 1 : 0) + '" style="background:#3c7a2c;border:2px solid #8fd36a;color:#fff;font:bold 14px \'Trebuchet MS\',sans-serif;border-radius:9px;padding:9px 14px;cursor:pointer;white-space:nowrap;">▶ Play</button>' +
      '</div>';
    });
    p.innerHTML = '<div style="font-size:18px;font-weight:bold;letter-spacing:1px;color:#8fd36a;margin-bottom:4px;">🛡️ THE UPDATE KEEPER</div>' +
      '<div style="font-size:12px;color:#9fb488;margin-bottom:12px;">"Pick a version of the woods to play, friend."</div>' + rows +
      '<div style="font-size:11px;color:#8fae74;text-align:center;margin-top:2px;">press <b style="background:#2a3320;border:1px solid #46562f;border-radius:4px;padding:0 5px;">F</b> or <b style="background:#2a3320;border:1px solid #46562f;border-radius:4px;padding:0 5px;">Esc</b> to close</div>';
    p.querySelectorAll('button[data-legacy]').forEach((b) => {
      b.onclick = () => {
        if (b.dataset.legacy === '1') { window.location.href = 'v0.0/'; return; }   // v0.0 = a FROZEN snapshot in /v0.0/ — new updates never touch it
        closeUpdates(); startGame(false);
      };
    });
    document.body.appendChild(p);
    return p;
  }
  function openUpdates() {
    if (!updatesPanel) updatesPanel = makeUpdatesPanel();
    updatesOpen = true; updatesPanel.style.display = 'block';
    if (fPrompt) fPrompt.style.display = 'none';
    if (hint) hint.style.display = 'none';
    if (document.pointerLockElement) document.exitPointerLock();
  }
  function closeUpdates() {
    updatesOpen = false;
    if (updatesPanel) updatesPanel.style.display = 'none';
    if (hint) hint.style.display = '';
  }

  // --- the CHAPTER tree house: a boy player named "Bob" you press F to read the story ---
  function makeBob() {
    const g = new THREE.Group();
    const DS = THREE.DoubleSide;
    const shirt = new THREE.MeshStandardMaterial({ color: 0x3f78d8, roughness: 1, flatShading: true, side: DS });   // blue shirt (boy skin)
    const pants = new THREE.MeshStandardMaterial({ color: 0x2f3d63, roughness: 1, flatShading: true, side: DS });
    const skin = new THREE.MeshStandardMaterial({ color: 0xf0c19a, roughness: 1, flatShading: true, side: DS });
    const hair = new THREE.MeshStandardMaterial({ color: 0x33241a, roughness: 1, flatShading: true });
    const boot = new THREE.MeshStandardMaterial({ color: 0x3a2a1c, roughness: 1, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1a1410, roughness: 1, flatShading: true });
    const mk = (w, h, d, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m; };
    mk(0.22, 0.6, 0.22, pants, -0.14, 0.42, 0); mk(0.22, 0.6, 0.22, pants, 0.14, 0.42, 0);         // legs
    mk(0.24, 0.14, 0.26, boot, -0.14, 0.1, 0.03); mk(0.24, 0.14, 0.26, boot, 0.14, 0.1, 0.03);     // boots
    mk(0.6, 0.7, 0.34, shirt, 0, 1.05, 0);                                                          // torso
    mk(0.16, 0.6, 0.18, shirt, -0.4, 1.05, 0); mk(0.16, 0.6, 0.18, shirt, 0.4, 1.05, 0);           // arms
    mk(0.16, 0.14, 0.16, skin, -0.4, 0.72, 0); mk(0.16, 0.14, 0.16, skin, 0.4, 0.72, 0);           // hands
    mk(0.42, 0.42, 0.42, skin, 0, 1.62, 0);                                                         // head
    mk(0.46, 0.16, 0.46, hair, 0, 1.86, 0);                                                         // hair
    mk(0.46, 0.1, 0.08, hair, 0, 1.78, 0.22);                                                       // fringe
    mk(0.07, 0.09, 0.05, dark, -0.1, 1.62, 0.22); mk(0.07, 0.09, 0.05, dark, 0.1, 1.62, 0.22);      // eyes
    const cv = document.createElement('canvas'); cv.width = 300; cv.height = 76;
    const c = cv.getContext('2d');
    c.fillStyle = 'rgba(20,30,50,.92)'; c.fillRect(6, 8, 288, 60);
    c.strokeStyle = '#8fbfff'; c.lineWidth = 4; c.strokeRect(6, 8, 288, 60);
    c.font = "bold 32px 'Trebuchet MS',sans-serif"; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillStyle = '#e8f0ff'; c.fillText('👦 BOB', 150, 38);
    const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthTest: false }));
    tag.scale.set(3.0, 0.76, 1); tag.position.y = 2.6; g.add(tag);
    return g;
  }
  const CHAPTERS = [
    { n: 'I', t: 'The First Night', d: 'You wake in the deep woods with nothing but an axe. Chop wood by day — and keep the campfire fed, for it is all that holds back the dark.' },
    { n: 'II', t: 'The Howling Dark', d: 'Each dusk the treeline stirs: wolves, then werewolves. Raise walls, sharpen your blade, and hold the line until dawn.' },
    { n: 'III', t: 'Bandits at the Gate', d: 'From the eighth night the outlaws come raiding — and their King rides at their head, hungry for your camp.' },
    { n: 'IV', t: 'The Village on the Hill', d: 'To the west stands a town of riflemen and machine-gunners. Trade with it, raid it, or burn it to the ground.' },
    { n: 'V', t: 'Blood & Moonlight', d: 'Some warriors trade their humanity for power. The Vampire feeds, the Ninja vanishes, the President commands — the night belongs to the bold.' },
    { n: 'VI', t: 'The Reckoning', d: 'Then Sir Buffington marches: a hundred thousand pounds of muscle and menace. Only the mightiest see the sun rise after.' },
  ];
  function makeChaptersPanel() {
    const p = document.createElement('div');
    p.id = 'lobbyChapters';
    p.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:14;display:none;width:min(480px,92vw);max-height:82vh;overflow-y:auto;' +
      'background:rgba(22,14,32,.96);border:2px solid #8a6ac2;border-radius:14px;padding:18px 20px;' +
      "font-family:'Trebuchet MS',sans-serif;color:#efe4ff;box-shadow:0 16px 50px rgba(0,0,0,.6);backdrop-filter:blur(3px);";
    let rows = '';
    CHAPTERS.forEach((ch) => {
      rows += '<div style="display:flex;gap:12px;align-items:flex-start;background:rgba(0,0,0,.28);border:1px solid #4a3568;border-radius:10px;padding:11px 12px;margin-bottom:10px;">' +
        '<div style="font-size:20px;font-weight:bold;color:#c9a8ff;min-width:34px;text-align:center;">' + ch.n + '</div>' +
        '<div><div style="font-size:15px;font-weight:bold;color:#e6d6ff;">' + ch.t + '</div>' +
        '<div style="font-size:12px;color:#c3b3da;margin-top:3px;line-height:1.4;">' + ch.d + '</div></div></div>';
    });
    p.innerHTML = '<div style="font-size:18px;font-weight:bold;letter-spacing:1px;color:#8fbfff;margin-bottom:4px;">👦 BOB\'S STORY</div>' +
      '<div style="font-size:12px;color:#a8bcd8;margin-bottom:12px;">"Hey! Wanna hear the story of these woods? Sit down…"</div>' + rows +
      '<div style="font-size:11px;color:#a892c8;text-align:center;margin-top:2px;">press <b style="background:#2a2038;border:1px solid #56466a;border-radius:4px;padding:0 5px;">F</b> or <b style="background:#2a2038;border:1px solid #56466a;border-radius:4px;padding:0 5px;">Esc</b> to close</div>';
    document.body.appendChild(p);
    return p;
  }
  function openChapters() {
    if (!chaptersPanel) chaptersPanel = makeChaptersPanel();
    chaptersOpen = true; chaptersPanel.style.display = 'block';
    if (fPrompt) fPrompt.style.display = 'none';
    if (hint) hint.style.display = 'none';
    if (document.pointerLockElement) document.exitPointerLock();
  }
  function closeChapters() {
    chaptersOpen = false;
    if (chaptersPanel) chaptersPanel.style.display = 'none';
    if (hint) hint.style.display = '';
  }

  // --- the TALENTS tree house: the Talented Werewolf sells permanent perks ------
  function makeWerewolf() {
    const g = new THREE.Group();
    const DS = THREE.DoubleSide;
    const fur = new THREE.MeshStandardMaterial({ color: 0x5a4632, roughness: 1, flatShading: true, side: DS });
    const dark = new THREE.MeshStandardMaterial({ color: 0x33281c, roughness: 1, flatShading: true, side: DS });
    const claw = new THREE.MeshStandardMaterial({ color: 0xe8e4d8, roughness: 0.6, flatShading: true });
    const eye = new THREE.MeshStandardMaterial({ color: 0xffd23a, emissive: 0xffb020, emissiveIntensity: 1.2, roughness: 0.4 });
    const mk = (w, h, d, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m; };
    mk(0.28, 0.8, 0.28, dark, -0.22, 0.42, 0); mk(0.28, 0.8, 0.28, dark, 0.22, 0.42, 0);          // digitigrade legs
    mk(0.32, 0.24, 0.4, dark, -0.22, 0.12, 0.08); mk(0.32, 0.24, 0.4, dark, 0.22, 0.12, 0.08);    // big paws
    mk(0.82, 0.95, 0.5, fur, 0, 1.25, 0);                                                          // hulking torso
    mk(0.22, 0.9, 0.24, fur, -0.56, 1.2, 0.02); mk(0.22, 0.9, 0.24, fur, 0.56, 1.2, 0.02);         // long arms
    for (const sx of [-0.56, 0.56]) for (const cx of [-0.06, 0, 0.06]) { const c = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.12, 4), claw); c.position.set(sx + cx, 0.74, 0.06); c.rotation.x = Math.PI; g.add(c); }   // claws
    mk(0.46, 0.42, 0.46, fur, 0, 1.95, 0.02);                                                      // head
    mk(0.26, 0.2, 0.3, dark, 0, 1.88, 0.28);                                                       // snout
    mk(0.1, 0.06, 0.06, claw, 0, 1.84, 0.44);                                                      // fangs
    for (const sx of [-0.16, 0.16]) { const ear = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.26, 4), fur); ear.position.set(sx, 2.22, 0); g.add(ear); }   // pointed ears
    mk(0.09, 0.09, 0.05, eye, -0.12, 2.0, 0.24); mk(0.09, 0.09, 0.05, eye, 0.12, 2.0, 0.24);       // glowing eyes
    // nametag
    const cv = document.createElement('canvas'); cv.width = 360; cv.height = 76;
    const c = cv.getContext('2d');
    c.fillStyle = 'rgba(30,22,12,.92)'; c.fillRect(6, 8, 348, 60);
    c.strokeStyle = '#ffce6a'; c.lineWidth = 4; c.strokeRect(6, 8, 348, 60);
    c.font = "bold 27px 'Trebuchet MS',sans-serif"; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillStyle = '#ffe6a8'; c.fillText('🐺 THE TALENTED WEREWOLF', 180, 38);
    const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthTest: false }));
    tag.scale.set(3.7, 0.78, 1); tag.position.y = 2.9; g.add(tag);
    return g;
  }
  function talentAction(id) {
    const T = W.talents, K = W.classes, d = T.TDEFS[id], owned = T.owned(id), afford = K.coins() >= d.cost;
    if (owned) return '<div style="text-align:center;padding:11px;background:rgba(60,140,80,.18);border:2px solid #8fd36a;border-radius:10px;color:#8fd36a;font-weight:bold;font-size:15px;">✓ LEARNED</div>';
    return '<button data-tbuy="' + id + '" ' + (afford ? '' : 'disabled') + ' style="width:100%;background:' + (afford ? '#a06a1a' : '#33383f') + ';border:2px solid ' + (afford ? '#ffd873' : '#556') + ';color:' + (afford ? '#fff' : '#9aa') + ';font:bold 15px sans-serif;border-radius:10px;padding:11px;cursor:' + (afford ? 'pointer' : 'not-allowed') + ';">' + (afford ? '🪙 Learn for ' + d.cost : '🔒 Need ' + (d.cost - K.coins()) + ' more 🪙') + '</button>';
  }
  function renderTalentsPanel() {
    const T = W.talents, coins = W.classes.coins();
    let rows = '';
    T.TORDER.forEach((id) => {
      const d = T.TDEFS[id], owned = T.owned(id);
      const perks = d.perks.map((x) => '<li style="margin-bottom:4px;">' + x + '</li>').join('');
      rows += '<div style="background:rgba(0,0,0,.28);border:1px solid ' + (owned ? '#8fd36a' : '#5a4a2a') + ';border-radius:11px;padding:12px 14px;margin-bottom:10px;">' +
        '<div style="display:flex;gap:12px;align-items:center;"><div style="font-size:30px;">' + d.emoji + '</div>' +
        '<div style="flex:1;"><div style="font-size:17px;font-weight:bold;color:#ffe6a8;">' + d.name + (owned ? ' <span style="font-size:11px;color:#8fd36a;border:1px solid #8fd36a;border-radius:5px;padding:0 6px;">LEARNED</span>' : '') + '</div>' +
        '<div style="font-size:12px;color:#c9b98a;margin-top:2px;line-height:1.35;">' + d.blurb + '</div></div></div>' +
        '<ul style="margin:8px 0 10px;padding-left:20px;font-size:13px;color:#e8dcbf;line-height:1.4;">' + perks + '</ul>' +
        talentAction(id) + '</div>';
    });
    return '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">' +
      '<div style="font-size:19px;font-weight:bold;letter-spacing:1px;color:#ffce6a;">🐺 THE TALENTED WEREWOLF</div>' +
      '<div style="font-size:15px;font-weight:bold;color:#ffd873;">ðª ' + (coins >= 999999999 ? '∞' : coins) + '</div></div>' +
      '<div style="font-size:12px;color:#c9b98a;margin-bottom:12px;">"Learn a talent, pup. It sticks with you forever."</div>' + rows +
      '<div style="font-size:11px;color:#b9a878;text-align:center;margin-top:2px;">press <b style="background:#2a2418;border:1px solid #56492a;border-radius:4px;padding:0 5px;">F</b> or <b style="background:#2a2418;border:1px solid #56492a;border-radius:4px;padding:0 5px;">Esc</b> to close</div>';
  }
  function makeTalentsPanel() {
    const p = document.createElement('div');
    p.id = 'lobbyTalents';
    p.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:14;display:none;width:min(460px,92vw);max-height:82vh;overflow-y:auto;' +
      'background:rgba(24,18,10,.96);border:2px solid #a6842f;border-radius:14px;padding:18px 20px;' +
      "font-family:'Trebuchet MS',sans-serif;color:#f0e6cf;box-shadow:0 16px 50px rgba(0,0,0,.6);backdrop-filter:blur(3px);";
    document.body.appendChild(p);
    return p;
  }
  function refreshTalents() {
    if (!talentsPanel || !W.talents) return;
    talentsPanel.innerHTML = renderTalentsPanel();
    talentsPanel.querySelectorAll('button[data-tbuy]').forEach((b) => {
      b.onclick = () => {
        const r = W.talents.buy(b.dataset.tbuy);
        if (!r.ok && r.reason === 'poor') { if (W.hud && W.hud.toast) W.hud.toast('Need ' + r.need + ' more 🪙'); }
        else if (r.ok && !r.already && W.hud && W.hud.toast) W.hud.toast('🐺 Learned ' + W.talents.TDEFS[b.dataset.tbuy].name + '!');
        refreshTalents();
      };
    });
  }
  function openTalents() {
    if (!talentsPanel) talentsPanel = makeTalentsPanel();
    refreshTalents();
    talentsOpen = true; talentsPanel.style.display = 'block';
    if (fPrompt) fPrompt.style.display = 'none';
    if (hint) hint.style.display = 'none';
    if (document.pointerLockElement) document.exitPointerLock();
  }
  function closeTalents() {
    talentsOpen = false;
    if (talentsPanel) talentsPanel.style.display = 'none';
    if (hint) hint.style.display = '';
  }

  // --- the CLASSES tree house: a tame grey wolf you press F to open the class shop ---
  function makeWolf() {
    const g = new THREE.Group();
    const DS = THREE.DoubleSide;
    const fur = new THREE.MeshStandardMaterial({ color: 0x6b6f76, roughness: 1, flatShading: true, side: DS });
    const furDk = new THREE.MeshStandardMaterial({ color: 0x4f5358, roughness: 1, flatShading: true, side: DS });
    const dark = new THREE.MeshStandardMaterial({ color: 0x161a1e, roughness: 1, flatShading: true });
    const eyeM = new THREE.MeshStandardMaterial({ color: 0xffd24a, emissive: 0xffb020, emissiveIntensity: 0.8, roughness: 0.5 });
    const mk = (w, h, d, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m; };
    mk(0.62, 0.5, 1.15, fur, 0, 0.62, 0);                                        // body
    for (const sx of [-0.22, 0.22]) for (const sz of [-0.42, 0.42]) mk(0.15, 0.62, 0.15, furDk, sx, 0.31, sz);   // legs
    mk(0.16, 0.12, 0.5, furDk, 0, 0.66, -0.78); const tail = g.children[g.children.length - 1]; tail.rotation.x = -0.6;  // tail
    mk(0.34, 0.34, 0.3, fur, 0, 0.92, 0.62);                                     // neck/base of head
    const head = mk(0.4, 0.4, 0.44, fur, 0, 1.12, 0.82);                          // head
    mk(0.26, 0.2, 0.24, furDk, 0, 1.04, 1.06);                                    // snout
    mk(0.11, 0.18, 0.05, fur, -0.13, 1.36, 0.72); mk(0.11, 0.18, 0.05, fur, 0.13, 1.36, 0.72);   // ears
    mk(0.06, 0.06, 0.04, eyeM, -0.1, 1.16, 1.04); mk(0.06, 0.06, 0.04, eyeM, 0.1, 1.16, 1.04);    // eyes
    // floating nametag
    const cv = document.createElement('canvas'); cv.width = 340; cv.height = 76;
    const c = cv.getContext('2d');
    c.fillStyle = 'rgba(20,28,40,.92)'; c.fillRect(6, 8, 328, 60);
    c.strokeStyle = '#8fbfff'; c.lineWidth = 4; c.strokeRect(6, 8, 328, 60);
    c.font = "bold 28px 'Trebuchet MS',sans-serif"; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillStyle = '#e6f0ff'; c.fillText('🐺 CLASS WOLF', 170, 38);
    const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthTest: false }));
    tag.scale.set(3.2, 0.72, 1); tag.position.y = 2.1; g.add(tag);
    return g;
  }

  function makeClassesPanel() {
    const p = document.createElement('div');
    p.id = 'lobbyClasses';
    p.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:14;display:none;width:min(500px,94vw);max-height:88vh;overflow:auto;' +
      'background:rgba(12,18,26,.97);border:2px solid #4f7fb0;border-radius:14px;padding:18px 20px;' +
      "font-family:'Trebuchet MS',sans-serif;color:#eaf2fb;box-shadow:0 16px 50px rgba(0,0,0,.6);backdrop-filter:blur(3px);";
    document.body.appendChild(p);
    return p;
  }
  let classesView = null;   // null = the class LIST; a class id = that class's ability detail
  let lastUpgrade = null;   // {id, lvl, list[]} — shows "what upgraded" after an upgrade
  // describe what a Lv2/Lv3 upgrade improves for a class
  function upgradeSummary(id, lvl) {
    const d = W.classes.DEFS[id]; const hb = lvl === 2 ? 1.8 : 3.2, sb = lvl === 2 ? 1.3 : 1.7; const out = [];
    if (id === 'medic') out.push(lvl === 2 ? 'Medic Rush · 30× speed for 30s' : '+1 medkit and +1 team mist');
    if (lvl === 3 && id === 'berserker') out.push('T · High leap');
    if (lvl === 3 && id === 'gunslinger') out.push('50% faster pistols · T for 3× speed for 10s every 15s');
    const fixedStats = id === 'berserker' || id === 'gunslinger';
    out.push(fixedStats ? '🩹 Max health stays at ' + d.spawnHealth + ' HP' : '🩹 Max health ×' + hb);
    out.push(fixedStats ? '🏃 Move speed stays at ' + d.speedMult + '×' : '🏃 Move speed ×' + sb);
    if (d.knights) out.push('⚔️ Knight guard ×' + hb + ' (' + Math.round(d.knights * hb) + ' knights)');
    if (d.rifle) out.push('🎯 Rifle ammo ×' + hb);
    if (d.reviveChance) out.push('✨ Revive chance → ' + Math.round(Math.min(1, d.reviveChance + (lvl - 1) * 0.22) * 100) + '%');
    if (d.attackDmg) out.push('💥 Attack damage ×' + (lvl === 2 ? 1.6 : 2.5));
    if (d.engineer) out.push('🗼 ' + (4 + lvl * 2) + ' sentries + ×' + lvl + ' trap/turret damage');
    return out;
  }
  const kbd = (t) => '<b style="background:#22303f;border:1px solid #3a5570;border-radius:4px;padding:0 5px;">' + t + '</b>';
  // the Buy / Equip / Equipped action for a class (slot-aware)
  function classAction(id) {
    const K = W.classes, d = K.DEFS[id], owned = K.owned(id), si = K.slotOf ? K.slotOf(id) : -1, afford = K.coins() >= d.cost;
    if (si >= 0) return '<div style="text-align:center;padding:11px;background:rgba(60,140,80,.18);border:2px solid #8fd36a;border-radius:10px;color:#8fd36a;font-weight:bold;font-size:15px;">✓ EQUIPPED — SLOT ' + (si + 1) + '</div>' +
      '<button data-act="unequip" data-id="' + id + '" style="width:100%;margin-top:7px;background:#5a2f2f;border:2px solid #d48a8a;color:#ffd9d9;font:bold 14px sans-serif;border-radius:10px;padding:9px;cursor:pointer;">✕ Unequip</button>';
    if (owned) return '<button data-act="select" data-id="' + id + '" style="width:100%;background:#2f5a8a;border:2px solid #8fbfff;color:#fff;font:bold 15px sans-serif;border-radius:10px;padding:11px;cursor:pointer;">⚔️ EQUIP TO SLOT ' + ((K.activeSlot | 0) + 1) + '</button>';
    return '<button data-act="buy" data-id="' + id + '" ' + (afford ? '' : 'disabled') + ' style="width:100%;background:' + (afford ? '#3c7a2c' : '#33383f') + ';border:2px solid ' + (afford ? '#8fd36a' : '#556') + ';color:' + (afford ? '#fff' : '#9aa') + ';font:bold 15px sans-serif;border-radius:10px;padding:11px;cursor:' + (afford ? 'pointer' : 'not-allowed') + ';">' + (afford ? '🪙 Unlock for ' + d.cost : '🔒 Need ' + (d.cost - K.coins()) + ' more 🪙') + '</button>';
  }
  // the 3 equip slots shown at the top of the class list
  function renderSlots() {
    const K = W.classes, slots = K.slots ? K.slots() : [], active = K.activeSlot | 0;
    let boxes = '';
    for (let i = 0; i < 3; i++) {
      const id = slots[i], d = id ? K.DEFS[id] : null, isA = i === active;
      boxes += '<div data-slotact="pick" data-slot="' + i + '" style="flex:1;position:relative;cursor:pointer;background:' + (isA ? 'rgba(120,170,220,.22)' : 'rgba(255,255,255,.04)') + ';border:2px solid ' + (isA ? '#8fbfff' : (d ? '#3c7a5c' : '#33465e')) + ';border-radius:10px;padding:7px 5px 8px;text-align:center;min-height:66px;">' +
        '<div style="font-size:9.5px;color:' + (isA ? '#bcd6f5' : '#7f9ab8') + ';font-weight:bold;letter-spacing:.5px;">SLOT ' + (i + 1) + '</div>' +
        (d ? ('<div style="font-size:23px;line-height:1.15;">' + d.emoji + '</div><div style="font-size:10px;color:#eaf2fb;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + d.name + '</div>' +
              '<div data-slotact="clear" data-slot="' + i + '" title="Unequip" style="position:absolute;top:1px;right:5px;color:#ff8a8a;font-size:13px;font-weight:bold;cursor:pointer;line-height:1;">✕</div>')
            : '<div style="font-size:20px;color:#4f6f90;margin-top:5px;line-height:1.2;">＋</div><div style="font-size:9.5px;color:#6f8aa8;">empty</div>') +
        '</div>';
    }
    return '<div style="display:flex;gap:7px;margin:8px 0 9px;">' + boxes + '</div>' +
      '<div style="font-size:11px;color:#9fb4cc;margin-bottom:11px;line-height:1.4;">Equip up to <b style="color:#cfe1f5;">3</b> classes at once. Pick a slot, tap a class → <b>Equip</b>. Powers stack; when two clash, the <b style="color:#8fd36a;">upgrade wins</b>.</div>';
  }
  function renderClassList() {
    const K = W.classes, coins = K.coins(), sel = K.selected();
    let rows = '';
    const order = K.ORDER.slice();
    if (K.DEFS.villager && order.indexOf('villager') < 0) order.unshift('villager');  // Survivor: always equippable (free starter class)
    if (K.secretList) K.secretList().forEach((id) => order.push(id));   // 🥚 secret classes show only for the right name (Sophia → Kawaii, Vivian → Cat Master)
    else if (K.secretUnlocked && K.secretUnlocked()) order.push('kawaii');
    order.forEach((id) => {
      const d = K.DEFS[id], owned = K.owned(id), si = K.slotOf ? K.slotOf(id) : -1, equipped = si >= 0;
      const rest = equipped ? 'rgba(60,140,80,.14)' : 'rgba(255,255,255,.03)';
      const badge = d.automatic ? '<b style="color:#8fd36a">✓ ACTIVE</b>' : equipped ? '<span style="color:#8fd36a;font-weight:bold;font-size:12px;">✓ SLOT ' + (si + 1) + '</span>'
        : owned ? '<span style="color:#8fbfff;font-weight:bold;font-size:12px;">OWNED</span>'
        : '<span style="color:#ffd873;font-weight:bold;font-size:14px;">🪙 ' + d.cost + '</span>';
      rows += '<div data-view="' + id + '" style="display:flex;gap:12px;align-items:center;background:' + rest + ';border:1px solid ' + (equipped ? '#8fd36a' : '#2f4560') + ';border-radius:11px;padding:11px 14px;margin-bottom:8px;cursor:pointer;" ' +
        'onmouseover="this.style.background=\'rgba(120,170,220,.16)\'" onmouseout="this.style.background=\'' + rest + '\'">' +
        '<div style="font-size:29px;width:40px;text-align:center;">' + d.emoji + '</div>' +
        '<div style="flex:1;min-width:0;"><div style="font-size:16px;font-weight:bold;color:#eaf2fb;">' + d.name + ' <span style="font-size:12px;letter-spacing:1px;">' + classStars(d) + '</span></div>' +
        '<div style="font-size:11.5px;color:#9fb4cc;margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + d.blurb + '</div></div>' +
        '<div style="text-align:right;min-width:66px;">' + badge + '</div>' +
        '<div style="color:#5f7fa0;font-size:20px;">›</div></div>';
    });
    return '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">' +
      '<div style="font-size:19px;font-weight:bold;letter-spacing:1px;color:#8fbfff;">🐺 THE CLASS WOLF</div>' +
      '<div style="font-size:15px;font-weight:bold;color:#ffd873;">ðª ' + (coins >= 999999999 ? '∞' : coins) + '</div></div>' +
      renderSlots() +
      '<div style="font-size:12px;color:#9fb4cc;margin-bottom:12px;">Tap a class to see its abilities.</div>' + rows +
      '<div style="font-size:11px;color:#7f9ab8;text-align:center;margin-top:6px;">' + kbd('F') + ' / ' + kbd('Esc') + ' to close</div>';
  }
  // Level display + Upgrade button (Lv2 = 2x price, Lv3 = 5x price)
  function upgradeAction(id) {
    const K = W.classes; if (id === 'dragon' || !K.owned(id)) return '';
    const lv = K.level(id), stars = '★'.repeat(lv) + '☆'.repeat(3 - lv);
    let btn;
    if (lv >= 3) btn = '<div style="text-align:center;padding:9px;color:#ffd873;font-weight:bold;">★ MAX LEVEL ★</div>';
    else {
      const cost = K.upgradeCost(id), afford = K.coins() >= cost;
      btn = '<button data-act="upgrade" data-id="' + id + '" ' + (afford ? '' : 'disabled') + ' style="width:100%;background:' + (afford ? '#a06a1a' : '#33383f') + ';border:2px solid ' + (afford ? '#ffd873' : '#556') + ';color:' + (afford ? '#fff' : '#9aa') + ';font:bold 14px sans-serif;border-radius:10px;padding:10px;margin-top:8px;cursor:' + (afford ? 'pointer' : 'not-allowed') + ';">' + (afford ? '⬆️ Upgrade to Lv' + (lv + 1) + ' — 🪙 ' + cost : '🔒 Lv' + (lv + 1) + ': need ' + (cost - K.coins()) + ' more 🪙') + '</button>';
    }
    return '<div style="margin-top:14px;font-size:12px;color:#ffd873;font-weight:bold;letter-spacing:1px;">LEVEL ' + lv + '/3 <span style="letter-spacing:2px;">' + stars + '</span> — higher = way stronger</div>' + btn;
  }
  function renderClassDetail(id) {
    const K = W.classes, d = K.DEFS[id], owned = K.owned(id);
    let upBox = '';
    if (lastUpgrade && lastUpgrade.id === id) {
      upBox = '<div style="background:rgba(60,140,80,.16);border:2px solid #8fd36a;border-radius:11px;padding:11px 13px;margin-bottom:13px;">' +
        '<div style="font-size:14px;font-weight:bold;color:#8fd36a;margin-bottom:6px;">✓ UPGRADED TO LEVEL ' + lastUpgrade.lvl + '!</div>' +
        '<div style="font-size:12.5px;color:#dfeaf5;line-height:1.7;">' + lastUpgrade.list.map((x) => '• ' + x).join('<br>') + '</div></div>';
    }
    const perks = d.perks.map((x) => '<li style="margin-bottom:6px;">' + x + '</li>').join('');
    const tag = owned ? '<span style="font-size:12px;color:#8fbfff;border:1px solid #8fbfff;border-radius:5px;padding:1px 7px;margin-left:6px;vertical-align:middle;">OWNED</span>'
      : '<span style="font-size:14px;color:#ffd873;margin-left:6px;">🪙 ' + d.cost + '</span>';
    return '<button data-back="1" style="background:none;border:none;color:#8fbfff;font:bold 14px sans-serif;cursor:pointer;padding:0 0 10px;">‹ All classes</button>' + upBox +
      '<div style="display:flex;gap:14px;align-items:center;margin-bottom:12px;">' +
        '<div style="font-size:52px;line-height:1;">' + d.emoji + '</div>' +
        '<div><div style="font-size:23px;font-weight:bold;color:#eaf2fb;">' + d.name + tag + '</div>' +
        '<div style="font-size:16px;letter-spacing:2px;margin-top:3px;">' + classStars(d) + '</div>' +
        '<div style="font-size:12.5px;color:#9fb4cc;margin-top:4px;line-height:1.4;">' + d.blurb + '</div></div></div>' +
      '<div style="font-size:12px;font-weight:bold;letter-spacing:1.5px;color:#8fd36a;margin:4px 0 8px;">⚡ ABILITIES</div>' +
      '<ul style="margin:0 0 16px;padding-left:20px;font-size:14px;color:#dfeaf5;line-height:1.5;">' + perks + '</ul>' +
      (d.automatic ? '<b style="color:#8fd36a">✓ Automatically equipped</b>' : classAction(id) + upgradeAction(id));
  }
  function refreshClasses() {
    if (!classesPanel || !W.classes) return;
    if (classesView && (!W.classes.DEFS[classesView] || (W.classes.DEFS[classesView].hidden && !W.classes.owned(classesView)))) classesView = null;
    classesPanel.innerHTML = classesView ? renderClassDetail(classesView) : renderClassList();
    classesPanel.querySelectorAll('[data-view]').forEach((el) => { el.onclick = () => { classesView = el.dataset.view; lastUpgrade = null; refreshClasses(); }; });
    const back = classesPanel.querySelector('[data-back]'); if (back) back.onclick = () => { classesView = null; lastUpgrade = null; refreshClasses(); };
    classesPanel.querySelectorAll('button[data-act]').forEach((b) => {
      b.onclick = () => {
        const id = b.dataset.id;
        if (b.dataset.act === 'buy') {
          const r = W.classes.buy(id);
          if (!r.ok && r.reason === 'poor') { if (W.hud && W.hud.toast) W.hud.toast('Need ' + r.need + ' more 🪙'); }
          else if (r.ok) { if (W.sfx && W.sfx.buy) W.sfx.buy(); if (W.hud && W.hud.toast) W.hud.toast('Unlocked ' + W.classes.DEFS[id].name + '! ' + W.classes.DEFS[id].emoji); }
        } else if (b.dataset.act === 'upgrade') {
          const r = W.classes.upgrade(id);
          if (!r.ok && r.reason === 'poor') { if (W.hud && W.hud.toast) W.hud.toast('Need ' + r.need + ' more 🪙 to upgrade'); }
          else if (r.ok) { lastUpgrade = { id: id, lvl: r.level, list: upgradeSummary(id, r.level) }; if (W.sfx && W.sfx.levelup) W.sfx.levelup(); if (W.hud && W.hud.toast) W.hud.toast('⬆️ ' + W.classes.DEFS[id].name + ' → Lv' + r.level + '!'); }
        } else if (b.dataset.act === 'unequip') {
          const si = W.classes.slotOf(id); if (si >= 0) W.classes.clearSlot(si);
          if (W.sfx && W.sfx.select) W.sfx.select(); if (W.hud && W.hud.toast) W.hud.toast('Unequipped ' + W.classes.DEFS[id].name);
        } else {   // select -> equip into the active slot
          W.classes.select(id);
          if (W.sfx && W.sfx.select) W.sfx.select();
          if (W.hud && W.hud.toast) W.hud.toast('Equipped ' + W.classes.DEFS[id].name + ' ' + W.classes.DEFS[id].emoji + ' → Slot ' + ((W.classes.activeSlot | 0) + 1));
        }
        refreshClasses();
      };
    });
    // the 3 equip-slot boxes at the top of the list
    classesPanel.querySelectorAll('[data-slotact]').forEach((el) => {
      el.onclick = (ev) => {
        ev.stopPropagation();
        const i = +el.dataset.slot;
        if (el.dataset.slotact === 'clear') { W.classes.clearSlot(i); if (W.sfx && W.sfx.select) W.sfx.select(); }
        else { W.classes.setActiveSlot(i); }
        refreshClasses();
      };
    });
  }
  function openClasses() {
    if (!classesPanel) classesPanel = makeClassesPanel();
    const ni = document.getElementById('nameInput'); if (ni && W.classes.setName) W.classes.setName(ni.value);   // sync the live name for the secret gate
    classesView = null;
    refreshClasses();
    classesOpen = true; classesPanel.style.display = 'block';
    if (fPrompt) fPrompt.style.display = 'none';
    if (hint) hint.style.display = 'none';
    if (document.pointerLockElement) document.exitPointerLock();
  }
  function closeClasses() {
    classesOpen = false;
    if (classesPanel) classesPanel.style.display = 'none';
    if (hint) hint.style.display = '';
  }

  // --- 🎁 GIFTING: press T at the CLASSES house to gift a class to a lobby player ---
  // Build the deduped recipient list: identical names get a "2", "3"… suffix.
  function giftRecipients() {
    const peers = (W.net && W.net.hubPeers) ? W.net.hubPeers() : [];
    const seen = {};
    return peers.map((p) => {
      const base = (p.name || 'Player');
      seen[base] = (seen[base] || 0) + 1;
      return { id: p.id, label: seen[base] > 1 ? base + seen[base] : base };
    });
  }
  function makeGiftPanel() {
    const p = document.createElement('div');
    p.id = 'lobbyGift';
    p.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:15;display:none;width:min(520px,94vw);max-height:88vh;overflow:auto;' +
      'background:rgba(20,14,26,.97);border:2px solid #c08adf;border-radius:14px;padding:18px 20px;' +
      "font-family:'Trebuchet MS',sans-serif;color:#f2e8fb;box-shadow:0 16px 50px rgba(0,0,0,.6);backdrop-filter:blur(3px);";
    document.body.appendChild(p);
    return p;
  }
  function refreshGift() {
    if (!giftPanel || !W.classes) return;
    const K = W.classes, coins = K.coins();
    const recips = giftRecipients();
    if (giftPick && !recips.some((r) => r.id === giftPick)) { giftPick = null; giftPickName = ''; }   // chosen player left
    // recipient chips
    let who = recips.length
      ? recips.map((r) => '<button data-gwho="' + r.id + '" style="background:' + (giftPick === r.id ? '#7a3ea8' : 'rgba(255,255,255,.09)') + ';border:1px solid ' + (giftPick === r.id ? '#e0b8ff' : '#5a4a6a') + ';color:#fff;border-radius:8px;padding:6px 11px;margin:3px;font:bold 13px sans-serif;cursor:pointer;">🧍 ' + r.label + '</button>').join('')
      : '<div style="color:#b9a6cc;font-size:12px;padding:6px 0;">Nobody else is in the lobby right now — gifting needs another player here.</div>';
    // class list
    let rows = '';
    K.ORDER.forEach((id) => {
      const d = K.DEFS[id]; if (!d || d.hidden) return;
      const afford = coins >= d.cost;
      rows += '<div style="display:flex;gap:10px;align-items:center;background:rgba(0,0,0,.3);border:1px solid #3a2f4a;border-radius:9px;padding:8px 10px;margin-bottom:7px;">' +
        '<div style="font-size:24px;width:32px;text-align:center;">' + d.emoji + '</div>' +
        '<div style="flex:1;"><div style="font-size:14px;font-weight:bold;color:#e7d4ff;">' + d.name + '</div>' +
        '<div style="font-size:11px;color:#b6a6cc;">🪙 ' + d.cost + ' — you pay this to gift it</div></div>' +
        '<button data-gift="' + id + '" ' + (afford ? '' : 'disabled') + ' style="background:' + (afford ? '#8a3fc0' : '#3a3340') + ';border:2px solid ' + (afford ? '#d9a8ff' : '#5a5060') + ';color:' + (afford ? '#fff' : '#9a8faa') + ';font:bold 13px sans-serif;border-radius:8px;padding:8px 13px;cursor:' + (afford ? 'pointer' : 'not-allowed') + ';">🎁 Gift</button>' +
      '</div>';
    });
    giftPanel.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">' +
      '<div style="font-size:18px;font-weight:bold;letter-spacing:1px;color:#d9a8ff;">🎁 GIFT A CLASS</div>' +
      '<div style="font-size:14px;font-weight:bold;color:#ffd873;">ðª ' + (coins >= 999999999 ? '∞' : coins) + '</div></div>' +
      '<div style="font-size:12px;color:#c6b4da;margin-bottom:8px;">Pick a player, then gift them a class — you pay its price.' + (giftPick ? ' Gifting to <b style="color:#fff">' + giftPickName + '</b>.' : '') + '</div>' +
      '<div style="margin-bottom:12px;">' + who + '</div>' + rows +
      '<div style="font-size:11px;color:#9d8ab6;text-align:center;margin-top:4px;">press <b style="background:#2e2338;border:1px solid #4d3d60;border-radius:4px;padding:0 5px;">T</b> / <b style="background:#2e2338;border:1px solid #4d3d60;border-radius:4px;padding:0 5px;">Esc</b> to close</div>';
    giftPanel.querySelectorAll('button[data-gwho]').forEach((b) => { b.onclick = () => { giftPick = b.dataset.gwho; const r = recips.find((x) => x.id === giftPick); giftPickName = r ? r.label : ''; refreshGift(); }; });
    giftPanel.querySelectorAll('button[data-gift]').forEach((b) => { b.onclick = () => doGift(b.dataset.gift); });
  }
  function doGift(clsId) {
    const K = W.classes, d = K.DEFS[clsId]; if (!d) return;
    if (!giftPick) { toast('🎁 Pick a player to gift to first'); return; }
    const coins = K.coins();
    if (coins < d.cost) { toast('Need ' + (d.cost - coins) + ' more 🪙 to gift ' + d.name); return; }
    if (!(W.net && W.net.hubGift) || !W.net.hubGift(giftPick, clsId)) { toast('🎁 Gift failed — that player left'); refreshGift(); return; }
    K.setCoins(coins - d.cost);   // you spend the same amount
    if (W.sfx && W.sfx.coin) W.sfx.coin();
    toast('🎁 Gifted ' + d.emoji + ' ' + d.name + ' to ' + giftPickName + '! (−' + d.cost + ' 🪙)');
    refreshGift();
  }
  function openGift() {
    if (!confirmed) { toast('Customise your hero first'); return; }
    if (!giftPanel) giftPanel = makeGiftPanel();
    if (classesOpen) closeClasses();
    refreshGift();
    giftOpen = true; giftPanel.style.display = 'block';
    if (fPrompt) fPrompt.style.display = 'none';
    if (hint) hint.style.display = 'none';
    if (document.pointerLockElement) document.exitPointerLock();
  }
  function closeGift() {
    giftOpen = false;
    if (giftPanel) giftPanel.style.display = 'none';
    if (hint) hint.style.display = '';
  }

  // tree-house dimensions (shared with the walkable-platform math in build())
  const TH_H = 6, TH_DW = 9, TH_LADX = 0, TH_LADW = 1.1;   // deck top, deck size; front-centre climbable ladder (x, width)
  const WALL_R = 60, WALL_TOP_Y = 9;                       // the perimeter wall: radius & walkway height (climbable via ladders)

  // a cosy climbable tree house (trunk + railed deck + cabin + canopy + planked ramp), optional sign
  function makeTreehouse(label, hollow, theme) {
    theme = theme || {};   // per-house palette so every tree house looks unique
    const g = new THREE.Group();
    const bark = new THREE.MeshStandardMaterial({ color: theme.bark || 0x5a3d22, roughness: 1, flatShading: true });
    const barkDk = new THREE.MeshStandardMaterial({ color: 0x442d18, roughness: 1, flatShading: true });
    const DS = THREE.DoubleSide;   // solid walls — never see-through / hollow
    const plank = new THREE.MeshStandardMaterial({ color: theme.plank || 0x9c6631, roughness: 0.9, flatShading: true, side: DS });
    const plankDk = new THREE.MeshStandardMaterial({ color: theme.plankDk || 0x6f4622, roughness: 1, flatShading: true, side: DS });
    const wallM = new THREE.MeshStandardMaterial({ color: theme.wall || 0xc79457, roughness: 0.95, flatShading: true, side: DS });
    const frameM = new THREE.MeshStandardMaterial({ color: theme.frame || 0x5b3b22, roughness: 1, flatShading: true, side: DS });
    const roofM = new THREE.MeshStandardMaterial({ color: theme.roof || 0x8a3d2c, roughness: 0.9, flatShading: true, side: DS });
    const glass = new THREE.MeshStandardMaterial({ color: theme.glass || 0xbfe6f5, emissive: theme.glassE || 0x3a6b80, emissiveIntensity: 0.6, roughness: 0.35, metalness: 0.1 });
    const glow = new THREE.MeshStandardMaterial({ color: theme.glow || 0xffe6a0, emissive: theme.glowE || 0xffcf5a, emissiveIntensity: 1.3, roughness: 0.5 });
    const gableM = new THREE.MeshStandardMaterial({ color: theme.wall || 0xc79457, roughness: 0.95, flatShading: true, side: THREE.DoubleSide });
    const stemMat = new THREE.MeshStandardMaterial({ color: 0x2f6b2a, roughness: 1 });
    const flowerMats = (theme.flowers || [0xff6b9d, 0xffd54a, 0xff5a5a, 0xf5f5f5]).map((c) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.25, roughness: 0.7, flatShading: true }));
    const bulbMats = (theme.bulbs || [0xffd36b, 0xff8f6b, 0x8fe6ff, 0xff6b9d]).map((c) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 1.1, roughness: 0.5 }));
    const leafCols = theme.leaf || [0x2f7a34, 0x3a8a3a, 0x276b2b, 0x429640];
    const leaf = (i) => new THREE.MeshStandardMaterial({ color: leafCols[i % leafCols.length], roughness: 1, flatShading: true });
    const H = TH_H, DW = TH_DW, e = DW / 2;

    // tapered trunk with flared roots + big layered canopy
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 1.2, H + 7, 9), bark); trunk.position.y = (H + 7) / 2; trunk.castShadow = true; g.add(trunk);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; const rt = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.34, 1.5, 6), barkDk); rt.position.set(Math.cos(a) * 0.95, 0.2, Math.sin(a) * 0.95); rt.rotation.set(-Math.sin(a) * 0.5, 0, Math.cos(a) * 0.5); g.add(rt); }
    for (let i = 0; i < 5; i++) { const c = new THREE.Mesh(new THREE.ConeGeometry(4.9 - i * 0.72, 2.9, 9), leaf(i)); c.position.y = H + 5.6 + i * 1.5; c.castShadow = true; g.add(c); }
    // side tufts + hanging vines for a fuller, lusher canopy
    for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2 + 0.6; const tuft = new THREE.Mesh(new THREE.ConeGeometry(2.2, 2.4, 8), leaf(i + 1)); tuft.position.set(Math.cos(a) * 2.7, H + 6.4 + (i % 2) * 0.8, Math.sin(a) * 2.7); tuft.castShadow = true; g.add(tuft); }
    for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2 + 0.3, vlen = 1.1 + (i % 3) * 0.5; const vine = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.02, vlen, 4), leaf(2)); vine.position.set(Math.cos(a) * 3.7, H + 5.4 - vlen / 2, Math.sin(a) * 3.7); g.add(vine); const tip = new THREE.Mesh(new THREE.SphereGeometry(0.17, 6, 5), leaf(0)); tip.position.set(Math.cos(a) * 3.7, H + 5.4 - vlen, Math.sin(a) * 3.7); g.add(tip); }

    // deck with plank seams + support posts + diagonal braces
    const deck = new THREE.Mesh(new THREE.BoxGeometry(DW, 0.3, DW), plank); deck.position.y = H - 0.15; deck.castShadow = true; deck.receiveShadow = true; g.add(deck);
    for (let k = -2; k <= 2; k++) { const ln = new THREE.Mesh(new THREE.BoxGeometry(DW - 0.08, 0.03, 0.06), plankDk); ln.position.set(0, H + 0.01, k * 1.0); g.add(ln); }
    for (const sx of [-e + 0.35, e - 0.35]) for (const sz of [-e + 0.35, e - 0.35]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.17, H, 7), plankDk); p.position.set(sx, H / 2, sz); p.castShadow = true; g.add(p); }
    for (const sx of [-e + 0.35, e - 0.35]) { const br = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, DW - 0.6), plankDk); br.position.set(sx, H * 0.5, 0); br.rotation.x = 0.5; g.add(br); }

    // cabin: warm plank walls, framed closed door, glowing windows w/ flower boxes, a SOLID interior,
    // a gabled shingle roof with eaves + ridge, a smoking chimney and a porch lantern
    const cw = 7, cd = 6, ch = 3.8, czc = -0.4, hw = cw / 2, hd = cd / 2, doorHalf = 0.9, TT = 0.18, wy = H + ch;
    const wmesh = (sx, sz, w, hh, d, yb) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, hh, d), wallM); m.position.set(sx, yb === undefined ? H + hh / 2 : yb, sz); m.castShadow = true; g.add(m); };
    wmesh(0, czc - hd, cw, ch, TT);                       // back
    wmesh(-hw, czc, TT, ch, cd); wmesh(hw, czc, TT, ch, cd);   // sides
    const seg = hw - doorHalf;
    wmesh(-(doorHalf + hw) / 2, czc + hd, seg, ch, TT); wmesh((doorHalf + hw) / 2, czc + hd, seg, ch, TT);  // front flanks
    wmesh(0, czc + hd, doorHalf * 2, ch - 1.9, TT, H + 1.9 + (ch - 1.9) / 2);   // lintel over the door
    // solid interior core (fills the room top-to-deck) so the cabin isn't a hollow shell
    // — skipped for hollow houses (e.g. UPDATES) so someone can actually stand inside
    if (!hollow) { const core = new THREE.Mesh(new THREE.BoxGeometry(cw - 0.34, ch - 0.02, cd - 0.34), new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1, flatShading: true })); core.position.set(0, H + (ch - 0.02) / 2, czc); core.castShadow = true; g.add(core); }
    if (hollow) { const fl = new THREE.Mesh(new THREE.BoxGeometry(cw - 0.3, 0.08, cd - 0.3), plankDk); fl.position.set(0, H + 0.02, czc); fl.receiveShadow = true; g.add(fl); }   // an actual floor to stand on
    // furnish the cabin into a kitchen, bedroom & living room (around the central trunk)
    if (hollow) {
      const woodM = new THREE.MeshStandardMaterial({ color: 0x8a5a30, roughness: 0.85, flatShading: true });
      const dkM = new THREE.MeshStandardMaterial({ color: 0x33373d, roughness: 0.5, metalness: 0.4 });
      const whiteM = new THREE.MeshStandardMaterial({ color: 0xe9e3d4, roughness: 0.9 });
      const redM = new THREE.MeshStandardMaterial({ color: 0xb5443f, roughness: 0.95 });
      const blueM = new THREE.MeshStandardMaterial({ color: 0x3a6a8a, roughness: 0.95 });
      const rugM = new THREE.MeshStandardMaterial({ color: 0x7a3f4a, roughness: 1 });
      const box = (w, h, d, m, x, y, z) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, H + y, czc + z); o.castShadow = true; g.add(o); return o; };
      // 🍳 KITCHEN — back-left: counter, stove with a pot, wall cabinet
      box(2.6, 0.9, 0.7, woodM, -2.1, 0.45, -hd + 0.5);
      box(0.9, 0.9, 0.7, dkM, -0.7, 0.45, -hd + 0.5);
      { const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.2, 0.3, 12), dkM); pot.position.set(-0.7, H + 1.05, czc - hd + 0.5); g.add(pot); }
      box(2.2, 0.6, 0.35, woodM, -2.0, 2.0, -hd + 0.4);
      // 🛏️ BEDROOM — back-right: bed frame, mattress, blanket, pillow, nightstand+lamp
      box(1.9, 0.3, 2.4, woodM, 2.2, 0.15, -hd + 1.5);
      box(1.75, 0.24, 2.25, whiteM, 2.2, 0.42, -hd + 1.5);
      box(1.75, 0.14, 1.5, blueM, 2.2, 0.56, -hd + 2.2);
      box(1.45, 0.22, 0.6, whiteM, 2.2, 0.6, -hd + 0.75);
      box(0.6, 0.6, 0.5, woodM, 3.0, 0.3, -hd + 0.4);
      { const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), glow); lamp.position.set(3.0, H + 0.78, czc - hd + 0.4); g.add(lamp); }
      // 🛋️ LIVING ROOM — front-left: rug, sofa, coffee table (keeper stands front-centre, clear of the trunk)
      box(2.8, 0.05, 2.2, rugM, -1.6, 0.05, hd - 1.6);
      box(2.2, 0.5, 0.85, redM, -1.8, 0.35, hd - 2.2);        // sofa seat
      box(2.2, 0.75, 0.22, redM, -1.8, 0.6, hd - 2.6);        // sofa back
      for (const ax of [-2.8, -0.8]) box(0.22, 0.6, 0.85, redM, ax, 0.5, hd - 2.2);   // sofa arms
      box(1.0, 0.4, 0.7, woodM, -1.6, 0.2, hd - 1.1);         // coffee table
    }
    // door frame + a closed plank slab set flush in the doorway
    for (const sx of [-doorHalf, doorHalf]) { const j = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.9, TT + 0.06), frameM); j.position.set(sx, H + 0.95, czc + hd); g.add(j); }
    { const top = new THREE.Mesh(new THREE.BoxGeometry(doorHalf * 2 + 0.16, 0.12, TT + 0.06), frameM); top.position.set(0, H + 1.9, czc + hd); g.add(top); }
    if (!hollow) { const dg = new THREE.Group(); dg.position.set(-doorHalf + 0.04, H + 0.06, czc + hd); const dwd = doorHalf * 2 - 0.1;
      const slab = new THREE.Mesh(new THREE.BoxGeometry(dwd, 1.8, 0.07), plankDk); slab.position.set(dwd / 2, 0.9, 0); slab.castShadow = true; dg.add(slab);
      for (const sy of [0.5, 0.9, 1.3]) { const pl = new THREE.Mesh(new THREE.BoxGeometry(dwd - 0.06, 0.045, 0.09), frameM); pl.position.set(dwd / 2, sy, 0); dg.add(pl); }
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 8), glow); knob.position.set(dwd - 0.14, 0.9, 0.06); dg.add(knob);
      dg.rotation.y = 0; g.add(dg); }   // closed door (hollow houses leave the doorway open so you can walk in)
    // side windows with muntins + a flower box under each
    for (const sx of [-hw, hw]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(TT + 0.05, 0.78, 0.78), glass); win.position.set(sx, H + 1.4, czc); g.add(win);
      const fr = new THREE.Mesh(new THREE.BoxGeometry(TT + 0.02, 0.1, 0.9), frameM); fr.position.set(sx, H + 1.4, czc); g.add(fr);
      const fr2 = new THREE.Mesh(new THREE.BoxGeometry(TT + 0.02, 0.9, 0.1), frameM); fr2.position.set(sx, H + 1.4, czc); g.add(fr2);
      const off = Math.sign(sx) * 0.13;
      const boxm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.2, 0.92), plankDk); boxm.position.set(sx + off, H + 0.92, czc); g.add(boxm);
      for (let f = 0; f < 4; f++) { const zz = czc - 0.34 + f * 0.225; const fl = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 6), flowerMats[f]); fl.position.set(sx + off, H + 1.06, zz); g.add(fl); const st = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.16, 4), stemMat); st.position.set(sx + off, H + 0.99, zz); g.add(st); }
    }
    // gabled shingle roof (ridge along X) with eave overhang, ridge beam, and gable ends
    const roofRise = 2.3, oh = 0.6, spanZ = hd + oh, slope = Math.hypot(spanZ, roofRise), rtilt = Math.atan2(roofRise, spanZ);
    for (const dir of [1, -1]) { const plane = new THREE.Mesh(new THREE.BoxGeometry(cw + 2 * oh, 0.14, slope), roofM); plane.position.set(0, wy + roofRise / 2, czc + dir * spanZ / 2); plane.rotation.x = dir * rtilt; plane.castShadow = true; g.add(plane); }
    { const ridge = new THREE.Mesh(new THREE.BoxGeometry(cw + 2 * oh + 0.12, 0.17, 0.17), frameM); ridge.position.set(0, wy + roofRise + 0.03, czc); g.add(ridge); }
    for (const sx of [-hw, hw]) { const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([sx, wy, czc - hd, sx, wy, czc + hd, sx, wy + roofRise, czc]), 3)); geo.computeVertexNormals(); g.add(new THREE.Mesh(geo, gableM)); }
    // smoking chimney + warm porch lantern
    const chim = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.05, 0.42), barkDk); chim.position.set(hw - 0.5, wy + 0.85, czc - hd + 0.5); chim.castShadow = true; g.add(chim);
    for (let s = 0; s < 3; s++) { const pf = new THREE.Mesh(new THREE.SphereGeometry(0.16 + s * 0.06, 6, 6), new THREE.MeshStandardMaterial({ color: 0xc2c7cb, transparent: true, opacity: 0.5 - s * 0.13, roughness: 1 })); pf.position.set(hw - 0.5, wy + 1.5 + s * 0.42, czc - hd + 0.5); g.add(pf); }
    const lantern = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.3, 0.2), glow); lantern.position.set(doorHalf + 0.42, H + 1.55, czc + hd + 0.14); g.add(lantern);

    // railings: corner posts + top/mid rails, with a gap at EACH wall centre where a ladder lands
    for (const [x, z] of [[-e, -e], [e, -e], [e, e], [-e, e]]) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.98, 0.09), plankDk); post.position.set(x, H + 0.49, z); g.add(post); }
    const rail = (x1, z1, x2, z2, y) => { const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz); const r = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, len), plank); r.position.set((x1 + x2) / 2, y, (z1 + z2) / 2); r.rotation.y = Math.atan2(dx, dz); g.add(r); };
    const gH = TH_LADW / 2 + 0.2;   // half-width of the ladder opening at each edge centre
    for (const y of [H + 0.92, H + 0.5]) {
      rail(-e, e, -gH, e, y); rail(gH, e, e, e, y);          // front (+z)
      rail(-e, -e, -gH, -e, y); rail(gH, -e, e, -e, y);      // back (-z)
      rail(e, -e, e, -gH, y); rail(e, gH, e, e, y);          // right (+x)
      rail(-e, -e, -e, -gH, y); rail(-e, gH, -e, e, y);      // left (-x)
    }

    // a REAL climbable ladder up the centre of EACH wall — face any wall and press W to climb
    const ladderOnWall = (ex, ez, along) => {
      for (const o of [-TH_LADW / 2, TH_LADW / 2]) {
        const r2 = new THREE.Mesh(new THREE.BoxGeometry(0.09, H + 0.5, 0.09), plankDk);
        r2.position.set(along === 'x' ? ex + o : ex, (H + 0.5) / 2, along === 'z' ? ez + o : ez); r2.castShadow = true; g.add(r2);
      }
      for (let yr = 0.35; yr < H + 0.35; yr += 0.42) {
        const rung = new THREE.Mesh(new THREE.BoxGeometry(along === 'x' ? TH_LADW + 0.12 : 0.12, 0.07, along === 'z' ? TH_LADW + 0.12 : 0.12), plank);
        rung.position.set(ex, yr, ez); rung.castShadow = true; g.add(rung);
      }
    };
    ladderOnWall(0, e + 0.1, 'x');    // front
    ladderOnWall(0, -e - 0.1, 'x');   // back
    ladderOnWall(e + 0.1, 0, 'z');    // right
    ladderOnWall(-e - 0.1, 0, 'z');   // left

    // warm string lights sagging along the two side rails
    for (const sx of [-e, e]) for (let i = 0; i <= 6; i++) { const t = i / 6; const b = new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 6), bulbMats[i % bulbMats.length]); b.position.set(sx, H + 0.9 - Math.sin(t * Math.PI) * 0.14, -e + t * DW); g.add(b); }

    if (label) { const s = makeSign(label); s.position.set(0, H + 1.4, DW / 2 + 0.3); g.add(s); }   // on the front of the deck, clear of the canopy
    return g;
  }

  // register a tree house's deck + ramp as walkable platforms (world-space, rotated by ry)
  function registerTreehousePlats(tx, tz, ry) {
    const cs = Math.cos(ry), sn = Math.sin(ry), e = TH_DW / 2;
    lobbyPlats.push({ cx: tx, cz: tz, cos: cs, sin: sn, x0: -e, x1: e, z0: -e, z1: e, y: TH_H });                       // deck
    const hw = TH_LADW / 2 + 0.4;   // climbable ladder column at the centre of each wall
    lobbyPlats.push({ cx: tx, cz: tz, cos: cs, sin: sn, x0: -hw, x1: hw, z0: e - 0.25, z1: e + 0.75, ladder: true, top: TH_H });      // front
    lobbyPlats.push({ cx: tx, cz: tz, cos: cs, sin: sn, x0: -hw, x1: hw, z0: -e - 0.75, z1: -e + 0.25, ladder: true, top: TH_H });    // back
    lobbyPlats.push({ cx: tx, cz: tz, cos: cs, sin: sn, x0: e - 0.25, x1: e + 0.75, z0: -hw, z1: hw, ladder: true, top: TH_H });      // right
    lobbyPlats.push({ cx: tx, cz: tz, cos: cs, sin: sn, x0: -e - 0.75, x1: -e + 0.25, z0: -hw, z1: hw, ladder: true, top: TH_H });    // left
  }

  // solid cabin walls: sample points along the 4 cabin walls (doorway left open) and store
  // world-space collider circles so you can't walk through the cabin once you're up on the deck.
  function registerTreehouseWalls(th) {
    const hw = 3.5, czc = -0.4, hd = 3, zBack = czc - hd, zFront = czc + hd, doorHalf = 0.95, STEP = 0.5;   // cabin footprint (cw 7 × cd 6)
    const pts = [];
    const seg = (x0, z0, x1, z1) => { const len = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(len / STEP)); for (let i = 0; i <= n; i++) { const t = i / n; pts.push([x0 + (x1 - x0) * t, z0 + (z1 - z0) * t]); } };
    seg(-hw, zBack, hw, zBack);                 // back wall
    seg(-hw, zBack, -hw, zFront);               // left wall
    seg(hw, zBack, hw, zFront);                 // right wall
    seg(-hw, zFront, -doorHalf, zFront);        // front-left flank (doorway open in the middle)
    seg(doorHalf, zFront, hw, zFront);          // front-right flank
    th.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    for (const p of pts) { v.set(p[0], TH_H, p[1]); th.localToWorld(v); lobbyWalls.push({ x: v.x, z: v.z, r: 0.38 }); }
  }

  // the ladder column the player is standing in (if any) — lets them climb straight up/down
  function ladderAt(x, z) {
    for (const pl of lobbyPlats) {
      if (!pl.ladder) continue;
      const dx = x - pl.cx, dz = z - pl.cz;
      const lx = pl.cos * dx - pl.sin * dz, lz = pl.sin * dx + pl.cos * dz;
      if (lx >= pl.x0 && lx <= pl.x1 && lz >= pl.z0 && lz <= pl.z1) return pl;
    }
    return null;
  }

  // highest walkable surface (deck/ramp) under (x,z) reachable from feetY; ground (0) otherwise
  function lobbyStand(x, z, feetY) {
    let best = 0; const STEP = 0.7;
    for (const pl of lobbyPlats) {
      const dx = x - pl.cx, dz = z - pl.cz;
      const lx = pl.cos * dx - pl.sin * dz, lz = pl.sin * dx + pl.cos * dz;
      if (lx < pl.x0 || lx > pl.x1 || lz < pl.z0 || lz > pl.z1) continue;
      const surf = pl.ramp ? pl.yLow + (pl.yHigh - pl.yLow) * clamp((lz - pl.z0) / (pl.z1 - pl.z0), 0, 1) : pl.y;
      if (surf <= feetY + STEP && surf > best) best = surf;
    }
    // the perimeter wall-top walkway (a ring band) — only reachable once you've climbed up
    const rr = Math.hypot(x, z);
    if (rr > WALL_R - 3.5 && rr < WALL_R + 1.2 && WALL_TOP_Y <= feetY + STEP && WALL_TOP_Y > best) best = WALL_TOP_Y;
    return best;
  }

  // the single glowing PLAY square you run onto to open the start screen
  function makePad(label) {
    label = String(label == null ? 'PLAY' : label);
    const g = new THREE.Group();
    const S = 2.8;                                   // the one Play box is big & obvious
    const base = new THREE.Mesh(new THREE.BoxGeometry(S, 0.14, S),
      new THREE.MeshStandardMaterial({ color: 0x22301a, roughness: 0.85, flatShading: true }));
    base.position.y = 0.07; g.add(base);
    const glow = new THREE.Mesh(new THREE.BoxGeometry(S * 0.85, 0.07, S * 0.85),
      new THREE.MeshStandardMaterial({ color: 0x36e05a, emissive: 0x36e05a, emissiveIntensity: 1.0, roughness: 0.4, transparent: true, opacity: 0.92 }));
    glow.position.y = 0.15; g.add(glow);
    const gold = new THREE.MeshStandardMaterial({ color: 0xc9a24a, metalness: 0.6, roughness: 0.35 });
    const h = S / 2 - 0.05;
    for (const sx of [-h, h]) for (const sz of [-h, h]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.6, 6), gold); p.position.set(sx, 0.3, sz); g.add(p); }
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128;
    const c = cv.getContext('2d'); const fs = label.length > 2 ? 64 : 92;
    c.font = "bold " + fs + "px 'Trebuchet MS',sans-serif"; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.lineWidth = 9; c.strokeStyle = 'rgba(6,20,26,.9)'; c.strokeText(label, 128, 70);
    c.fillStyle = '#eaffff'; c.fillText(label, 128, 70);
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthTest: false }));
    spr.scale.set(2.4, 1.2, 1); spr.position.y = 1.7; g.add(spr);
    g.userData.glow = glow;
    return g;
  }

  const fmt = (s) => { s = Math.max(0, Math.ceil(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

  // (the old top party bar is gone — the ∞ START box arms a 2:00 timer instead)
  // floating countdown (top-centre) — the party bar is gone
  function updateTimerUI() {
    if (!timerEl) return;
    if (partyRunning) {
      timerEl.style.display = 'block';
      const bi = (W.net && W.net.hubBoxInfo) ? W.net.hubBoxInfo(myBox) : { count: 0 };
      const inBox = bi.count + 1;
      const left = fmt(partyEnd - performance.now() / 1000);
      timerEl.innerHTML = '👥 <b style="color:#bfffca">' + inBox + ' / ' + partySize + '</b> in box · ⏳ <b style="color:#8fe6ff;font-size:19px">' + left +
        '</b> · <b style="color:#8fd36a">Enter</b> start · <b style="color:#ff9a9a">J</b> leave';
    } else { timerEl.style.display = 'none'; }
  }
  // paint one small box's glow: cyan=open customise spot, green=the one you're standing in
  function paintPad(p, i, hovered) {
    const m = p.mesh && p.mesh.userData.glow; if (!m) return;
    if (i === curPad) { m.material.color.setHex(0x36e05a); m.material.emissive.setHex(0x36e05a); m.material.emissiveIntensity = hovered ? 2.0 : 1.2; }
    else { m.material.color.setHex(0x2bd4ff); m.material.emissive.setHex(0x2bd4ff); m.material.emissiveIntensity = hovered ? 1.9 : 0.7; }
  }
  function refreshActive() { pads.forEach((p) => { p.active = confirmed; }); }   // boxes open once you've customised
  function applyPadStates() { refreshActive(); pads.forEach((p, i) => paintPad(p, i, false)); }
  function startCountdown(sec) {
    if (partyRunning) return;
    partyRunning = true; partyEnd = performance.now() / 1000 + sec;
    updateTimerUI();
  }

  // --- Auto customise on entry: name + look, then CONFIRM ---
  function openCustomise() {
    const menu = document.getElementById('menu'); if (!menu) return;
    let t = document.getElementById('lobbyTag');
    if (!t) { t = document.createElement('div'); t.id = 'lobbyTag'; t.style.cssText = 'font:bold 16px "Trebuchet MS",sans-serif;color:#8fe6ff;letter-spacing:1px;margin-bottom:4px;'; menu.insertBefore(t, menu.firstChild); }
    t.textContent = '🙂 CUSTOMISE YOUR HERO — name & look';
    let b = document.getElementById('lobbySubmit');
    if (!b) {
      b = document.createElement('button'); b.id = 'lobbySubmit'; b.className = 'btn';
      b.style.cssText = 'background:#3c7a2c;border:2px solid #8fd36a;color:#fff;font:bold 15px "Trebuchet MS",sans-serif;border-radius:9px;padding:8px 18px;margin-top:8px;cursor:pointer;';
      menu.appendChild(b);
    }
    b.textContent = '✓ CONFIRM'; b.onclick = confirmLook;
    toggleMenu(true);
    const ni = document.getElementById('nameInput'); if (ni) setTimeout(() => { try { ni.focus(); ni.select(); } catch (e) {} }, 40);
  }
  // --- The ONE Play box: step in → show the classic start screen (name/look + Solo/Host/Join) ---
  let playOpen = false;
  function ovEl(sel, disp) { const ov = document.getElementById('startOverlay'); if (!ov) return; const e = ov.querySelector(sel); if (e) e.style.display = disp; }
  function ensureBackBtn() {
    const menu = document.getElementById('menu'); if (!menu) return;
    let bb = document.getElementById('lobbyBackBtn');
    if (!bb) {
      bb = document.createElement('button'); bb.id = 'lobbyBackBtn'; bb.textContent = '‹ Back to lobby';
      bb.style.cssText = 'background:none;border:none;color:#8fbfff;font:bold 13px "Trebuchet MS",sans-serif;cursor:pointer;margin-top:4px;';
      bb.onclick = closePlayScreen; menu.appendChild(bb);
    }
    bb.style.display = '';
  }
  function openPlayScreen() {
    if (playOpen) return; playOpen = true; confirmed = true;
    const ov = document.getElementById('startOverlay'); if (!ov) return;
    ov.classList.remove('lobby');
    ovEl('h1', ''); ovEl('p', ''); ovEl('.keys', '');
    const menu = document.getElementById('menu'); if (menu) menu.style.display = '';
    const lt = document.getElementById('lobbyTag'); if (lt) lt.style.display = 'none';
    const ls = document.getElementById('lobbySubmit'); if (ls) ls.style.display = 'none';
    ['soloBtn', 'hostBtn'].forEach((id) => { const b = document.getElementById(id); if (b) b.style.display = ''; });
    const jr = document.querySelector('#menu .joinrow'); if (jr) jr.style.display = '';
    ensureBackBtn();
    if (document.pointerLockElement) document.exitPointerLock();
    const ni = document.getElementById('nameInput'); if (ni) setTimeout(() => { try { ni.focus(); ni.select(); } catch (e) {} }, 40);
  }
  function closePlayScreen() {
    if (!playOpen) return; playOpen = false;
    const ov = document.getElementById('startOverlay'); if (!ov) return;
    ov.classList.add('lobby');
    ovEl('h1', 'none'); ovEl('p', 'none'); ovEl('.keys', 'none');
    const menu = document.getElementById('menu'); if (menu) menu.style.display = 'none';
    ['soloBtn', 'hostBtn'].forEach((id) => { const b = document.getElementById(id); if (b) b.style.display = 'none'; });
    const jr = document.querySelector('#menu .joinrow'); if (jr) jr.style.display = 'none';
    const bb = document.getElementById('lobbyBackBtn'); if (bb) bb.style.display = 'none';
    curPad = -1;
    if (canvas) { try { canvas.focus(); canvas.requestPointerLock(); } catch (e) {} }
  }
  function confirmLook() {
    const ni = document.getElementById('nameInput');
    if (ni && !ni.value.trim()) { if (W.hud && W.hud.toast) W.hud.toast('✍️ Type a name first!'); try { ni.focus(); } catch (e) {} return; }
    confirmed = true; toggleMenu(false); applyPadStates();
    if (hint) hint.innerHTML = HINT_HTML;
  }

  // --- Numbered boxes: walk into one -> pick how many players (1-5) -> 30s countdown -> start ---
  function makeCountPicker() {
    countEl = document.createElement('div');
    countEl.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:13;display:none;text-align:center;' +
      'background:rgba(14,20,12,.96);border:2px solid #8fd36a;border-radius:14px;padding:16px 22px;' +
      "font:bold 15px 'Trebuchet MS',sans-serif;color:#eaf4dd;box-shadow:0 14px 44px rgba(0,0,0,.6);";
    let btns = '';
    for (let n = 1; n <= 5; n++) btns += '<button data-count="' + n + '" style="width:54px;height:54px;margin:4px;font-size:24px;font-weight:bold;background:#2a3320;border:2px solid #6f8a3a;border-radius:10px;color:#eaffe0;cursor:pointer;">' + n + '</button>';
    countEl.innerHTML = '<div style="font-size:17px;color:#8fd36a;margin-bottom:10px;">🔒 HOW MANY PLAYERS?</div><div>' + btns + '</div><div style="font-size:11px;color:#9fb488;margin-top:8px;">press <b>1–5</b> to start a 30s countdown · press <b style="color:#ff9a9a">J</b> to leave the box</div>';
    countEl.querySelectorAll('button[data-count]').forEach((b) => { b.onclick = () => pickCount(+b.dataset.count); });
    document.body.appendChild(countEl);
  }
  function openCountPicker(idx) {
    if (partyRunning || !confirmed) return;      // customise first, and don't reopen once counting down
    lockedIn = true; joined = 1;                 // stepping in the box locks you in — you can't walk out until you press J
    myBox = (idx == null ? 9 : idx);             // which box (numbered pad index, or 9 = the ∞ box)
    if (W.net && W.net.setHubBox) W.net.setHubBox(myBox, false);
    if (document.pointerLockElement) document.exitPointerLock();
    // if someone in this box is already hosting a party, join them instead of picking a count
    const info = (W.net && W.net.hubBoxInfo) ? W.net.hubBoxInfo(myBox) : { count: 0, hosted: false, names: [] };
    if (info.hosted) { enterJoinWait(info); return; }
    joinWait = false;
    countOpen = true; if (countEl) countEl.style.display = 'block';
    if (hint) hint.innerHTML = '🔒 <b>Locked in the box</b> — pick players <b>1</b>–<b>5</b>, or press <b style="color:#ff9a9a">J</b> to leave';
  }
  // Someone else in this box already started a party — wait for them to launch it.
  function enterJoinWait(info) {
    joinWait = true; countOpen = false; if (countEl) countEl.style.display = 'none';
    const who = (info && info.names && info.names[0]) ? info.names[0] : 'a friend';
    if (hint) hint.innerHTML = '👥 <b>In ' + who + '’s party</b> — waiting for the host to start… (press <b style="color:#ff9a9a">J</b> to leave)';
    if (W.hud && W.hud.toast) W.hud.toast('👥 Joined the party in this box — waiting for the host…');
  }
  function closeCountPicker() {
    countOpen = false; if (countEl) countEl.style.display = 'none';
    if (hint && !partyRunning && !lockedIn) hint.innerHTML = HINT_HTML;
  }
  // press J while locked in a box — leave the party: unlock, cancel the countdown, walk back into a box to play
  function leaveParty() {
    if (!lockedIn) return;
    lockedIn = false; joined = 0; partyRunning = false;
    myBox = -1; joinWait = false; coopStarting = false;
    if (W.net && W.net.setHubBox) W.net.setHubBox(-1, false);
    closeCountPicker(); updateTimerUI();
    if (W.hud && W.hud.toast) W.hud.toast('🚪 You left the party — step back into a box to play');
    if (hint) hint.innerHTML = '🚪 <b>You left the party</b> — walk back into a <b style="color:#8fe6ff">box</b> to play';
  }
  function pickCount(n) {
    if (!countOpen) return;
    partySize = n; closeCountPicker();
    if (n === 1) { if (W.hud && W.hud.toast) W.hud.toast('🎮 Solo — entering the forest…'); startGame(); return; }   // 1 player -> start instantly
    if (W.net && W.net.setHubBox) W.net.setHubBox(myBox, true);   // I'm hosting this box's party — friends who step in now can join
    startCountdown(30);
    if (W.hud && W.hud.toast) W.hud.toast('👥 Box open for ' + n + ' — friends can walk in! Starts when full or in 30s.');
    if (hint) hint.innerHTML = '⏳ <b>Starting in 30s…</b> (press <b>Enter</b> to start now)';
  }

  // --- the ∞ JOIN BOX at the back: the Animal-Hostal start zone (first player arms a 2:00 timer, host starts anytime) ---

  // --- the infinite-capacity JOIN BOX at the back of the clearing ---
  function paintBoxCount() {
    if (!boxCountCanvas) return;
    const c = boxCountCanvas.getContext('2d'); c.clearRect(0, 0, 256, 92);
    c.font = "bold 46px 'Trebuchet MS',sans-serif"; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.lineWidth = 8; c.strokeStyle = 'rgba(6,20,26,.9)'; c.strokeText('👥 ' + boxCount, 128, 46);
    c.fillStyle = '#bfffca'; c.fillText('👥 ' + boxCount, 128, 46);
    if (boxCountTex) boxCountTex.needsUpdate = true;
  }
  function makeJoinBox() {
    const g = new THREE.Group(); g.position.set(BOX.x, 0, BOX.z);
    const woodM = new THREE.MeshStandardMaterial({ color: 0x9c6631, roughness: 0.9, flatShading: true });
    const woodDk = new THREE.MeshStandardMaterial({ color: 0x6f4622, roughness: 1, flatShading: true });
    const glowM = new THREE.MeshStandardMaterial({ color: 0x36e05a, emissive: 0x36e05a, emissiveIntensity: 0.9, roughness: 0.4, transparent: true, opacity: 0.85 });
    const w = BOX.w, d = BOX.d, wallH = 0.95, t = 0.18;
    const floor = new THREE.Mesh(new THREE.BoxGeometry(w - 0.24, 0.08, d - 0.24), glowM); floor.position.y = 0.12; g.add(floor);
    const rim = new THREE.Mesh(new THREE.BoxGeometry(w, 0.18, d), woodDk); rim.position.y = 0.09; g.add(rim);
    const wall = (x, z, wl, dl) => { const m = new THREE.Mesh(new THREE.BoxGeometry(wl, wallH, dl), woodM); m.position.set(x, wallH / 2 + 0.18, z); m.castShadow = true; g.add(m); };
    wall(0, -d / 2, w, t);                                  // back
    wall(-w / 2, 0, t, d); wall(w / 2, 0, t, d);            // sides
    const stub = (w - 2.6) / 2;                             // front, with a wide entrance (open toward the plaza)
    wall(-(1.3 + stub / 2), d / 2, stub, t); wall(1.3 + stub / 2, d / 2, stub, t);
    for (const sx of [-w / 2, w / 2]) for (const sz of [-d / 2, d / 2]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, wallH + 0.6, 7), woodDk); p.position.set(sx, (wallH + 0.6) / 2 + 0.18, sz); p.castShadow = true; g.add(p); }
    // header sign + live player count floating over the box
    const lab = makeSign('▶ START · ∞ PLAYERS'); lab.position.set(0, 3.1, -d / 2 - 0.05); lab.scale.set(4.2, 1.25, 1); g.add(lab);
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 92; boxCountCanvas = cv;
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthTest: false }));
    boxCountTex = spr.material.map; spr.scale.set(3.0, 1.08, 1); spr.position.set(0, 2.15, 0); g.add(spr);
    paintBoxCount();
    return g;
  }
  function enterStartZone() {                         // ∞ box = Animal-Hostal start zone
    boxCount = 1; paintBoxCount();
    if (!partyRunning) { partyLen = 120; startParty(); if (W.hud && W.hud.toast) W.hud.toast('⏳ 2:00 countdown started — press Enter to START now'); }
    if (hint) hint.innerHTML = '📦 <b>In the START box</b> — press <b style="color:#8fd36a">Enter</b> to begin now · game auto-starts when the timer ends';
  }
  function leaveStartZone() { boxCount = 0; paintBoxCount(); if (hint && !menuOpen) hint.innerHTML = HINT_HTML; }

  // A medieval-but-foresty perimeter wall ringing the lobby clearing: a stone curtain
  // wall with battlements, round guard towers (conical roofs + green pennants), a
  // sharpened-log palisade along the base, and mossy patches.
  function makeLobbyWall() {
    const g = new THREE.Group();
    const R = 60, H = 9, N = 56;
    const stone = new THREE.MeshStandardMaterial({ color: 0x7a7f86, roughness: 1, flatShading: true });
    const stoneDk = new THREE.MeshStandardMaterial({ color: 0x565b62, roughness: 1, flatShading: true });
    const wood = new THREE.MeshStandardMaterial({ color: 0x5a3d22, roughness: 1, flatShading: true });
    const woodDk = new THREE.MeshStandardMaterial({ color: 0x3f2a18, roughness: 1, flatShading: true });
    const moss = new THREE.MeshStandardMaterial({ color: 0x4a7a35, roughness: 1, flatShading: true });
    const pennant = new THREE.MeshStandardMaterial({ color: 0x2f7a3a, roughness: 1, flatShading: true });
    const roofM = new THREE.MeshStandardMaterial({ color: 0x5a3b2a, roughness: 1, flatShading: true });
    const pt = (a) => [Math.cos(a) * R, Math.sin(a) * R];
    // --- stone curtain wall, segment by segment around the circle ---
    for (let i = 0; i < N; i++) {
      const a0 = (i / N) * Math.PI * 2, a1 = ((i + 1) / N) * Math.PI * 2;
      const [x0, z0] = pt(a0), [x1, z1] = pt(a1);
      const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, len = Math.hypot(x1 - x0, z1 - z0) + 0.6;
      const ang = Math.atan2(x1 - x0, z1 - z0);
      const seg = new THREE.Mesh(new THREE.BoxGeometry(2.4, H, len), stone); seg.position.set(mx, H / 2, mz); seg.rotation.y = ang; seg.castShadow = true; g.add(seg);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.5, len), stoneDk); cap.position.set(mx, H + 0.25, mz); cap.rotation.y = ang; g.add(cap);
      for (const f of [0.28, 0.72]) {                                  // two merlons (crenellations) per segment
        const [cx, cz] = pt(a0 + (a1 - a0) * f);
        const mer = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.1, len * 0.28), stone); mer.position.set(cx, H + 0.95, cz); mer.rotation.y = ang; g.add(mer);
      }
      if (i % 3 === 0) {                                               // mossy overgrowth
        const ms = new THREE.Mesh(new THREE.BoxGeometry(2.6, rnd(1.2, 2.6), rnd(1.6, 4)), moss);
        ms.position.set(mx * 0.996, rnd(1.2, 3.5), mz * 0.996); ms.rotation.y = ang; g.add(ms);
      }
    }
    // --- round guard towers every 45°: conical roof + green pennant + log band ---
    for (let t = 0; t < 8; t++) {
      const a = (t / 8) * Math.PI * 2 + Math.PI / 8;
      const x = Math.cos(a) * R, z = Math.sin(a) * R, TH = H + 4;
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.7, TH, 10), stone); tower.position.set(x, TH / 2, z); tower.castShadow = true; g.add(tower);
      for (let k = 0; k < 8; k++) { const ka = (k / 8) * Math.PI * 2; const mer = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.1, 1.0), stone); mer.position.set(x + Math.cos(ka) * 3.35, TH + 0.5, z + Math.sin(ka) * 3.35); g.add(mer); }
      const roof = new THREE.Mesh(new THREE.ConeGeometry(4.2, 4.6, 10), roofM); roof.position.set(x, TH + 2.7, z); roof.castShadow = true; g.add(roof);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 3, 6), woodDk); pole.position.set(x, TH + 6.0, z); g.add(pole);
      const flag = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.0, 1.7), pennant); flag.position.set(x, TH + 6.4, z + 0.95); g.add(flag);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 4.0, 1.5, 10), wood); band.position.set(x, 0.95, z); g.add(band);
    }
    // --- sharpened-log palisade hugging the inside of the wall (forest fortress look) ---
    const PR = R - 2.3, PN = 90;
    for (let i = 0; i < PN; i++) {
      const a = (i / PN) * Math.PI * 2, x = Math.cos(a) * PR, z = Math.sin(a) * PR;
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.5, 3.4, 6), wood); log.position.set(x, 1.7, z); g.add(log);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.5, 0.8, 6), woodDk); tip.position.set(x, 3.6, z); g.add(tip);
    }
    return g;
  }

  function build() {
    group = new THREE.Group();
    const ground = new THREE.Mesh(new THREE.CircleGeometry(240, 40), new THREE.MeshStandardMaterial({ color: 0x4f9040, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2; group.add(ground);
    const plaza = new THREE.Mesh(new THREE.CylinderGeometry(9, 9.4, 0.3, 44), new THREE.MeshStandardMaterial({ color: 0xcbbf9c, roughness: 1, flatShading: true }));
    plaza.position.y = 0.15; group.add(plaza);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(9, 0.28, 8, 44), new THREE.MeshStandardMaterial({ color: 0xc9a24a, metalness: 0.6, roughness: 0.35 }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.3; group.add(ring);
    // ONE big PLAY box in the middle — walk in to open the start screen
    pads = [];
    { const px = 0, pz = 5.5;
      const pad = makePad('PLAY'); pad.position.set(px, 0.2, pz); group.add(pad);
      pads.push({ mesh: pad, x: px, z: pz, active: true, half: 1.4 });
    }
    inBox = false; boxCount = 0;
    // 4 tree houses ringing the clearing, ramps + signs facing inward
    const labels = ['UPDATES', 'TALENTS', 'CLASSES', 'CHAPTER'];   // house 0 = version picker · 1 = talents · 2 = class shop · 3 = the story house
    // a unique palette per tree house so all four look distinct
    const THEMES = [
      { wall: 0x7f8f58, roof: 0x3f5a30, frame: 0x45502c, plank: 0x8a7a42, leaf: [0x6a7a3a, 0x7f8f44, 0x5a6b2e, 0x8a9a4e], glow: 0xfff0c0, glowE: 0xffd86a },                                                    // UPDATES — ranger green
      { wall: 0x9a8fb8, roof: 0x4a2f6a, frame: 0x3a2a55, plank: 0x7a6a94, leaf: [0x6a5a8a, 0x7a6a9a, 0x5a4a7a, 0x8a7ab0], glass: 0xd8c0ff, glassE: 0x6a4a9a, glow: 0xe0b8ff, glowE: 0xb070ff, bulbs: [0xc78fff, 0x8fb0ff, 0xe0a0ff, 0xa080ff], flowers: [0xc78fff, 0x8fb0ff, 0xe0a0ff, 0xf0d0ff] },   // TALENTS — arcane purple
      { wall: 0x9aa2ac, roof: 0x3a4a5c, frame: 0x44505c, plank: 0x7a8088, leaf: [0x2f6b4a, 0x3a7a54, 0x286040, 0x429660], glass: 0xcfe6ff, glassE: 0x3a6b80, glow: 0xcfe6ff, glowE: 0x8fc0ff, bulbs: [0x8fe6ff, 0xbfd0ff, 0xa0f0ff, 0x9fb4ff] },   // CLASSES — stone wolf-den
      { wall: 0xe2d2a4, roof: 0x7a2f2f, frame: 0x6a4a2a, plank: 0xb08a50, leaf: [0xc9962e, 0xd8a840, 0xb07a24, 0xe0b84a], glow: 0xffe08a, glowE: 0xffc040, flowers: [0xffd54a, 0xff9a4a, 0xffe08a, 0xffb060], bulbs: [0xffd36b, 0xffb060, 0xffe08a, 0xff9a6b] },   // CHAPTER — warm library amber
    ];
    lobbyPlats = []; lobbyWalls = []; familyActors = [];
    for (let i = 0; i < 4; i++) {
      // (all 4 slots now hold a tree house)
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const tx = Math.cos(a) * 15, tz = Math.sin(a) * 15;
      const th = makeTreehouse(labels[i], true, THEMES[i]);   // all houses are hollow so their keeper stands INSIDE
      th.position.set(tx, 0, tz);
      const ry = Math.atan2(-tx, -tz);        // ramp/front faces the centre
      th.rotation.y = ry;
      registerTreehousePlats(tx, tz, ry);     // deck + ramp become climbable
      registerTreehouseWalls(th);             // cabin walls become solid
      group.add(th);
      if (i === 0) {                          // UPDATES house: the Update Keeper stands on its deck
        const dl = Math.hypot(tx, tz) || 1;
        const bx = tx - tx / dl * 1.6, bz = tz - tz / dl * 1.6;   // standing INSIDE the hollow cabin, past the doorway
        banditPos = { x: bx, z: bz }; banditBaseY = TH_H;
        bandit = makeBandit();
        bandit.position.set(bx, TH_H, bz);
        bandit.rotation.y = Math.atan2(-bx, -bz);   // face the centre (where the player climbs up)
        group.add(bandit);
      }
      if (i === 1) {                          // TALENTS house: the Talented Werewolf stands INSIDE
        const dl = Math.hypot(tx, tz) || 1;
        const rx = tx - tx / dl * 1.6, rz = tz - tz / dl * 1.6;
        werePos = { x: rx, z: rz }; wereBaseY = TH_H;
        were = makeWerewolf();
        were.position.set(rx, TH_H, rz);
        were.rotation.y = Math.atan2(-rx, -rz);
        group.add(were);
      }
      if (i === 2) {                          // CLASSES house: the class-shop wolf stands INSIDE the cabin
        const dl = Math.hypot(tx, tz) || 1;
        const wx = tx - tx / dl * 1.6, wz = tz - tz / dl * 1.6;   // past the doorway, inside the hollow cabin
        wolfPos = { x: wx, z: wz }; wolfBaseY = TH_H;
        wolf = makeWolf();
        wolf.position.set(wx, TH_H, wz);
        wolf.rotation.y = Math.atan2(-wx, -wz);
        group.add(wolf);
        // 🐾 the wolf's FAMILY lives here too — a mate cooking in the kitchen & a pup on the rug
        const mate = makeWolf(); mate.scale.setScalar(0.92); mate.position.set(-2.1, TH_H, -2.0); mate.rotation.y = -0.3; th.add(mate);
        const pup = makeWolf(); pup.scale.setScalar(0.5); pup.position.set(-1.2, TH_H, 0.9); pup.rotation.y = 0.6; th.add(pup);
        familyActors = [
          { obj: mate, baseY: TH_H, baseRotY: -0.3, kind: 'cook', phase: 0 },
          { obj: pup, baseY: TH_H, baseRotY: 0.6, kind: 'play', phase: 1.5 },
        ];
      }
      if (i === 3) {                          // CHAPTER house: the Lorekeeper stands INSIDE, in the old VEHICLES spot
        const dl = Math.hypot(tx, tz) || 1;
        const sx2 = tx - tx / dl * 1.6, sz2 = tz - tz / dl * 1.6;
        scholarPos = { x: sx2, z: sz2 }; scholarBaseY = TH_H;
        scholar = makeBob();
        scholar.position.set(sx2, TH_H, sz2);
        scholar.rotation.y = Math.atan2(-sx2, -sz2);
        group.add(scholar);
      }
    }
    // a ring of backdrop trees — capped at r≈100 (you can only reach r≈57; the wall is at 60).
    // perf: far fewer trees than before (the old r→230 field made ~1,700 trees = thousands of meshes).
    for (let r = 13; r < 100; r += 7) {
      const n = Math.max(6, Math.floor(r * 0.3));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + rnd(-0.35, 0.35), rr = r + rnd(-3, 3);
        const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
        const rr2 = Math.hypot(x, z);
        if (rr2 < 12) continue;
        if (rr2 > 54 && rr2 < 67) continue;   // keep the tree ring clear of the perimeter wall
        group.add(makeTree(x, z, rnd(0.8, 1.9)));
      }
    }
    group.add(makeLobbyWall());                 // medieval + foresty perimeter wall
    // no hollow / see-through walls anywhere in the lobby — double-side every mesh material
    group.traverse((o) => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) { if (m && 'side' in m && m.side !== THREE.BackSide) m.side = THREE.DoubleSide; }
    });
    scene.add(group);
    hemi = new THREE.HemisphereLight(0xbfe0ff, 0x4a6b35, 1.05); scene.add(hemi);
    sun = new THREE.DirectionalLight(0xfff1d0, 1.15); sun.position.set(60, 130, 40); scene.add(sun);
    scene.background = new THREE.Color(0x9fd3ef);
    scene.fog = new THREE.FogExp2(0x9fd3ef, 0.0072);
    cam.rotation.order = 'YXZ';
  }

  function makeHint() {
    hint = document.createElement('div');
    hint.style.cssText = 'position:fixed;left:50%;bottom:26px;transform:translateX(-50%);z-index:12;' +
      'background:rgba(12,16,10,.66);border:2px solid rgba(150,180,110,.5);border-radius:12px;padding:9px 16px;' +
      "font:bold 14px 'Trebuchet MS',sans-serif;color:#eaf4dd;text-shadow:0 1px 2px #000;text-align:center;" +
      'backdrop-filter:blur(2px);pointer-events:none;white-space:nowrap;';
    hint.innerHTML = HINT_HTML;
    document.body.appendChild(hint);
  }

  // the "[F] Talk to the Update Keeper" prompt, shown when you're up on his deck
  function makeFPrompt() {
    fPrompt = document.createElement('div');
    fPrompt.style.cssText = 'position:fixed;left:50%;bottom:78px;transform:translateX(-50%);z-index:13;display:none;' +
      'background:rgba(20,32,16,.9);border:2px solid #8fd36a;border-radius:12px;padding:8px 16px;' +
      "font:bold 15px 'Trebuchet MS',sans-serif;color:#eaffe0;text-shadow:0 1px 2px #000;white-space:nowrap;pointer-events:none;";
    fPrompt.innerHTML = 'Press <b style="background:#2a3320;border:1px solid #8fd36a;border-radius:5px;padding:0 7px;">F</b> to talk to the 🛡️ <b>Update Keeper</b>';
    document.body.appendChild(fPrompt);
  }

  // floating 2:00 countdown (top-centre) — appears once someone's armed it in the ∞ START box
  function makeTimerUI() {
    timerEl = document.createElement('div');
    timerEl.style.cssText = 'position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:12;display:none;' +
      'background:rgba(12,16,10,.82);border:2px solid #8fd36a;border-radius:12px;padding:8px 18px;text-align:center;' +
      "font:bold 15px 'Trebuchet MS',sans-serif;color:#eaf4dd;text-shadow:0 1px 2px #000;cursor:pointer;";
    timerEl.onclick = () => { if (partyRunning) beginParty(); };   // click the timer to start now too
    document.body.appendChild(timerEl);
  }

  function toggleMenu(openState) {
    menuOpen = (openState === undefined) ? !menuOpen : openState;
    const menu = document.getElementById('menu');
    if (menu) menu.style.display = menuOpen ? '' : 'none';
    if (hint) hint.style.display = menuOpen ? 'none' : '';
    if (menuOpen && document.pointerLockElement) document.exitPointerLock();
  }

  function startGame(legacy) {
    if (started || starting) return; starting = true;
    W.LEGACY = !!legacy;        // v0.0 launcher passes true -> world/enemies build the bare legacy mode
    const ni = document.getElementById('nameInput'); if (ni && !ni.value.trim()) ni.value = 'Player';   // never block the start
    const vt = document.getElementById('verTag'); if (vt) vt.textContent = legacy ? 'v0.0' : 'v1.10';
    if (document.pointerLockElement) document.exitPointerLock();
    const solo = document.getElementById('soloBtn');
    if (solo) solo.click();     // -> beginGame -> overlay gets .hidden -> teardown()
  }

  // Start the box's party: if friends are in the box with me, host a co-op game and
  // hand them the room code over the hub; otherwise just drop into a solo game.
  function beginParty() {
    if (coopStarting || started || starting) return;
    const info = (W.net && W.net.hubBoxInfo) ? W.net.hubBoxInfo(myBox) : { count: 0 };
    const hubOn = W.net && W.net.hub && W.net.hub.on;
    if (!hubOn || info.count === 0) { startGame(); return; }   // no one else here -> plain solo start
    coopStarting = true;
    if (W.net.setHubBox) W.net.setHubBox(myBox, true);
    W.net.myName = ((document.getElementById('nameInput') || {}).value || 'Player').trim().slice(0, 12) || 'Player';
    if (W.hud && W.hud.toast) W.hud.toast('🎮 Starting co-op with ' + (info.count + 1) + ' players…');
    W.net.host({
      onCode: (code) => {
        // tell box-mates the room code (twice, ~150ms apart) so it reliably lands...
        if (W.net.hubGo) { W.net.hubGo({ box: myBox, code: code }); setTimeout(() => { if (W.net.hubGo) W.net.hubGo({ box: myBox, code: code }); }, 150); }
        // ...then start our own game a beat later, once the signal has propagated
        setTimeout(() => { if (W._begin) W._begin(W.net.seed); }, 550);
      },
      onStatus: () => {}, onPeer: () => {},
    });
  }
  // The host of my box just launched — join their game.
  function onHubGo(m) {
    if (coopStarting || started || starting) return;
    if (!m || m.box == null || m.box !== myBox) return;         // only if I'm standing in that same box
    if (W.net && W.net.hub && W.net.hub.hosting) return;        // I'm the host, not a joiner
    coopStarting = true;
    W.net.myName = ((document.getElementById('nameInput') || {}).value || 'Player').trim().slice(0, 12) || 'Player';
    if (W.hud && W.hud.toast) W.hud.toast('🎮 Joining the party…');
    W.net.join(m.code, { onInit: (seed) => { if (W._begin) W._begin(seed); }, onStatus: () => {} });
  }

  // Join the shared public lobby so everyone here can see each other walk around.
  function joinHub() {
    if (!(W.net && W.net.joinHub)) return;
    try {
      W.net.joinHub({
        scene: scene,
        getPose: () => ({ x: pos.x, y: pos.y - EYE, z: pos.z, yaw: yaw }),   // feet position
        getName: () => { const ni = document.getElementById('nameInput'); return ((ni && ni.value.trim()) || (W.net && W.net.myName) || 'Player').slice(0, 12); },
        getSkin: () => { const c = W.classes && W.classes.selected(); return (c && c !== 'villager') ? c : ((W.player && W.player.skin) || 'boy'); },
      });
      if (W.net.hub) { W.net.hub.onGo = onHubGo; W.net.hub.onGift = onGiftReceived; }   // party-start signals + incoming class gifts
    } catch (e) {}
  }
  // someone in the lobby gifted me a class — unlock it for free
  function onGiftReceived(clsId) {
    if (!W.classes || !W.classes.DEFS[clsId]) return;
    W.classes.grant(clsId);
    const d = W.classes.DEFS[clsId];
    if (W.sfx && W.sfx.levelup) W.sfx.levelup();
    toast('🎁 You were gifted the ' + d.emoji + ' ' + d.name + ' class!');
    if (classesOpen) refreshClasses();
  }

  function step() {
    if (started) return;
    raf = requestAnimationFrame(step);
    tphase += 0.02;
    if (W.net && W.net.hubTick) W.net.hubTick(1 / 60);   // sync + render other lobby players
    if (giftOpen) { giftRefreshT += 1 / 60; if (giftRefreshT >= 0.6) { giftRefreshT = 0; refreshGift(); } }   // live recipient list (players who left drop off)
    if (partyRunning) {
      updateTimerUI();
      const bi = (W.net && W.net.hubBoxInfo) ? W.net.hubBoxInfo(myBox) : { count: 0 };
      if ((bi.count + 1) >= partySize || performance.now() / 1000 >= partyEnd) { beginParty(); }   // box full or time up -> go
    }
    // if another player in my box took the host role, flip me into join-wait
    if (lockedIn && !joinWait && !coopStarting && myBox >= 0 && !(W.net && W.net.hub && W.net.hub.hosting)) {
      const info = (W.net && W.net.hubBoxInfo) ? W.net.hubBoxInfo(myBox) : null;
      if (info && info.hosted) { partyRunning = false; updateTimerUI(); enterJoinWait(info); }
    }
    const lad = ladderAt(pos.x, pos.z);          // standing in a ladder column (tree house or perimeter wall)?
    const onLadder = !!lad, ladTop = lad ? lad.top : TH_H;
    if (!menuOpen && !updatesOpen && !classesOpen && !giftOpen && !chaptersOpen && !talentsOpen && !countOpen && !lockedIn) {
      // arrow keys turn/look — works with NO mouse lock needed
      const LK = 2.0 / 60;
      if (keys.ArrowLeft) yaw += LK; if (keys.ArrowRight) yaw -= LK;
      if (keys.ArrowUp) pitch = clamp(pitch + LK, -1.4, 1.4); if (keys.ArrowDown) pitch = clamp(pitch - LK, -1.4, 1.4);
      // WASD move (relative to where you're facing) — no pointer lock required
      const fwd = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
      const str = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
      // on a ladder: forward climbs UP, back climbs DOWN (forward stops walking you off the rungs)
      const atTop = pos.y >= ladTop + EYE - 0.05;
      const climbing = onLadder && (fwd > 0 ? !atTop : (fwd < 0 ? pos.y > EYE + 0.05 : false));
      if (climbing) pos.y = clamp(pos.y + fwd * (6 / 60), EYE, ladTop + EYE);
      const hfwd = climbing ? 0 : fwd;
      if (hfwd || str) {
        const sin = Math.sin(yaw), cos = Math.cos(yaw);
        let wx = (-sin) * hfwd + (cos) * str, wz = (-cos) * hfwd + (-sin) * str;
        const len = Math.hypot(wx, wz) || 1; const sp = (keys.ShiftLeft ? 12 : 7) / 60;
        pos.x += (wx / len) * sp; pos.z += (wz / len) * sp;
        const r = Math.hypot(pos.x, pos.z);
        if (pos.y < EYE + 2.5 && !onLadder) { if (r > 57) { pos.x *= 57 / r; pos.z *= 57 / r; } }   // ground boundary at the wall's inner face
        else if (r > WALL_R + 1) { pos.x *= (WALL_R + 1) / r; pos.z *= (WALL_R + 1) / r; }           // up on/over the wall: cap just past the battlements
        // solid cabin walls — push the player out of any wall collider when up on a deck
        if (lobbyWalls.length && pos.y - EYE > TH_H - 1.5) {
          for (const cw of lobbyWalls) {
            const ddx = pos.x - cw.x, ddz = pos.z - cw.z, rr = cw.r + 0.34, d2 = ddx * ddx + ddz * ddz;
            if (d2 < rr * rr && d2 > 1e-5) { const dd = Math.sqrt(d2); pos.x += (ddx / dd) * (rr - dd); pos.z += (ddz / dd) * (rr - dd); }
          }
        }
      }
    }
    // standing on the PLAY box? -> open the classic start screen
    let on = -1;
    for (let i = 0; i < pads.length; i++) { const hw = pads[i].half || 0.95; if (pads[i].active && Math.abs(pos.x - pads[i].x) < hw && Math.abs(pos.z - pads[i].z) < hw) { on = i; break; } }
    pads.forEach((p, i) => paintPad(p, i, i === on));
    if (on !== curPad) {
      curPad = on;
      if (on >= 0) openPlayScreen();   // stepped onto PLAY -> show the old name/look + Solo/Host/Join screen
    }
    // the Update Keeper bandit: gently bob, face the player, show an [F] prompt when you're up on his deck
    if (bandit) {
      bandit.position.y = banditBaseY + Math.sin(tphase * 2) * 0.05;
      bandit.rotation.y = Math.atan2(pos.x - banditPos.x, pos.z - banditPos.z);
      nearBandit = !menuOpen && pos.y > TH_H - 1 && Math.hypot(pos.x - banditPos.x, pos.z - banditPos.z) < 2.6;
    }
    // the class wolf: bob, face the player, near-check when up on the CLASSES deck
    if (wolf) {
      wolf.position.y = wolfBaseY + Math.sin(tphase * 2 + 1) * 0.04;
      wolf.rotation.y = Math.atan2(pos.x - wolfPos.x, pos.z - wolfPos.z);
      nearWolf = !menuOpen && pos.y > TH_H - 1 && Math.hypot(pos.x - wolfPos.x, pos.z - wolfPos.z) < 2.6;
    }
    // the wolf's family going about their day (local to the tree-house group)
    for (const act of familyActors) {
      if (act.kind === 'cook') { act.obj.position.y = act.baseY + Math.abs(Math.sin(tphase * 3 + act.phase)) * 0.04; act.obj.rotation.y = act.baseRotY + Math.sin(tphase * 1.6 + act.phase) * 0.18; }   // stir the pot
      else { act.obj.position.y = act.baseY + Math.abs(Math.sin(tphase * 2.6 + act.phase)) * 0.09; act.obj.rotation.y = act.baseRotY + Math.sin(tphase * 1.2 + act.phase) * 0.4; }   // pup hops & wags
    }
    // the Lorekeeper: bob, face the player, near-check when up on the CHAPTER deck
    if (scholar) {
      scholar.position.y = scholarBaseY + Math.sin(tphase * 2 + 2) * 0.04;
      scholar.rotation.y = Math.atan2(pos.x - scholarPos.x, pos.z - scholarPos.z);
      nearScholar = !menuOpen && pos.y > TH_H - 1 && Math.hypot(pos.x - scholarPos.x, pos.z - scholarPos.z) < 2.6;
    }
    // the Talented Werewolf: bob, face the player, near-check on the TALENTS deck
    if (were) {
      were.position.y = wereBaseY + Math.sin(tphase * 2 + 3) * 0.05;
      were.rotation.y = Math.atan2(pos.x - werePos.x, pos.z - werePos.z);
      nearWere = !menuOpen && pos.y > TH_H - 1 && Math.hypot(pos.x - werePos.x, pos.z - werePos.z) < 2.6;
    }
    // shared [F] prompt — shows for whichever NPC you're standing beside
    if (fPrompt) {
      const show = (nearBandit && !updatesOpen) || (nearWolf && !classesOpen && !giftOpen) || (nearScholar && !chaptersOpen) || (nearWere && !talentsOpen);
      fPrompt.style.display = show ? 'block' : 'none';
      if (show) fPrompt.innerHTML = nearWolf
        ? 'Press <b style="background:#22303f;border:1px solid #8fbfff;border-radius:5px;padding:0 7px;">F</b> for the 🐺 <b>Class Wolf</b> shop · <b style="background:#2e2338;border:1px solid #c08adf;border-radius:5px;padding:0 7px;">T</b> to 🎁 <b>gift</b> a class'
        : nearWere
        ? 'Press <b style="background:#2a2418;border:1px solid #ffce6a;border-radius:5px;padding:0 7px;">F</b> to learn a <b>Talent</b> from the 🐺 Werewolf'
        : nearScholar
        ? 'Press <b style="background:#22303f;border:1px solid #8fbfff;border-radius:5px;padding:0 7px;">F</b> to read the story with 👦 <b>Bob</b>'
        : 'Press <b style="background:#2a3320;border:1px solid #8fd36a;border-radius:5px;padding:0 7px;">F</b> to talk to the 🛡️ <b>Update Keeper</b>';
    }
    // climb ladders / stand on decks, with jumping (Space) and gravity
    const floorY = lobbyStand(pos.x, pos.z, pos.y - EYE) + EYE;
    if (onLadder) {
      // the ladder grips you — no gravity; you hang at whatever rung you climbed to
      vy = 0;
      pos.y = clamp(pos.y, EYE, Math.max(ladTop + EYE, floorY));
    } else {
      if (keys.Space && !menuOpen && !updatesOpen && !classesOpen && !giftOpen && !lockedIn && pos.y <= floorY + 0.06 && vy <= 0.01) { vy = 7.4; if (W.sfx && W.sfx.jump) W.sfx.jump(); }   // hop when grounded
      vy -= 24 / 60;                           // gravity (fixed ~60fps step)
      pos.y += vy / 60;
      if (pos.y <= floorY) { pos.y = floorY; vy = 0; }   // land, or ride decks up
    }
    cam.position.set(pos.x, pos.y, pos.z);
    cam.rotation.set(pitch, yaw, 0, 'YXZ');
  }

  const onMove = (e) => { if (started || menuOpen || document.pointerLockElement !== canvas) return; yaw -= e.movementX * 0.0022; pitch = clamp(pitch - e.movementY * 0.0022, -1.4, 1.4); };
  const MOVE_KEYS = { KeyW: 1, KeyA: 1, KeyS: 1, KeyD: 1, ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1, ShiftLeft: 1, Space: 1 };
  const onDown = (e) => {
    if (started) return;
    // typing in the name box: let every key through (Enter finishes & submits)
    const ae = document.activeElement;
    if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) {
      if (e.code === 'Enter') { ae.blur(); } else { return; }
    }
    keys[e.code] = true;
    if (MOVE_KEYS[e.code]) { e.preventDefault(); e.stopImmediatePropagation(); }
    if (countOpen && /^Digit[1-5]$/.test(e.code)) { e.stopImmediatePropagation(); pickCount(+e.code.slice(5)); return; }   // pick player count
    if (e.code === 'KeyJ' && lockedIn) { e.stopImmediatePropagation(); leaveParty(); return; }                            // J = leave the party / box
    if (countOpen && (e.code === 'Escape' || e.code === 'KeyB')) { e.stopImmediatePropagation(); leaveParty(); return; }
    if (e.code === 'KeyT' && !menuOpen && (giftOpen || nearWolf || classesOpen)) {   // 🎁 T at the CLASSES house = gift a class to a lobby player
      e.stopImmediatePropagation(); if (giftOpen) closeGift(); else openGift(); return;
    }
    if ((e.code === 'Escape' || e.code === 'KeyB') && giftOpen) { e.stopImmediatePropagation(); closeGift(); return; }
    if (e.code === 'KeyF' && !menuOpen) {                       // talk to the Update Keeper / Class Wolf / Lorekeeper
      if (updatesOpen) { e.stopImmediatePropagation(); closeUpdates(); }
      else if (classesOpen) { e.stopImmediatePropagation(); closeClasses(); }
      else if (chaptersOpen) { e.stopImmediatePropagation(); closeChapters(); }
      else if (talentsOpen) { e.stopImmediatePropagation(); closeTalents(); }
      else if (nearBandit) { e.stopImmediatePropagation(); openUpdates(); }
      else if (nearWolf) { e.stopImmediatePropagation(); openClasses(); }
      else if (nearScholar) { e.stopImmediatePropagation(); openChapters(); }
      else if (nearWere) { e.stopImmediatePropagation(); openTalents(); }
    } else if ((e.code === 'Escape' || e.code === 'KeyB') && talentsOpen) { e.stopImmediatePropagation(); closeTalents(); }
    else if ((e.code === 'Escape' || e.code === 'KeyB') && chaptersOpen) { e.stopImmediatePropagation(); closeChapters(); }
    else if ((e.code === 'Escape' || e.code === 'KeyB') && updatesOpen) { e.stopImmediatePropagation(); closeUpdates(); }
    else if ((e.code === 'Escape' || e.code === 'KeyB') && classesOpen) { e.stopImmediatePropagation(); if (classesView) { classesView = null; refreshClasses(); } else closeClasses(); }
    else if (e.code === 'Enter' && menuOpen) { e.stopImmediatePropagation(); confirmLook(); }   // Enter = confirm your look
    else if (e.code === 'Enter' && !menuOpen && !updatesOpen && !classesOpen && !countOpen && partyRunning) { beginParty(); }   // start now (skip the countdown)
  };
  const onUp = (e) => { keys[e.code] = false; };
  const onCanvasDown = () => { if (started || menuOpen || updatesOpen || classesOpen || giftOpen) return; if (document.pointerLockElement == null && canvas.requestPointerLock) canvas.requestPointerLock(); };

  function addControls() {
    document.addEventListener('mousemove', onMove);
    window.addEventListener('keydown', onDown, true);
    window.addEventListener('keyup', onUp);
    canvas.addEventListener('mousedown', onCanvasDown);
    const ni = document.getElementById('nameInput');
    if (ni) ni.addEventListener('input', () => { if (W.classes && W.classes.setName) W.classes.setName(ni.value); if (classesOpen) refreshClasses(); });   // reveal the 🥚 secret class live as you type
  }

  function teardown() {
    if (started) return; started = true;
    cancelAnimationFrame(raf);
    if (W.net && W.net.leaveHub) W.net.leaveHub();   // drop the public lobby before the game's own co-op takes over
    document.removeEventListener('mousemove', onMove);
    window.removeEventListener('keydown', onDown, true);
    window.removeEventListener('keyup', onUp);
    if (canvas) canvas.removeEventListener('mousedown', onCanvasDown);
    try {
      if (group) { scene.remove(group); group.traverse((o) => { if (o.geometry && o.geometry.dispose) o.geometry.dispose(); }); }
      if (hemi) scene.remove(hemi);
      if (sun) scene.remove(sun);
      if (hint) hint.remove();
      if (fPrompt) fPrompt.remove();
      if (timerEl) timerEl.remove();
      if (countEl) countEl.remove();
      if (updatesPanel) updatesPanel.remove();
      if (classesPanel) classesPanel.remove();
      if (giftPanel) giftPanel.remove();
      if (chaptersPanel) chaptersPanel.remove();
      if (talentsPanel) talentsPanel.remove();
      if (partyBar) partyBar.remove();
      const tg = document.getElementById('lobbyTag'); if (tg) tg.remove();
      HUD_IDS.forEach((id) => { const el = document.getElementById(id); if (el) el.style.display = hudPrev[id] || ''; });
    } catch (e) {}
  }

  function slimOverlay() {
    const ov = document.getElementById('startOverlay'); if (!ov) return;
    ov.classList.add('lobby');
    const p = ov.querySelector('p'); if (p) p.style.display = 'none';
    const keysBlk = ov.querySelector('.keys'); if (keysBlk) keysBlk.style.display = 'none';
    const h1 = ov.querySelector('h1'); if (h1) h1.style.display = 'none';
    const menu = document.getElementById('menu'); if (menu) menu.style.display = 'none';   // hidden until you enter a square
    // the pad panel is just look-customization now — starting happens via the portal/timer,
    // and the party size is picked in the top bar. Hide the launch/co-op controls.
    // (soloBtn stays in the DOM so startGame() can still click it programmatically.)
    ['soloBtn', 'hostBtn'].forEach((id) => { const b = document.getElementById(id); if (b) b.style.display = 'none'; });
    const jr = document.querySelector('#menu .joinrow'); if (jr) jr.style.display = 'none';
    HUD_IDS.forEach((id) => { const el = document.getElementById(id); if (el) { hudPrev[id] = el.style.display; el.style.display = 'none'; } });
    // teardown the instant the game begins (beginGame adds .hidden)
    new MutationObserver(() => { if (ov.classList.contains('hidden')) teardown(); }).observe(ov, { attributes: true, attributeFilter: ['class'] });
  }

  const wait = setInterval(() => {
    if (!(W._scene && W._cam)) return;
    clearInterval(wait);
    if (W.dragon?.testing) {
      const overlay = document.getElementById('startOverlay');
      const launch = document.createElement('button');
      launch.className = 'btn';
      launch.textContent = '🐉 OWNER TEST · DRAGON WARRIOR';
      launch.onclick = () => { W.net.myName = 'Dragon Test'; W._begin(7349); };
      for (const child of overlay.children) child.style.display = 'none';
      const hint = document.createElement('p');
      hint.textContent = 'E · Skills 1–5    /    F8 · Reset cooldowns    /    F9 · Spawn enemy';
      overlay.append(launch, hint);
      return;
    }
    try {
      scene = W._scene; cam = W._cam;
      canvas = document.querySelector('#app canvas') || document.querySelector('canvas');
      if (!canvas) throw new Error('no canvas');
      build(); makeHint(); makeFPrompt(); makeTimerUI(); makeCountPicker(); addControls(); slimOverlay(); joinHub(); step();
    } catch (e) {
      // failsafe: never trap the player — restore the plain menu
      const menu = document.getElementById('menu'); if (menu) menu.style.display = '';
      const ov = document.getElementById('startOverlay'); if (ov) ov.classList.remove('lobby');
      const HUD = ['minimap', 'stats', 'res', 'hotbar', 'gunAmmo', 'info', 'tpVillage', 'cross', 'ownBar'];
      HUD.forEach((id) => { const el = document.getElementById(id); if (el) el.style.display = ''; });
    }
  }, 150);
})();
