/* BANDIT TOWN — a walled, garrisoned bandit stronghold out in the wilds.
   Replaces the old bandit outposts. Each town is a square stone wall with corner
   turrets (soldiers manning Maxim guns), a gated staircase up onto the walkway,
   10 houses (a lootable chest in each), and — inside — 30 revolver bandits plus a
   Maxim-gun BOSS. The garrison spawns ONCE when you approach and never respawns.
   Clear every bandit and you earn 50 Treeling Coins.
   Self-contained: own geometry + rAF loop. Reaches into other files only through
   world.placeChest, world.colliders, and the enemies.spawnTown* helpers. */
(function () {
  const W = window.WOTF;
  if (!W) return;

  const HALF = 20;              // town is 40m square
  const WALL_H = 6.0;   // taller stone walls (everything below scales off this)
  const GATE_W = 5;             // gate gap width (on the −Z wall)
  const SPAWN_R = 95;           // garrison wakes when you get this close
  const N_BANDITS = 30;         // revolver bandits inside
  const REWARD = 50;            // coins for clearing the town

  let scene = null, ready = false;
  const towns = [];
  let last = performance.now() / 1000;
  const now = () => performance.now() / 1000;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const H = (x, z) => W.world.heightAt(x, z);
  function toast(m) { if (W.hud && W.hud.toast) W.hud.toast(m); }
  function banner(a, b, c) { if (W.hud && W.hud.banner) W.hud.banner(a, b, c); }

  // ---- materials (shared) ----
  const M = {};
  function mats() {
    if (M.stone) return;
    M.stone = new THREE.MeshStandardMaterial({ color: 0x6b6f77, roughness: 1, flatShading: true });
    M.stoneD = new THREE.MeshStandardMaterial({ color: 0x4c5057, roughness: 1, flatShading: true });
    M.wood = new THREE.MeshStandardMaterial({ color: 0x5a3d22, roughness: 1, flatShading: true });
    M.roof = new THREE.MeshStandardMaterial({ color: 0x7a2b2b, roughness: 1, flatShading: true });
    M.plank = new THREE.MeshStandardMaterial({ color: 0x4a2f18, roughness: 1, flatShading: true });
    M.sand = new THREE.MeshStandardMaterial({ color: 0x8a7a4a, roughness: 1, flatShading: true });
  }

  function pushCollidersAlong(x0, z0, x1, z1, r, gap) {
    const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
    const n = Math.max(1, Math.round(len / 1.6));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      if (gap && t > gap.a && t < gap.b) continue;   // leave the gate open
      W.world.colliders.push({ x: x0 + dx * t, z: z0 + dz * t, r: r || 0.6 });
    }
  }

  // one stretch of wall (base + walkway + crenellations); optional gate gap fraction
  function buildWall(grp, x0, z0, x1, z1, gate) {
    const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, len = Math.hypot(x1 - x0, z1 - z0);
    const ang = Math.atan2(x1 - x0, z1 - z0);
    const gy = H(mx, mz);
    if (!gate) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.8, WALL_H, len), M.stone);
      wall.position.set(mx, gy + WALL_H / 2, mz); wall.rotation.y = ang; wall.castShadow = true; grp.add(wall);
    } else {
      // two halves flanking the gate gap
      const half = (len - GATE_W) / 2;
      for (const side of [-1, 1]) {
        const off = (GATE_W / 2 + half / 2) * side;
        const seg = new THREE.Mesh(new THREE.BoxGeometry(0.8, WALL_H, half), M.stone);
        seg.position.set(mx + Math.sin(ang) * off, gy + WALL_H / 2, mz + Math.cos(ang) * off); seg.rotation.y = ang; seg.castShadow = true; grp.add(seg);
      }
      // a heavy lintel over the gate
      const lint = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.9, GATE_W + 0.6), M.stoneD);
      lint.position.set(mx, gy + WALL_H - 0.3, mz); lint.rotation.y = ang; grp.add(lint);
    }
    // walkway along the top
    const walk = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.25, len), M.stoneD);
    walk.position.set(mx, gy + WALL_H + 0.12, mz); walk.rotation.y = ang; grp.add(walk);
    // crenellations
    const merlons = Math.round(len / 2);
    for (let i = 0; i <= merlons; i++) {
      const t = i / merlons, along = (t - 0.5) * len;
      const cx = mx + Math.sin(ang) * along, cz = mz + Math.cos(ang) * along;
      const m = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.5, 0.5), M.stone);
      m.position.set(cx, gy + WALL_H + 0.45, cz); m.rotation.y = ang; grp.add(m);
    }
    const g2 = gate ? { a: (len / 2 - GATE_W / 2) / len, b: (len / 2 + GATE_W / 2) / len } : null;
    pushCollidersAlong(x0, z0, x1, z1, 0.6, g2);
  }

  // a corner turret platform (raised, railed) that a wall gunner mans
  function buildTurret(grp, x, z) {
    const gy = H(x, z);
    const post = new THREE.Mesh(new THREE.BoxGeometry(2.4, WALL_H + 0.6, 2.4), M.stoneD);
    post.position.set(x, gy + (WALL_H + 0.6) / 2, z); post.castShadow = true; grp.add(post);
    const plat = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.3, 3.0), M.stone);
    plat.position.set(x, gy + WALL_H + 0.75, z); grp.add(plat);
    W.world.colliders.push({ x, z, r: 1.4 });
    return { x, z, y: gy + WALL_H + 0.95 };
  }

  // an external staircase up to the walkway, just inside the gate
  function buildStairs(grp, x, z, faceAng) {
    const gy = H(x, z), steps = 9;
    for (let i = 0; i < steps; i++) {
      const st = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.4, 0.7), M.stoneD);
      const along = i * 0.62;
      st.position.set(x + Math.sin(faceAng) * along, gy + 0.2 + i * (WALL_H / steps), z + Math.cos(faceAng) * along);
      st.rotation.y = faceAng; grp.add(st);
    }
  }

  function buildHouse(grp, x, z, rot) {
    const gy = H(x, z);
    const g = new THREE.Group(); g.position.set(x, gy, z); g.rotation.y = rot;
    const body = new THREE.Mesh(new THREE.BoxGeometry(4, 2.6, 4), M.wood); body.position.y = 1.3; body.castShadow = true; g.add(body);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(3.2, 1.5, 4), M.roof); roof.position.y = 3.35; roof.rotation.y = Math.PI / 4; g.add(roof);
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.7, 0.1), M.plank); door.position.set(0, 0.85, 2.02); g.add(door);
    grp.add(g);
    // a collider box footprint
    for (const [ox, oz] of [[-1.6, 0], [1.6, 0], [0, -1.6], [0, 1.6]]) {
      const cs = Math.cos(rot), sn = Math.sin(rot);
      W.world.colliders.push({ x: x + ox * cs + oz * sn, z: z - ox * sn + oz * cs, r: 1.1 });
    }
    // a lootable chest just outside the door
    const cs = Math.cos(rot), sn = Math.sin(rot);
    const cx = x + Math.sin(rot) * 2.8, cz = z + Math.cos(rot) * 2.8;
    if (W.world.placeChest) W.world.placeChest(cx, cz, rot + Math.PI);
  }

  function buildTown(cx, cz) {
    mats();
    const grp = new THREE.Group();
    // orient the gate toward the map centre (origin) so you approach it head-on
    const toOrigin = Math.atan2(-cx, -cz);
    // corners
    const c = [[cx - HALF, cz - HALF], [cx + HALF, cz - HALF], [cx + HALF, cz + HALF], [cx - HALF, cz + HALF]];
    // walls: south (−Z) holds the gate
    buildWall(grp, c[0][0], c[0][1], c[1][0], c[1][1], true);    // south (gate)
    buildWall(grp, c[1][0], c[1][1], c[2][0], c[2][1], false);   // east
    buildWall(grp, c[2][0], c[2][1], c[3][0], c[3][1], false);   // north
    buildWall(grp, c[3][0], c[3][1], c[0][0], c[0][1], false);   // west
    const turrets = c.map(([tx, tz]) => buildTurret(grp, tx, tz));
    buildStairs(grp, cx + 3, cz - HALF + 1.5, 0);                // stairs by the gate, up onto the south wall
    // 10 houses: two rows of five, plaza kept open in the middle
    for (let row = 0; row < 2; row++) {
      const hz = cz + (row === 0 ? 11 : -11);
      const rot = row === 0 ? Math.PI : 0;                       // doors face the plaza
      for (let i = 0; i < 5; i++) {
        const hx = cx - 14 + i * 7;
        buildHouse(grp, hx, hz, rot);
      }
    }
    // central Maxim emplacement: a sandbag ring
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const bag = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.5, 0.6), M.sand);
      const bx = cx + Math.cos(a) * 3, bz = cz + Math.sin(a) * 3;
      bag.position.set(bx, H(bx, bz) + 0.25, bz); bag.rotation.y = a; grp.add(bag);
    }
    scene.add(grp);
    towns.push({ cx, cz, turrets, spawned: false, cleared: false, enemies: [], turretGuns: [] });
  }

  // ---- garrison ----
  function spawnGarrison(t) {
    t.spawned = true;
    // wall turret gunners (static, on the corner platforms)
    for (const tr of t.turrets) {
      const e = W.enemies.spawnTownTurret(tr.x, tr.y, tr.z);
      t.enemies.push(e); t.turretGuns.push({ e, cd: rnd(0, 1) });
    }
    // the Maxim boss at the central emplacement
    const boss = W.enemies.spawnMaximGunner(t.cx, t.cz);
    t.enemies.push(boss); t.boss = boss;
    // 30 revolver bandits scattered inside the walls
    for (let i = 0; i < N_BANDITS; i++) {
      const bx = t.cx + rnd(-HALF + 3, HALF - 3), bz = t.cz + rnd(-HALF + 3, HALF - 3);
      t.enemies.push(W.enemies.spawnTownBandit(bx, bz, {}));
    }
    banner('🏴 BANDIT TOWN', N_BANDITS + ' revolver bandits + a Maxim-gun boss — clear them all for ' + REWARD + ' 🪙', '#e6b84a');
    if (W.sfx && W.sfx.roar) W.sfx.roar();
  }

  // wall gunners aim at the player and rip bursts; bandittown drives them (AI skips townTurrets)
  function driveTurrets(t, dt, p) {
    for (const tg of t.turretGuns) {
      const e = tg.e; if (!e.alive) continue;
      const g = e.group; g.position.y = e.gy;                        // hold station on the wall
      const dx = p.pos.x - g.position.x, dz = p.pos.z - g.position.z, d = Math.hypot(dx, dz);
      if (d > 60) continue;
      g.rotation.y = Math.atan2(dx, dz);
      tg.cd -= dt;
      if (tg.cd <= 0) {
        tg.cd = rnd(0.12, 0.22);                                     // rapid MG fire
        if (W.sfx && W.sfx.gun && d < 50) W.sfx.gun();
        if (Math.random() < 0.12 && W.player.takeDamage) W.player.takeDamage(10);   // bad aim, but it stings
      }
    }
  }

  function checkCleared(t) {
    if (t.cleared) return;
    for (const e of t.enemies) { if (e && e.alive) return; }
    t.cleared = true;
    const total = (W.classes && W.classes.addCoins) ? W.classes.addCoins(REWARD) : ((W.player.treelingCoins || 0) + REWARD);
    if (W.player) W.player.treelingCoins = total;
    banner('🏴 BANDIT TOWN CLEARED!', '+' + REWARD + ' 🪙 Treeling Coins — loot the chest in every house (press G).', '#8fd36a');
    if (W.sfx) { if (W.sfx.levelup) W.sfx.levelup(); if (W.sfx.coin) W.sfx.coin(); }
  }

  // ---- loop ----
  function loop() {
    requestAnimationFrame(loop);
    const t = now(); const dt = Math.min(0.1, t - last); last = t;
    const p = W.player; if (!p || !p.active || !p.alive) return;
    for (const tn of towns) {
      const d = Math.hypot(p.pos.x - tn.cx, p.pos.z - tn.cz);
      if (!tn.spawned && d < SPAWN_R) spawnGarrison(tn);
      if (tn.spawned && !tn.cleared) { driveTurrets(tn, dt, p); checkCleared(tn); }
    }
  }

  // ---- init ----
  const wait = setInterval(() => {
    if (ready) { clearInterval(wait); return; }
    if (!(W.player && W.player.scene && W.world && W.world.heightAt && W.enemies && W.enemies.spawnTownBandit)) return;
    if (!W.world.banditTownSites) return;   // world still building
    ready = true;
    scene = W.player.scene;
    for (const s of W.world.banditTownSites) buildTown(s.x, s.z);
    requestAnimationFrame(loop);
    // owner/debug: teleport-free jump — force-spawn the nearest town's garrison
    W.bandittown = {
      towns,
      _spawnNearest: () => { const p = W.player; let best = null, bd = 1e9; for (const tn of towns) { const d = Math.hypot(p.pos.x - tn.cx, p.pos.z - tn.cz); if (d < bd) { bd = d; best = tn; } } if (best && !best.spawned) spawnGarrison(best); return best ? { cx: best.cx, cz: best.cz } : null; },
      _sites: () => (W.world.banditTownSites || []).slice(),
    };
  }, 400);
})();
