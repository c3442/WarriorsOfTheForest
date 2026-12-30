/* Peer-to-peer co-op via PeerJS (WebRTC). Host is authoritative for the
   world seed, wolves and day/night clock; clients mirror them and send input.
   No server to install — players connect with a short room code. */
(function () {
  const W = (window.WOTF = window.WOTF || {});

  const ATTACK_DMG = 2;
  const SEND_HZ = 15;
  const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no easily-confused chars

  const net = {
    role: null,        // null (solo) | 'host' | 'client'
    myName: 'Player',
    seed: 0,
    time: 0,           // timeOfDay seconds (client reads from host)
    day: 1,
    enemySnap: [],
    remote: {},        // peerId -> { pose:{x,y,z,yaw}, avatar }
    _peer: null,
    _conns: [],        // host: client conns; client: [hostConn]
    _acc: 0,
    _scene: null,
  };

  function randomCode() {
    let s = '';
    for (let i = 0; i < 5; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    return s;
  }

  // Per-class avatar skins: base humanoid recoloured + a signature hat/accessory.
  const CLASS_SKINS = {
    dragon:     { shirt: 0xb51624, pants: 0x38151b, hat: 'helm', cape: 0xe1a643 },
    medic:      { shirt: 0xe3fff4, pants: 0x206355, hat: 'cap' },
    berserker:  { shirt: 0xa43524, pants: 0x40291c, hat: 'helm', cape: 0x701c12 },
    gunslinger: { shirt: 0xc79242, pants: 0x293745, hat: 'brim' },
    scout:      { shirt: 0x4e9c3a, pants: 0x2f5a2c, hat: 'cap' },
    king:       { shirt: 0x9a2b2b, pants: 0x3a2a5a, hat: 'crown' },
    hunter:     { shirt: 0x7a5a2a, pants: 0x46362a, hat: 'brim' },
    ranger:     { shirt: 0x3f7a3a, pants: 0x2f5a2c, hat: 'hood' },
    juggernaut: { shirt: 0x6b7078, pants: 0x3a3f47, hat: 'helm' },
    ninja:      { shirt: 0x1a1a22, pants: 0x0f0f14, hat: 'mask' },
    vampire:    { shirt: 0x201524, pants: 0x120a16, hat: 'none', cape: 0x7a1030, skinCol: 0xdcd0e0 },
    engineer:   { shirt: 0xd08a2a, pants: 0x3a3528, hat: 'hardhat' },
    president:  { shirt: 0x1c1f26, pants: 0x1c1f26, hat: 'none', tie: 0x9a2b2b },
    ares:       { shirt: 0x8a5a2e, pants: 0x6a3a1e, hat: 'plume' },
    lumberjack: { shirt: 0xb03030, pants: 0x3a3528, hat: 'beanie' },
    catmaster:  { shirt: 0x8a5cc2, pants: 0x5a3d78, hat: 'catears' },
    kawaii:     { shirt: 0xef5aa0, pants: 0x9a5cc2, hat: 'none', bow: true },
  };
  function buildClassAvatar(g, cls) {
    const s = CLASS_SKINS[cls];
    const shirt = new THREE.MeshStandardMaterial({ color: s.shirt, roughness: 0.9, flatShading: true });
    const lower = new THREE.MeshStandardMaterial({ color: s.pants, roughness: 0.95, flatShading: true });
    const skinMat = new THREE.MeshStandardMaterial({ color: s.skinCol || 0xf0c19a, roughness: 0.8 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x33241a, roughness: 1, flatShading: true });
    const boot = new THREE.MeshStandardMaterial({ color: 0x2a2016, roughness: 1, flatShading: true });
    const gold = new THREE.MeshStandardMaterial({ color: 0xd4a83a, roughness: 0.4, metalness: 0.6, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x14141a, roughness: 0.6 });
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.68, 0.32), shirt); torso.position.y = 1.08; torso.castShadow = true; g.add(torso);
    if (s.tie) { const strip = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.5, 0.33), new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.9 })); strip.position.set(0, 1.08, 0.01); g.add(strip); const t = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.34, 0.34), new THREE.MeshStandardMaterial({ color: s.tie, roughness: 1 })); t.position.set(0, 1.02, 0); g.add(t); }
    if (s.cape) { const cape = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.92, 0.05), new THREE.MeshStandardMaterial({ color: s.cape, roughness: 1, flatShading: true })); cape.position.set(0, 0.95, -0.21); g.add(cape); }
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.36, 0.36), skinMat); head.position.y = 1.64; head.castShadow = true; g.add(head);
    const covered = ['mask', 'helm', 'hardhat', 'hood'].indexOf(s.hat) >= 0;
    if (!covered) { const hair = new THREE.Mesh(new THREE.BoxGeometry(0.41, 0.16, 0.41), hairMat); hair.position.y = 1.81; g.add(hair); }
    if (s.hat !== 'mask') for (const ex of [-0.08, 0.08]) { const eye = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.08, 0.03), dark); eye.position.set(ex, 1.64, 0.19); g.add(eye); }
    for (const sx of [-0.13, 0.13]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.58, 0.19), lower); leg.position.set(sx, 0.34, 0); leg.castShadow = true; g.add(leg); const bt = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.14, 0.27), boot); bt.position.set(sx, 0.08, 0.03); g.add(bt); }
    for (const sx of [-0.34, 0.34]) { const arm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.5, 0.16), shirt); arm.position.set(sx, 1.12, 0); arm.castShadow = true; g.add(arm); const hand = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.16), skinMat); hand.position.set(sx, 0.82, 0); g.add(hand); }
    const H = s.hat;
    if (H === 'crown') { const band = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.12, 8), gold); band.position.y = 1.9; g.add(band); for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; const spk = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.14, 4), gold); spk.position.set(Math.cos(a) * 0.18, 2.0, Math.sin(a) * 0.18); g.add(spk); } }
    else if (H === 'cap') { const cap = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.42), new THREE.MeshStandardMaterial({ color: 0x2f5a2c, roughness: 1, flatShading: true })); cap.position.y = 1.87; g.add(cap); const brim = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.2), new THREE.MeshStandardMaterial({ color: 0x2f5a2c, roughness: 1 })); brim.position.set(0, 1.83, 0.28); g.add(brim); }
    else if (H === 'brim') { const hat = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.16, 8), new THREE.MeshStandardMaterial({ color: 0x5a3a1e, roughness: 1, flatShading: true })); hat.position.y = 1.9; g.add(hat); const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.04, 10), new THREE.MeshStandardMaterial({ color: 0x5a3a1e, roughness: 1 })); brim.position.y = 1.82; g.add(brim); }
    else if (H === 'hood') { const hood = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.44, 0.44), new THREE.MeshStandardMaterial({ color: 0x2f5a2c, roughness: 1, flatShading: true })); hood.position.set(0, 1.68, -0.05); g.add(hood); const peak = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.22, 4), new THREE.MeshStandardMaterial({ color: 0x2f5a2c, roughness: 1 })); peak.position.set(0, 1.94, -0.1); g.add(peak); }
    else if (H === 'helm') { const helm = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.32, 0.4), new THREE.MeshStandardMaterial({ color: 0x8a9098, metalness: 0.5, roughness: 0.5, flatShading: true })); helm.position.y = 1.73; g.add(helm); const slit = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.02), dark); slit.position.set(0, 1.7, 0.2); g.add(slit); }
    else if (H === 'mask') { const mask = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.38, 0.38), new THREE.MeshStandardMaterial({ color: 0x14141a, roughness: 0.8, flatShading: true })); mask.position.y = 1.64; g.add(mask); for (const ex of [-0.08, 0.08]) { const eye = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.045, 0.02), new THREE.MeshStandardMaterial({ color: 0xff4a4a, emissive: 0xff2020, emissiveIntensity: 0.6 })); eye.position.set(ex, 1.66, 0.2); g.add(eye); } }
    else if (H === 'hardhat') { const hh = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.5), new THREE.MeshStandardMaterial({ color: 0xffcf3a, roughness: 0.7, flatShading: true })); hh.position.y = 1.82; g.add(hh); const brim = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.04, 0.5), new THREE.MeshStandardMaterial({ color: 0xffcf3a, roughness: 0.7 })); brim.position.y = 1.8; g.add(brim); }
    else if (H === 'plume') { const helm = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.34, 0.4), new THREE.MeshStandardMaterial({ color: 0xb08a3a, metalness: 0.5, roughness: 0.5, flatShading: true })); helm.position.y = 1.74; g.add(helm); const plume = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 0.5), new THREE.MeshStandardMaterial({ color: 0x9a2b2b, roughness: 1, flatShading: true })); plume.position.set(0, 2.0, -0.02); g.add(plume); }
    else if (H === 'beanie') { const b = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.2, 0.42), new THREE.MeshStandardMaterial({ color: 0xb03030, roughness: 1, flatShading: true })); b.position.y = 1.86; g.add(b); }
    else if (H === 'catears') { for (const sx of [-0.13, 0.13]) { const ear = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.2, 4), new THREE.MeshStandardMaterial({ color: s.shirt, roughness: 1, flatShading: true })); ear.position.set(sx, 1.94, 0); g.add(ear); } }
    if (s.bow) { const bow = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.1, 0.05), new THREE.MeshStandardMaterial({ color: 0xff3aa0, roughness: 0.8, flatShading: true })); bow.position.set(0, 1.86, 0.16); g.add(bow); }
    g.userData.skin = cls;
    return g;
  }

  function buildAvatar(skin) {
    const g = new THREE.Group();
    if (CLASS_SKINS[skin]) return buildClassAvatar(g, skin);
    if (skin === 'mage') {                        // Mage class: a robed wizard
      const robe = new THREE.MeshStandardMaterial({ color: 0x4a2c78, roughness: 1, flatShading: true });
      const trim = new THREE.MeshStandardMaterial({ color: 0xffd24a, roughness: 0.5, metalness: 0.4, flatShading: true });
      const skinM = new THREE.MeshStandardMaterial({ color: 0xf0c19a, roughness: 0.8 });
      const hatM = new THREE.MeshStandardMaterial({ color: 0x3a2060, roughness: 1, flatShading: true });
      const beardM = new THREE.MeshStandardMaterial({ color: 0xe8e4d8, roughness: 1, flatShading: true });
      const gemM = new THREE.MeshStandardMaterial({ color: 0x9a5cff, emissive: 0x7a2cff, emissiveIntensity: 1.4, roughness: 0.3 });
      const wood = new THREE.MeshStandardMaterial({ color: 0x5a3a1e, roughness: 1, flatShading: true });
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.5, 1.5, 8), robe); body.position.y = 0.75; body.castShadow = true; g.add(body);
      const sash = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.1, 8), trim); sash.position.y = 0.72; g.add(sash);
      for (const sx of [-0.34, 0.34]) { const arm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.55, 0.16), robe); arm.position.set(sx, 1.05, 0); arm.castShadow = true; g.add(arm); }
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.34), skinM); head.position.y = 1.6; head.castShadow = true; g.add(head);
      const beard = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.28, 0.1), beardM); beard.position.set(0, 1.42, 0.16); g.add(beard);
      for (const ex of [-0.08, 0.08]) { const eye = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, 0.03), new THREE.MeshStandardMaterial({ color: 0x1b1b24 })); eye.position.set(ex, 1.62, 0.18); g.add(eye); }
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.08, 10), hatM); brim.position.y = 1.82; g.add(brim);
      const hat = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.72, 10), hatM); hat.position.y = 2.2; g.add(hat);
      const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.06, 0), gemM); star.position.set(0, 2.06, 0.24); g.add(star);
      const staff = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.35, 6), wood); staff.position.set(0.42, 0.78, 0.05); g.add(staff);
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), gemM); orb.position.set(0.42, 1.5, 0.05); g.add(orb);
      g.userData.skin = 'mage';
      return g;
    }
    const girl = skin === 'girl';
    const cloth = new THREE.MeshStandardMaterial({ color: girl ? 0xef5aa0 : 0x3f78d8, roughness: 0.85, flatShading: true });
    const lower = new THREE.MeshStandardMaterial({ color: girl ? 0x6a3a8a : 0x2f3d63, roughness: 0.95, flatShading: true });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xf0c19a, roughness: 0.8 });
    const hairMat = new THREE.MeshStandardMaterial({ color: girl ? 0x7a4a1f : 0x33241a, roughness: 1, flatShading: true });
    const boot = new THREE.MeshStandardMaterial({ color: 0x3a2a1c, roughness: 1, flatShading: true });
    const belt = new THREE.MeshStandardMaterial({ color: 0x2a2016, roughness: 1, flatShading: true });
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x1b1b24, roughness: 0.5 });
    // torso + belt (+ a little skirt for the girl skin)
    const torso = new THREE.Mesh(new THREE.BoxGeometry(girl ? 0.5 : 0.54, 0.68, 0.32), cloth);
    torso.position.y = 1.08; torso.castShadow = true; g.add(torso);
    const bl = new THREE.Mesh(new THREE.BoxGeometry(girl ? 0.52 : 0.56, 0.12, 0.34), belt); bl.position.y = 0.76; g.add(bl);
    if (girl) { const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.44, 0.34, 8), cloth); skirt.position.y = 0.6; skirt.castShadow = true; g.add(skirt); }
    // head + hair + fringe + eyes
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.36, 0.36), skinMat);
    head.position.y = 1.64; head.castShadow = true; g.add(head);
    const hair = new THREE.Mesh(new THREE.BoxGeometry(0.41, girl ? 0.26 : 0.16, 0.41), hairMat);
    hair.position.y = girl ? 1.76 : 1.81; g.add(hair);
    const fringe = new THREE.Mesh(new THREE.BoxGeometry(0.41, 0.11, 0.06), hairMat); fringe.position.set(0, 1.73, 0.19); g.add(fringe);
    if (girl) { const pony = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.48, 0.14), hairMat); pony.position.set(0, 1.48, -0.25); g.add(pony); }
    for (const ex of [-0.08, 0.08]) { const eye = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.08, 0.03), eyeMat); eye.position.set(ex, 1.64, 0.19); g.add(eye); }
    // legs + boots
    for (const sx of [-0.13, 0.13]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.58, 0.19), lower);
      leg.position.set(sx, 0.34, 0); leg.castShadow = true; g.add(leg);
      const bt = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.14, 0.27), boot); bt.position.set(sx, 0.08, 0.03); g.add(bt);
    }
    // arms + hands
    for (const sx of [-0.34, 0.34]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.5, 0.16), cloth);
      arm.position.set(sx, 1.12, 0); arm.castShadow = true; g.add(arm);
      const hand = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.16), skinMat); hand.position.set(sx, 0.82, 0); g.add(hand);
    }
    g.userData.skin = girl ? 'girl' : 'boy';
    return g;
  }

  function makeLabel(text) {
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = 'rgba(10,14,8,0.55)';
    ctx.fillRect(8, 14, 240, 40);
    ctx.font = "bold 32px 'Trebuchet MS', sans-serif";
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#e9ffd0'; ctx.fillText(text, 128, 35);
    const tex = new THREE.CanvasTexture(cv);
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
    spr.scale.set(1.8, 0.45, 1); spr.position.y = 2.35; spr.renderOrder = 999;
    return spr;
  }

  function applyName(id) {
    const r = net.remote[id];
    if (!r || !r.avatar || !r.name || r.labelText === r.name) return;
    if (r.label) r.avatar.remove(r.label);
    r.label = makeLabel(r.name); r.labelText = r.name; r.avatar.add(r.label);
  }

  function ensureAvatar(id) {
    if (!net.remote[id]) net.remote[id] = { pose: null, avatar: null, name: null, skin: 'boy' };
    const r = net.remote[id];
    if (!r.avatar && net._scene) { r.avatar = buildAvatar(r.skin); net._scene.add(r.avatar); }
    applyName(id);
    return r;
  }

  function setRemoteSkin(id, skin) {
    if (!skin) return;
    const r = ensureAvatar(id);
    if (r.skin !== skin) {
      r.skin = skin;
      if (r.avatar && net._scene) {
        net._scene.remove(r.avatar);
        r.avatar = buildAvatar(skin); net._scene.add(r.avatar);
        r.labelText = null; applyName(id);
      }
    }
  }

  function setRemoteName(id, name) {
    const r = ensureAvatar(id);
    if (name && r.name !== name) {
      r.name = name; applyName(id);
      if (!r._hi) { r._hi = true; W.hud.toast(name + ' joined the forest! 🧍'); }
    }
  }

  function removePeer(id) {
    const r = net.remote[id];
    if (r && r.avatar && net._scene) net._scene.remove(r.avatar);
    delete net.remote[id];
  }

  // --- Hosting ---------------------------------------------------------------

  net.host = function (opts) {
    net.role = 'host';
    net.seed = (Math.floor(Math.random() * 1e9)) >>> 0;
    tryOpen();

    function tryOpen() {
      const code = randomCode();
      const peer = new Peer('wotf-' + code);
      net._peer = peer;
      peer.on('open', () => { opts.onCode && opts.onCode(code); });
      peer.on('error', (e) => {
        if (e && e.type === 'unavailable-id') { peer.destroy(); tryOpen(); }
        else { opts.onStatus && opts.onStatus('Connection error: ' + (e.type || e)); }
      });
      peer.on('connection', (conn) => {
        net._conns.push(conn);
        conn.on('open', () => {
          conn.send({ t: 'init', seed: net.seed, time: net.time, day: net.day });
          opts.onStatus && opts.onStatus('A player joined!');
          opts.onPeer && opts.onPeer();
        });
        conn.on('data', (m) => onHostData(conn, m));
        conn.on('close', () => {
          net._conns = net._conns.filter((c) => c !== conn);
          removePeer(conn.peer);
        });
      });
    }
  };

  net.sendForestMist = function (x, y, z, sender) {
    for (const c of net._conns) {
      if (c.open && c !== sender) c.send({ t: 'forestMist', x, y, z });
    }
  };

  function onHostData(conn, m) {
    if (m.t === 'cavalryOrder') return W.dragon.command(conn, net.remote[conn.peer]?.pose, m.order);
    if (m.t === 'cavalry') return W.dragon.request(conn, net.remote[conn.peer]?.pose);
    if (m.t === 'aid' || m.t === 'mist') {
      const source = net.remote[conn.peer]?.pose;
      if (!source?.medic || source.ghost || source.down) return;
      if (m.t === 'mist') {
        receiveMist();
        net.sendMist(conn);
      } else {
        deliverAid(source, conn, m.target, m.revive, m.kit);
      }
      return;
    }
    if (m.t === 'forestMist') {
      if (W.forestMist.bloom(m.x, m.y, m.z)) net.sendForestMist(m.x, m.y, m.z, conn);
      return;
    }
    if (m.t === 'pose') {
      ensureAvatar(conn.peer).pose = m;
      setRemoteSkin(conn.peer, m.skin);
      setRemoteName(conn.peer, m.name);
    } else if (m.t === 'hit') {
      const killed = W.enemies.damageById(m.id, m.dmg || ATTACK_DMG, { x: m.x, z: m.z });
      if (killed) conn.send({ t: 'killcredit', kind: m.k });
    } else if (m.t === 'chop') {
      W.world.felByIndex(m.idx);
    } else if (m.t === 'revive') {
      if (W.player.downed) W.player.revive();
    } else if (m.t === 'zip') {
      W.world.applyTentZip(m.idx, m.zipped);
      for (const c of net._conns) { if (c !== conn && c.open) c.send({ t: 'zip', idx: m.idx, zipped: m.zipped }); }
    } else if (m.t === 'build') {
      W.world.buildById(m.id, m.x, m.z, m.yaw);
      for (const c of net._conns) { if (c !== conn && c.open) c.send(m); }   // relay to other clients
    }
  }

  // --- Joining ---------------------------------------------------------------

  net.join = function (code, opts) {
    net.role = 'client';
    const peer = new Peer();
    net._peer = peer;
    peer.on('error', (e) => { opts.onStatus && opts.onStatus('Could not connect: ' + (e.type || e)); });
    peer.on('open', () => {
      opts.onStatus && opts.onStatus('Connecting…');
      const conn = peer.connect('wotf-' + code.toUpperCase().trim(), { reliable: true });
      net._conns = [conn];
      conn.on('open', () => { opts.onStatus && opts.onStatus('Connected — entering the forest…'); });
      conn.on('data', (m) => onClientData(m, opts));
      conn.on('close', () => { opts.onStatus && opts.onStatus('Host disconnected.'); });
    });
  };

  function onClientData(m, opts) {
    if (m.t === 'forestMist') {
      W.forestMist.bloom(m.x, m.y, m.z);
      return;
    }
    if (m.t === 'init') {
      net.seed = m.seed; net.time = m.time; net.day = m.day;
      opts.onInit && opts.onInit(m.seed);
    } else if (m.t === 'snap') {
      W.dragon.receive(m.cavalry);
      net.medicParty = m.medicParty || [];
      net.allyBerserker = !!m.allyBerserker;
      net.time = m.time; net.day = m.day; net.enemySnap = m.e;
      for (const id in m.p) { const p = m.p[id]; ensureAvatar(id).pose = p; setRemoteName(id, p.name); setRemoteSkin(id, p.skin); }
    } else if (m.t === 'bite') {
      W.player.takeDamage(m.dmg);
    } else if (m.t === 'chop') {
      W.world.felByIndex(m.idx);
    } else if (m.t === 'killcredit') {
      W.player.creditKill(m.kind === 1 ? 'werewolf' : 'wolf');
    } else if (m.t === 'revive') {
      if (W.player.downed) W.player.revive();
    } else if (m.t === 'zip') {
      W.world.applyTentZip(m.idx, m.zipped);
    } else if (m.t === 'build') {
      W.world.buildById(m.id, m.x, m.z, m.yaw);
    } else if (m.t === 'gift') {
      const coins = m.coins || 0;
      const total = (W.classes && W.classes.addCoins) ? W.classes.addCoins(coins) : ((W.player.treelingCoins || 0) + coins);
      if (W.player) W.player.treelingCoins = total;
      if (W.hud && W.hud.toast) W.hud.toast('🪙 The maker gave you ' + coins + ' coins! (' + total + ')');
    } else if (m.t === 'mist') {
      receiveMist();
    } else if (m.t === 'aid') {
      receiveAid(m.revive, m.kit);
    }
  }

  // Gift a specific teammate some Treeling Coins (maker-only, host->client).
  net.sendGiftTo = function (peerId, coins) {
    for (const c of net._conns) { if (c.peer === peerId && c.open) c.send({ t: 'gift', coins: coins | 0 }); }
  };

  // A downed teammate within reach (so a bandaid can revive them).
  net.anyDownedNear = function (pos, range) {
    for (const id in net.remote) {
      const r = net.remote[id];
      if (r.pose && r.pose.down && Math.hypot(r.pose.x - pos.x, r.pose.z - pos.z) < range) return true;
    }
    return false;
  };
  net.sendRevive = function () { for (const c of net._conns) { if (c.open) c.send({ t: 'revive' }); } };
  function receiveMist() {
    W.player.startMistRegen(10);
    W.hud.toast('🌫️ Team mist · +2 HP every half second for 10s');
  }
  net.sendMist = function (sender) {
    for (const c of net._conns) if (c.open && c !== sender) c.send({ t: 'mist' });
  };

  // Only the host has direct connections to every player.
  function party(exclude) {
    const allies = [];
    if (exclude) {
      const p = W.player;
      allies.push({ id: 'host', name: net.myName, health: p.health, maxHealth: p.maxHealth, x: p.pos.x, z: p.pos.z, ghost: p.ghost, down: p.downed, hurt: p.health < p.maxHealth });
    }
    for (const c of net._conns) {
      const pose = net.remote[c.peer]?.pose;
      if (!c.open || c === exclude || !pose) continue;
      const { x, z, ghost, down, hurt, name, health, maxHealth } = pose;
      allies.push({ id: c.peer, x, z, ghost, down, hurt, name, health, maxHealth });
    }
    return allies;
  }
  const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  const fallen = a => !!(a.down || a.ghost);
  function receiveAid(revive, kit) {
    const p = W.player;
    if (revive) {
      if (p.ghost) p.reviveGhost();
      else if (p.downed) p.revive();
    } else if (p.alive && !p.ghost && !p.downed) {
      const amount = Math.min(kit ? 99 : 35, p.maxHealth - p.health);
      if (amount <= 0) return;
      p.health += amount;
      W.hud.toast('⛑️ Medic healed you +' + Math.round(amount) + ' HP');
    }
  }
  function deliverAid(source, sender, target, revive, kit) {
    const ally = party(sender).find(a => a.id === target);
    if (!ally || distance(source, ally) > (revive ? 4 : 6) || fallen(ally) !== revive || (!revive && !ally.hurt)) return false;
    if (target === 'host') receiveAid(revive, kit);
    else net._conns.find(c => c.peer === target).send({ t: 'aid', revive, kit });
    return true;
  }
  function medicAllies() {
    return net.role === 'host' ? party(null) : (net.medicParty || []);
  }
  net.medicRoster = () => net.role && W.player.isMedic ? medicAllies() : [];
  net.fallenNearby = pos => !!net.role && medicAllies().some(a => fallen(a) && distance(pos, a) <= 90);
  net.useAid = function (pos, kit) {
    if (!net.role) return null;
    const allies = medicAllies().slice().sort((a, b) => distance(pos, a) - distance(pos, b));
    const ally = allies.find(a => fallen(a) && distance(pos, a) <= 4)
      || allies.find(a => !fallen(a) && a.hurt && distance(pos, a) <= 6);
    if (!ally) return null;
    const revive = fallen(ally);
    if (net.role === 'host') {
      if (!deliverAid(pos, null, ally.id, revive, kit)) return null;
    } else {
      const host = net._conns[0];
      if (!host?.open) return null;
      host.send({ t: 'aid', target: ally.id, revive, kit });
    }
    return revive ? 'Revived a teammate' : 'Healed a teammate';
  };

  // Nearest living teammate's position (a ghost flies to one to revive).
  net.nearestTeammate = function (pos) {
    let best = null, bd = 1e9;
    for (const id in net.remote) {
      const r = net.remote[id];
      if (!r.pose || r.pose.ghost) continue;            // can't revive on another ghost
      const d = Math.hypot(r.pose.x - pos.x, r.pose.z - pos.z);
      if (d < bd) { bd = d; best = { x: r.pose.x, z: r.pose.z }; }
    }
    return best;
  };
  // Ghost state rides along in the pose each tick; this is just a courtesy hook.
  net.sendGhost = function () {};

  // True when every connected teammate is asleep (so the host can skip the night).
  net.allRemoteSleeping = function () {
    for (const c of net._conns) {
      const r = net.remote[c.peer];
      if (!r || !r.pose || !r.pose.asleep) return false;
    }
    return true;
  };
  // How many connected teammates there are, and how many of them are asleep.
  net.remoteCount = function () { return net._conns.length; };
  net.sleepingRemoteCount = function () {
    let n = 0;
    for (const c of net._conns) { const r = net.remote[c.peer]; if (r && r.pose && r.pose.asleep) n++; }
    return n;
  };
  net.sendZip = function (idx, zipped) { for (const c of net._conns) { if (c.open) c.send({ t: 'zip', idx, zipped }); } };
  net.sendBuild = function (id, x, z, yaw) { for (const c of net._conns) { if (c.open) c.send({ t: 'build', id, x, z, yaw }); } };

  // --- Per-frame -------------------------------------------------------------

  net.attach = function (scene) { net._scene = scene; };

  // Host targets for the enemy AI: local player + each connected client.
  net.hostTargets = function () {
    const targets = [{ pos: W.player.pos, onBite: (dmg) => W.player.takeDamage(dmg) }];
    for (const conn of net._conns) {
      const r = net.remote[conn.peer];
      if (r && r.pose) targets.push({ pos: { x: r.pose.x, z: r.pose.z }, onBite: (dmg) => conn.send({ t: 'bite', dmg }) });
    }
    return targets;
  };

  net.tick = function (dt, pose, timeOfDay, day) {
    net._acc += dt;
    if (net._acc < 1 / SEND_HZ) return;
    net._acc = 0;
    if (net.role === 'host') {
      net.time = timeOfDay; net.day = day; // keep current so late joiners sync via init
      const players = { host: Object.assign({ name: net.myName, skin: W.player.skin, down: !!W.player.downed, ghost: !!W.player.ghost, asleep: W.player.sleepReady() }, pose) };
      const snap = { t: 'snap', cavalry: W.dragon.snapshot(), time: timeOfDay, day, e: W.enemies.serialize(), p: players };
      // Clients receive only the host pose, so relay the bonus separately.
      const sources = net._conns.filter(c => c.open && net.remote[c.peer]?.pose?.berserker);
      for (const conn of net._conns) {
        if (conn.open) conn.send({ ...snap, medicParty: net.remote[conn.peer]?.pose?.medic ? party(conn) : undefined, allyBerserker: !!W.player.berserkerLevel || sources.some(c => c !== conn) });
      }
    } else if (net.role === 'client') {
      const conn = net._conns[0];
      if (conn && conn.open) conn.send({ t: 'pose', dragon: !!W.player.isDragon, health: W.player.health, maxHealth: W.player.maxHealth, medic: !!W.player.isMedic, hurt: W.player.health < W.player.maxHealth, berserker: !!W.player.berserkerLevel, x: pose.x, y: pose.y, z: pose.z, yaw: pose.yaw, name: net.myName, skin: W.player.skin, down: !!W.player.downed, ghost: !!W.player.ghost, asleep: W.player.sleepReady() });
    }
  };

  net.updateAvatars = function (dt) {
    for (const id in net.remote) {
      const r = net.remote[id];
      if (!r.pose || !r.avatar) continue;
      const a = r.avatar;
      const k = Math.min(1, dt * 12);
      a.position.x += (r.pose.x - a.position.x) * k;
      a.position.z += (r.pose.z - a.position.z) * k;
      a.position.y = W.world.heightAt(a.position.x, a.position.z);
      a.rotation.y = r.pose.yaw + Math.PI;
    }
  };

  net.commandCavalry = function (order) {
    const conn = net._conns[0];
    if (conn?.open) conn.send({ t: 'cavalryOrder', order });
  };
  net.requestCavalry = function () {
    const conn = net._conns[0];
    if (conn?.open) conn.send({ t: 'cavalry' });
  };
  net.sendHit = function (id, dmg, from = W.player.pos) {
    const conn = net._conns[0];
    if (conn && conn.open) {
      const e = W.enemies.list.find((x) => x.id === id);
      conn.send({ t: 'hit', id, dmg: dmg || ATTACK_DMG, x: from.x, z: from.z, k: e && e.kind === 'werewolf' ? 1 : 0 });
    }
  };

  net.sendChop = function (idx) {
    for (const conn of net._conns) { if (conn.open) conn.send({ t: 'chop', idx }); }
  };

  // --- Public lobby hub ------------------------------------------------------
  // Everyone in the start lobby auto-joins ONE well-known P2P room so they can see
  // each other walk around. The first player claims the hub id (becomes host and
  // relays poses); the rest connect as clients. If the host leaves, a client claims it.
  const HUB_ID = 'wotf-hub-1';
  net.hub = { on: false, role: null, peer: null, conns: [], remote: {}, scene: null, me: null, acc: 0, getPose: null, getName: null, getSkin: null, myBox: -1, hosting: false, onGo: null, onGift: null };

  function hubAvatar(id) {
    const h = net.hub, r = h.remote[id]; if (!r) return;
    if (!r.avatar && h.scene) { r.avatar = buildAvatar(r.skin || 'boy'); h.scene.add(r.avatar); }
    if (r.avatar && r.name && r.labelText !== r.name) {
      if (r.label) r.avatar.remove(r.label);
      r.label = makeLabel(r.name); r.labelText = r.name; r.avatar.add(r.label);
    }
  }
  function hubSet(id, m) {
    const h = net.hub; if (!id || id === h.me) return;   // never render myself
    let r = h.remote[id]; if (!r) r = h.remote[id] = { pose: null, avatar: null, name: null, skin: 'boy', label: null, labelText: null };
    r.pose = m;
    if (m.skin && r.skin !== m.skin) { r.skin = m.skin; if (r.avatar && h.scene) { h.scene.remove(r.avatar); r.avatar = null; r.labelText = null; } }
    if (m.name) r.name = m.name;
    hubAvatar(id);
  }
  function hubRemove(id) {
    const h = net.hub, r = h.remote[id];
    if (r && r.avatar && h.scene) h.scene.remove(r.avatar);
    delete h.remote[id];
  }

  net.joinHub = function (opts) {
    const h = net.hub; if (h.on) return; h.on = true;
    h.scene = opts.scene; h.getPose = opts.getPose; h.getName = opts.getName; h.getSkin = opts.getSkin;
    // CLIENT-FIRST election: try to join the existing hub host; only CLAIM the host id
    // if nobody answers. If two players collide on the claim, the loser falls back to
    // client and finds the winner — so everyone converges onto ONE shared lobby.
    beClient();
    function beClient() {
      if (!h.on) return;
      h.role = 'client';
      let peer; try { peer = new Peer(); } catch (e) { setTimeout(tryHost, 400); return; }
      h.peer = peer;
      let settled = false;
      const becomeHost = () => { if (settled || !h.on) return; settled = true; try { peer.destroy(); } catch (e) {} tryHost(); };
      const giveUp = setTimeout(becomeHost, 4500);   // no host answered (or broker slow) -> I'll host
      peer.on('open', (myid) => {
        if (settled || !h.on) return;
        h.me = myid;
        const conn = peer.connect(HUB_ID, { reliable: true }); h.conns = [conn];
        conn.on('open', () => { settled = true; clearTimeout(giveUp); });   // reached the host -> stay a client
        conn.on('data', (m) => { if (m.t === 'hp') hubSet(m.id, m); else if (m.t === 'bye') hubRemove(m.id); else if (m.t === 'go') { if (h.onGo) h.onGo(m); } else if (m.t === 'gift') { if (h.onGift) h.onGift(m.cls); } });
        conn.on('close', () => { if (!h.on) return; for (const id in h.remote) hubRemove(id); h.conns = []; settled = false; setTimeout(beClient, 300 + Math.floor(Math.random() * 700)); });   // host vanished -> rejoin / re-elect
      });
      peer.on('error', (e) => { if (e && e.type === 'peer-unavailable') { clearTimeout(giveUp); becomeHost(); } });   // there IS no host -> become one
    }
    function tryHost() {
      if (!h.on) return;
      h.role = 'host'; h.me = 'HOST';
      let peer; try { peer = new Peer(HUB_ID); } catch (e) { setTimeout(beClient, 400); return; }
      h.peer = peer;
      peer.on('error', (e) => { if (e && e.type === 'unavailable-id') { try { peer.destroy(); } catch (x) {} setTimeout(beClient, 200 + Math.floor(Math.random() * 600)); } });   // someone beat me to the host id -> go join them
      peer.on('connection', (conn) => {
        h.conns.push(conn);
        conn.on('data', (m) => {
          if (m.t === 'hp') {
            hubSet(conn.peer, m);
            const relay = { t: 'hp', id: conn.peer, x: m.x, y: m.y, z: m.z, yaw: m.yaw, name: m.name, skin: m.skin, box: m.box, host: m.host };
            for (const c of h.conns) { if (c !== conn && c.open) c.send(relay); }   // let the other clients see this one
          } else if (m.t === 'go') {
            if (h.onGo) h.onGo(m);                                                  // a party is starting — the host may be in it too
            for (const c of h.conns) { if (c !== conn && c.open) c.send(m); }       // relay the room code to the rest
          } else if (m.t === 'gift') {
            if (m.to === 'HOST' || m.to === h.me) { if (h.onGift) h.onGift(m.cls); }   // gift is for the host
            else { for (const c of h.conns) { if (c.peer === m.to && c.open) c.send(m); } }   // relay the gift to its target client
          }
        });
        conn.on('close', () => { h.conns = h.conns.filter((c) => c !== conn); hubRemove(conn.peer); for (const c of h.conns) { if (c.open) c.send({ t: 'bye', id: conn.peer }); } });
      });
    }
  };

  net.hubTick = function (dt) {
    const h = net.hub; if (!h.on) return;
    h.acc += dt;
    if (h.acc >= 1 / 12 && h.getPose) {           // broadcast my pose ~12Hz
      h.acc = 0;
      const p = h.getPose();
      if (p) {
        const msg = { t: 'hp', x: p.x, y: p.y, z: p.z, yaw: p.yaw, name: (h.getName && h.getName()) || 'Player', skin: (h.getSkin && h.getSkin()) || 'boy', box: h.myBox, host: h.hosting };
        if (h.role === 'host') { msg.id = 'HOST'; for (const c of h.conns) { if (c.open) c.send(msg); } }
        else { const c = h.conns[0]; if (c && c.open) c.send(msg); }
      }
    }
    for (const id in h.remote) {                   // ease avatars toward their latest pose
      const r = h.remote[id]; if (!r.pose || !r.avatar) continue;
      const a = r.avatar, k = Math.min(1, dt * 12);
      a.position.x += (r.pose.x - a.position.x) * k;
      a.position.z += (r.pose.z - a.position.z) * k;
      a.position.y += (r.pose.y - a.position.y) * k;
      a.rotation.y = r.pose.yaw + Math.PI;
    }
  };

  // Broadcast a party-start signal (with the host's room code) to everyone in the hub.
  net.hubGo = function (payload) {
    const h = net.hub; if (!h.on) return;
    const msg = Object.assign({ t: 'go' }, payload);
    if (h.role === 'host') { if (h.onGo) h.onGo(msg); for (const c of h.conns) { if (c.open) c.send(msg); } }
    else { const c = h.conns[0]; if (c && c.open) c.send(msg); }
  };
  // Everyone else currently in the public lobby (self NOT included): [{ id, name }].
  net.hubPeers = function () {
    const h = net.hub, out = [];
    for (const id in h.remote) { const r = h.remote[id]; if (r) out.push({ id, name: (r.name || 'Player') }); }
    return out;
  };
  // Gift: send a class-unlock to one lobby peer (host relays it to the target). Returns true if sent.
  net.hubGift = function (toId, clsId) {
    const h = net.hub; if (!h.on || !toId) return false;
    const msg = { t: 'gift', to: toId, cls: clsId, from: h.me };
    if (h.role === 'host') {
      if (toId === 'HOST' || toId === h.me) { if (h.onGift) h.onGift(clsId); return true; }
      for (const c of h.conns) { if (c.peer === toId && c.open) { c.send(msg); return true; } }
      return false;
    }
    const c = h.conns[0]; if (c && c.open) { c.send(msg); return true; }   // client -> host relays to the target
    return false;
  };
  // Who else is standing in box `idx`? Returns { count, names, hosted } (self NOT included).
  net.hubBoxInfo = function (idx) {
    const h = net.hub, names = []; let hosted = false;
    for (const id in h.remote) {
      const r = h.remote[id];
      if (r && r.pose && r.pose.box === idx) { names.push(r.name || 'Player'); if (r.pose.host) hosted = true; }
    }
    return { count: names.length, names, hosted };
  };
  net.setHubBox = function (idx, hosting) { net.hub.myBox = (idx == null ? -1 : idx); net.hub.hosting = !!hosting; };

  net.leaveHub = function () {
    const h = net.hub; if (!h.on) return; h.on = false;
    for (const id in h.remote) hubRemove(id);
    try { for (const c of h.conns) { if (c && c.close) c.close(); } } catch (e) {}
    try { if (h.peer) h.peer.destroy(); } catch (e) {}
    h.conns = []; h.peer = null; h.role = null; h.me = null; h.scene = null;
  };

  W.net = net;
})();
