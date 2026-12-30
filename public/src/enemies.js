/* Enemy manager. Two nocturnal foes: Wolf and Werewolf.
   Both spawn only at night and burn off at dawn. */
(function () {
  const W = (window.WOTF = window.WOTF || {});
  const U = W.util;

  const enemies = {
    list: [],
    _dying: [],
    spawnTimer: 0,
    boss: null,
    bossTimer: 10,     // first bandit boss appears ~10s in
  };

  // NIGHTMARE NIGHTS: after dark the monsters hit far harder, move faster, and
  // shrug off more damage. (Applied at runtime so it flips with the clock.)
  const NIGHT_ATK = 1.9, NIGHT_SPD = 1.3, NIGHT_TOUGH = 0.6;   // dmg dealt, speed, dmg-taken multipliers
  const isNight = () => !!(W.world && W.world.isNight && W.world.isNight());
  const nAtk = (v) => Math.round(v * (isNight() ? NIGHT_ATK : 1));

  // --- Models ---------------------------------------------------------------

  const WOLF_FUR = ['#6b6f76', '#565b62', '#7a7e84', '#4f5358'];
  const WERE_FUR = ['#39323f', '#2b2730', '#352c34', '#241f2a'];

  // Four-legged grey wolf.
  function makeWolf() {
    const g = new THREE.Group();
    const fur = WOLF_FUR[U.randInt(0, WOLF_FUR.length - 1)];
    const mat = new THREE.MeshStandardMaterial({ color: fur, roughness: 1, flatShading: true });

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.55, 1.25), mat);
    body.position.y = 0.66; body.castShadow = true; g.add(body);

    const head = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.46, 0.46), mat);
    head.position.set(0, 0.82, 0.74); head.castShadow = true; g.add(head);

    const snout = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.2, 0.3), mat);
    snout.position.set(0, 0.74, 1.0); g.add(snout);

    // pointed ears
    for (const sx of [-0.14, 0.14]) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.2, 4), mat);
      ear.position.set(sx, 1.05, 0.66); g.add(ear);
    }

    const eyeMat = new THREE.MeshStandardMaterial({ color: 0xffd24a, emissive: 0xffc019, emissiveIntensity: 1.5 });
    for (const sx of [-0.12, 0.12]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 6), eyeMat);
      eye.position.set(sx, 0.9, 0.96); g.add(eye);
    }

    const legGeo = new THREE.BoxGeometry(0.15, 0.5, 0.15);
    const legs = [];
    for (const [lx, lz] of [[-0.22, 0.42], [0.22, 0.42], [-0.22, -0.42], [0.22, -0.42]]) {
      const leg = new THREE.Mesh(legGeo, mat);
      leg.position.set(lx, 0.26, lz); leg.castShadow = true; g.add(leg); legs.push(leg);
    }

    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.5), mat);
    tail.position.set(0, 0.72, -0.8); tail.rotation.x = -0.4; g.add(tail);

    g.userData = { type: 'enemy', kind: 'wolf', legs, mat, eyeMat };
    return g;
  }

  // Taller, bipedal werewolf.
  function makeWerewolf() {
    const g = new THREE.Group();
    const fur = WERE_FUR[U.randInt(0, WERE_FUR.length - 1)];
    const mat = new THREE.MeshStandardMaterial({ color: fur, roughness: 1, flatShading: true });

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.1, 0.55), mat);
    torso.position.y = 1.5; torso.rotation.x = 0.12; torso.castShadow = true; g.add(torso);

    const chest = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.5, 0.6), mat);
    chest.position.set(0, 1.95, 0.05); chest.castShadow = true; g.add(chest);

    const head = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), mat);
    head.position.set(0, 2.35, 0.12); head.castShadow = true; g.add(head);

    const snout = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.22, 0.3), mat);
    snout.position.set(0, 2.28, 0.4); g.add(snout);

    for (const sx of [-0.16, 0.16]) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.26, 4), mat);
      ear.position.set(sx, 2.66, 0.04); g.add(ear);
    }

    const eyeMat = new THREE.MeshStandardMaterial({ color: 0xff3322, emissive: 0xff1a0c, emissiveIntensity: 1.8 });
    for (const sx of [-0.13, 0.13]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 6), eyeMat);
      eye.position.set(sx, 2.42, 0.36); g.add(eye);
    }

    // limbs: [leftLeg, rightLeg, leftArm, rightArm] for a diagonal gait
    const legs = [];
    const legGeo = new THREE.BoxGeometry(0.22, 1.0, 0.22);
    for (const sx of [-0.22, 0.22]) {
      const leg = new THREE.Mesh(legGeo, mat);
      leg.position.set(sx, 0.55, 0); leg.castShadow = true; g.add(leg); legs.push(leg);
    }
    const armGeo = new THREE.BoxGeometry(0.2, 0.9, 0.2);
    for (const sx of [-0.5, 0.5]) {
      const arm = new THREE.Mesh(armGeo, mat);
      arm.position.set(sx, 1.55, 0.1); arm.castShadow = true; g.add(arm); legs.push(arm);
    }

    g.userData = { type: 'enemy', kind: 'werewolf', legs, mat, eyeMat };
    return g;
  }

  // Slow, shambling zombie (arms outstretched).
  function makeZombie() {
    const g = new THREE.Group();
    const skin = new THREE.MeshStandardMaterial({ color: 0x6f8a55, roughness: 1, flatShading: true });
    const cloth = new THREE.MeshStandardMaterial({ color: 0x39414a, roughness: 1, flatShading: true });
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.0, 0.42), cloth);
    torso.position.y = 1.1; torso.rotation.x = 0.14; torso.castShadow = true; g.add(torso);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.42), skin);
    head.position.set(0, 1.7, 0.1); head.rotation.x = 0.15; head.castShadow = true; g.add(head);
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x0e160e, emissive: 0x2a5a2a, emissiveIntensity: 0.9 });
    for (const sx of [-0.1, 0.1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 6), eyeMat);
      eye.position.set(sx, 1.74, 0.29); g.add(eye);
    }
    // limbs: [leftLeg, rightLeg, leftArm, rightArm] — arms held out front
    const legs = [];
    const legGeo = new THREE.BoxGeometry(0.22, 0.6, 0.22);   // shorter, stockier legs
    for (const sx of [-0.16, 0.16]) { const leg = new THREE.Mesh(legGeo, cloth); leg.position.set(sx, 0.3, 0); leg.castShadow = true; g.add(leg); legs.push(leg); }
    const armGeo = new THREE.BoxGeometry(0.16, 0.72, 0.16);
    for (const sx of [-0.36, 0.36]) { const arm = new THREE.Mesh(armGeo, skin); arm.position.set(sx, 1.4, 0.34); arm.rotation.x = -1.45; arm.castShadow = true; g.add(arm); legs.push(arm); }
    g.userData = { type: 'enemy', kind: 'zombie', legs, mat: cloth, eyeMat };
    return g;
  }

  // The bandit boss: a tall outlaw in a coat & hat, shotgun in hand.
  function makeBandit() {
    const g = new THREE.Group();
    const coat = new THREE.MeshStandardMaterial({ color: 0x4a3b2a, roughness: 1, flatShading: true });
    const skin = new THREE.MeshStandardMaterial({ color: 0xc9a07a, roughness: 1 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x241c14, roughness: 1, flatShading: true });
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.3, 0.55), coat);
    torso.position.y = 1.8; torso.castShadow = true; g.add(torso);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.52, 0.52), skin);
    head.position.set(0, 2.62, 0); head.castShadow = true; g.add(head);
    const mask = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.24, 0.54), new THREE.MeshStandardMaterial({ color: 0x8a2b2b, roughness: 1 }));
    mask.position.set(0, 2.52, 0.01); g.add(mask);
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 0.06, 10), dark); brim.position.set(0, 2.88, 0); g.add(brim);
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.33, 0.36, 10), dark); crown.position.set(0, 3.07, 0); g.add(crown);
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0xffe08a, emissive: 0xaa6600, emissiveIntensity: 1.0 });
    for (const sx of [-0.13, 0.13]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 6), eyeMat); e.position.set(sx, 2.68, 0.27); g.add(e); }
    const legs = [];
    const legGeo = new THREE.BoxGeometry(0.28, 1.2, 0.28);
    for (const sx of [-0.23, 0.23]) { const l = new THREE.Mesh(legGeo, dark); l.position.set(sx, 0.6, 0); l.castShadow = true; g.add(l); legs.push(l); }
    const armGeo = new THREE.BoxGeometry(0.24, 1.05, 0.24);
    for (const sx of [-0.54, 0.54]) { const a = new THREE.Mesh(armGeo, coat); a.position.set(sx, 1.78, 0.06); a.castShadow = true; g.add(a); legs.push(a); }
    // sawed-off shotgun in the right hand
    const gun = new THREE.Group();
    const metal = new THREE.MeshStandardMaterial({ color: 0x55585e, roughness: 0.4, metalness: 0.5 });
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.6), metal); barrel.position.z = 0.28; gun.add(barrel);
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.16, 0.3), new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 1 })); stock.position.z = -0.12; gun.add(stock);
    gun.position.set(0.6, 1.6, 0.35); gun.rotation.x = 0.12; g.add(gun);
    g.userData = { type: 'enemy', kind: 'bandit', legs, mat: coat, eyeMat };
    return g;
  }

  // A regular bandit / bodyguard — human-sized outlaw with a bandana, hat & revolver.
  function makeOutlaw() {
    const g = new THREE.Group();
    const shirt = new THREE.MeshStandardMaterial({ color: 0x7a5a3a, roughness: 1, flatShading: true });
    const skin = new THREE.MeshStandardMaterial({ color: 0xc9a07a, roughness: 1 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x33291c, roughness: 1, flatShading: true });
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.95, 0.4), shirt);
    torso.position.y = 1.2; torso.castShadow = true; g.add(torso);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.42), skin);
    head.position.set(0, 1.85, 0); head.castShadow = true; g.add(head);
    const mask = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.18, 0.44), new THREE.MeshStandardMaterial({ color: 0x9a3030, roughness: 1 }));
    mask.position.set(0, 1.78, 0.01); g.add(mask);
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.05, 8), dark); brim.position.set(0, 2.07, 0); g.add(brim);
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.24, 8), dark); crown.position.set(0, 2.2, 0); g.add(crown);
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x201810, roughness: 0.5 });
    for (const sx of [-0.1, 0.1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 6), eyeMat); e.position.set(sx, 1.9, 0.21); g.add(e); }
    const legs = [];
    const legGeo = new THREE.BoxGeometry(0.2, 0.85, 0.2);
    for (const sx of [-0.16, 0.16]) { const l = new THREE.Mesh(legGeo, dark); l.position.set(sx, 0.42, 0); l.castShadow = true; g.add(l); legs.push(l); }
    const armGeo = new THREE.BoxGeometry(0.16, 0.75, 0.16);
    for (const sx of [-0.4, 0.4]) { const a = new THREE.Mesh(armGeo, shirt); a.position.set(sx, 1.22, 0.04); a.castShadow = true; g.add(a); legs.push(a); }
    const gun = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.12, 0.22), new THREE.MeshStandardMaterial({ color: 0x4a4d52, roughness: 0.5, metalness: 0.4 }));
    gun.position.set(0.42, 1.0, 0.18); g.add(gun);
    g.userData = { type: 'enemy', kind: 'outlaw', legs, mat: shirt, eyeMat };
    return g;
  }

  // A long rifle held across the chest — given to some outlaws so they snipe.
  function giveRifle(g) {
    if (!g || g.userData.hasRifle) return;
    const r = new THREE.Group();
    const metal = new THREE.MeshStandardMaterial({ color: 0x42454a, roughness: 0.4, metalness: 0.5 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 1 });
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.055, 1.05), metal); barrel.position.z = 0.42; r.add(barrel);
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.14, 0.4), wood); stock.position.z = -0.16; r.add(stock);
    const scope = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 0.18), metal); scope.position.set(0, 0.08, 0.2); r.add(scope);
    r.position.set(0.26, 1.18, 0.18); r.rotation.y = -0.06;
    g.add(r); g.userData.hasRifle = true;
  }
  enemies._giveRifle = giveRifle;

  // A drawn sword held out to the side — given to the melee bandits.
  function giveSword(g) {
    if (!g || g.userData.hasSword) return;
    const s = new THREE.Group();
    const steel = new THREE.MeshStandardMaterial({ color: 0xc8ccd4, roughness: 0.3, metalness: 0.55 });
    const brass = new THREE.MeshStandardMaterial({ color: 0x8a6a2a, roughness: 0.5, metalness: 0.4 });
    const grip = new THREE.MeshStandardMaterial({ color: 0x3a2a1a, roughness: 1 });
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.8, 0.02), steel); blade.position.y = 0.5; s.add(blade);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.16, 4), steel); tip.position.y = 0.98; s.add(tip);
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.05, 0.06), brass); guard.position.y = 0.12; s.add(guard);
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.18, 6), grip); handle.position.y = 0.02; s.add(handle);
    s.position.set(0.46, 1.0, 0.16); s.rotation.set(-0.5, 0, -0.2);   // held out, blade forward
    g.add(s); g.userData.hasSword = true;
  }
  enemies._giveSword = giveSword;

  // A big brown bear — tough, fast, and hunts day & night.
  function makeBear() {
    const g = new THREE.Group();
    const fur = ['#5a3f28', '#4a3320', '#6b4a2f'][U.randInt(0, 2)];
    const mat = new THREE.MeshStandardMaterial({ color: fur, roughness: 1, flatShading: true });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.85, 1.7), mat);
    body.position.y = 0.95; body.castShadow = true; g.add(body);
    const hump = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.3, 0.6), mat);
    hump.position.set(0, 1.42, 0.3); g.add(hump);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.58, 0.6), mat);
    head.position.set(0, 1.2, 1.0); head.castShadow = true; g.add(head);
    const snout = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.26, 0.32), new THREE.MeshStandardMaterial({ color: 0x3a2a1c, roughness: 1 }));
    snout.position.set(0, 1.12, 1.35); g.add(snout);
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.1, 0.08), new THREE.MeshStandardMaterial({ color: 0x140f0a }));
    nose.position.set(0, 1.18, 1.5); g.add(nose);
    for (const sx of [-0.2, 0.2]) { const ear = new THREE.Mesh(new THREE.SphereGeometry(0.12, 7, 7), mat); ear.position.set(sx, 1.52, 0.92); ear.castShadow = true; g.add(ear); }
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x180f08, emissive: 0x301008, emissiveIntensity: 0.6 });
    for (const sx of [-0.16, 0.16]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 6), eyeMat); e.position.set(sx, 1.3, 1.28); g.add(e); }
    const legGeo = new THREE.BoxGeometry(0.26, 0.72, 0.26);
    const legs = [];
    for (const [lx, lz] of [[-0.32, 0.6], [0.32, 0.6], [-0.32, -0.6], [0.32, -0.6]]) {
      const l = new THREE.Mesh(legGeo, mat); l.position.set(lx, 0.36, lz); l.castShadow = true; g.add(l); legs.push(l);
    }
    g.userData = { type: 'enemy', kind: 'bear', legs, mat, eyeMat };
    return g;
  }

  // ===== SIR BUFFINGTON — a giant comedic bodybuilder boss ====================
  const BUFF_TAUNTS = [
    'BEHOLD MY PERFECTLY NORMAL MUSCLES!',
    'Do you even lift, peasant?!',
    'These gains are ALL natural!',
    'I skipped leg day for YOU!',
    'My mustache has its own gym membership!',
    'FLEX FIRST, ASK QUESTIONS LATER!',
  ];
  const BUFF_ROTATION = ['bellyBounce', 'chickenThrow', 'flex', 'spinSmash'];
  const BUFF_DUR = { bellyBounce: 1.5, chickenThrow: 1.8, flex: 2.0, spinSmash: 1.9, eat: 3.2 };

  // A tiny thrown chicken (reused as a projectile).
  function makeChicken() {
    const g = new THREE.Group();
    const white = new THREE.MeshStandardMaterial({ color: 0xf4f0e8, roughness: 1, flatShading: true });
    const red = new THREE.MeshStandardMaterial({ color: 0xd63b3b, roughness: 1, flatShading: true });
    const beak = new THREE.MeshStandardMaterial({ color: 0xe8a23a, roughness: 1, flatShading: true });
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), white); body.scale.set(1, 0.9, 1.2); g.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), white); head.position.set(0, 0.16, 0.18); g.add(head);
    const comb = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.09, 0.12), red); comb.position.set(0, 0.28, 0.18); g.add(comb);
    const bk = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.12, 4), beak); bk.rotation.x = Math.PI / 2; bk.position.set(0, 0.14, 0.32); g.add(bk);
    for (const sx of [-0.18, 0.18]) { const w = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.2), white); w.position.set(sx, 0, 0); g.add(w); }
    return g;
  }

  // The big man himself: huge chest & arms, a belly, tiny legs, a magnificent mustache.
  function makeBuffington() {
    const g = new THREE.Group();
    const skin = new THREE.MeshStandardMaterial({ color: 0xe0a878, roughness: 0.9, flatShading: true });
    const singlet = new THREE.MeshStandardMaterial({ color: 0xc23636, roughness: 0.9, flatShading: true });
    const hair = new THREE.MeshStandardMaterial({ color: 0x2a1c12, roughness: 1, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x3a2a1a, roughness: 1, flatShading: true });
    // legs (comically small)
    const legs = [];
    const legGeo = new THREE.BoxGeometry(0.34, 0.9, 0.34);
    for (const sx of [-0.32, 0.32]) { const l = new THREE.Mesh(legGeo, dark); l.position.set(sx, 0.45, 0); l.castShadow = true; g.add(l); legs.push(l); }
    // huge chest / torso
    const torso = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.35, 0.95), skin); torso.position.y = 1.65; torso.castShadow = true; g.add(torso);
    const singletM = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.9, 0.97), singlet); singletM.position.y = 1.45; g.add(singletM);
    for (const sx of [-0.42, 0.42]) { const st = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.5, 0.2), singlet); st.position.set(sx, 1.9, 0.42); g.add(st); }  // straps
    // pecs
    for (const sx of [-0.4, 0.4]) { const pec = new THREE.Mesh(new THREE.SphereGeometry(0.42, 10, 8), skin); pec.scale.set(1, 0.7, 0.6); pec.position.set(sx, 2.05, 0.4); g.add(pec); }
    // belly
    const belly = new THREE.Mesh(new THREE.SphereGeometry(0.72, 12, 10), skin); belly.scale.set(1.1, 0.85, 0.9); belly.position.set(0, 1.15, 0.35); belly.castShadow = true; g.add(belly);
    // massive arms (upper arm = bicep, forearm) grouped so we can flex them
    const armL = new THREE.Group(), armR = new THREE.Group();
    const mkArm = (grp, side) => {
      const bicep = new THREE.Mesh(new THREE.SphereGeometry(0.42, 10, 8), skin); bicep.scale.set(0.9, 1.15, 0.9); bicep.position.y = -0.35; grp.add(bicep);
      const fore = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 0.9, 8), skin); fore.position.y = -0.95; grp.add(fore);
      const fist = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 8), skin); fist.position.y = -1.45; grp.add(fist);
      grp.position.set(side * 1.02, 2.15, 0.1); g.add(grp);
    };
    mkArm(armL, -1); mkArm(armR, 1);
    legs.push(armL, armR);   // arms animate as "legs[2],[3]"
    // head + face
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.6, 0.6), skin); head.position.y = 2.75; head.castShadow = true; g.add(head);
    const hairT = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.2, 0.64), hair); hairT.position.y = 3.05; g.add(hairT);
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
    for (const sx of [-0.15, 0.15]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 8), eyeMat); e.position.set(sx, 2.82, 0.31); g.add(e); }
    // the magnificent mustache
    const mustache = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.14, 0.12), hair); mustache.position.set(0, 2.62, 0.32); g.add(mustache);
    for (const sx of [-0.28, 0.28]) { const tip = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.22, 0.1), hair); tip.position.set(sx, 2.68, 0.32); g.add(tip); }
    g.userData = { type: 'enemy', kind: 'buffington', legs, mat: skin, eyeMat, belly, armL, armR };
    return g;
  }

  // Build a foe of the given kind and cache each limb's base rotation for the gait.
  function buildModel(kind) {
    const g = kind === 'werewolf' ? makeWerewolf() : kind === 'zombie' ? makeZombie()
      : kind === 'bandit' ? makeBandit() : kind === 'outlaw' ? makeOutlaw()
      : kind === 'buffington' ? makeBuffington()
      : kind === 'bear' ? makeBear() : makeWolf();
    g.userData.legBases = g.userData.legs.map((l) => l.rotation.x);
    W.util.solidify(g);          // never let a foe look hollow / see-through
    return g;
  }

  // --- Lifecycle ------------------------------------------------------------

  let _nextId = 1;

  enemies.init = function (scene) { enemies.scene = scene; };

  enemies.spawn = function (centerPos, dayNum) {
    const ring = U.rand(26, 42);
    const a = U.rand(0, Math.PI * 2);
    const x = centerPos.x + Math.cos(a) * ring;
    const z = centerPos.z + Math.sin(a) * ring;

    // Wolves are the staple; werewolves & zombies grow more common with depth.
    const roll = U.random();
    const zChance = U.clamp(0.18 + (dayNum - 1) * 0.05, 0, 0.5);
    const wChance = U.clamp(0.08 + (dayNum - 1) * 0.05, 0, 0.35);
    // v0.0 legacy: wolves & werewolves only — no zombies
    const kind = W.LEGACY
      ? (roll < U.clamp(0.22 + (dayNum - 1) * 0.05, 0, 0.5) ? 'werewolf' : 'wolf')
      : (roll < zChance ? 'zombie' : roll < zChance + wChance ? 'werewolf' : 'wolf');

    const g = buildModel(kind);
    g.position.set(x, W.world.heightAt(x, z), z);
    g.rotation.y = a;
    enemies.scene.add(g);
    const id = _nextId++;
    g.userData.id = id;

    // foes grow tankier, faster and hit harder every night
    const stats = {
      wolf: { hp: 5 + Math.floor(dayNum * 1.2), speed: U.rand(2.8, 3.6) + dayNum * 0.16, dmg: 7 + Math.round(dayNum * 1.5) },
      werewolf: { hp: 600, speed: U.rand(3.2, 3.9) + dayNum * 0.18, dmg: 14 + dayNum * 2 },
      zombie: { hp: 8 + Math.floor(dayNum * 2.2), speed: U.rand(1.7, 2.3) + dayNum * 0.1, dmg: 10 + Math.round(dayNum * 1.4) },
    }[kind];
    enemies.list.push({ id, group: g, kind, alive: true, hp: stats.hp, speed: stats.speed, dmg: stats.dmg, lastAttack: -99, t: U.rand(0, 10) });
  };

  // The bandit boss: spawns very far away, roams day & night, drops a shotgun.
  enemies.spawnBoss = function (center) {
    const a = U.rand(0, Math.PI * 2);
    const dist = U.rand(W.CONFIG.WORLD_RADIUS * 0.6, W.CONFIG.WORLD_RADIUS * 0.72);   // an epic expedition away
    const x = center.x + Math.cos(a) * dist, z = center.z + Math.sin(a) * dist;
    const g = buildModel('bandit');
    g.position.set(x, W.world.heightAt(x, z), z); g.rotation.y = a;
    enemies.scene.add(g);
    const id = _nextId++; g.userData.id = id;
    const e = { id, group: g, kind: 'bandit', alive: true, hp: 1500, maxHp: 1500, speed: 3.0, dmg: 10, lastAttack: -99, t: 0, isBoss: true, summonCD: 8, shootCD: 3 };
    enemies.list.push(e); enemies.boss = e;
    if (W.world.placeBanditCamp) W.world.placeBanditCamp(x, z);   // a hideout at his spawn
    for (let i = 0; i < 3; i++) enemies.spawnGuard(e);   // starts with a few bodyguards
    if (W.hud) W.hud.banner('A BANDIT OFFICER ROAMS', 'Guarded by his gang — hunt him for his shotgun 🔫', '#ffb24a');
  };

  // ---- Sir Buffington: spawn, abilities & FX --------------------------------
  enemies._buffFx = [];
  enemies.spawnBuffington = function (center) {
    const a = U.rand(0, Math.PI * 2);
    const dist = U.rand(38, 58);
    const x = center.x + Math.cos(a) * dist, z = center.z + Math.sin(a) * dist;
    const g = buildModel('buffington');
    g.position.set(x, W.world.heightAt(x, z), z); g.rotation.y = a + Math.PI;
    enemies.scene.add(g);
    const id = _nextId++; g.userData.id = id;
    const e = { id, group: g, kind: 'buffington', alive: true, hp: 100000, maxHp: 100000, speed: 2.4, dmg: 90,
      lastAttack: -99, t: 0, isBoss: true, buffBoss: true, abilityCD: 3, abilityIdx: 0, tauntCD: U.rand(3, 6), healCD: 0, cast: null,
      minionCD: 0, minionCap: 5 };
    enemies.list.push(e); enemies.buff = e;
    for (let i = 0; i < e.minionCap; i++) enemies.spawnBuffMinion(e);   // opening squad of gym cubs
    if (W.sfx && W.sfx.roar) W.sfx.roar();
    if (W.hud) W.hud.banner('💪 SIR BUFFINGTON APPEARS', 'And he brought his spotters!', '#ff9a3a');
  };

  // Build one "gym cub" (a pint-sized bear) at (x,z). `extra` is merged onto the
  // enemy record so callers can tag it (guard: boss for the pack, ritualCub for the ritual).
  enemies.makeGymCub = function (x, z, hp, extra) {
    const g = buildModel('bear');
    g.scale.set(0.7, 0.7, 0.7);                              // pint-sized next to the boss
    g.position.set(x, W.world.heightAt(x, z), z); g.rotation.y = U.rand(0, Math.PI * 2);
    enemies.scene.add(g);
    const id = _nextId++; g.userData.id = id;
    const e = Object.assign({ id, group: g, kind: 'bear', alive: true, hp: hp, maxHp: hp, speed: U.rand(3.6, 4.3), dmg: 16,
      lastAttack: -99, t: U.rand(0, 5) }, extra || {});
    enemies.list.push(e);
    return e;
  };

  // Sir Buffington's minions: beefy little "gym cubs" that guard him and pile on.
  enemies.spawnBuffMinion = function (boss) {
    const a = U.rand(0, Math.PI * 2), r = U.rand(3, 6);
    const x = boss.group.position.x + Math.cos(a) * r, z = boss.group.position.z + Math.sin(a) * r;
    return enemies.makeGymCub(x, z, 90, { guard: boss, buffMinion: true });
  };

  // A lone, tougher gym cub summoned by a ritual seal — hunts the player directly.
  enemies.spawnGymCub = function (x, z) {
    return enemies.makeGymCub(x, z, 260, { ritualCub: true });
  };

  function buffDamageNear(x, z, radius, amount) {
    const ts = enemies._lastTargets || [];
    for (const t of ts) { if (Math.hypot(t.pos.x - x, t.pos.z - z) < radius) t.onBite(nAtk(amount)); }
    // his shockwaves also smash the King's knights caught in the blast
    const ks = W.player && W.player.knights;
    if (ks) { for (const k of ks) { if (Math.hypot(k.g.position.x - x, k.g.position.z - z) < radius) { k.hp -= amount; if (k.hp <= 0) k.dead = true; } } }
  }
  function knightsNear(x, z, radius) {
    const ks = W.player && W.player.knights; if (!ks) return 0;
    let n = 0; for (const k of ks) if (Math.hypot(k.g.position.x - x, k.g.position.z - z) < radius) n++;
    return n;
  }
  function spawnRing(x, y, z) {
    const m = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.18, 8, 24),
      new THREE.MeshBasicMaterial({ color: 0xffd24a, transparent: true, opacity: 0.9, fog: false }));
    m.rotation.x = -Math.PI / 2; m.position.set(x, y + 0.2, z); enemies.scene.add(m);
    enemies._buffFx.push({ mesh: m, fx: 'ring', t: 0, dur: 0.6 });
  }
  function spawnBoom(x, y, z, dmg) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xff7b2a, transparent: true, opacity: 0.95, fog: false }));
    m.position.set(x, y, z); enemies.scene.add(m);
    enemies._buffFx.push({ mesh: m, fx: 'boom', t: 0, dur: 0.4 });
    if (dmg) buffDamageNear(x, z, 2.6, dmg);
  }
  function spawnThrownChicken(x, y, z, tx, tz) {
    const m = makeChicken(); m.position.set(x, y, z); enemies.scene.add(m);
    const dx = tx - x, dz = tz - z, d = Math.hypot(dx, dz) || 1;
    const sp = 14;
    enemies._buffFx.push({ mesh: m, fx: 'chick', t: 0, dur: 2.2, hit: false,
      vx: (dx / d) * sp, vy: 6.5, vz: (dz / d) * sp, spin: U.rand(6, 12) });
  }
  function stepBuffFx(dt) {
    for (let i = enemies._buffFx.length - 1; i >= 0; i--) {
      const f = enemies._buffFx[i]; f.t += dt; const k = U.clamp(f.t / f.dur, 0, 1);
      if (f.fx === 'ring') { const s = 1 + k * 11; f.mesh.scale.set(s, s, 1); f.mesh.material.opacity = 0.9 * (1 - k); }
      else if (f.fx === 'boom') { const s = 1 + k * 3; f.mesh.scale.setScalar(s); f.mesh.material.opacity = 0.95 * (1 - k); }
      else if (f.fx === 'chick') {
        f.vy -= 16 * dt; f.mesh.position.x += f.vx * dt; f.mesh.position.y += f.vy * dt; f.mesh.position.z += f.vz * dt;
        f.mesh.rotation.x += f.spin * dt; f.mesh.rotation.z += f.spin * 0.5 * dt;
        if (!f.hit) { const ts = enemies._lastTargets || [];
          for (const t of ts) { if (Math.hypot(t.pos.x - f.mesh.position.x, t.pos.z - f.mesh.position.z) < 1.3 && Math.abs(f.mesh.position.y - t.pos.y) < 2.0) { t.onBite(nAtk(11)); f.hit = true; break; } } }
        const gy = W.world.heightAt(f.mesh.position.x, f.mesh.position.z);
        if (f.mesh.position.y <= gy + 0.2) f.t = f.dur;   // landed -> expire
      }
      else if (f.fx === 'debris') { f.vy -= 20 * dt; f.mesh.position.x += f.vx * dt; f.mesh.position.y += f.vy * dt; f.mesh.position.z += f.vz * dt; f.mesh.rotation.x += 8 * dt; f.mesh.material.opacity = 1 - k; }
      if (f.t >= f.dur) { enemies.scene.remove(f.mesh); enemies._buffFx.splice(i, 1); }
    }
  }

  // Sir Buffington's per-frame brain: taunts, healing, and a rotating combo of
  // belly-bounce / chicken-throw / flex-explode / spin-smash.
  enemies.updateBuffington = function (e, dt, targets) {
    const g = e.group; e.t += dt;
    let tgt = targets[0], bestD = 1e9;
    for (const t of targets) { const dd = Math.hypot(t.pos.x - g.position.x, t.pos.z - g.position.z); if (dd < bestD) { bestD = dd; tgt = t; } }
    const dx = tgt.pos.x - g.position.x, dz = tgt.pos.z - g.position.z, d = Math.hypot(dx, dz) || 1;
    const ground = W.world.heightAt(g.position.x, g.position.z);
    g.position.y = ground; g.rotation.z = 0; g.scale.set(1, 1, 1);
    if (g.userData.armL) { g.userData.armL.rotation.z = 0; g.userData.armR.rotation.z = 0; }

    // taunts
    e.tauntCD -= dt;
    if (e.tauntCD <= 0 && bestD < 44) { e.tauntCD = U.rand(6, 11); if (W.hud) W.hud.toast('💪 Sir Buffington: “' + BUFF_TAUNTS[U.randInt(0, BUFF_TAUNTS.length - 1)] + '”'); }

    // endlessly whistle up fresh gym cubs — Sir Buffington has INFINITE spotters
    e.minionCD -= dt;
    if (e.minionCD <= 0 && bestD < 60) {
      enemies.spawnBuffMinion(e);
      if (W.hud) W.hud.toast('🐻 Sir Buffington whistles for another spotter!');
      e.minionCD = U.rand(2.5, 4.5);
    }

    // heal: retreat & eat when hurt — smarter now (heals earlier, more often)
    if (e.healCD > 0) e.healCD -= dt;
    if (!e.cast && e.hp < e.maxHp * 0.5 && e.healCD <= 0) {
      e.cast = { name: 'eat', t: 0, tick: 0 }; e.healCD = 20;
      if (W.hud) W.hud.toast('🥪 Sir Buffington backs off to eat a sandwich…');
    }

    // SMART ability choice: AoE the swarm / close player, chuck chickens from afar,
    // spin to close the gap, and rage faster the more hurt he is.
    e.abilityCD -= dt;
    const enraged = e.hp < e.maxHp * 0.35;
    if (!e.cast && bestD < 28 && e.abilityCD <= 0) {
      const swarm = knightsNear(g.position.x, g.position.z, 7);      // knights piling on him
      let name;
      if (swarm >= 5 || bestD < 6) name = U.chance(0.5) ? 'bellyBounce' : 'spinSmash';   // clear the crowd
      else if (bestD > 15) name = U.chance(0.65) ? 'chickenThrow' : 'spinSmash';         // ranged / gap-close
      else name = ['flex', 'spinSmash', 'bellyBounce', 'chickenThrow'][U.randInt(0, 3)]; // mix it up
      e.cast = { name, t: 0, tick: 0, did: false };
      e.abilityCD = U.rand(2.2, 3.4) * (enraged ? 0.55 : 1);         // enraged = abilities back-to-back
      g.rotation.y = Math.atan2(dx, dz);
    }

    if (e.cast) { runBuffAbility(e, dt, targets, ground, tgt); return; }

    // otherwise: stomp toward the nearest target and body-slam when close
    g.rotation.y = Math.atan2(dx, dz);
    const reach = 2.8;
    if (d > reach) {
      const nx = dx / d, nz = dz / d, spd = e.speed * (enraged ? 1.45 : 1) * (isNight() ? NIGHT_SPD : 1);   // enraged = charges faster
      g.position.x += nx * spd * dt; g.position.z += nz * spd * dt;
      const tmp = { x: g.position.x, z: g.position.z }; W.world.resolveCollision(tmp, 0.7); g.position.x = tmp.x; g.position.z = tmp.z;
      const swing = Math.sin(e.t * 6) * 0.5, bb = g.userData.legBases, legs = g.userData.legs;
      legs[0].rotation.x = bb[0] + swing; legs[1].rotation.x = bb[1] - swing;
      g.position.y = ground + Math.abs(Math.sin(e.t * 8)) * 0.05;
    } else if (e.t - e.lastAttack > 1.1) {
      e.lastAttack = e.t; tgt.onBite(nAtk(e.dmg));
      if (W.sfx && W.sfx.growl && U.chance(0.4)) W.sfx.growl();
      g.position.x -= (dx / d) * 0.3; g.position.z -= (dz / d) * 0.3;
    }
  };

  function runBuffAbility(e, dt, targets, ground, tgt) {
    const g = e.group, c = e.cast; c.t += dt;
    const dur = BUFF_DUR[c.name];
    if (c.name === 'bellyBounce') {
      if (c.t < 0.4) { const s = 1 - c.t; g.scale.set(1.15, 0.8 + 0.2 * (1 - c.t / 0.4), 1.15); }   // crouch
      else if (c.t < 1.0) { const p = (c.t - 0.4) / 0.6; g.position.y = ground + 4.2 * (p * (1 - p)) * 4 * 0.25; g.scale.set(0.9, 1.15, 0.9); }
      else { g.position.y = ground; if (!c.did) { c.did = true; spawnRing(g.position.x, ground, g.position.z); buffDamageNear(g.position.x, g.position.z, 6.5, 24); if (W.hud) W.hud.toast('💥 BELLY FLOP SHOCKWAVE!'); } }
    } else if (c.name === 'chickenThrow') {
      c.tick -= dt;
      if (c.tick <= 0 && c.t < dur - 0.2) { c.tick = 0.34; spawnThrownChicken(g.position.x, g.position.y + 2.4, g.position.z, tgt.pos.x, tgt.pos.z); if (!c.did) { c.did = true; if (W.hud) W.hud.toast('🐔 TAKE MY CHICKENS!'); } }
      if (g.userData.armR) g.userData.armR.rotation.z = Math.sin(c.t * 18) * 0.7;
    } else if (c.name === 'flex') {
      if (g.userData.armL) { g.userData.armL.rotation.z = 1.2; g.userData.armR.rotation.z = -1.2; }   // double biceps
      const pulse = 1 + Math.abs(Math.sin(c.t * 10)) * 0.06; g.scale.set(pulse, pulse, pulse);
      c.tick -= dt;
      if (c.tick <= 0) { c.tick = 0.28; const a = U.rand(0, 6.28), r = U.rand(1.5, 5.5); spawnBoom(g.position.x + Math.cos(a) * r, ground + 0.6, g.position.z + Math.sin(a) * r, 14); }
      if (!c.did) { c.did = true; if (W.hud) W.hud.toast('💪 BEHOLD MY PERFECTLY NORMAL MUSCLES!'); }
    } else if (c.name === 'spinSmash') {
      g.rotation.y += 15 * dt;
      c.tick -= dt;
      if (c.tick <= 0) { c.tick = 0.4; buffDamageNear(g.position.x, g.position.z, 4.8, 15);
        const a = U.rand(0, 6.28), r = 3.5; const box = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), new THREE.MeshStandardMaterial({ color: 0x8a5a2e, flatShading: true }));
        box.position.set(g.position.x, ground + 0.4, g.position.z); enemies.scene.add(box);
        enemies._buffFx.push({ mesh: box, fx: 'debris', t: 0, dur: 0.8, vx: Math.cos(a) * 7, vy: 5, vz: Math.sin(a) * 7 }); }
      if (!c.did) { c.did = true; if (W.hud) W.hud.toast('🌀 AAAAAAAHHH!!!'); }
    } else if (c.name === 'eat') {
      g.scale.set(1.1, 0.7, 1.1);   // sit down
      e.hp = Math.min(e.maxHp, e.hp + (90 / BUFF_DUR.eat) * dt);           // smarter: heals more
      const bx = g.position.x - tgt.pos.x, bz = g.position.z - tgt.pos.z, bd = Math.hypot(bx, bz) || 1;
      g.position.x += (bx / bd) * 4.0 * dt; g.position.z += (bz / bd) * 4.0 * dt;   // back away while eating
      if (g.userData.armR) g.userData.armR.rotation.z = -0.9 + Math.sin(c.t * 8) * 0.3;   // munching
    }
    if (c.t >= dur) { e.cast = null; g.scale.set(1, 1, 1); if (g.userData.armL) { g.userData.armL.rotation.z = 0; g.userData.armR.rotation.z = 0; } if (c.name === 'eat' && W.hud) W.hud.toast('😤 Sir Buffington: “Delicious! Now where were we?”'); }
  }

  // A bodyguard outlaw that orbits and protects a given boss.
  enemies.spawnGuard = function (boss) {
    const a = U.rand(0, Math.PI * 2), r = U.rand(2.5, 4.5);
    const x = boss.group.position.x + Math.cos(a) * r, z = boss.group.position.z + Math.sin(a) * r;
    const g = buildModel('outlaw');
    const rifle = U.chance(0.4);                 // ~40% of guards carry rifles
    if (rifle) giveRifle(g); else giveSword(g);
    g.position.set(x, W.world.heightAt(x, z), z); g.rotation.y = a;
    enemies.scene.add(g);
    const id = _nextId++; g.userData.id = id;
    enemies.list.push({ id, group: g, kind: 'outlaw', alive: true, hp: 12, speed: 3.3, dmg: rifle ? 9 : 13, lastAttack: -99, t: U.rand(0, 5), guard: boss, rifle, sword: !rifle, shootCD: U.rand(1.5, 3) });
  };

  // Keep tougher foes (bears & bandits) at least 200m from the home camp.
  function farFromCamp(x, z) {
    const cp = W.world.campPos || { x: 0, z: 0 };
    return Math.hypot(x - cp.x, z - cp.z) >= 200;
  }

  // A bear that prowls the woods and hunts day & night.
  enemies.spawnBear = function (center, dayNum) {
    const ring = U.rand(28, 48), a = U.rand(0, Math.PI * 2);
    const x = center.x + Math.cos(a) * ring, z = center.z + Math.sin(a) * ring;
    if (!farFromCamp(x, z)) return;              // no bears near camp
    const g = buildModel('bear');
    g.position.set(x, W.world.heightAt(x, z), z); g.rotation.y = a;
    enemies.scene.add(g);
    const id = _nextId++; g.userData.id = id;
    enemies.list.push({ id, group: g, kind: 'bear', alive: true, hp: (16 + dayNum * 2) * 3, speed: U.rand(3.2, 3.9), dmg: 12 + dayNum, lastAttack: -99, t: U.rand(0, 5) });
  };

  // A free-roaming bandit out in the desert (day & night).
  enemies.spawnDesertBandit = function (center) {
    const ring = U.rand(22, 40), a = U.rand(0, Math.PI * 2);
    const x = center.x + Math.cos(a) * ring, z = center.z + Math.sin(a) * ring;
    if (!farFromCamp(x, z)) return;              // no bandits near camp
    const g = buildModel('outlaw');
    const rifle = U.chance(0.5);                 // desert snipers: half carry rifles
    if (rifle) giveRifle(g); else giveSword(g);
    g.position.set(x, W.world.heightAt(x, z), z); g.rotation.y = a;
    enemies.scene.add(g);
    const id = _nextId++; g.userData.id = id;
    enemies.list.push({ id, group: g, kind: 'outlaw', alive: true, hp: 10, speed: 3.0, dmg: rifle ? 8 : 11, lastAttack: -99, t: U.rand(0, 5), rifle, sword: !rifle, shootCD: U.rand(1.5, 3) });
  };

  // Bandits that guard the wilderness huts — they linger by their hut until you loot it.
  enemies.spawnHutBandits = function () {
    const spots = W.world.hutSpots; if (!spots || !enemies.scene) return;
    for (const h of spots) {
      const a = U.rand(0, Math.PI * 2), r = U.rand(2.2, 4);
      const x = h.x + Math.cos(a) * r, z = h.z + Math.sin(a) * r;
      const g = buildModel('outlaw');
      const rifle = U.chance(0.4);
      if (rifle) giveRifle(g); else giveSword(g);
      g.position.set(x, W.world.heightAt(x, z), z); g.rotation.y = a;
      enemies.scene.add(g);
      const id = _nextId++; g.userData.id = id;
      enemies.list.push({ id, group: g, kind: 'outlaw', alive: true, hp: 12, speed: 3.1, dmg: rifle ? 8 : 11, lastAttack: -99, t: U.rand(0, 5), rifle, sword: !rifle, shootCD: U.rand(1.5, 3), home: { x: h.x, z: h.z } });
    }
    enemies._hutBanditsSpawned = true;
  };

  // A raider that storms the home camp (day 8+ nightly raids).
  enemies.spawnRaider = function (dayNum, target) {
    const cp = target || W.world.campPos || { x: 0, z: 0 };
    const a = U.rand(0, Math.PI * 2), r = U.rand(16, 30);
    const x = cp.x + Math.cos(a) * r, z = cp.z + Math.sin(a) * r;
    const g = buildModel('outlaw');
    const rifle = U.chance(0.35);
    if (rifle) giveRifle(g); else giveSword(g);
    g.position.set(x, W.world.heightAt(x, z), z); g.rotation.y = a + Math.PI;   // face the target
    enemies.scene.add(g);
    const id = _nextId++; g.userData.id = id;
    enemies.list.push({ id, group: g, kind: 'outlaw', alive: true, hp: 12 + dayNum, speed: 3.2,
      dmg: rifle ? 9 : 13, lastAttack: -99, t: U.rand(0, 5), raider: true, rifle, sword: !rifle, shootCD: U.rand(1.5, 3) });
  };

  // A HUGE raid on the village — a horde of bandits descends all at once.
  enemies.summonVillageRaid = function (dayNum) {
    const vp = W.world.villagePos; if (!vp) return;
    const n = 18 + dayNum * 2;
    for (let i = 0; i < n; i++) enemies.spawnRaider(dayNum, vp);
    if (W.hud && W.hud.banner) W.hud.banner('⚔ HUGE BANDIT RAID!', 'A horde descends on the village — hold the line!', '#ff3a2a');
  };

  // A roaming bandit patrol: a small armed group that prowls the wilds day & night.
  enemies.spawnPatrol = function (center, dayNum) {
    const a = U.rand(0, Math.PI * 2), r = U.rand(55, 90);
    const bx = center.x + Math.cos(a) * r, bz = center.z + Math.sin(a) * r;
    if (!farFromCamp(bx, bz)) return;                       // not right on the home camp
    const n = U.randInt(2, 4);
    for (let i = 0; i < n; i++) {
      const ox = bx + U.rand(-4, 4), oz = bz + U.rand(-4, 4);
      const g = buildModel('outlaw');
      const rifle = U.chance(0.4);
      if (rifle) giveRifle(g); else giveSword(g);
      g.position.set(ox, W.world.heightAt(ox, oz), oz); g.rotation.y = U.rand(0, 6.28);
      enemies.scene.add(g);
      const id = _nextId++; g.userData.id = id;
      enemies.list.push({ id, group: g, kind: 'outlaw', alive: true, hp: 11 + dayNum, speed: 3.1,
        dmg: rifle ? 8 : 12, lastAttack: -99, t: U.rand(0, 5), patrol: true, rifle, sword: !rifle, shootCD: U.rand(1.5, 3) });
    }
  };

  // An outlaw that defends a bandit outpost (spawns when you get close).
  enemies.spawnOutpostGuard = function (o, oi) {
    const a = U.rand(0, Math.PI * 2), r = U.rand(2, 7);
    const x = o.x + Math.cos(a) * r, z = o.z + Math.sin(a) * r;
    const g = buildModel('outlaw');
    const rifle = U.chance(0.45);
    if (rifle) giveRifle(g); else giveSword(g);
    g.position.set(x, W.world.heightAt(x, z), z); g.rotation.y = a;
    enemies.scene.add(g);
    const id = _nextId++; g.userData.id = id;
    enemies.list.push({ id, group: g, kind: 'outlaw', alive: true, hp: 12, speed: 3.1, dmg: rifle ? 9 : 12, lastAttack: -99, t: U.rand(0, 5), outpost: oi, rifle, sword: !rifle, shootCD: U.rand(1.5, 3) });
  };

  // ===== BANDIT TOWN: revolver bandits + a Maxim-gun boss (see bandittown.js) ===
  // A holstered/drawn revolver at the hip — the town bandits' sidearm.
  function giveRevolver(g) {
    if (!g || g.userData.hasRevolver) return;
    const s = new THREE.Group();
    const blue = new THREE.MeshStandardMaterial({ color: 0x2a2d33, metalness: 0.6, roughness: 0.4 });
    const woodM = new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 1 });
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.05, 0.34), blue); barrel.position.z = 0.16; s.add(barrel);
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.1, 8), blue); cyl.rotation.x = Math.PI / 2; cyl.position.z = 0.0; s.add(cyl);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.16, 0.08), woodM); grip.position.set(0, -0.1, -0.06); grip.rotation.x = 0.3; s.add(grip);
    s.position.set(0.34, 1.02, 0.16); s.rotation.set(-0.2, 0, 0);
    g.add(s); g.userData.hasRevolver = true;
  }
  // A tripod-mounted Maxim machine gun (water-cooled jacket, boxy receiver) — the boss's weapon.
  function makeMaximGun() {
    const g = new THREE.Group();
    const black = new THREE.MeshStandardMaterial({ color: 0x1c1e22, metalness: 0.55, roughness: 0.5, flatShading: true });
    const steel = new THREE.MeshStandardMaterial({ color: 0x33373d, metalness: 0.6, roughness: 0.4, flatShading: true });
    const woodM = new THREE.MeshStandardMaterial({ color: 0x4a2f18, roughness: 1, flatShading: true });
    // tripod: three splayed legs on block feet
    for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2; const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.2, 0.1), black); leg.position.set(Math.cos(a) * 0.5, 0.55, Math.sin(a) * 0.5); leg.rotation.z = Math.cos(a) * 0.32; leg.rotation.x = -Math.sin(a) * 0.32; g.add(leg); const foot = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.22), steel); foot.position.set(Math.cos(a) * 0.72, 0.06, Math.sin(a) * 0.72); g.add(foot); }
    const pivot = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.22, 10), steel); pivot.position.y = 1.15; g.add(pivot);
    // receiver + water-cooled barrel jacket pointing +Z
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.4, 0.6), black); receiver.position.set(0, 1.4, -0.1); g.add(receiver);
    const jacket = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 1.15, 10), black); jacket.rotation.x = Math.PI / 2; jacket.position.set(0, 1.42, 0.75); g.add(jacket);
    for (const zz of [0.35, 0.75, 1.15]) { const band = new THREE.Mesh(new THREE.CylinderGeometry(0.185, 0.185, 0.07, 10), steel); band.rotation.x = Math.PI / 2; band.position.set(0, 1.42, zz); g.add(band); }
    const muzzle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.16), steel); muzzle.position.set(0, 1.42, 1.4); g.add(muzzle);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.34, 0.09), woodM); grip.position.set(0.28, 1.28, -0.32); g.add(grip);
    const sight = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.22, 0.03), steel); sight.position.set(0, 1.72, 0.1); g.add(sight);
    g.userData.muzzle = muzzle;
    return g;
  }
  enemies._makeMaximGun = makeMaximGun;

  // A lighter pistol crack for the town's revolver bandits (short range, modest damage).
  enemies.revolverShoot = function (e, tgt) {
    const ex = e.group.position.x, ey = e.group.position.y + 1.15, ez = e.group.position.z;
    const d = Math.hypot(tgt.pos.x - ex, tgt.pos.z - ez) || 1;
    if (W.sfx && W.sfx.gun && d < 30) W.sfx.gun();
    if (U.chance(0.14)) tgt.onBite(nAtk(12));               // revolver: ~1 in 7 lands, 12 dmg
    let aimx = tgt.pos.x, aimz = tgt.pos.z; aimx += U.rand(-6, 6); aimz += U.rand(-6, 6);
    const ax = aimx - ex, az = aimz - ez, ad = Math.hypot(ax, az) || 1, nx = ax / ad, nz = az / ad;
    const flash = new THREE.Mesh(new THREE.SphereGeometry(0.12, 6, 6), new THREE.MeshBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0.9, fog: false }));
    flash.position.set(ex + nx * 0.7, ey, ez + nz * 0.7); enemies.scene.add(flash);
    enemies._buffFx.push({ mesh: flash, fx: 'boom', t: 0, dur: 0.12 });
  };

  // One revolver-toting town bandit at (x,z). Tagged so bandittown.js tracks & the town never respawns.
  enemies.spawnTownBandit = function (x, z, opts) {
    opts = opts || {};
    const g = buildModel('outlaw');
    giveRevolver(g);
    g.position.set(x, W.world.heightAt(x, z), z); g.rotation.y = U.rand(0, 6.28);
    enemies.scene.add(g);
    const id = _nextId++; g.userData.id = id;
    const e = { id, group: g, kind: 'outlaw', alive: true, hp: opts.hp || 34, maxHp: opts.hp || 34, speed: opts.speed || 2.9, dmg: 10,
      lastAttack: -99, t: U.rand(0, 5), revolver: true, shootCD: U.rand(0.8, 2.2), town: true, noRespawn: true };
    enemies.list.push(e);
    return e;
  };

  // The Maxim-gun boss: a tanky gunner who mows the player down with rapid fire.
  enemies.spawnMaximGunner = function (x, z) {
    const g = buildModel('outlaw');
    const gun = makeMaximGun(); gun.scale.set(0.85, 0.85, 0.85); gun.position.set(0, -0.2, 0.5); g.add(gun);   // stands behind the emplacement
    g.position.set(x, W.world.heightAt(x, z), z); g.rotation.y = 0;
    enemies.scene.add(g);
    const id = _nextId++; g.userData.id = id;
    const e = { id, group: g, kind: 'outlaw', alive: true, hp: 900, maxHp: 900, speed: 0.7, dmg: 20,
      lastAttack: -99, t: 0, rifle: true, mag: 40, shootCD: U.rand(0.5, 1), town: true, noRespawn: true, maximBoss: true };
    enemies.list.push(e);
    return e;
  };

  // A static wall-turret gunner on the town wall — a bandit behind a Maxim gun.
  // Placed at an explicit height (stays put); bandittown.js handles its aim & fire.
  enemies.spawnTownTurret = function (x, y, z) {
    const g = buildModel('outlaw');
    const gun = makeMaximGun(); gun.scale.set(0.8, 0.8, 0.8); gun.position.set(0, -0.2, 0.5); g.add(gun);
    g.position.set(x, y, z);
    enemies.scene.add(g);
    const id = _nextId++; g.userData.id = id;
    const e = { id, group: g, kind: 'outlaw', alive: true, hp: 220, maxHp: 220, speed: 0, dmg: 0,
      lastAttack: -99, t: 0, town: true, noRespawn: true, townTurret: true, gy: y };
    enemies.list.push(e);
    return e;
  };

  // The boss fires its sawed-off shotgun — also a lousy shot, hits maybe 1 in 3.
  enemies.bossShoot = function (e, tgt) {
    const ex = e.group.position.x, ez = e.group.position.z;
    const d = Math.hypot(tgt.pos.x - ex, tgt.pos.z - ez) || 1;
    if (U.chance(0.2)) tgt.onBite(nAtk(Math.max(6, Math.round(26 - d))));   // bad aim — misses most shots; close = harder hit
    const flash = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xffd24a, transparent: true, opacity: 0.95, fog: false }));
    const nx = (tgt.pos.x - ex) / d, nz = (tgt.pos.z - ez) / d;
    flash.position.set(ex + nx * 0.8, e.group.position.y + 1.6, ez + nz * 0.8);
    enemies.scene.add(flash);
    setTimeout(() => enemies.scene.remove(flash), 90);
  };

  // A rifle outlaw fires from range — but the bandits have HORRIBLE aim and
  // miss most of their shots (the tracer visibly whizzes wide).
  enemies.rifleShoot = function (e, tgt) {
    const ex = e.group.position.x, ey = e.group.position.y + 1.3, ez = e.group.position.z;
    const d = Math.hypot(tgt.pos.x - ex, tgt.pos.z - ez) || 1;
    if (W.sfx && W.sfx.gun && d < 44) W.sfx.gun();          // you can HEAR the rifle crack
    const hit = U.chance(0.08);                             // ABYSMAL aim — lands only ~1 in 12 shots
    if (hit) tgt.onBite(nAtk(40));                          // nerfed: a hit stings (40) but no longer near-lethal
    // aim toward the target, but spray wildly wide on a miss
    let aimx = tgt.pos.x, aimz = tgt.pos.z;
    if (!hit) { aimx += U.rand(-12, 12); aimz += U.rand(-12, 12); }
    const ax = aimx - ex, az = aimz - ez, ad = Math.hypot(ax, az) || 1;
    const nx = ax / ad, nz = az / ad;
    const flash = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0.95, fog: false }));
    flash.position.set(ex + nx * 1.0, ey, ez + nz * 1.0);
    enemies.scene.add(flash);
    const len = Math.min(d, 40);
    const tracer = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, len),
      new THREE.MeshBasicMaterial({ color: 0xfff0b0, transparent: true, opacity: 0.6, fog: false }));
    tracer.position.set(ex + nx * (len / 2 + 1), ey, ez + nz * (len / 2 + 1));
    tracer.rotation.y = Math.atan2(nx, nz);
    enemies.scene.add(tracer);
    setTimeout(() => { enemies.scene.remove(flash); enemies.scene.remove(tracer); }, 80);
  };

  function applyHit(e, amount, fromPos) {
    e.hp -= amount * (isNight() ? NIGHT_TOUGH : 1) * ((e._defT || 0) > 0 ? 1.6 : 1);   // tankier after dark; +60% while love-struck
    const mat = e.group.userData.mat;
    if (mat) { const orig = mat.color.getHex(); mat.color.setHex(0xffffff); setTimeout(() => mat.color.setHex(orig), 70); }
    const dx = e.group.position.x - fromPos.x;
    const dz = e.group.position.z - fromPos.z;
    const d = Math.hypot(dx, dz) || 1;
    const kb = e.kind === 'werewolf' ? 0.3 : 0.6;
    e.group.position.x += (dx / d) * kb;
    e.group.position.z += (dz / d) * kb;
    if (e.hp <= 0) { enemies.kill(e); return true; }
    return false;
  }

  // Damage by mesh root (the local player's swing). Returns true if it died.
  // Approx head height (above the enemy's feet) per kind — for headshots.
  const HEAD_Y = { wolf: 0.85, werewolf: 2.4, zombie: 1.72, bandit: 2.62, outlaw: 1.86, bear: 1.2, buffington: 2.8 };
  enemies.headY = function (e) { return HEAD_Y[e && e.kind] || 1.7; };

  enemies.damage = function (rootGroup, amount, fromPos) {
    const e = enemies.list.find((x) => x.group === rootGroup);
    if (!e || !e.alive) return false;
    return applyHit(e, amount, fromPos);
  };

  // Damage by id (a remote player's swing, host-side). Returns true if it died.
  enemies.damageById = function (id, amount, fromPos) {
    const e = enemies.list.find((x) => x.id === id);
    if (!e || !e.alive) return false;
    return applyHit(e, amount, fromPos);
  };

  // --- Kawaii Fighter: heart-arrow stun + defense-down + floating hearts -------
  enemies._kawaiiFx = [];
  function heartSprite() {
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 64;
    const ctx = cv.getContext('2d'); ctx.font = '52px serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('💖', 32, 36);
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), depthTest: false, transparent: true }));
    spr.renderOrder = 997; return spr;
  }
  // Called by a Kawaii heart arrow hit: freeze the foe, pop hearts, and soften its armor.
  enemies.kawaiiStun = function (rootGroup, stun, defDur) {
    const e = enemies.list.find((x) => x.group === rootGroup);
    if (!e || !e.alive || e.buffBoss) return;                 // Sir Buffington is too swole to charm
    e._stunT = Math.max(e._stunT || 0, stun || 2);
    e._defT = Math.max(e._defT || 0, defDur || 5);
    const base = (HEAD_Y[e.kind] || 1.7) + 0.5;
    for (let i = 0; i < 3; i++) {
      const s = heartSprite(); enemies.scene.add(s);
      enemies._kawaiiFx.push({ spr: s, e, t: 0, dur: (stun || 2), ox: (Math.random() - 0.5) * 0.7, oz: (Math.random() - 0.5) * 0.5, base, ph: Math.random() * 6.28 });
    }
  };
  function stepKawaiiFx(dt) {
    for (let i = enemies._kawaiiFx.length - 1; i >= 0; i--) {
      const f = enemies._kawaiiFx[i]; f.t += dt;
      const g = f.e && f.e.group;
      if (g) f.spr.position.set(g.position.x + f.ox + Math.sin(f.t * 3 + f.ph) * 0.15, g.position.y + f.base + f.t * 0.8, g.position.z + f.oz);
      const k = f.t / f.dur;
      f.spr.material.opacity = k < 0.6 ? 1 : Math.max(0, 1 - (k - 0.6) / 0.4);
      const sc = 0.6 + Math.min(f.t * 2, 0.3); f.spr.scale.set(sc, sc, 1);
      if (f.t >= f.dur || !f.e.alive) { enemies.scene.remove(f.spr); if (f.spr.material.map) f.spr.material.map.dispose(); f.spr.material.dispose(); enemies._kawaiiFx.splice(i, 1); }
    }
  }

  // Death only — kill credit/rewards are handled by the attacker (see player.creditKill).
  enemies.kill = function (e) {
    e.alive = false;
    const i = enemies.list.indexOf(e);
    if (i >= 0) enemies.list.splice(i, 1);
    let kept = false;
    if (W.ritual && W.ritual.onKill) { try { kept = W.ritual.onKill(e); } catch (err) {} }   // the Wolf Ritual may keep the body as a corpse
    if (!kept) enemies._dying.push({ group: e.group, t: 0 });                                  // otherwise it shrinks away as before
    if (e.buffBoss) {
      enemies.buff = null; enemies.buffTimer = 150;     // Sir Buffington returns in ~2.5 min
      if (W.hud) W.hud.banner('💪 SIR BUFFINGTON DOWN', 'IMPOSSIBLE! I did 12 push-ups this morning!', '#ff9a3a');
      enemies.finishChapterOne();                       // beating the champion ends Chapter One
    } else if (e.isBoss) {
      enemies.boss = null; enemies.bossTimer = 120;     // a new bandit in ~2 min
      enemies._officerKilled = true;                    // remembered by the Bandit King's taunt
      if (W.world.dropShotgun) W.world.dropShotgun(e.group.position.x, e.group.position.z);
      if (W.hud) W.hud.banner('BANDIT OFFICER DOWN', 'He dropped a sawed-off shotgun 🔫 — grab it (G)', '#8fd36a');
    }
  };

  // Beating Sir Buffington (the champion) completes Chapter One — then the Bandit King
  // appears to threaten you, naming the officer too if you killed him.
  enemies.finishChapterOne = function () {
    if (enemies._chapterOneDone) return;
    enemies._chapterOneDone = true;
    const officer = !!enemies._officerKilled;
    const tgt = (enemies._lastTargets && enemies._lastTargets[0] && enemies._lastTargets[0].pos) || { x: 0, z: 0 };
    setTimeout(() => {
      if (W.hud && W.hud.banner) W.hud.banner('📖 CHAPTER ONE — COMPLETE', 'Sir Buffington, the bandits’ champion, has fallen.', '#ffe08a');
    }, 3400);
    setTimeout(() => { enemies.spawnKingCutscene(tgt.x, tgt.z); }, 5200);   // his flying chariot swoops in
    setTimeout(() => {
      if (W.hud && W.hud.banner) {
        const slain = officer ? 'my champion AND my officer' : 'my champion';
        W.hud.banner('👑 THE BANDIT KING', 'You killed ' + slain + '?! …I WILL MAKE YOU PAY. You’ll find out how soon enough.', '#ff4a4a');
      }
      if (W.sfx && W.sfx.roar) W.sfx.roar();          // the King’s furious growl
    }, 7600);
    setTimeout(() => {
      if (W.hud && W.hud.banner) W.hud.banner('👑 THE BANDIT KING', 'Let’s see if you grunts can survive long enough…', '#ff4a4a');
      enemies.startKingWaves(tgt);                     // unleash the 3 waves
    }, 11000);
  };

  // The Bandit King arrives on a golden flying chariot, hovers to threaten you, then rockets off.
  function makeBanditKing() {
    const g = new THREE.Group();
    const gold = new THREE.MeshStandardMaterial({ color: 0xd4a83a, roughness: 0.4, metalness: 0.7, flatShading: true });
    const wood = new THREE.MeshStandardMaterial({ color: 0x3a2416, roughness: 1, flatShading: true });
    const red = new THREE.MeshStandardMaterial({ color: 0x7a1f1f, roughness: 1, flatShading: true });
    const glow = new THREE.MeshStandardMaterial({ color: 0x9a2b2b, emissive: 0xff3418, emissiveIntensity: 1.5, roughness: 0.4 });
    const skin = new THREE.MeshStandardMaterial({ color: 0xd6a878, roughness: 1, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1a1410, roughness: 1, flatShading: true });
    // chariot tub
    const base = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.45, 1.5), wood); base.castShadow = true; g.add(base);
    const front = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.8, 0.16), gold); front.position.set(0, 0.45, 0.75); g.add(front);
    for (const sx of [-1.2, 1.2]) { const side = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.8, 1.5), gold); side.position.set(sx, 0.45, 0); g.add(side); }
    const rear = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.9, 0.16), red); rear.position.set(0, 0.5, -0.75); g.add(rear);
    const thruster = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.22, 1.3), glow); thruster.position.y = -0.32; g.add(thruster);   // anti-grav glow
    const spin = [];
    for (const sx of [-1, 1]) { const wing = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.06, 0.7), gold); wing.position.set(sx * 2.0, 0.2, -0.1); wing.rotation.z = sx * -0.35; g.add(wing); }
    for (const sx of [-1.3, 1.3]) { const wl = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.08, 6, 14), gold); wl.position.set(sx, -0.15, -0.35); g.add(wl); spin.push(wl); }   // spinning wheels
    // the King himself, standing in the chariot
    const mk = (w, h, d, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m; };
    mk(0.22, 0.75, 0.22, dark, -0.34, 0.55, -0.05); mk(0.22, 0.75, 0.22, dark, 0.34, 0.55, -0.05);   // legs
    mk(0.9, 1.0, 0.5, red, 0, 1.15, -0.05);                                                          // royal coat
    mk(0.22, 0.8, 0.22, red, -0.6, 1.15, -0.05); mk(0.22, 0.8, 0.22, red, 0.6, 1.15, -0.05);         // arms
    mk(0.5, 0.5, 0.5, skin, 0, 1.95, -0.05);                                                         // head
    mk(0.5, 0.16, 0.5, dark, 0, 1.76, -0.05);                                                        // bandana mask
    mk(0.1, 0.1, 0.06, dark, -0.13, 2.02, 0.2); mk(0.1, 0.1, 0.06, dark, 0.13, 2.02, 0.2);           // eyes
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.16, 8), gold); crown.position.set(0, 2.28, -0.05); g.add(crown);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; const spk = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.22, 4), gold); spk.position.set(Math.cos(a) * 0.28, 2.44, -0.05 + Math.sin(a) * 0.28); g.add(spk); }
    g.userData.spin = spin; g.scale.setScalar(1.15);
    return g;
  }
  enemies.spawnKingCutscene = function (px, pz) {
    if (enemies._king || !enemies.scene) return;
    const g = makeBanditKing();
    const gy = W.world.heightAt(px, pz);
    g.position.set(px + 28, gy + 24, pz - 28);   // start high & far, then swoop in
    enemies.scene.add(g);
    enemies._king = { g, t: 0, mode: 'arrive', px, pz, gy, spin: g.userData.spin || [] };
  };
  function stepKing(dt) {
    const k = enemies._king; if (!k) return;
    k.t += dt;
    const g = k.g;
    for (const w of k.spin) w.rotation.x += dt * 7;
    const hx = k.px + 6, hy = k.gy + 6.5, hz = k.pz + 6;   // hover point, up and in front of the player
    if (k.mode === 'arrive') {
      const dx = hx - g.position.x, dy = hy - g.position.y, dz = hz - g.position.z, d = Math.hypot(dx, dy, dz) || 1;
      const sp = 16 * dt; g.position.x += (dx / d) * sp; g.position.y += (dy / d) * sp; g.position.z += (dz / d) * sp;
      g.rotation.y = Math.atan2(k.px - g.position.x, k.pz - g.position.z);
      if (d < 1.4) { k.mode = 'hover'; k.t = 0; }
    } else if (k.mode === 'hover') {
      g.position.y = hy + Math.sin(k.t * 2) * 0.35;
      g.rotation.y = Math.atan2(k.px - g.position.x, k.pz - g.position.z);
      if (k.t > 6) k.mode = 'leave';
    } else {                                       // leave: rocket up and away
      g.position.y += 13 * dt; g.position.x += 9 * dt; g.position.z -= 9 * dt;
      g.rotation.y += dt * 0.6;
      if (g.position.y > k.gy + 44) { if (g.parent) g.parent.remove(g); enemies._king = null; }
    }
  }

  // --- The Bandit King's 3 waves of bandits (Chapter One finale) ---------------
  function spawnKingBandit(center, gun) {
    const a = U.rand(0, Math.PI * 2), r = U.rand(22, 44);
    const x = center.x + Math.cos(a) * r, z = center.z + Math.sin(a) * r;
    const g = buildModel('outlaw');
    if (gun) giveRifle(g); else giveSword(g);
    g.position.set(x, W.world.heightAt(x, z), z); g.rotation.y = a + Math.PI;
    enemies.scene.add(g);
    const id = _nextId++; g.userData.id = id;
    enemies.list.push({ id, group: g, kind: 'outlaw', alive: true, hp: 14, speed: 3.2, dmg: gun ? 9 : 13,
      lastAttack: -99, t: U.rand(0, 5), raider: true, rifle: gun, sword: !gun, shootCD: U.rand(1.5, 3), kingArmy: true });
  }
  const KING_WAVES = { 1: [10, 5], 2: [25, 25], 3: [100, 50] };   // [sword, gun] per wave
  function spawnKingWave(n, t) {
    const w = KING_WAVES[n]; if (!w) return;
    if (W.hud && W.hud.banner) W.hud.banner('⚔ WAVE ' + n + ' / 3', w[0] + ' sword bandits · ' + w[1] + ' gunmen — SURVIVE!', '#ff5a2a');
    for (let i = 0; i < w[0]; i++) spawnKingBandit(t, false);
    for (let i = 0; i < w[1]; i++) spawnKingBandit(t, true);
  }
  function kingArmyCount() { let n = 0; for (const e of enemies.list) if (e.alive && e.kingArmy) n++; return n; }
  enemies.startKingWaves = function (target) {
    if (enemies._kingWave) return;
    const t = { x: (target && target.x) || 0, z: (target && target.z) || 0 };
    enemies._kingWave = { stage: 1, t, gapT: 0 };
    spawnKingWave(1, t);
    enemies.spawnEliteGuards(t.x, t.z);   // the village sends 10 elites to fight at your side
  };
  function stepKingWaves(dt) {
    const kw = enemies._kingWave; if (!kw) return;
    if (kingArmyCount() > 3) { kw.gapT = 0; return; }   // hold until the wave is nearly wiped out
    kw.gapT += dt;
    if (kw.gapT < 2.5) return;                            // a short breather between waves
    kw.gapT = 0;
    if (kw.stage < 3) { kw.stage++; spawnKingWave(kw.stage, kw.t); }
    else {
      enemies._kingWave = null;
      if (W.hud && W.hud.banner) W.hud.banner('👑 THE KING RETREATS', 'You survived his onslaught… but he’ll be back. (End of Chapter One)', '#8fd36a');
    }
  }

  // --- Village Guard ELITES: 10 crack riflemen who fight at YOUR side ----------
  enemies.elites = [];
  function makeElite() {
    const g = new THREE.Group();
    const navy = new THREE.MeshStandardMaterial({ color: 0x24314f, roughness: 1, flatShading: true });
    const gold = new THREE.MeshStandardMaterial({ color: 0xd4a83a, roughness: 0.5, metalness: 0.6, flatShading: true });
    const skin = new THREE.MeshStandardMaterial({ color: 0xe2b48c, roughness: 1 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x2c3036, roughness: 0.5, metalness: 0.5, flatShading: true });
    const wood = new THREE.MeshStandardMaterial({ color: 0x5a3a1e, roughness: 1, flatShading: true });
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.82, 0.34), navy); torso.position.y = 1.12; torso.castShadow = true; g.add(torso);
    const sash = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.1, 0.36), gold); sash.position.set(0, 1.2, 0.02); sash.rotation.z = 0.35; g.add(sash);   // gold sash
    const medal = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.04), gold); medal.position.set(-0.16, 1.3, 0.18); g.add(medal);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.34), skin); head.position.y = 1.72; head.castShadow = true; g.add(head);
    const beret = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.12, 8), navy); beret.position.set(0.04, 1.94, 0); beret.rotation.z = 0.15; g.add(beret);
    const badge = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.04), gold); badge.position.set(0, 1.96, 0.2); g.add(badge);
    for (const sx of [-0.15, 0.15]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.78, 0.2), navy); leg.position.set(sx, 0.39, 0); leg.castShadow = true; g.add(leg); }
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 0.44), wood); stock.position.set(0.26, 1.16, 0.18); g.add(stock);
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, 0.85), metal); barrel.position.set(0.26, 1.18, 0.66); g.add(barrel);   // long precision barrel
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.5, 0.15), navy); arm.position.set(0.3, 1.22, 0.12); g.add(arm);
    return g;
  }
  enemies.spawnEliteGuards = function (px, pz) {
    if (enemies.elites.length || !enemies.scene) return;   // one elite squad
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2, r = 4 + (i % 3) * 1.2;
      const x = px + Math.cos(a) * r, z = pz + Math.sin(a) * r;
      const g = makeElite(); g.position.set(x, W.world.heightAt(x, z), z); enemies.scene.add(g);
      enemies.elites.push({ group: g, hp: 1000, maxHp: 1000, cd: U.rand(0, 0.7), mag: 10, reload: 0, t: U.rand(0, 6) });
    }
    if (W.hud && W.hud.banner) W.hud.banner('🎖️ ELITE GUARDS', '10 village elites arrive to fight at your side!', '#8fe6ff');
  };
  function stepElites(dt) {
    const es = enemies.elites; if (!es.length) return;
    const p = W.player;
    for (let i = es.length - 1; i >= 0; i--) {
      const el = es[i], g = el.group; el.t += dt;
      // pick the nearest foe
      let tgt = null, bd = 44 * 44;
      for (const e of enemies.list) { if (!e.alive) continue; const dx = e.group.position.x - g.position.x, dz = e.group.position.z - g.position.z; const d = dx * dx + dz * dz; if (d < bd) { bd = d; tgt = e; } }
      // regroup with the player if we drift too far, else face the foe
      const pdist = (p && p.pos) ? Math.hypot(p.pos.x - g.position.x, p.pos.z - g.position.z) : 0;
      if (p && p.pos && pdist > 14) {
        const dx = p.pos.x - g.position.x, dz = p.pos.z - g.position.z, d = Math.hypot(dx, dz) || 1, sp = 6.5 * dt;
        g.position.x += (dx / d) * sp; g.position.z += (dz / d) * sp; g.rotation.y = Math.atan2(dx, dz);
      } else if (tgt) {
        g.rotation.y = Math.atan2(tgt.group.position.x - g.position.x, tgt.group.position.z - g.position.z);
      }
      g.position.y = W.world.heightAt(g.position.x, g.position.z);
      // fire: 250 dmg, 90% accuracy, 10-round mag then a reload
      if (el.reload > 0) { el.reload -= dt; }
      else if (tgt && bd < 42 * 42) {
        el.cd -= dt;
        if (el.cd <= 0) {
          el.cd = U.rand(0.5, 0.9);
          el.mag -= 1;
          guardShoot(g.position.x, g.position.y + 1.5, g.position.z, tgt, 0.001, 140);   // visual tracer
          if (U.chance(0.9)) enemies.damage(tgt.group, 250, { x: g.position.x, z: g.position.z });   // 90% accuracy · 250 dmg
          if (el.mag <= 0) { el.mag = 10; el.reload = 2.0; }
        }
      }
      // foes swarming an elite chip its (big) health
      let swarm = 0;
      for (const e of enemies.list) { if (!e.alive) continue; if (Math.hypot(e.group.position.x - g.position.x, e.group.position.z - g.position.z) < 2.2) swarm += (e.dmg || 8); }
      if (swarm > 0) {
        el.hp -= swarm * 0.5 * dt;
        if (el.hp <= 0) { if (g.parent) g.parent.remove(g); es.splice(i, 1); if (W.hud && W.hud.toast) W.hud.toast('🎖️ An elite guard has fallen! (' + es.length + ' left)'); }
      }
    }
  }

  function animateDying(dt) {
    for (let i = enemies._dying.length - 1; i >= 0; i--) {
      const f = enemies._dying[i];
      f.t += dt;
      const k = U.clamp(f.t / 0.7, 0, 1);
      f.group.rotation.z = k * 1.6;
      f.group.position.y -= dt * 1.2;
      f.group.scale.setScalar(1 - k * 0.6);
      if (k >= 1) { enemies.scene.remove(f.group); enemies._dying.splice(i, 1); }
    }
  }

  // Is any living hostile within `range` of a point? (used to block sleeping)
  enemies.anyHostileNear = function (pos, range) {
    for (const e of enemies.list) {
      if (e.alive && Math.hypot(e.group.position.x - pos.x, e.group.position.z - pos.z) < range) return true;
    }
    return false;
  };

  // Host/solo simulation. targets: [{ pos, onBite(dmg) }] — the nearest is hunted.
  // --- Village defenders: rifle guards inside + 3 machine-gunners --------------
  const A_FWD = new THREE.Vector3(0, 0, -1);
  enemies.archers = [];
  enemies.archerArrows = [];
  enemies.sniper = null;
  enemies.gunners = [];

  // A rifle-armed village guard — a proper soldier with a helmet, vest & rifle.
  function makeGuard() {
    const g = new THREE.Group();
    const uniform = new THREE.MeshStandardMaterial({ color: 0x3f5a34, roughness: 1, flatShading: true });
    const vest = new THREE.MeshStandardMaterial({ color: 0x2b3a24, roughness: 1, flatShading: true });
    const skin = new THREE.MeshStandardMaterial({ color: 0xe2b48c, roughness: 1 });
    const helmMat = new THREE.MeshStandardMaterial({ color: 0x44502c, roughness: 1, flatShading: true });
    const wood = new THREE.MeshStandardMaterial({ color: 0x5a3a1e, roughness: 1, flatShading: true });
    const metal = new THREE.MeshStandardMaterial({ color: 0x2c3036, roughness: 0.5, metalness: 0.5, flatShading: true });
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.8, 0.34), uniform); torso.position.y = 1.12; torso.castShadow = true; g.add(torso);
    const chest = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.46, 0.4), vest); chest.position.y = 1.24; g.add(chest);   // armour vest
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.34), skin); head.position.y = 1.72; head.castShadow = true; g.add(head);
    const helmet = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.18, 0.44), helmMat); helmet.position.y = 1.93; g.add(helmet);
    for (const sx of [-0.15, 0.15]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.78, 0.2), vest); leg.position.set(sx, 0.39, 0); leg.castShadow = true; g.add(leg); }
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 0.44), wood); stock.position.set(0.26, 1.16, 0.18); g.add(stock);
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, 0.7), metal); barrel.position.set(0.26, 1.18, 0.58); g.add(barrel);   // rifle points +Z
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.5, 0.15), uniform); arm.position.set(0.3, 1.22, 0.12); g.add(arm);
    g.userData = { type: 'archer' };   // keep the type so the rest of the code is unchanged
    W.util.solidify(g);
    return g;
  }

  // A heavy machine-gunner manning a tripod-mounted MG.
  function makeGunner() {
    const g = new THREE.Group();
    const uniform = new THREE.MeshStandardMaterial({ color: 0x33422a, roughness: 1, flatShading: true });
    const skin = new THREE.MeshStandardMaterial({ color: 0xe2b48c, roughness: 1 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x24282e, roughness: 0.45, metalness: 0.55, flatShading: true });
    const helmMat = new THREE.MeshStandardMaterial({ color: 0x2c3a22, roughness: 1, flatShading: true });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.82, 0.42), uniform); body.position.y = 1.06; body.castShadow = true; g.add(body);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.34), skin); head.position.set(0, 1.68, 0.03); head.castShadow = true; g.add(head);
    const helmet = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.2, 0.46), helmMat); helmet.position.set(0, 1.88, 0.02); g.add(helmet);
    for (const sx of [-0.17, 0.17]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.72, 0.22), uniform); leg.position.set(sx, 0.36, 0); leg.castShadow = true; g.add(leg); }
    const tri = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.06, 0.95, 5), metal); tri.position.set(0, 0.47, 0.5); g.add(tri);          // tripod
    const recv = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 0.5), metal); recv.position.set(0, 0.98, 0.55); g.add(recv);              // receiver
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.95, 6), metal); barrel.rotation.x = Math.PI / 2; barrel.position.set(0, 1.0, 1.05); g.add(barrel);   // long MG barrel
    g.userData = { type: 'sniper' }; g.scale.setScalar(1.05);
    W.util.solidify(g);
    return g;
  }

  // A futuristic robot soldier (guards the futuristic town) — metal body, glowing visor, energy rifle.
  function makeRobot() {
    const g = new THREE.Group();
    const metal = new THREE.MeshStandardMaterial({ color: 0x9aa4b0, roughness: 0.4, metalness: 0.7, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2a2f38, roughness: 0.5, metalness: 0.6, flatShading: true });
    const eye = new THREE.MeshStandardMaterial({ color: 0x39f0ff, emissive: 0x22d6ee, emissiveIntensity: 1.4, roughness: 0.3 });
    const gunMat = new THREE.MeshStandardMaterial({ color: 0x33383f, roughness: 0.4, metalness: 0.6, flatShading: true });
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.72, 0.34), metal); torso.position.y = 1.1; torso.castShadow = true; g.add(torso);
    const core = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.06), eye); core.position.set(0, 1.15, 0.19); g.add(core);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.28, 0.3), dark); head.position.y = 1.62; head.castShadow = true; g.add(head);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.08, 0.04), eye); visor.position.set(0, 1.64, 0.16); g.add(visor);
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.24, 4), metal); ant.position.set(0.1, 1.86, 0); g.add(ant);
    for (const sx of [-0.14, 0.14]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.74, 0.18), dark); leg.position.set(sx, 0.37, 0); leg.castShadow = true; g.add(leg); }
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.5, 0.12), metal); arm.position.set(-0.32, 1.16, 0); g.add(arm);
    const rifle = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, 0.7), gunMat); rifle.position.set(0.3, 1.2, 0.32); g.add(rifle);   // energy rifle +Z
    g.userData = { type: 'robot' };
    W.util.solidify(g);
    return g;
  }

  // An UNMANNED automated turret (the futuristic town) — no gunner, twin barrels, red sensor.
  function makeAutoTurret() {
    const g = new THREE.Group();
    const metal = new THREE.MeshStandardMaterial({ color: 0x51606e, roughness: 0.4, metalness: 0.7, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x22282f, roughness: 0.5, metalness: 0.6, flatShading: true });
    const eye = new THREE.MeshStandardMaterial({ color: 0xff4a4a, emissive: 0xff2a2a, emissiveIntensity: 1.5, roughness: 0.3 });
    const gunMat = new THREE.MeshStandardMaterial({ color: 0x2b3038, roughness: 0.4, metalness: 0.7, flatShading: true });
    const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.5, 1.1, 8), dark); pedestal.position.y = 0.55; pedestal.castShadow = true; g.add(pedestal);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.5, 0.7), metal); head.position.y = 1.25; head.castShadow = true; g.add(head);
    const sensor = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), eye); sensor.position.set(0, 1.3, 0.34); g.add(sensor);
    for (const sx of [-0.16, 0.16]) { const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.0, 6), gunMat); bar.rotation.x = Math.PI / 2; bar.position.set(sx, 1.25, 0.7); g.add(bar); }   // twin barrels point +Z
    g.userData = { type: 'turret' };
    W.util.solidify(g);
    return g;
  }

  // Spawn the modern & futuristic towns' defenders (maxim guns + soldiers/robots).
  // They join the SAME global gunners/archers arrays, so the existing fire AI runs them.
  enemies.spawnTownDefenders = function () {
    if (!enemies.scene || !W.world.towns) return;
    if (!enemies.gunners) enemies.gunners = [];
    if (!enemies.archers) enemies.archers = [];
    for (const tn of W.world.towns) {
      if (tn._defended) continue;
      const hasSpots = (tn.gunSpots && tn.gunSpots.length) || (tn.guardSpots && tn.guardSpots.length);
      if (!hasSpots) continue;   // the main village has no spots — it uses its own villagePos archer spawns
      tn._defended = true;
      for (const gs of (tn.gunSpots || [])) {
        const standY = gs.y != null ? gs.y : W.world.heightAt(gs.x, gs.z) + 0.5;   // on top of the wall
        const auto = gs.manned === false;                    // futuristic = unmanned auto-turret; modern = a manned MG
        const g = auto ? makeAutoTurret() : makeGunner();
        g.position.set(gs.x, standY, gs.z); if (gs.facing != null && !auto) g.rotation.y = gs.facing; enemies.scene.add(g);
        enemies.gunners.push({ group: g, x: gs.x, y: standY + 0.9, z: gs.z, hp: auto ? 320 : 220, maxHp: auto ? 320 : 220, cd: U.rand(0, 0.3), alive: true,
          facing: gs.facing != null ? gs.facing : 0, arc: gs.arc != null ? gs.arc : Math.PI, swivel: auto });   // arc limits modern (90°); futuristic 360° + swivels
      }
      for (const qs of (tn.guardSpots || [])) {
        const g = tn.style === 'futuristic' ? makeRobot() : makeGuard();
        g.position.set(qs.x, W.world.heightAt(qs.x, qs.z), qs.z); enemies.scene.add(g);
        enemies.archers.push({ group: g, x: qs.x, z: qs.z, cd: U.rand(0, 1.0) });
      }
    }
    enemies._townDefendersSpawned = true;
  };

  // Shared muzzle-flash bullet (guards & gunners): a bright tracer that flies to the foe.
  function guardShoot(x, y, z, target, dmg, speed) {
    const tp = target.group.position;
    const dir = new THREE.Vector3(tp.x - x, (tp.y + 1.0) - y, tp.z - z).normalize();
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.7, 5),
      new THREE.MeshStandardMaterial({ color: 0xfff0a0, emissive: 0xffcc44, emissiveIntensity: 0.85, roughness: 0.5 }));
    shaft.rotation.x = Math.PI / 2;
    const arrow = new THREE.Group(); arrow.add(shaft);
    arrow.position.set(x, y, z);
    arrow.quaternion.setFromUnitVectors(A_FWD, dir.clone());
    enemies.scene.add(arrow);
    enemies.archerArrows.push({ mesh: arrow, vel: dir.multiplyScalar(speed), life: 0, dmg });
  }

  // 3 machine-gunners defend the town — one on the roof, two flanking the plaza.
  enemies.spawnVillageGunners = function () {
    const vp = W.world.villagePos; if (!vp || !enemies.scene) return;
    enemies.gunners = [];
    const spots = [];
    const rp = W.world.villageRoof; if (rp) spots.push({ x: rp.x, y: rp.y, z: rp.z });
    for (let i = spots.length; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.5, r = 11;
      const x = vp.x + Math.cos(a) * r, z = vp.z + Math.sin(a) * r;
      spots.push({ x, y: W.world.heightAt(x, z), z });
    }
    for (const s of spots) {
      const g = makeGunner(); g.position.set(s.x, s.y, s.z); enemies.scene.add(g);
      enemies.gunners.push({ group: g, x: s.x, y: s.y + 0.95, z: s.z, hp: 160, maxHp: 160, cd: U.rand(0, 0.4), alive: true });
    }
    enemies._gunnersSpawned = true;
  };

  // Rifle guards defend INSIDE the village (a tighter ring around the plaza).
  enemies.spawnVillageArchers = function () {
    const vp = W.world.villagePos; if (!vp || !enemies.scene) return;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2, r = 8 + (i % 2) * 3;   // inside the village, two loose rings
      const x = vp.x + Math.cos(a) * r, z = vp.z + Math.sin(a) * r;
      const g = makeGuard();
      g.position.set(x, W.world.heightAt(x, z), z);
      enemies.scene.add(g);
      enemies.archers.push({ group: g, x, z, cd: U.rand(0, 1.0) });
    }
    enemies._archersSpawned = true;
  };

  function archerShoot(ar, target) {
    guardShoot(ar.x, W.world.heightAt(ar.x, ar.z) + 1.5, ar.z, target, 14, 84);   // rifle round: fast & flat
  }

  function updateArchers(dt) {
    if (!enemies._archersSpawned && W.world.villagePos) enemies.spawnVillageArchers();
    // medieval village = ARCHERS ONLY (no machine-gunners); maxim guns belong to the modern/futuristic towns
    if (!enemies._townDefendersSpawned && W.world.towns && W.world.towns.length) enemies.spawnTownDefenders();   // modern/futuristic town defenders
    const host = !(W.net && W.net.role === 'client');
    // 3 machine-gunners: rip through foes with rapid bursts until overwhelmed.
    for (const gn of enemies.gunners) {
      if (!gn.alive) continue;
      gn.cd -= dt;
      const arc = gn.arc != null ? gn.arc : Math.PI;        // modern MG = ±45° (no shooting behind); futuristic auto-turret = 360°
      const limited = arc < Math.PI - 0.01;
      let gbest = null, gbd = 62 * 62, swarm = 0;
      for (const e of enemies.list) {
        if (!e.alive) continue;
        const dx = e.group.position.x - gn.x, dz = e.group.position.z - gn.z, d = dx * dx + dz * dz;
        if (d < 6 * 6) swarm += (e.dmg || 6);              // foes swarming the nest chip its HP
        if (limited) { let da = Math.abs(Math.atan2(dx, dz) - gn.facing); da = Math.min(da, Math.PI * 2 - da); if (da > arc) continue; }   // outside the firing arc
        if (d < gbd) { gbd = d; gbest = e; }
      }
      if (gbest) {
        gn.group.rotation.y = Math.atan2(gbest.group.position.x - gn.x, gbest.group.position.z - gn.z);
        if (gn.cd <= 0) { gn.cd = U.rand(0.1, 0.18); guardShoot(gn.x, gn.y, gn.z, gbest, 9, 120); }   // rapid MG fire
      }
      if (swarm > 0) {
        gn.hp -= swarm * 0.4 * dt;
        if (gn.hp <= 0) {
          gn.alive = false; gn.hp = 0;
          gn.group.rotation.z = Math.PI / 2; gn.group.position.y -= 0.4;   // toppled
          if (W.hud && W.hud.toast) W.hud.toast('💀 A machine-gunner has fallen!');
        }
      }
    }
    for (const ar of enemies.archers) {
      ar.cd -= dt;
      let best = null, bd = 58 * 58;                   // spot foes from further off
      for (const e of enemies.list) { if (!e.alive) continue; const dx = e.group.position.x - ar.x, dz = e.group.position.z - ar.z; const d = dx * dx + dz * dz; if (d < bd) { bd = d; best = e; } }
      if (best) {
        ar.group.rotation.y = Math.atan2(best.group.position.x - ar.x, best.group.position.z - ar.z);
        if (ar.cd <= 0) { ar.cd = U.rand(0.45, 0.95); archerShoot(ar, best); }   // fire faster
      }
    }
    for (let i = enemies.archerArrows.length - 1; i >= 0; i--) {
      const a = enemies.archerArrows[i]; a.life += dt;
      a.vel.y -= 9.8 * dt * 0.12;                       // flatter trajectory = better aim
      a.mesh.position.addScaledVector(a.vel, dt);
      a.mesh.quaternion.setFromUnitVectors(A_FWD, a.vel.clone().normalize());
      let done = false;
      for (const e of enemies.list) {
        if (!e.alive) continue;
        const ep = e.group.position;
        if (Math.hypot(a.mesh.position.x - ep.x, a.mesh.position.z - ep.z) < 1.4 && a.mesh.position.y > ep.y - 0.3 && a.mesh.position.y < ep.y + 2.6) {
          if (host) enemies.damage(e.group, a.dmg, { x: a.mesh.position.x, z: a.mesh.position.z });
          done = true; break;
        }
      }
      if (done || a.life > 3.5) { enemies.scene.remove(a.mesh); enemies.archerArrows.splice(i, 1); }
    }
  }

  enemies.update = function (dt, isNight, dayNum, targets) {
    const center = targets[0] ? targets[0].pos : { x: 0, z: 0 };
    enemies._lastTargets = targets;
    updateArchers(dt);
    if (!enemies._hutBanditsSpawned && W.world.hutSpots && !W.LEGACY) enemies.spawnHutBandits();   // seat bandits at the wilderness huts once
    enemies.spawnTimer -= dt;
    // every night gets harder: more foes on the field, and they arrive faster
    const cap = Math.min(10 + dayNum * 7, 120) + (targets.length - 1) * 8;   // harder: much bigger night horde
    if (isNight && enemies.list.length < cap && enemies.spawnTimer <= 0) {
      enemies.spawn(center, dayNum);
      if (enemies.list.length < cap - 1 && U.chance(0.7)) enemies.spawn(center, dayNum);   // usually two at once
      if (enemies.list.length < cap - 2 && U.chance(0.35)) enemies.spawn(center, dayNum);  // sometimes three
      enemies.spawnTimer = Math.max(0.1, U.rand(0.3, 0.9) - dayNum * 0.06);
    }
    // v0.0 legacy mode: wolves & werewolves only — skip every bandit/bear/boss/raid/outpost spawner
    if (!W.LEGACY) {
    // bandits stay away until day 8; from then a growing band comes to fight you daily.
    // Each kill counts toward Treeling Coins (5 bandits = 1 coin).
    if (enemies._lastBanditDay !== dayNum && dayNum >= 8) {
      enemies._lastBanditDay = dayNum;
      const wave = 3 + (dayNum - 7) * 2;                         // harder: bigger daily bandit bands (day 8 -> 5, +2/day)
      for (let i = 0; i < wave; i++) enemies.spawnRaider(dayNum, center);
      if (W.hud && W.hud.banner) W.hud.banner('🗡️ BANDITS INCOMING', wave + ' bandits are coming to fight — every 5 you kill earns a 🪙 Treeling Coin!', '#ff9a4a');
    }
    // from day 8, bandits raid the home camp once per night (bigger waves on later days)
    if (dayNum >= 8 && isNight && enemies._lastRaidDay !== dayNum) {
      enemies._lastRaidDay = dayNum;
      const wave = 5 + Math.floor((dayNum - 8) * 1.2);
      for (let i = 0; i < wave; i++) enemies.spawnRaider(dayNum, W.world.campPos);          // raid the home camp
      if (W.world.villagePos) for (let i = 0; i < wave; i++) enemies.spawnRaider(dayNum, W.world.villagePos); // and the village (archers defend it)
      if (W.hud && W.hud.banner) W.hud.banner('⚔ BANDIT RAID', 'Bandits are storming the camp & village!', '#ff6a4a');
    }
    // roaming bandit patrols prowl the wilds — and converge on the village when you're there
    enemies.patrolTimer = (enemies.patrolTimer || 0) - dt;
    const patrolBandits = enemies.list.filter((e) => e.kind === 'outlaw' && e.patrol && e.alive).length;
    const vp = W.world.villagePos;
    const atVillage = vp && Math.hypot(center.x - vp.x, center.z - vp.z) < 75;
    if (patrolBandits < (atVillage ? 10 : 6) && enemies.patrolTimer <= 0) {
      enemies.spawnPatrol(atVillage ? vp : center, dayNum);     // attack the village when you're defending it
      enemies.patrolTimer = atVillage ? U.rand(5, 11) : U.rand(16, 30);
    }
    // linger at the village a full day & night and the bandits muster a HUGE raid
    const DAYLEN = (W.CONFIG && W.CONFIG.DAY_LENGTH) || 420;
    if (atVillage) {
      enemies._villageStay = (enemies._villageStay || 0) + dt;
      if (enemies._villageStay >= DAYLEN) { enemies._villageStay = 0; enemies.summonVillageRaid(dayNum); }
    } else {
      enemies._villageStay = 0;                                 // leaving resets the buildup
    }
    // keep exactly one bandit boss prowling the map (respawns a while after death)
    if (!enemies.boss || !enemies.boss.alive) {
      enemies.bossTimer -= dt;
      if (enemies.bossTimer <= 0) { enemies.spawnBoss(center); enemies.bossTimer = 1e9; }
    }
    // Sir Buffington no longer auto-spawns (Wolf Ritual removed) — spawnBuffington stays available for a future summon
    if (enemies.buffTimer === undefined) enemies.buffTimer = 1e9;
    if (!enemies.buff || !enemies.buff.alive) {
      enemies.buffTimer -= dt;
      if (enemies.buffTimer <= 0) { enemies.spawnBuffington(center); enemies.buffTimer = 1e9; }
    }
    // free-roaming bandits patrol the desert, day & night
    enemies.desertTimer = (enemies.desertTimer || 0) - dt;
    const wildOutlaws = enemies.list.filter((e) => e.kind === 'outlaw' && !e.guard && e.alive).length;
    if (W.world.desertAt(center.x, center.z) > 0.4 && wildOutlaws < 6 && enemies.desertTimer <= 0) {
      enemies.spawnDesertBandit(center);
      enemies.desertTimer = U.rand(2.5, 5);
    }
    // bears prowl the woods/grassland, day & night
    enemies.bearTimer = (enemies.bearTimer || 0) - dt;
    const bears = enemies.list.filter((e) => e.kind === 'bear' && e.alive).length;
    if (W.world.desertAt(center.x, center.z) < 0.5 && bears < 8 && enemies.bearTimer <= 0) {
      enemies.spawnBear(center, dayNum);
      enemies.bearTimer = U.rand(3.5, 8);
    }
    // bandit outposts post guards that defend them when you come near
    if (W.world.outposts && W.world.outposts.length) {
      enemies.outpostTimer = (enemies.outpostTimer || 0) - dt;
      if (enemies.outpostTimer <= 0) {
        for (let oi = 0; oi < W.world.outposts.length; oi++) {
          const o = W.world.outposts[oi];
          if (Math.hypot(center.x - o.x, center.z - o.z) > 60) continue;
          const guards = enemies.list.filter((x) => x.outpost === oi && x.alive).length;
          if (guards < 4) enemies.spawnOutpostGuard(o, oi);
        }
        enemies.outpostTimer = U.rand(1.2, 2.2);
      }
    }
    } // end !W.LEGACY (v0.0 spawns wolves & werewolves only)

    // Foes smash through the camp's sandbag wall when they pile up against it.
    const sandbags = W.world.sandbags;
    if (sandbags && sandbags.length) {
      for (const e of enemies.list) {
        if (!e.alive) continue;
        const px = e.group.position.x, pz = e.group.position.z;
        for (let k = sandbags.length - 1; k >= 0; k--) {
          const sb = sandbags[k];
          if (Math.abs(px - sb.x) < 1.4 && Math.abs(pz - sb.z) < 1.4 && Math.hypot(px - sb.x, pz - sb.z) < 1.35) {
            W.world.damageSandbag(sb, 20 * dt);   // chew it down; removed when destroyed (opens a breach)
            break;                                // one bag per bandit per frame
          }
        }
      }
    }

    if (!isNight) {
      for (const e of enemies.list.slice()) {
        // wolves/zombies burn off at dawn; bandits, outlaws, bears & Buffington roam day & night
        if (e.alive && e.kind !== 'bandit' && e.kind !== 'outlaw' && e.kind !== 'bear' && e.kind !== 'buffington' && U.chance(dt * 0.8)) enemies.kill(e);
      }
    }

    for (const e of enemies.list) {
      if (!e.alive) continue;
      if (e.buffBoss) { enemies.updateBuffington(e, dt, targets); continue; }   // Sir Buffington runs his own brain
      if (e.isSeal) continue;                                                    // ritual seals just sit there waiting to be shot
      if (e.townTurret) continue;                                                // wall gunners are static — bandittown.js aims & fires them
      e.t += dt;
      const g = e.group;
      if ((e._defT || 0) > 0) e._defT -= dt;                 // love-struck: defense stays down
      if ((e._stunT || 0) > 0) {                             // charmed stiff — can't move or bite
        e._stunT -= dt;
        g.position.y = W.world.heightAt(g.position.x, g.position.z);
        g.rotation.z = Math.sin(e.t * 18) * 0.12;            // woozy little sway
        continue;
      }
      let tgt = targets[0], bestD = 1e9;
      for (const t of targets) {
        const dd = Math.hypot(t.pos.x - g.position.x, t.pos.z - g.position.z);
        if (dd < bestD) { bestD = dd; tgt = t; }
      }
      tgt = W.dragon?.closerRider(g.position, bestD) || tgt;
      const dx = tgt.pos.x - g.position.x;
      const dz = tgt.pos.z - g.position.z;
      const d = Math.hypot(dx, dz) || 1;
      const reach = e.kind === 'werewolf' ? 1.9 : (e.kind === 'zombie' ? 1.6 : (e.kind === 'bandit' ? 2.2 : (e.kind === 'outlaw' ? 1.8 : (e.kind === 'bear' ? 2.0 : 1.4))));

      // Bandit boss: summon more bodyguards + fire its shotgun from range
      if (e.isBoss) {
        e.summonCD -= dt;
        const guards = enemies.list.filter((x) => x.kind === 'outlaw' && x.guard === e && x.alive).length;
        if (e.summonCD <= 0 && bestD < 70 && guards < 6) {
          enemies.spawnGuard(e); enemies.spawnGuard(e);
          e.summonCD = U.rand(11, 17);
          if (W.hud) W.hud.toast('The Bandit Officer whistles up more guards! 🤠');
        }
        e.shootCD -= dt;
        if (e.shootCD <= 0 && bestD > reach && bestD < 24 &&
            !W.world.wallBetween(g.position.x, g.position.z, tgt.pos.x, tgt.pos.z)) {
          e.shootCD = U.rand(1.8, 2.8);
          enemies.bossShoot(e, tgt);
        }
      }

      // bodyguards orbit/protect the boss until the player gets close to it
      let aimX = tgt.pos.x, aimZ = tgt.pos.z, orbiting = false;
      // Hades' Helm of Darkness: can't see an invisible player — wander instead
      if (W.player && W.player.invisible && tgt.pos === W.player.pos) { orbiting = true; aimX = g.position.x + Math.cos(e.t * 0.6 + e.id) * 4; aimZ = g.position.z + Math.sin(e.t * 0.6 + e.id) * 4; }
      if (e.guard) {
        if (!e.guard.alive) e.guard = null;
        else {
          const bg = e.guard.group.position;
          if (Math.hypot(tgt.pos.x - bg.x, tgt.pos.z - bg.z) > 16) {
            orbiting = true;
            aimX = bg.x + Math.cos(e.t * 0.7 + e.id) * 3.4;
            aimZ = bg.z + Math.sin(e.t * 0.7 + e.id) * 3.4;
          }
        }
      }
      if (e.home && Math.hypot(tgt.pos.x - e.home.x, tgt.pos.z - e.home.z) > 22) {   // hut guards linger at their hut until you approach
        orbiting = true;
        aimX = e.home.x + Math.cos(e.t * 0.5 + e.id) * 3.0;
        aimZ = e.home.z + Math.sin(e.t * 0.5 + e.id) * 3.0;
      }
      // town bandits' revolvers: single, short-range pistol cracks
      if (e.revolver && !orbiting) {
        e.shootCD -= dt;
        if (e.shootCD <= 0 && bestD > reach && bestD < 26 &&
            !W.world.wallBetween(g.position.x, g.position.z, tgt.pos.x, tgt.pos.z)) {
          enemies.revolverShoot(e, tgt);
          e.shootCD = U.rand(0.9, 1.8);
        }
      } else if (e.rifle && !orbiting) {
        // rifle outlaws: dump a mag of quick shots then reload (the Maxim boss rips 40-round belts)
        if (e.mag == null) e.mag = e.maximBoss ? 40 : 10;
        e.shootCD -= dt;
        const maxRange = e.maximBoss ? 55 : 42;
        if (e.shootCD <= 0 && bestD > reach && bestD < maxRange &&
            !W.world.wallBetween(g.position.x, g.position.z, tgt.pos.x, tgt.pos.z)) {
          enemies.rifleShoot(e, tgt);
          e.mag -= 1;
          if (e.mag <= 0) { e.mag = e.maximBoss ? 40 : 10; e.shootCD = e.maximBoss ? 2.5 : 3.2; }   // empty belt -> reload
          else e.shootCD = e.maximBoss ? U.rand(0.09, 0.16) : U.rand(0.4, 0.7);                      // rattle through it
        }
      }

      const adx = aimX - g.position.x, adz = aimZ - g.position.z, ad = Math.hypot(adx, adz) || 1;
      g.rotation.y = Math.atan2(adx, adz);

      if (ad > (orbiting ? 0.6 : reach)) {
        const nx = adx / ad, nz = adz / ad;
        const spd = e.speed * (isNight ? NIGHT_SPD : 1) * (e.rifle ? 0.45 : 1);   // riflemen advance slowly; faster after dark
        g.position.x += nx * spd * dt;
        g.position.z += nz * spd * dt;
        const tmp = { x: g.position.x, z: g.position.z };
        W.world.resolveCollision(tmp, 0.5);
        g.position.x = tmp.x; g.position.z = tmp.z;
        const rate = e.kind === 'wolf' ? 12 : (e.kind === 'zombie' ? 5 : 9);
        const swing = Math.sin(e.t * rate) * (e.kind === 'zombie' ? 0.35 : 0.5);
        const legs = g.userData.legs, bb = g.userData.legBases;
        legs[0].rotation.x = bb[0] + swing; legs[3].rotation.x = bb[3] + swing;
        legs[1].rotation.x = bb[1] - swing; legs[2].rotation.x = bb[2] - swing;
      } else if (!orbiting && e.t - e.lastAttack > 1.0 &&
                 !W.world.wallBetween(g.position.x, g.position.z, tgt.pos.x, tgt.pos.z)) {
        e.lastAttack = e.t;
        tgt.onBite(nAtk(e.dmg) * ((e.kind === 'outlaw' || e.kind === 'bandit') ? 0.5 : 1));   // nerf: bandits hit half as hard in melee
        g.position.x -= (dx / d) * 0.3;
        g.position.z -= (dz / d) * 0.3;
      }
      // barbed wire / hazards hurt enemies standing on them
      for (const hz of W.world.hazards) {
        if (Math.hypot(g.position.x - hz.x, g.position.z - hz.z) < hz.r) {
          e.hp -= hz.dps * dt;
          if (e.hp <= 0) { enemies.kill(e); break; }
        }
      }
      if (!e.alive) continue;

      const bob = Math.abs(Math.sin(e.t * (e.kind === 'zombie' ? 6 : 11))) * 0.06;
      g.position.y = W.world.heightAt(g.position.x, g.position.z) + bob;
      g.rotation.z = Math.sin(e.t * (e.kind === 'zombie' ? 3 : 8)) * 0.04; // slight sway
    }
    animateDying(dt);
    stepBuffFx(dt);
    stepKawaiiFx(dt);
    stepKing(dt);            // the Bandit King's flying-chariot cutscene
    stepKingWaves(dt);       // ...and his 3 waves of bandits
    stepElites(dt);          // your Village Guard elites fight back
  };

  // --- Networking (host serialize / client mirror) ---------------------------

  enemies.serialize = function () {
    return enemies.list.map((e) => ({
      id: e.id, k: e.kind === 'werewolf' ? 1 : e.kind === 'zombie' ? 2 : e.kind === 'bandit' ? 3 : e.kind === 'outlaw' ? 4 : e.kind === 'bear' ? 5 : 0,
      x: +e.group.position.x.toFixed(2), z: +e.group.position.z.toFixed(2),
      r: +e.group.rotation.y.toFixed(2), rf: e.rifle ? 1 : 0, sw: e.sword ? 1 : 0,
    }));
  };

  // Client: reconcile ghost enemies toward the host's snapshot.
  enemies.applySnapshot = function (arr, dt) {
    enemies._gt = (enemies._gt || 0) + dt;
    const seen = {};
    for (const s of arr) {
      seen[s.id] = true;
      let e = enemies.list.find((x) => x.id === s.id);
      if (!e) {
        const kind = s.k === 5 ? 'bear' : s.k === 4 ? 'outlaw' : s.k === 3 ? 'bandit' : s.k === 2 ? 'zombie' : s.k === 1 ? 'werewolf' : 'wolf';
        const g = buildModel(kind);
        g.userData.id = s.id; g.position.set(s.x, 0, s.z);
        if (s.rf && kind === 'outlaw') giveRifle(g);
        if (s.sw && kind === 'outlaw') giveSword(g);
        enemies.scene.add(g);
        e = { id: s.id, group: g, kind, alive: true };
        enemies.list.push(e);
      }
      const g = e.group;
      const k = Math.min(1, dt * 12);
      g.position.x += (s.x - g.position.x) * k;
      g.position.z += (s.z - g.position.z) * k;
      g.position.y = W.world.heightAt(g.position.x, g.position.z) + Math.abs(Math.sin(enemies._gt * 10)) * 0.05;
      g.rotation.y = s.r;
      const rate = e.kind === 'wolf' ? 12 : (e.kind === 'zombie' ? 5 : 9);
      const swing = Math.sin(enemies._gt * rate) * (e.kind === 'zombie' ? 0.35 : 0.5);
      const legs = g.userData.legs, bb = g.userData.legBases;
      legs[0].rotation.x = bb[0] + swing; legs[3].rotation.x = bb[3] + swing;
      legs[1].rotation.x = bb[1] - swing; legs[2].rotation.x = bb[2] - swing;
    }
    for (const e of enemies.list.slice()) {
      if (!seen[e.id]) {
        const i = enemies.list.indexOf(e); if (i >= 0) enemies.list.splice(i, 1);
        enemies._dying.push({ group: e.group, t: 0 });
      }
    }
    animateDying(dt);
  };

  enemies.clear = function () {
    for (const e of enemies.list) enemies.scene.remove(e.group);
    for (const f of enemies._dying) enemies.scene.remove(f.group);
    enemies.list = []; enemies._dying = [];
  };

  W.enemies = enemies;
})();
