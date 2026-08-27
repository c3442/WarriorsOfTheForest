/* The 3D world: terrain, foliage, sky, lighting and the day/night cycle. */
(function () {
  const W = (window.WOTF = window.WOTF || {});
  const U = W.util;
  const C = W.CONFIG;

  const SKY_DAY = '#8ec5ef';
  const SKY_NIGHT = '#04060e';   // nightmare: near-black night sky
  const SKY_DUSK = '#e88a4e';
  const GROUND_DAY = '#5f8f3e';
  const GROUND_NIGHT = '#080f1a';   // nightmare: very dark ground bounce

  const world = {
    colliders: [],   // {x,z,r} solid objects (trees, rocks, tent walls)
    platforms: [],   // walkable building floors/stairs (hotel upper floors)
    tentWalls: [],   // {x,z,r} tent-wall beads only (used for line-of-sight)
    hazards: [],     // {x,z,r,dps} barbed wire etc. that hurts enemies
    plots: [],       // farm plots that grow crops
    craftTables: [], // {x,z} workbenches you must stand near to craft
    tents: [],       // {group,x,z,quat,Wd,Dp,Hw,color,zipped,...} zip-up shelters
    campfires: [],   // {x,z} safe-haven fires (camp + crafted ones)
    sandbags: [],    // {x,z,group,hp,maxHp,col} the breakable sandbag wall around camp
    seats: [],       // {x,y,z,yaw} chairs you can sit on
    pickups: [],     // {x,z,mesh,kind} items dropped in the world (e.g. shotgun)
    outposts: [],    // {x,z,found} bandit outposts (guarded camps; found once discovered)
    discovered: { village: false, bandit: false },  // minimap fog-of-war
    stuffies: [],    // {mesh,tentIdx,alive} plushies enemies can smash
    stuffiesBroken: false, _stuffieBreakDay: -1, _dayCount: 0,
    trees: [],       // choppable groups
    bushes: [],      // {x,z,mesh,ready}
    daylight: 1,
    _isNight: false,
    _falling: [],
    _treeRegrow: [], // {idx,x,z,t} felled trees waiting to grow back
    _extraFires: [], // crafted campfires to flicker
    _growing: [],    // {group,x,z,t,grow} planted saplings growing into trees
    isNight() { return this._isNight; },
  };

  // --- Terrain ---------------------------------------------------------------

  // Carve a set of lakes (some long, some small) into the terrain. Seeded so co-op
  // players share the same map; built before the terrain in world.init.
  world._lakes = [];
  function genLakes() {
    world._lakes = [];
    const n = U.randInt(16, 24);
    let guard = 0;
    while (world._lakes.length < n && guard++ < n * 10) {
      const p = U.pointInDisc(C.WORLD_RADIUS * 0.9);
      const long = U.chance(0.4);                           // ~40% are long lakes
      const r = long ? U.rand(55, 120) : U.rand(16, 42);
      if (Math.hypot(p.x, p.z) - r < 45) continue;          // keep the camp clearing dry
      const ang = U.rand(0, Math.PI);
      world._lakes.push({
        x: p.x, z: p.z, r,
        aspect: long ? U.rand(2.6, 4.4) : U.rand(1.0, 1.5), // long lakes are stretched
        ca: Math.cos(ang), sa: Math.sin(ang),
        depth: U.rand(3.6, 7.5),
      });
    }
  }

  world.heightAt = function (x, z) {
    let h = (
      Math.sin(x * 0.045) * 1.6 +
      Math.cos(z * 0.05) * 1.5 +
      Math.sin((x + z) * 0.022) * 1.1 +
      Math.cos((x - z) * 0.013) * 1.4
    );
    const L = world._lakes;
    for (let i = 0; i < L.length; i++) {
      const lk = L[i];
      const dx = x - lk.x, dz = z - lk.z;
      const u = (dx * lk.ca + dz * lk.sa) / lk.aspect;      // squash along the long axis
      const v = -dx * lk.sa + dz * lk.ca;
      const d = Math.sqrt(u * u + v * v);
      if (d < lk.r) {
        const t = 1 - d / lk.r;                             // 0 at the shore, 1 at the centre
        h -= lk.depth * (t * t * (3 - 2 * t));              // smooth basin below the waterline
      }
    }
    return h;
  };

  // Biome thresholds scale with the map size so each zone keeps its share of the world.
  const BR = () => C.WORLD_RADIUS;
  // Desert biome: fades in toward the east (+X) far side. 0 = grassland, 1 = full desert.
  world.desertAt = function (x, z) {
    return U.clamp((x - BR() * 0.33) / (BR() * 0.45), 0, 1);
  };
  // Snowy tundra: fades in toward the far north (-Z), but not into the desert.
  world.snowAt = function (x, z) {
    return U.clamp((-z - BR() * 0.33) / (BR() * 0.45), 0, 1) * (1 - world.desertAt(x, z));
  };
  // Murky swamp: fades in toward the far south (+Z), away from the desert.
  world.swampAt = function (x, z) {
    return U.clamp((z - BR() * 0.36) / (BR() * 0.46), 0, 1) * (1 - world.desertAt(x, z));
  };
  // Lush rainforest: fades in toward the far west (-X), away from snow/swamp.
  world.rainforestAt = function (x, z) {
    return U.clamp((-x - BR() * 0.32) / (BR() * 0.46), 0, 1) * (1 - world.snowAt(x, z)) * (1 - world.swampAt(x, z));
  };

  function buildTerrain(scene) {
    const size = C.WORLD_RADIUS * 2.6;
    const seg = 384;          // perf: ~36% fewer terrain verts, still smooth for lakes/hills
    const geo = new THREE.PlaneGeometry(size, size, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = [];
    const lo = new THREE.Color('#33571f');
    const hi = new THREE.Color('#52803a');
    const sand = new THREE.Color('#c8b27a');
    const desert = new THREE.Color('#d9c188');
    const snow = new THREE.Color('#e6edf2');
    const swamp = new THREE.Color('#3c4a2c');
    const jungle = new THREE.Color('#184a1c');
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = world.heightAt(x, z);
      pos.setY(i, h);
      const t = U.clamp((h + 3) / 7, 0, 1);
      const col = lo.clone().lerp(hi, t);
      if (h < -2.2) col.lerp(sand, U.clamp((-2.2 - h) * 0.5, 0, 0.7)); // low = dirt/sand
      col.lerp(desert, world.desertAt(x, z) * 0.85);                   // east becomes desert
      col.lerp(snow, world.snowAt(x, z) * 0.92);                       // north becomes snowy tundra
      col.lerp(swamp, world.swampAt(x, z) * 0.8);                      // south becomes murky swamp
      col.lerp(jungle, world.rainforestAt(x, z) * 0.85);               // west becomes lush rainforest
      colors.push(col.r, col.g, col.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    // Procedural ground-detail texture: soft mottled patches so the terrain reads as
    // real earth/grass instead of flat paint. Multiplies the vertex biome colours.
    const dTex = (() => {
      const S = 256, cv = document.createElement('canvas'); cv.width = cv.height = S;
      const c = cv.getContext('2d');
      c.fillStyle = '#ffffff'; c.fillRect(0, 0, S, S);
      for (let i = 0; i < 900; i++) {                       // overlapping soft blotches -> value noise
        const x = Math.random() * S, y = Math.random() * S, r = 6 + Math.random() * 42;
        const v = 150 + ((Math.random() * 105) | 0);        // 150..255 grey — only ever darkens a little
        const g = c.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, 'rgba(' + v + ',' + v + ',' + v + ',0.22)'); g.addColorStop(1, 'rgba(' + v + ',' + v + ',' + v + ',0)');
        c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2);
      }
      const t = new THREE.CanvasTexture(cv);
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(90, 90); t.anisotropy = 4; t.encoding = THREE.sRGBEncoding;
      return t;
    })();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, map: dTex, roughnessMap: dTex });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.name = 'terrain';
    scene.add(mesh);
    world.terrainMat = mat;
  }

  // --- Foliage ---------------------------------------------------------------

  const trunkMat = () => new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 1 });
  const foliagePalette = ['#2f6b35', '#36772f', '#27602f', '#3f8a40'];

  function makeTree(big) {
    const g = new THREE.Group();
    const scale = big ? U.rand(2.6, 3.6) : U.rand(0.8, 1.5);

    const trunkH = 2.2 * scale;
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18 * scale, 0.28 * scale, trunkH, 6),
      trunkMat(),
    );
    trunk.position.y = trunkH / 2;
    trunk.castShadow = true;
    trunk.userData.parent = g;
    g.add(trunk);

    const fColor = new THREE.Color(foliagePalette[U.randInt(0, foliagePalette.length - 1)]);
    const tiers = (big ? U.randInt(3, 4) : U.randInt(2, 3));          // perf: fewer cones/tree = fewer draw calls
    for (let i = 0; i < tiers; i++) {
      const r = (1.55 - i * 0.30) * scale;
      // lower tiers sit in shade (darker), upper tiers catch light (lighter) -> depth
      const shade = 0.72 + 0.4 * (i / Math.max(1, tiers - 1));
      const tierCol = fColor.clone().multiplyScalar(shade).offsetHSL(U.rand(-0.02, 0.02), U.rand(-0.03, 0.05), 0);
      const cone = new THREE.Mesh(new THREE.ConeGeometry(r, 1.75 * scale, 6),
        new THREE.MeshStandardMaterial({ color: tierCol, roughness: 1, flatShading: true }));
      cone.position.y = trunkH + i * 0.85 * scale - 0.2;             // overlap tiers so no gaps
      cone.rotation.y = U.rand(0, Math.PI);                          // break up aligned facets
      cone.castShadow = true;
      cone.userData.parent = g;
      g.add(cone);
    }
    // big trees are tougher but drop a lot more wood
    g.userData = { type: 'tree', hp: big ? 80 : 40, maxHp: big ? 80 : 40, scale, alive: true, big: !!big };
    return g;
  }

  function makeRock() {
    const s = U.rand(0.5, 1.6);
    const geo = new THREE.IcosahedronGeometry(s, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0x7d7f86, roughness: 1, flatShading: true });
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    m.scale.y = U.rand(0.6, 1.0);
    m.rotation.set(U.rand(0, 3), U.rand(0, 3), U.rand(0, 3));
    m.userData = { type: 'rock' };
    return m;
  }

  function makeBush() {
    const g = new THREE.Group();
    const s = U.rand(0.5, 0.8);
    const body = new THREE.Mesh(
      new THREE.IcosahedronGeometry(s, 0),
      new THREE.MeshStandardMaterial({ color: 0x2e5a2a, roughness: 1, flatShading: true }),
    );
    body.scale.y = 0.7;
    body.castShadow = true;
    g.add(body);
    const berryMat = new THREE.MeshStandardMaterial({ color: 0xd23a4a, roughness: 0.6, emissive: 0x300000 });
    const berries = [];
    for (let i = 0; i < 5; i++) {
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.1, 6, 6), berryMat);
      b.position.set(U.rand(-s, s) * 0.8, U.rand(0, s) * 0.6, U.rand(-s, s) * 0.8);
      g.add(b);
      berries.push(b);
    }
    g.userData = { type: 'bush', berries };
    return g;
  }

  // Tall green cactus for the desert biome.
  function makeCactus() {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: 0x3b7d3a, roughness: 1, flatShading: true });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 1.8, 7), mat);
    body.position.y = 0.9; body.castShadow = true; g.add(body);
    for (const sx of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.7, 6), mat);
      arm.position.set(sx * 0.3, 0.95, 0); arm.rotation.z = sx * 0.6; g.add(arm);
      const up = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.5, 6), mat);
      up.position.set(sx * 0.5, 1.32, 0); up.castShadow = true; g.add(up);
    }
    g.userData = { type: 'cactus' };
    return g;
  }

  // A primitive hut you can walk into: a ring of wall panels with a doorway gap
  // (at local +Z), a dirt floor, and a conical thatched roof. Player-sized inside.
  function makeHut() {
    const g = new THREE.Group();
    const wallCols = ['#8a6a44', '#9a7a4e', '#7e623e'];
    const wall = new THREE.MeshStandardMaterial({ color: wallCols[U.randInt(0, wallCols.length - 1)], roughness: 1, flatShading: true });
    const thatch = new THREE.MeshStandardMaterial({ color: U.chance(0.5) ? 0xb59a55 : 0x9c8038, roughness: 1, flatShading: true });
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x5a4326, roughness: 1, flatShading: true });
    const R = U.rand(3.0, 3.6), H = U.rand(2.6, 3.0), N = 14;
    const seg = (2 * Math.PI * R) / N, half = seg * 0.5;

    // wall ring — every panel except panel 0, which is the doorway opening
    for (let i = 0; i < N; i++) {
      if (i === 0) continue;
      const ang = (i / N) * Math.PI * 2;
      const panel = new THREE.Mesh(new THREE.BoxGeometry(seg * 1.18, H, 0.14), wall);
      panel.position.set(Math.sin(ang) * R, H / 2, Math.cos(ang) * R);
      panel.rotation.y = ang; panel.castShadow = true; panel.receiveShadow = true; g.add(panel);
    }
    // doorway frame (posts + lintel) and a filled strip above the door
    const DOOR_H = 2.2;
    for (const sx of [-half, half]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, DOOR_H, 0.2), frameMat);
      post.position.set(sx, DOOR_H / 2, R); g.add(post);
    }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(seg * 1.1, 0.2, 0.2), frameMat);
    lintel.position.set(0, DOOR_H, R); g.add(lintel);
    if (H > DOOR_H + 0.1) {
      const above = new THREE.Mesh(new THREE.BoxGeometry(seg * 1.18, H - DOOR_H, 0.14), wall);
      above.position.set(0, DOOR_H + (H - DOOR_H) / 2, R); g.add(above);
    }
    // dirt floor + thatched cone roof
    const floor = new THREE.Mesh(new THREE.CylinderGeometry(R * 1.02, R * 1.02, 0.08, N), new THREE.MeshStandardMaterial({ color: 0x6b5436, roughness: 1 }));
    floor.position.y = 0.04; floor.receiveShadow = true; g.add(floor);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(R * 1.3, R * 0.95, N), thatch);
    roof.position.y = H + R * 0.42; roof.castShadow = true; g.add(roof);

    furnishHut(g, R);
    g.userData = { type: 'hut', R, H, N };
    return g;
  }

  // Furnish a hut's interior: a rug, a bed, a table with crockery, stools & a chest.
  function furnishHut(g, R) {
    const wood = new THREE.MeshStandardMaterial({ color: 0x5e3f23, roughness: 1, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x4a3320, roughness: 1, flatShading: true });
    const cloth = new THREE.MeshStandardMaterial({ color: 0xcfc3a6, roughness: 1, flatShading: true });
    const y0 = 0.085;                                   // sit on the dirt floor

    // woven rug in the middle
    const rug = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.5, R * 0.5, 0.02, 18),
      new THREE.MeshStandardMaterial({ color: U.chance(0.5) ? 0x8a3b3b : 0x355a7a, roughness: 1 }));
    rug.position.y = y0 + 0.01; g.add(rug);

    // bed against the back-left wall
    const bed = new THREE.Group();
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.22, 1.9), wood); frame.position.y = 0.18; frame.castShadow = true; bed.add(frame);
    const matt = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.18, 1.8), cloth); matt.position.y = 0.34; bed.add(matt);
    const blanket = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.12, 1.0), new THREE.MeshStandardMaterial({ color: U.chance(0.5) ? 0x9a5a3a : 0x3a6a5a, roughness: 1, flatShading: true }));
    blanket.position.set(0, 0.42, 0.34); bed.add(blanket);
    const pillow = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.14, 0.34), new THREE.MeshStandardMaterial({ color: 0xe8ddc8, roughness: 1 })); pillow.position.set(0, 0.42, -0.72); bed.add(pillow);
    bed.position.set(-R * 0.46, y0, -R * 0.44); bed.rotation.y = 0.4; g.add(bed);

    // round table with a bowl + jug, flanked by two stools
    const table = new THREE.Group();
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.08, 12), wood); top.position.y = 0.62; top.castShadow = true; table.add(top);
    const tleg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.6, 8), dark); tleg.position.y = 0.31; table.add(tleg);
    const tbase = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.05, 8), dark); tbase.position.y = 0.03; table.add(tbase);
    const bowl = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.5), new THREE.MeshStandardMaterial({ color: 0x7a5a3a, roughness: 1 }));
    bowl.rotation.x = Math.PI; bowl.position.set(0.16, 0.72, 0.04); table.add(bowl);
    const jug = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 0.2, 8), new THREE.MeshStandardMaterial({ color: 0x9a6a4a, roughness: 1 })); jug.position.set(-0.18, 0.74, 0.04); table.add(jug);
    table.position.set(R * 0.4, y0, R * 0.12); g.add(table);
    for (const sa of [0.7, -0.8]) {
      const stool = new THREE.Group();
      const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.07, 8), wood); seat.position.y = 0.4; stool.add(seat);
      const sleg = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.4, 6), dark); sleg.position.y = 0.2; stool.add(sleg);
      stool.position.set(R * 0.4 + Math.cos(sa) * 0.9, y0, R * 0.12 + Math.sin(sa) * 0.9); g.add(stool);
    }

    // a storage chest by the wall
    const chest = new THREE.Group();
    const cbody = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.4, 0.45), wood); cbody.position.y = 0.2; cbody.castShadow = true; chest.add(cbody);
    const clid = new THREE.Mesh(new THREE.BoxGeometry(0.73, 0.16, 0.48), dark); clid.position.y = 0.46; chest.add(clid);
    chest.position.set(R * 0.42, y0, -R * 0.5); chest.rotation.y = -0.5; g.add(chest);
  }

  // A low leafy fern/shrub for the rainforest floor (decor, no collider).
  function makeFern() {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: U.chance(0.5) ? 0x2f6b2a : 0x357a30, roughness: 1, flatShading: true });
    const blades = U.randInt(5, 8);
    for (let i = 0; i < blades; i++) {
      const a = (i / blades) * Math.PI * 2 + U.rand(-0.3, 0.3);
      const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.12, U.rand(0.5, 0.9), 4), mat);
      leaf.position.set(Math.cos(a) * 0.12, 0.3, Math.sin(a) * 0.12);
      leaf.rotation.z = Math.cos(a) * 0.9; leaf.rotation.x = Math.sin(a) * 0.9;
      g.add(leaf);
    }
    g.userData = { type: 'fern' };
    return g;
  }

  function scatter(scene) {
    const placed = [];
    const CAMP_CLEAR = 12;                        // no trees/bushes within this radius of camp
    const okSpot = (x, z, minGap) =>
      placed.every((p) => U.dist2(x, z, p.x, p.z) > minGap) &&
      U.dist2(x, z, 0, 0) > CAMP_CLEAR &&          // keep the camp clearing open
      world.heightAt(x, z) > C.WATER_LEVEL + 0.4;  // stay out of the water

    const addTree = (p, big) => {
      const tree = makeTree(big);
      tree.position.set(p.x, world.heightAt(p.x, p.z) - 0.1, p.z);
      tree.rotation.y = U.rand(0, Math.PI * 2);
      scene.add(tree);
      world.trees.push(tree);
      world.colliders.push({ x: p.x, z: p.z, r: big ? 0.9 : 0.5, ref: tree });
      placed.push(p);
    };

    // Trees everywhere except desert (barren) and tundra (sparse); rainforest is densest.
    let tries = 0;
    while (world.trees.length < C.TREE_COUNT && tries < C.TREE_COUNT * 8) {
      tries++;
      const p = U.pointInDisc(C.WORLD_RADIUS);
      const rf = world.rainforestAt(p.x, p.z);
      if (!okSpot(p.x, p.z, rf > 0.4 ? 1.8 : 3.0)) continue;   // pack tighter in the jungle
      if (world.desertAt(p.x, p.z) > 0.45 && U.chance(0.9)) continue;
      if (world.snowAt(p.x, p.z) > 0.5 && U.chance(0.7)) continue;   // sparse trees in the tundra
      addTree(p, U.chance(rf > 0.4 ? 0.32 : 0.16));            // bigger canopy in the rainforest
    }
    // extra-dense canopy for the rainforest — sample directly in the west and pack
    // tightly (overlapping canopies read as thick jungle; skip the slow gap test).
    let rfPlaced = 0, rfTries = 0;
    while (rfPlaced < 850 && rfTries < 12000) {   // perf: lighter jungle (was 1600 extra trees)
      rfTries++;
      const x = -U.rand(C.WORLD_RADIUS * 0.34, C.WORLD_RADIUS * 0.98), z = U.rand(-C.WORLD_RADIUS * 0.56, C.WORLD_RADIUS * 0.56);
      if (Math.hypot(x, z) > C.WORLD_RADIUS) continue;
      if (world.rainforestAt(x, z) < 0.4) continue;
      if (world.heightAt(x, z) <= C.WATER_LEVEL + 0.4) continue;
      addTree({ x, z }, U.chance(0.32));
      rfPlaced++;
    }
    // Rocks
    for (let i = 0; i < C.ROCK_COUNT; i++) {
      let p = U.pointInDisc(C.WORLD_RADIUS);
      let guard = 0;
      while (U.dist2(p.x, p.z, 0, 0) < CAMP_CLEAR && guard++ < 16) p = U.pointInDisc(C.WORLD_RADIUS);
      const m = makeRock();
      m.position.set(p.x, world.heightAt(p.x, p.z), p.z);
      scene.add(m);
      world.colliders.push({ x: p.x, z: p.z, r: m.geometry.parameters.radius * 0.8, ref: m });
    }
    // Bushes
    for (let i = 0; i < C.BUSH_COUNT; i++) {
      let p = U.pointInDisc(C.WORLD_RADIUS);
      let guard = 0;
      while ((world.heightAt(p.x, p.z) <= C.WATER_LEVEL + 0.4 || U.dist2(p.x, p.z, 0, 0) < CAMP_CLEAR) && guard++ < 16) {
        p = U.pointInDisc(C.WORLD_RADIUS);
      }
      const b = makeBush();
      b.position.set(p.x, world.heightAt(p.x, p.z) + 0.2, p.z);
      scene.add(b);
      world.bushes.push({ x: p.x, z: p.z, mesh: b, ready: true });
    }
    // Cacti in the desert region
    for (let i = 0; i < 70; i++) {
      const p = U.pointInDisc(C.WORLD_RADIUS);
      if (world.desertAt(p.x, p.z) < 0.5) continue;
      if (world.heightAt(p.x, p.z) <= C.WATER_LEVEL + 0.4) continue;
      if (U.dist2(p.x, p.z, 0, 0) < CAMP_CLEAR) continue;
      const c = makeCactus();
      c.position.set(p.x, world.heightAt(p.x, p.z), p.z); c.rotation.y = U.rand(0, 6.28);
      scene.add(c);
      world.colliders.push({ x: p.x, z: p.z, r: 0.4, ref: c });
    }
    // Primitive huts dotted around the grasslands & jungle (not desert/tundra, not at camp),
    // well spread apart across the big map.
    const hutSpots = [];
    let hutPlaced = 0, hutTries = 0;
    while (hutPlaced < 40 && hutTries < 2000) {
      hutTries++;
      const p = U.pointInDisc(C.WORLD_RADIUS);
      if (world.heightAt(p.x, p.z) <= C.WATER_LEVEL + 0.6) continue;
      if (U.dist2(p.x, p.z, 0, 0) < 40) continue;
      if (world.desertAt(p.x, p.z) > 0.4 || world.snowAt(p.x, p.z) > 0.5) continue;
      if (hutSpots.some((h) => U.dist2(p.x, p.z, h.x, h.z) < 90)) continue;   // keep huts spread out
      hutSpots.push(p); hutPlaced++;
      const hut = makeHut();
      const hry = U.rand(0, 6.28);
      hut.position.set(p.x, world.heightAt(p.x, p.z) - 0.05, p.z); hut.rotation.y = hry;
      scene.add(hut);
      (world.hutSpots = world.hutSpots || []).push({ x: p.x, z: p.z });   // remembered so bandits can guard the hut
      if (world.placeChest) world.placeChest(p.x, p.z, hry);              // one loot chest inside each hut
      // wall colliders ring the hut but leave the doorway (panel 0) open so you can walk in
      const R = hut.userData.R, N = hut.userData.N, ry = hut.rotation.y;
      for (let s = 1; s < N; s++) {
        const ang = (s / N) * Math.PI * 2 + ry;
        world.colliders.push({ x: p.x + Math.sin(ang) * R, z: p.z + Math.cos(ang) * R, r: 0.7, ref: hut });
      }
    }
    // Leafy ferns carpet the rainforest floor
    let ferns = 0, ftries = 0;
    while (ferns < 500 && ftries < 4000) {
      ftries++;
      const x = -U.rand(C.WORLD_RADIUS * 0.34, C.WORLD_RADIUS * 0.98), z = U.rand(-C.WORLD_RADIUS * 0.56, C.WORLD_RADIUS * 0.56);
      if (Math.hypot(x, z) > C.WORLD_RADIUS) continue;
      if (world.rainforestAt(x, z) < 0.4 || world.heightAt(x, z) <= C.WATER_LEVEL + 0.4) continue;
      const f = makeFern();
      f.position.set(x, world.heightAt(x, z), z); f.rotation.y = U.rand(0, 6.28);
      scene.add(f);
      ferns++;
    }
  }

  // --- Sky, lights, stars ----------------------------------------------------

  function buildSky(scene) {
    world.hemi = new THREE.HemisphereLight(0xbfe0ff, 0x4a6b35, 0.9);
    scene.add(world.hemi);

    world.sun = new THREE.DirectionalLight(0xfff1d0, 1.1);
    world.sun.castShadow = true;
    world.sun.shadow.mapSize.set(1024, 1024);   // perf: 1/4 the shadow-map pixels (still soft via radius)
    const d = 70;
    Object.assign(world.sun.shadow.camera, { left: -d, right: d, top: d, bottom: -d, near: 1, far: 260 });
    world.sun.shadow.bias = -0.0005;
    world.sun.shadow.normalBias = 0.03;   // kill shadow acne on the low-poly facets
    world.sun.shadow.radius = 4;           // soft, natural PCF penumbra instead of hard edges
    scene.add(world.sun);
    scene.add(world.sun.target);

    // Sun disc
    world.sunDisc = new THREE.Mesh(
      new THREE.SphereGeometry(8, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0xfff2c0, fog: false }),
    );
    scene.add(world.sunDisc);

    // Moon (rides opposite the sun, so it's up at night)
    world.moon = new THREE.Group();
    const MOON_R = 15;
    const moonBody = new THREE.Mesh(
      new THREE.SphereGeometry(MOON_R, 28, 28),
      new THREE.MeshBasicMaterial({ color: 0xeaf0ff, fog: false }),
    );
    world.moon.add(moonBody);
    // craters on the +Z hemisphere (which we aim at the player each frame)
    const craterMat = new THREE.MeshBasicMaterial({ color: 0xb9c4dc, fog: false });
    [[5, 3], [-6, 4.5], [1, -7.5], [7.5, -2], [-4.5, -4], [3.5, 6.5]].forEach(([cx, cy]) => {
      const cz = Math.sqrt(Math.max(MOON_R * MOON_R - cx * cx - cy * cy, 1));
      const crater = new THREE.Mesh(new THREE.SphereGeometry(U.rand(1.4, 2.8), 10, 10), craterMat);
      crater.position.set(cx, cy, cz);
      world.moon.add(crater);
    });
    // soft halo
    world.moon.add(new THREE.Mesh(
      new THREE.SphereGeometry(MOON_R + 5, 18, 18),
      new THREE.MeshBasicMaterial({ color: 0x9fb4e8, transparent: true, opacity: 0.16, fog: false, side: THREE.BackSide }),
    ));
    scene.add(world.moon);

    // Stars
    const sg = new THREE.BufferGeometry();
    const sv = [];
    for (let i = 0; i < 900; i++) {
      const v = new THREE.Vector3().setFromSphericalCoords(
        600, Math.acos(U.rand(-0.2, 1)), U.rand(0, Math.PI * 2),
      );
      sv.push(v.x, v.y, v.z);
    }
    sg.setAttribute('position', new THREE.Float32BufferAttribute(sv, 3));
    world.stars = new THREE.Points(
      sg,
      new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false }),
    );
    scene.add(world.stars);

    // Warm atmospheric glow around the sun (light scattering through the sky).
    const glowTex = (() => {
      const cv = document.createElement('canvas'); cv.width = cv.height = 128;
      const c = cv.getContext('2d');
      const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
      g.addColorStop(0, 'rgba(255,244,206,0.95)'); g.addColorStop(0.25, 'rgba(255,232,170,0.45)'); g.addColorStop(0.6, 'rgba(255,214,140,0.12)'); g.addColorStop(1, 'rgba(255,214,140,0)');
      c.fillStyle = g; c.fillRect(0, 0, 128, 128);
      return new THREE.CanvasTexture(cv);
    })();
    world.sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    world.sunGlow.scale.set(190, 190, 1);
    scene.add(world.sunGlow);

    scene.fog = new THREE.FogExp2(SKY_DAY, 0.006);
    world.scene = scene;
  }

  // --- Water -----------------------------------------------------------------

  function buildWater(scene) {
    const size = C.WORLD_RADIUS * 2.6;
    const geo = new THREE.PlaneGeometry(size, size, 120, 120);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
      transparent: true, fog: false,
      uniforms: {
        uTime: { value: 0 },
        uDeep: { value: new THREE.Color('#13405e') },
        uShallow: { value: new THREE.Color('#3a8fc0') },
        uSky: { value: new THREE.Color('#bfe0ff') },
        uSun: { value: new THREE.Vector3(0, 1, 0) },
      },
      vertexShader: `
        uniform float uTime; varying vec3 vWorld; varying vec3 vN;
        void main(){
          vec3 p = position;
          float w = sin(p.x*0.25 + uTime*1.2)*0.13 + cos(p.z*0.32 + uTime*0.9)*0.13 + sin((p.x+p.z)*0.18 + uTime*0.6)*0.07;
          p.y += w;
          float dx = cos(p.x*0.25 + uTime*1.2)*0.25*0.13 + cos((p.x+p.z)*0.18 + uTime*0.6)*0.18*0.07;
          float dz = -sin(p.z*0.32 + uTime*0.9)*0.32*0.13 + cos((p.x+p.z)*0.18 + uTime*0.6)*0.18*0.07;
          vN = normalize(vec3(-dx, 1.0, -dz));
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vWorld = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: `
        uniform vec3 uDeep; uniform vec3 uShallow; uniform vec3 uSky; uniform vec3 uSun;
        varying vec3 vWorld; varying vec3 vN;
        void main(){
          vec3 viewDir = normalize(cameraPosition - vWorld);
          float fres = pow(1.0 - max(dot(viewDir, vN), 0.0), 3.0);
          vec3 base = mix(uDeep, uShallow, 0.45);
          vec3 col = mix(base, uSky, clamp(fres, 0.0, 1.0) * 0.65);
          vec3 h = normalize(viewDir + uSun);
          float spec = pow(max(dot(vN, h), 0.0), 90.0);
          col += vec3(1.0, 0.96, 0.82) * spec * 0.7;
          gl_FragColor = vec4(col, 0.88);
        }`,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = C.WATER_LEVEL;
    mesh.name = 'water';
    scene.add(mesh);
    world.water = mesh;
    world._waterMat = mat;
    world._time = 0;
  }

  // True where the player is standing in/at the water's edge.
  world.isWater = function (x, z) {
    return world.heightAt(x, z) < C.WATER_LEVEL + 0.4;
  };

  // --- Camp (player's starting base) -----------------------------------------

  world.campPos = { x: 0, z: 0 };

  function buildCamp(scene) {
    const camp = new THREE.Group();
    const cx = world.campPos.x, cz = world.campPos.z;

    // --- campfire ---
    const fire = new THREE.Group();
    fire.position.set(cx, world.heightAt(cx, cz), cz);

    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x7d7f86, roughness: 1, flatShading: true });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const s = new THREE.Mesh(new THREE.IcosahedronGeometry(U.rand(0.16, 0.26), 0), stoneMat);
      s.position.set(Math.cos(a) * 0.72, 0.08, Math.sin(a) * 0.72);
      s.castShadow = true; fire.add(s);
    }

    const logMat = new THREE.MeshStandardMaterial({ color: 0x3f2a18, roughness: 1, flatShading: true });
    const logGeo = new THREE.CylinderGeometry(0.08, 0.1, 0.95, 7);
    // criss-crossed logs lying flat at the base (no upright/teepee logs)
    for (let i = 0; i < 3; i++) {
      const log = new THREE.Mesh(logGeo, logMat);
      log.position.set(0, 0.12 + i * 0.02, 0);
      log.rotation.z = Math.PI / 2;
      log.rotation.y = i * (Math.PI / 3) + 0.3;
      log.castShadow = true; fire.add(log);
    }
    // glowing ember bed beneath the flames
    const embers = new THREE.Mesh(
      new THREE.CylinderGeometry(0.38, 0.44, 0.06, 12),
      new THREE.MeshStandardMaterial({ color: 0x2a1408, emissive: 0xff5a14, emissiveIntensity: 1.3, roughness: 1 }),
    );
    embers.position.y = 0.07; fire.add(embers);

    // layered flames: deep orange -> yellow -> bright core
    const flames = [];
    [0xff4e10, 0xff7a18, 0xffaa2c, 0xffd64a, 0xfff0a8].forEach((col, i) => {
      const f = new THREE.Mesh(
        new THREE.ConeGeometry(0.3 - i * 0.05, 1.0 - i * 0.15, 8),
        new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.95 - i * 0.05, fog: false }),
      );
      f.position.set(U.rand(-0.03, 0.03), 0.32 + i * 0.05, U.rand(-0.03, 0.03));
      fire.add(f); flames.push(f);
    });

    const light = new THREE.PointLight(0xff7a33, 2.2, 24, 1.6);
    light.position.set(0, 0.9, 0);
    fire.add(light);

    // a cooking tripod with a hanging cauldron over the flames
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x2b2d31, roughness: 0.6, metalness: 0.35 });
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.7, 5), ironMat);
      leg.position.set(Math.cos(a) * 0.55, 0.78, Math.sin(a) * 0.55);
      leg.rotation.x = Math.cos(a) * 0.32; leg.rotation.z = -Math.sin(a) * 0.32;
      leg.castShadow = true; fire.add(leg);
    }
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.18, 0.32, 12),
      new THREE.MeshStandardMaterial({ color: 0x33363b, roughness: 0.7, metalness: 0.4 }));
    pot.position.y = 1.0; pot.castShadow = true; fire.add(pot);
    const potRim = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.025, 6, 14), ironMat);
    potRim.rotation.x = Math.PI / 2; potRim.position.y = 1.16; fire.add(potRim);

    camp.add(fire);
    world.campfire = { flames, light, base: 2.2, t: 0 };
    world.colliders.push({ x: cx, z: cz, r: 0.85 });
    world.campfires.push({ x: cx, z: cz });          // spawn camp is a haven

    // --- log benches ringing the fire (sit on them with R) ---
    const benchMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1, flatShading: true });
    const benchEnd = new THREE.MeshStandardMaterial({ color: 0xc9a878, roughness: 1, flatShading: true });
    const NB = 5, BR = 1.85;
    for (let i = 0; i < NB; i++) {
      const a = (i / NB) * Math.PI * 2 + 0.3;
      const bx = cx + Math.cos(a) * BR, bz = cz + Math.sin(a) * BR;
      const gy = world.heightAt(bx, bz);
      const bench = new THREE.Group();
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 1.5, 10), benchMat);
      log.rotation.z = Math.PI / 2; log.position.y = 0.2; log.castShadow = true; bench.add(log);
      for (const ex of [-0.76, 0.76]) {            // pale cut ends
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.205, 0.205, 0.03, 10), benchEnd);
        cap.rotation.z = Math.PI / 2; cap.position.set(ex, 0.2, 0); bench.add(cap);
      }
      // little stub legs so it reads as a hewn bench
      for (const ex of [-0.5, 0.5]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.2, 6), benchMat);
        leg.position.set(ex, 0.05, 0); bench.add(leg);
      }
      bench.position.set(bx, gy, bz);
      bench.rotation.y = a + Math.PI / 2;          // log lies tangent to the fire ring
      camp.add(bench);
      world.colliders.push({ x: bx, z: bz, r: 0.5 });
      // sittable: perch on top, facing the fire
      world.seats.push({ x: bx, y: gy + 0.4, z: bz, yaw: Math.atan2(bx - cx, bz - cz) });
    }

    // --- a stacked firewood pile beside the fire ---
    const woodPile = new THREE.Group();
    const pileMat = new THREE.MeshStandardMaterial({ color: 0x5a3d22, roughness: 1, flatShading: true });
    const pileEnd = new THREE.MeshStandardMaterial({ color: 0xb89466, roughness: 1, flatShading: true });
    let py = 0.16;
    for (const row of [[-0.22, 0, 0.22], [-0.11, 0.11]]) {
      for (const off of row) {
        const fl = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.95, 8), pileMat);
        fl.rotation.x = Math.PI / 2; fl.position.set(off, py, 0); fl.castShadow = true; woodPile.add(fl);
        for (const ez of [-0.48, 0.48]) { const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.102, 0.102, 0.02, 8), pileEnd); cap.rotation.x = Math.PI / 2; cap.position.set(off, py, ez); woodPile.add(cap); }
      }
      py += 0.2;
    }
    const px = cx + Math.cos(1.1) * 2.4, pz = cz + Math.sin(1.1) * 2.4;
    woodPile.position.set(px, world.heightAt(px, pz), pz);
    woodPile.rotation.y = 0.6;
    camp.add(woodPile);
    world.colliders.push({ x: px, z: pz, r: 0.55 });

    // --- 4 roomy wall-tents (vertical walls + peaked roof), ringing the fire ---
    // Vertical walls keep your head well clear of the canvas, so no see-through.
    const tentCols = [0xe5352b, 0x25cdd6, 0xf266b0, 0x4e9c3a]; // fire red, aqua blue, pink, green
    const ridgeMat = new THREE.MeshStandardMaterial({ color: 0x42301f, roughness: 1 });
    const R = 5.0, Wd = 3.6, Dp = 4.0, Hw = 2.4, Rh = 1.3;   // ring, width, depth, wall height, roof rise
    const wallT = 0.1;
    const thetaR = Math.atan2(Wd / 2, Rh);
    const Lr = Math.hypot(Rh, Wd / 2);
    const sideWallGeo = new THREE.BoxGeometry(wallT, Hw, Dp);
    const backWallGeo = new THREE.BoxGeometry(Wd, Hw, wallT);
    const roofGeo = new THREE.BoxGeometry(wallT, Lr, Dp);
    const gable = new THREE.Shape();
    gable.moveTo(-Wd / 2, 0); gable.lineTo(Wd / 2, 0); gable.lineTo(0, Rh); gable.lineTo(-Wd / 2, 0);
    const gableGeo = new THREE.ShapeGeometry(gable);

    function makeBed(blanketColor) {
      const bed = new THREE.Group();
      const frame = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.26, 2.45),
        new THREE.MeshStandardMaterial({ color: 0x5e3f23, roughness: 1 }));
      frame.position.y = 0.15; frame.castShadow = true; bed.add(frame);
      const mattress = new THREE.Mesh(new THREE.BoxGeometry(1.34, 0.2, 2.34),
        new THREE.MeshStandardMaterial({ color: 0xdcd2bd, roughness: 1, flatShading: true }));
      mattress.position.y = 0.38; mattress.castShadow = true; bed.add(mattress);
      const blanket = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.14, 1.35),
        new THREE.MeshStandardMaterial({ color: blanketColor, roughness: 1, flatShading: true }));
      blanket.position.set(0, 0.5, 0.46); bed.add(blanket);
      const pillow = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.18, 0.44),
        new THREE.MeshStandardMaterial({ color: 0xf3efe6, roughness: 1, flatShading: true }));
      pillow.position.set(0, 0.48, -0.88); bed.add(pillow);
      return bed;
    }

    function makeTable() {
      const g = new THREE.Group();
      const wood = new THREE.MeshStandardMaterial({ color: 0x7a5230, roughness: 1, flatShading: true });
      const top = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.08, 0.55), wood);
      top.position.y = 0.6; top.castShadow = true; g.add(top);
      const legGeo = new THREE.BoxGeometry(0.08, 0.56, 0.08);
      for (const [lx, lz] of [[-0.36, -0.21], [0.36, -0.21], [-0.36, 0.21], [0.36, 0.21]]) {
        const leg = new THREE.Mesh(legGeo, wood);
        leg.position.set(lx, 0.28, lz); leg.castShadow = true; g.add(leg);
      }
      // a little candle on top
      const candle = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.12, 8),
        new THREE.MeshStandardMaterial({ color: 0xf2e8d0, roughness: 1 }));
      candle.position.set(0.22, 0.7, 0); g.add(candle);
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.025, 0.07, 6),
        new THREE.MeshBasicMaterial({ color: 0xffb24a, fog: false }));
      flame.position.set(0.22, 0.79, 0); g.add(flame);
      return g;
    }

    function makeChair() {
      const g = new THREE.Group();
      const wood = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1, flatShading: true });
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.07, 0.4), wood);
      seat.position.y = 0.42; seat.castShadow = true; g.add(seat);
      const legGeo = new THREE.BoxGeometry(0.06, 0.42, 0.06);
      for (const [lx, lz] of [[-0.16, -0.16], [0.16, -0.16], [-0.16, 0.16], [0.16, 0.16]]) {
        const leg = new THREE.Mesh(legGeo, wood);
        leg.position.set(lx, 0.21, lz); leg.castShadow = true; g.add(leg);
      }
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.06), wood);
      back.position.set(0, 0.65, -0.17); back.castShadow = true; g.add(back);
      return g;
    }

    // --- Gadgets that sit on each tent's table ---
    function makePhone(color) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.025, 0.32),
        new THREE.MeshStandardMaterial({ color, roughness: 0.5 }));
      body.castShadow = true; g.add(body);
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.13, 0.27), new THREE.MeshBasicMaterial({ color: 0xe8f4ff }));
      screen.rotation.x = -Math.PI / 2; screen.position.y = 0.014; g.add(screen);
      return g;
    }
    function makePigPhone() {
      const g = makePhone(0xf28db5);
      const pig = new THREE.MeshStandardMaterial({ color: 0xe07ba0, roughness: 1, flatShading: true });
      for (const sx of [-0.05, 0.05]) {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.05, 4), pig);
        ear.position.set(sx, 0.02, -0.16); ear.rotation.x = -0.5; g.add(ear);
      }
      const snout = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.02, 10), pig);
      snout.rotation.x = Math.PI / 2; snout.position.set(0, 0.026, 0.07); g.add(snout);
      for (const sx of [-0.012, 0.012]) {
        const n = new THREE.Mesh(new THREE.SphereGeometry(0.006, 5, 5), new THREE.MeshStandardMaterial({ color: 0x7a3a55 }));
        n.position.set(sx, 0.037, 0.07); g.add(n);
      }
      return g;
    }
    function makeIpad() {
      const g = new THREE.Group();
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.03, 0.58),
        new THREE.MeshStandardMaterial({ color: 0x2a2a30, roughness: 0.4, metalness: 0.2 }));
      frame.castShadow = true; g.add(frame);
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.38, 0.5), new THREE.MeshBasicMaterial({ color: 0xbfe8ff }));
      screen.rotation.x = -Math.PI / 2; screen.position.y = 0.017; g.add(screen);
      g.rotation.x = -0.12;
      return g;
    }
    function makeLaptop() {
      const g = new THREE.Group();
      const body = new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.45, metalness: 0.3 });
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.03, 0.32), body); base.castShadow = true; g.add(base);
      const keys = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.006, 0.2),
        new THREE.MeshStandardMaterial({ color: 0x3a3f47, roughness: 1 }));
      keys.position.set(0, 0.018, 0.03); g.add(keys);
      const screen = new THREE.Group();
      const sback = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.3, 0.025), body);
      const sface = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.25), new THREE.MeshBasicMaterial({ color: 0x9fe0ff }));
      sface.position.z = 0.014;
      screen.add(sback, sface);
      screen.position.set(0, 0.15, -0.15); screen.rotation.x = -0.42; // tilt up toward the chair
      g.add(screen);
      return g;
    }
    // 0=red→iPad, 1=aqua→blue phone, 2=pink→pig phone, 3=green→computer
    function makeDevice(i) {
      if (i === 0) return makeIpad();
      if (i === 1) return makePhone(0x3a6fd0);
      if (i === 2) return makePigPhone();
      return makeLaptop();
    }

    // --- Plush stuffies (one kind per tent) ---
    const EYE = () => new THREE.MeshStandardMaterial({ color: 0x1c1410, roughness: 0.5 });

    function makeBear(color) {
      const g = new THREE.Group();
      const fur = new THREE.MeshStandardMaterial({ color, roughness: 1, flatShading: true });
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), fur);
      body.scale.set(1, 1.1, 0.9); body.position.y = 0.12; body.castShadow = true; g.add(body);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), fur);
      head.position.set(0, 0.29, 0.02); head.castShadow = true; g.add(head);
      for (const sx of [-0.06, 0.06]) { const ear = new THREE.Mesh(new THREE.SphereGeometry(0.035, 6, 6), fur); ear.position.set(sx, 0.35, 0); g.add(ear); }
      const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.04, 6, 6), new THREE.MeshStandardMaterial({ color: 0xf0e2cc, roughness: 1 }));
      muzzle.position.set(0, 0.27, 0.085); g.add(muzzle);
      for (const sx of [-0.035, 0.035]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.013, 6, 6), EYE()); e.position.set(sx, 0.31, 0.088); g.add(e); }
      for (const sx of [-0.12, 0.12]) { const arm = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 6), fur); arm.scale.set(1, 1.4, 1); arm.position.set(sx, 0.15, 0.04); g.add(arm); }
      for (const sx of [-0.06, 0.06]) { const leg = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 6), fur); leg.position.set(sx, 0.04, 0.07); g.add(leg); }
      return g;
    }

    function makeBunny(color) {
      const g = new THREE.Group();
      const fur = new THREE.MeshStandardMaterial({ color, roughness: 1, flatShading: true });
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), fur);
      body.scale.set(1, 1.2, 0.9); body.position.y = 0.12; body.castShadow = true; g.add(body);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 8), fur);
      head.position.set(0, 0.28, 0.02); head.castShadow = true; g.add(head);
      for (const sx of [-0.04, 0.04]) { const ear = new THREE.Mesh(new THREE.SphereGeometry(0.032, 6, 6), fur); ear.scale.set(1, 3.2, 0.7); ear.position.set(sx, 0.43, 0); ear.rotation.z = sx * 3; ear.castShadow = true; g.add(ear); }
      for (const sx of [-0.035, 0.035]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.013, 6, 6), EYE()); e.position.set(sx, 0.3, 0.078); g.add(e); }
      const nose = new THREE.Mesh(new THREE.SphereGeometry(0.015, 6, 6), new THREE.MeshStandardMaterial({ color: 0xf07a90, roughness: 0.6 }));
      nose.position.set(0, 0.27, 0.085); g.add(nose);
      const tail = new THREE.Mesh(new THREE.SphereGeometry(0.04, 6, 6), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 }));
      tail.position.set(0, 0.1, -0.1); g.add(tail);
      for (const sx of [-0.06, 0.06]) { const foot = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 6), fur); foot.scale.set(1, 0.7, 1.5); foot.position.set(sx, 0.03, 0.08); g.add(foot); }
      return g;
    }

    function makeCat() { // Hello Kitty: white cat, red bow, yellow nose, whiskers, no mouth
      const g = new THREE.Group();
      const white = new THREE.MeshStandardMaterial({ color: 0xfdfdfd, roughness: 1, flatShading: true });
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 8), white);
      body.scale.set(1, 1.1, 0.9); body.position.y = 0.11; body.castShadow = true; g.add(body);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.11, 9, 9), white);
      head.scale.set(1.2, 1, 0.9); head.position.set(0, 0.3, 0.02); head.castShadow = true; g.add(head);
      for (const sx of [-0.09, 0.09]) { const ear = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.09, 4), white); ear.position.set(sx, 0.4, 0); ear.rotation.z = sx * 2; ear.castShadow = true; g.add(ear); }
      const bowMat = new THREE.MeshStandardMaterial({ color: 0xe23a4a, roughness: 0.7 });
      const bowC = new THREE.Mesh(new THREE.SphereGeometry(0.018, 6, 6), bowMat); bowC.position.set(0.12, 0.41, 0.04); g.add(bowC);
      for (const dx of [-0.032, 0.032]) { const lobe = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 6), bowMat); lobe.scale.set(1, 1.3, 0.6); lobe.position.set(0.12 + dx, 0.41, 0.04); g.add(lobe); }
      for (const sx of [-0.05, 0.05]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.018, 6, 6), EYE()); e.scale.set(0.7, 1.2, 0.5); e.position.set(sx, 0.31, 0.1); g.add(e); }
      const nose = new THREE.Mesh(new THREE.SphereGeometry(0.02, 6, 6), new THREE.MeshStandardMaterial({ color: 0xf2c84a, roughness: 0.5 }));
      nose.scale.set(1.4, 0.8, 0.6); nose.position.set(0, 0.28, 0.105); g.add(nose);
      const wMat = new THREE.MeshStandardMaterial({ color: 0x9a9a9a });
      for (const side of [-1, 1]) for (const wy of [0.275, 0.305]) { const wh = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.13, 4), wMat); wh.rotation.z = Math.PI / 2; wh.position.set(side * 0.14, wy, 0.07); g.add(wh); }
      return g;
    }

    function makeDog(color) {
      const g = new THREE.Group();
      const fur = new THREE.MeshStandardMaterial({ color, roughness: 1, flatShading: true });
      const earMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1, flatShading: true });
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), fur);
      body.scale.set(1, 1, 1.2); body.position.y = 0.12; body.castShadow = true; g.add(body);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.095, 8, 8), fur);
      head.position.set(0, 0.28, 0.05); head.castShadow = true; g.add(head);
      for (const sx of [-0.09, 0.09]) { const ear = new THREE.Mesh(new THREE.SphereGeometry(0.04, 6, 6), earMat); ear.scale.set(0.6, 1.7, 0.5); ear.position.set(sx, 0.26, 0.02); ear.castShadow = true; g.add(ear); }
      const snout = new THREE.Mesh(new THREE.SphereGeometry(0.05, 7, 7), fur); snout.scale.set(0.9, 0.8, 1); snout.position.set(0, 0.25, 0.14); g.add(snout);
      const nose = new THREE.Mesh(new THREE.SphereGeometry(0.022, 6, 6), new THREE.MeshStandardMaterial({ color: 0x1a1410 })); nose.position.set(0, 0.26, 0.19); g.add(nose);
      for (const sx of [-0.04, 0.04]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.014, 6, 6), EYE()); e.position.set(sx, 0.31, 0.11); g.add(e); }
      const tail = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 6), fur); tail.scale.set(1, 1, 2); tail.position.set(0, 0.16, -0.13); tail.rotation.x = -0.6; g.add(tail);
      for (const sx of [-0.07, 0.07]) for (const sz of [-0.05, 0.08]) { const leg = new THREE.Mesh(new THREE.SphereGeometry(0.035, 6, 6), fur); leg.position.set(sx, 0.03, sz); g.add(leg); }
      return g;
    }

    // tent index -> stuffie: 0 red=blue bunny, 1 aqua=bear, 2 pink=Hello Kitty, 3 white=dog
    function makeStuffieFor(i) {
      if (i === 0) return makeBunny(0x5f8fe0);
      if (i === 1) return makeBear(0xc9874a);
      if (i === 2) return makeCat();
      return makeDog(0xc59a64);
    }

    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const tx = cx + Math.cos(a) * R, tz = cz + Math.sin(a) * R;
      const gy = world.heightAt(tx, tz);
      const tent = new THREE.Group();
      tent.position.set(tx, gy, tz);
      const mat = new THREE.MeshStandardMaterial({
        color: tentCols[i], roughness: 1, flatShading: true, side: THREE.DoubleSide,
      });

      // wooden floor so the inside isn't grass, plus a cosy rug
      const floor = new THREE.Mesh(new THREE.BoxGeometry(Wd - 0.04, 0.08, Dp - 0.04),
        new THREE.MeshStandardMaterial({ color: 0x7a5734, roughness: 1, flatShading: true }));
      floor.position.set(0, 0.05, 0); floor.receiveShadow = true; tent.add(floor);
      const rug = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.03, 2.2),
        new THREE.MeshStandardMaterial({ color: tentCols[i], roughness: 1, flatShading: true }));
      rug.position.set(0.55, 0.1, 0.3); tent.add(rug);

      // vertical walls (front, local +Z toward fire, is the open entrance)
      const lw = new THREE.Mesh(sideWallGeo, mat); lw.position.set(-Wd / 2, Hw / 2, 0); lw.castShadow = true;
      const rw = new THREE.Mesh(sideWallGeo, mat); rw.position.set(Wd / 2, Hw / 2, 0); rw.castShadow = true;
      const bw = new THREE.Mesh(backWallGeo, mat); bw.position.set(0, Hw / 2, -Dp / 2); bw.castShadow = true;
      tent.add(lw, rw, bw);

      // peaked roof: two slanted panels from the eaves up to the ridge
      const lr = new THREE.Mesh(roofGeo, mat); lr.position.set(-Wd / 4, Hw + Rh / 2, 0); lr.rotation.z = -thetaR; lr.castShadow = true;
      const rr = new THREE.Mesh(roofGeo, mat); rr.position.set(Wd / 4, Hw + Rh / 2, 0); rr.rotation.z = thetaR; rr.castShadow = true;
      tent.add(lr, rr);

      // gable triangles close the roof ends (above head height)
      const gB = new THREE.Mesh(gableGeo, mat); gB.position.set(0, Hw, -Dp / 2); tent.add(gB);
      const gF = new THREE.Mesh(gableGeo, mat); gF.position.set(0, Hw, Dp / 2); tent.add(gF);

      const ridge = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, Dp, 6), ridgeMat);
      ridge.rotation.x = Math.PI / 2; ridge.position.set(0, Hw + Rh, 0); tent.add(ridge);

      // wooden floor so you don't see grass inside the tent
      const tentFloor = new THREE.Mesh(
        new THREE.BoxGeometry(Wd - 0.06, 0.12, Dp - 0.06),
        new THREE.MeshStandardMaterial({ color: 0x6e4a2c, roughness: 1, flatShading: true }),
      );
      tentFloor.position.y = 0.03; tentFloor.receiveShadow = true; tent.add(tentFloor);

      const bed = makeBed(tentCols[i]);              // blanket matches the tent colour
      bed.position.set(-0.55, 0, -0.6);              // inside, toward the back; entrance stays clear
      const stuffie = makeStuffieFor(i);
      stuffie.position.set(0, 0.5, -0.3);            // themed one, near the pillow
      bed.add(stuffie);
      world.stuffies.push({ mesh: stuffie, tentIdx: i, alive: true });
      // a couple more little plushies scattered on the bed
      const extras = [
        () => makeBear(0x8a5a3a), () => makeBear(0xd8c084), () => makeBunny(0xe6a6c8),
        () => makeBunny(0x9ad0a0), () => makeDog(0x9a9a9a), () => makeCat(),
      ];
      for (let k = 0; k < 2; k++) {
        const ex = extras[U.randInt(0, extras.length - 1)]();
        ex.scale.setScalar(0.7);
        ex.position.set(-0.36 + k * 0.72, 0.52, 0.28 - k * 0.06);
        ex.rotation.y = U.rand(-0.6, 0.6);
        bed.add(ex);
        world.stuffies.push({ mesh: ex, tentIdx: i, alive: true });
      }
      tent.add(bed);

      const table = makeTable();
      table.position.set(0.9, 0, 0.15);   // opposite the bed, entrance stays clear
      const device = makeDevice(i);        // gadget on the tabletop, per tent
      device.position.set(0, 0.66, 0.05);
      table.add(device);
      tent.add(table);

      const chair = makeChair();
      chair.position.set(0.9, 0, 0.78);   // next to the table, facing it
      chair.rotation.y = Math.PI;
      tent.add(chair);

      tent.lookAt(cx, gy, cz); // open front faces the fire
      camp.add(tent);

      // register the chair as a sittable seat (in world space, now the tent is oriented)
      const sp = new THREE.Vector3(chair.position.x, 0.42, chair.position.z).applyQuaternion(tent.quaternion).add(tent.position);
      const fd = new THREE.Vector3(0, 0, 1).applyQuaternion(chair.quaternion).applyQuaternion(tent.quaternion);
      world.seats.push({ x: sp.x, y: tent.position.y + 0.42, z: sp.z, yaw: Math.atan2(-fd.x, -fd.z) });

      // Solid walls: collider beads along the two sides + closed back; front open.
      const addBead = (lx, lz) => {
        const p = new THREE.Vector3(lx, 0, lz).applyQuaternion(tent.quaternion).add(tent.position);
        const bead = { x: p.x, z: p.z, r: 0.3 };
        world.colliders.push(bead);
        world.tentWalls.push(bead);
      };
      for (let s = -Dp / 2; s <= Dp / 2 + 0.01; s += 0.42) { addBead(-Wd / 2, s); addBead(Wd / 2, s); }
      for (let s = -Wd / 2 + 0.42; s <= Wd / 2 - 0.42 + 0.01; s += 0.42) addBead(s, -Dp / 2);

      // remember this tent so the player can zip it shut later
      world.tents.push({
        group: tent, x: tx, z: tz, quat: tent.quaternion.clone(),
        Wd, Dp, Hw, color: tentCols[i], zipped: false, flap: null, seam: null, beads: [],
      });
    }

    scene.add(camp);
    world.camp = camp;
    world.placeCraftTable(cx + 1.7, cz + 1.4, -2.3);   // workbench right by the campfire
  }

  // --- A far-off village (~500m from camp) -----------------------------------

  // A cottage you can walk into: hollow walls with a doorway (front +Z), a cosy
  // interior (bed + table), and a wall-collider ring left open at the door.
  function makeHouse() {
    const g = new THREE.Group();
    const palette = ['#cbb083', '#bd965c', '#cfc3a6', '#b0a890', '#c79a6a'];
    const wall = new THREE.MeshStandardMaterial({ color: palette[U.randInt(0, palette.length - 1)], roughness: 1, flatShading: true });
    const roofMat = new THREE.MeshStandardMaterial({ color: U.chance(0.5) ? 0x7a3b2a : 0x5a4030, roughness: 1, flatShading: true });
    const Wd = U.rand(3.8, 5.2), Dp = U.rand(3.8, 5.2), H = U.rand(2.6, 3.2);
    const hw = Wd / 2, hd = Dp / 2, TH = 0.16, doorHalf = 0.95, DOOR_H = 2.0;

    const floor = new THREE.Mesh(new THREE.BoxGeometry(Wd, 0.1, Dp), new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1 }));
    floor.position.y = 0.05; floor.receiveShadow = true; g.add(floor);
    const back = new THREE.Mesh(new THREE.BoxGeometry(Wd, H, TH), wall); back.position.set(0, H / 2, -hd); back.castShadow = true; back.receiveShadow = true; g.add(back);
    for (const sx of [-hw, hw]) { const w = new THREE.Mesh(new THREE.BoxGeometry(TH, H, Dp), wall); w.position.set(sx, H / 2, 0); w.castShadow = true; w.receiveShadow = true; g.add(w); }
    const flankW = hw - doorHalf;
    for (const sgn of [-1, 1]) { const fw = new THREE.Mesh(new THREE.BoxGeometry(flankW, H, TH), wall); fw.position.set(sgn * (doorHalf + hw) / 2, H / 2, hd); fw.castShadow = true; g.add(fw); }
    const above = new THREE.Mesh(new THREE.BoxGeometry(doorHalf * 2, H - DOOR_H, TH), wall); above.position.set(0, DOOR_H + (H - DOOR_H) / 2, hd); g.add(above);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.hypot(Wd, Dp) / 2 * 1.04, H * 0.7, 4), roofMat);
    roof.position.y = H + H * 0.35; roof.rotation.y = Math.PI / 4; roof.castShadow = true; g.add(roof);
    const winMat = new THREE.MeshStandardMaterial({ color: 0x9fd0e8, emissive: 0x20303c, roughness: 0.4 });
    for (const sx of [-hw - 0.02, hw + 0.02]) { const win = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.6, 0.6), winMat); win.position.set(sx, 1.45, 0); g.add(win); }
    // cosy interior
    const bed = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.4, 1.9), new THREE.MeshStandardMaterial({ color: 0x8a3b3b, roughness: 1 })); bed.position.set(-hw + 0.75, 0.25, -hd + 1.15); g.add(bed);
    const pillow = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.16, 0.4), new THREE.MeshStandardMaterial({ color: 0xf2efe6, roughness: 1 })); pillow.position.set(-hw + 0.75, 0.5, -hd + 0.4); g.add(pillow);
    const table = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.7, 0.9), new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1 })); table.position.set(hw - 0.9, 0.35, -hd + 0.9); g.add(table);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), new THREE.MeshStandardMaterial({ color: 0xfff0b0, emissive: 0xffcf6a, emissiveIntensity: 0.8 })); lamp.position.set(hw - 0.9, 0.84, -hd + 0.9); g.add(lamp);

    const cols = [], STEP = 0.5;
    for (const sx of [-hw, hw]) for (let z = -hd; z <= hd + 0.001; z += STEP) cols.push({ x: sx, z });
    for (let x = -hw; x <= hw + 0.001; x += STEP) cols.push({ x, z: -hd });
    for (let x = -hw; x <= hw + 0.001; x += STEP) { if (Math.abs(x) < doorHalf + 0.1) continue; cols.push({ x, z: hd }); }
    g.userData = { type: 'house', Wd, Dp, wallCols: cols, wallR: 0.4 };
    return g;
  }

  function buildVillage(scene) {
    // pick a spot ~500m out that isn't underwater
    let vx = 0, vz = 0, guard = 0;
    do {
      const a = U.rand(0, Math.PI * 2), r = U.rand(C.WORLD_RADIUS * 0.36, C.WORLD_RADIUS * 0.52);
      vx = Math.cos(a) * r; vz = Math.sin(a) * r;
    } while (world.heightAt(vx, vz) <= C.WATER_LEVEL + 0.6 && guard++ < 20);
    world.villagePos = { x: vx, z: vz };

    // houses on two EVENLY-SPACED rings so they never overlap; each faces inward
    const n = U.randInt(18, 24);
    world.bedZones = world.bedZones || [];
    let outerR = 30;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + U.rand(-0.04, 0.04);
      const rr = (i % 2 === 0) ? 16 + U.rand(-1, 1) : (outerR = 30) + U.rand(-1, 1);   // fixed inner/outer ring radii
      const hx = vx + Math.cos(a) * rr, hz = vz + Math.sin(a) * rr;
      const h = makeHouse();
      const hy = world.heightAt(hx, hz);
      h.position.set(hx, hy, hz);
      const ry = Math.atan2(vx - hx, vz - hz);   // door (+Z) faces the plaza
      h.rotation.y = ry;
      scene.add(h);
      if (i === 0) world.villageRoof = { x: hx, z: hz, y: hy + 3.4 };   // rooftop sniper post
      const cs = Math.cos(ry), sn = Math.sin(ry);
      for (const lp of h.userData.wallCols) {     // hollow walls, doorway left open
        world.colliders.push({ x: hx + lp.x * cs + lp.z * sn, z: hz - lp.x * sn + lp.z * cs, r: h.userData.wallR, ref: h });
      }
      world.bedZones.push({ x: hx, z: hz, r: Math.max(h.userData.Wd, h.userData.Dp) * 0.6 + 0.6 });  // sleep in this house's bed
    }

    // --- village details: lampposts (glow at night), barrels, hay bales, crates ---
    const darkW = new THREE.MeshStandardMaterial({ color: 0x3a2a1a, roughness: 1, flatShading: true });
    const woodD = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1, flatShading: true });
    const hayMat = new THREE.MeshStandardMaterial({ color: 0xc8a84e, roughness: 1, flatShading: true });
    world._villageLamps = world._villageLamps || [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.4;
      const lx = vx + Math.cos(a) * 22, lz = vz + Math.sin(a) * 22;
      const lamp = new THREE.Group();
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 2.5, 6), darkW); post.position.y = 1.25; post.castShadow = true; lamp.add(post);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.06), darkW); arm.position.set(0.22, 2.4, 0); lamp.add(arm);
      const glassMat = new THREE.MeshStandardMaterial({ color: 0xffd27a, emissive: 0xffae33, emissiveIntensity: 1.4 });
      const glass = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.3, 0.22), glassMat); glass.position.set(0.44, 2.3, 0); lamp.add(glass);
      lamp.position.set(lx, world.heightAt(lx, lz), lz);
      scene.add(lamp);
      world._villageLamps.push(glassMat);
      world.colliders.push({ x: lx, z: lz, r: 0.2 });
    }
    for (let i = 0; i < 14; i++) {
      const a = U.rand(0, Math.PI * 2), r = U.rand(2.6, 24);
      const px = vx + Math.cos(a) * r, pz = vz + Math.sin(a) * r;
      const roll = U.random();
      let prop, cr, by;
      if (roll < 0.4) { prop = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.72, 10), woodD); by = 0.36; cr = 0.36; }
      else if (roll < 0.7) { prop = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.55, 8), hayMat); prop.rotation.z = Math.PI / 2; by = 0.42; cr = 0.45; }
      else { prop = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.6, 0.6), woodD); by = 0.3; cr = 0.4; prop.rotation.y = U.rand(0, 6.28); }
      prop.position.set(px, world.heightAt(px, pz) + by, pz);
      prop.castShadow = true; scene.add(prop);
      world.colliders.push({ x: px, z: pz, r: cr });
    }

    // a stone well at the centre
    const wellMat = new THREE.MeshStandardMaterial({ color: 0x8a8f99, roughness: 1, flatShading: true });
    const well = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.75, 0.7, 12), wellMat); ring.position.y = 0.35; ring.castShadow = true; well.add(ring);
    const water = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.1, 12), new THREE.MeshStandardMaterial({ color: 0x2f6f9e, roughness: 0.3 })); water.position.y = 0.5; well.add(water);
    for (const sx of [-0.62, 0.62]) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.3, 0.1), new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 1 })); post.position.set(sx, 1.0, 0); post.castShadow = true; well.add(post); }
    const wroof = new THREE.Mesh(new THREE.ConeGeometry(1.0, 0.5, 4), new THREE.MeshStandardMaterial({ color: 0x7a3b2a, roughness: 1, flatShading: true })); wroof.position.y = 1.9; wroof.rotation.y = Math.PI / 4; wroof.castShadow = true; well.add(wroof);
    well.position.set(vx, world.heightAt(vx, vz), vz);
    scene.add(well);
    world.colliders.push({ x: vx, z: vz, r: 0.95 });

    // a campfire just off the plaza makes the village a rest-stop haven
    world.placeCampfire(vx + 3.2, vz + 3.2);

    buildVillagers(scene, vx, vz);                 // townsfolk milling about
    world.towns.push({ x: vx, z: vz, style: 'medieval' });   // the village is the medieval town (its own archers/gunners)
  }

  // =========================================================================
  //  THREE TOWN TYPES — medieval (the village), modern, and futuristic.
  //  Modern: concrete walls, two-storey houses, wall-mounted maxim guns, soldiers.
  //  Futuristic: glowing ENERGY walls that zap you if you touch them, maxim guns,
  //  robot soldiers, sleek houses. Defenders are spawned by enemies.js from
  //  world.towns[].gunSpots / .guardSpots.
  // =========================================================================
  world.towns = [];
  world.energyWalls = [];        // {x,z,r} hazard rings for the futuristic town
  world._energyHurt = 0;         // cooldown so the zap doesn't spam every frame

  function townSpot() {
    for (let t = 0; t < 90; t++) {
      const a = U.rand(0, 6.283), r = U.rand(C.WORLD_RADIUS * 0.32, C.WORLD_RADIUS * 0.58);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (world.heightAt(x, z) <= C.WATER_LEVEL + 0.9) continue;
      if (world.villagePos && U.dist2(x, z, world.villagePos.x, world.villagePos.z) < 240) continue;
      if (world.towns.some((tn) => U.dist2(x, z, tn.x, tn.z) < 300)) continue;
      return { x, z };
    }
    return { x: C.WORLD_RADIUS * 0.45, z: 0 };
  }
  // ring of circular colliders around a rectangular footprint (so solid buildings block you)
  function boxColliders(cx, cz, hw, hd, ry, r) {
    const cs = Math.cos(ry), sn = Math.sin(ry), pts = [], STEP = 0.7;
    const edge = (x0, z0, x1, z1) => { const len = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(len / STEP)); for (let i = 0; i <= n; i++) { const t = i / n, lx = x0 + (x1 - x0) * t, lz = z0 + (z1 - z0) * t; pts.push({ x: cx + lx * cs + lz * sn, z: cz - lx * sn + lz * cs, r }); } };
    edge(-hw, -hd, hw, -hd); edge(hw, -hd, hw, hd); edge(hw, hd, -hw, hd); edge(-hw, hd, -hw, -hd);
    for (const p of pts) world.colliders.push(p);
  }

  // wall-column colliders with the front (+Z) doorway left open, for enterable houses
  function houseWallCols(hw, hd, doorHalf) {
    const cols = [], STEP = 0.5;
    for (const sx of [-hw, hw]) for (let z = -hd; z <= hd + 0.001; z += STEP) cols.push({ x: sx, z });
    for (let x = -hw; x <= hw + 0.001; x += STEP) cols.push({ x, z: -hd });
    for (let x = -hw; x <= hw + 0.001; x += STEP) { if (Math.abs(x) < doorHalf + 0.15) continue; cols.push({ x, z: hd }); }
    return cols;
  }

  // --- Modern: an ENTERABLE two-storey concrete-&-glass house (walk in the front door) ---
  function makeModernHouse() {
    const g = new THREE.Group();
    const concrete = new THREE.MeshStandardMaterial({ color: U.chance(0.5) ? 0x9aa0a6 : 0x848a91, roughness: 0.95, flatShading: true, side: THREE.DoubleSide });
    const trim = new THREE.MeshStandardMaterial({ color: 0x565b63, roughness: 0.9, flatShading: true });
    const glass = new THREE.MeshStandardMaterial({ color: 0x8fbfe0, emissive: 0x22303f, emissiveIntensity: 0.6, roughness: 0.3, metalness: 0.2 });
    const Wd = U.rand(5.6, 6.8), Dp = U.rand(5.6, 6.8), H = 5.6, hw = Wd / 2, hd = Dp / 2, TH = 0.24, doorHalf = 1.05, DOOR_H = 2.3;
    const floor = new THREE.Mesh(new THREE.BoxGeometry(Wd, 0.12, Dp), new THREE.MeshStandardMaterial({ color: 0x6b6f76, roughness: 1 })); floor.position.y = 0.06; floor.receiveShadow = true; g.add(floor);
    const back = new THREE.Mesh(new THREE.BoxGeometry(Wd, H, TH), concrete); back.position.set(0, H / 2, -hd); back.castShadow = true; g.add(back);
    for (const sx of [-hw, hw]) { const w = new THREE.Mesh(new THREE.BoxGeometry(TH, H, Dp), concrete); w.position.set(sx, H / 2, 0); w.castShadow = true; g.add(w); }
    const flankW = hw - doorHalf;
    for (const sgn of [-1, 1]) { const fw = new THREE.Mesh(new THREE.BoxGeometry(flankW, H, TH), concrete); fw.position.set(sgn * (doorHalf + hw) / 2, H / 2, hd); fw.castShadow = true; g.add(fw); }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(doorHalf * 2, H - DOOR_H, TH), concrete); lintel.position.set(0, DOOR_H + (H - DOOR_H) / 2, hd); g.add(lintel);
    const band = new THREE.Mesh(new THREE.BoxGeometry(Wd + 0.12, 0.22, Dp + 0.12), trim); band.position.y = H * 0.52; g.add(band);   // storey divider (exterior 2-storey look)
    const roof = new THREE.Mesh(new THREE.BoxGeometry(Wd + 0.3, 0.34, Dp + 0.3), trim); roof.position.y = H + 0.17; roof.castShadow = true; g.add(roof);
    for (const sx of [-hw - 0.02, hw + 0.02]) { const win = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.9, Dp * 0.5), glass); win.position.set(sx, H * 0.76, 0); g.add(win); }
    const bwin = new THREE.Mesh(new THREE.BoxGeometry(Wd * 0.5, 0.9, 0.06), glass); bwin.position.set(0, H * 0.76, -hd - 0.02); g.add(bwin);
    const bed = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.4, 1.9), new THREE.MeshStandardMaterial({ color: 0x3a4a6a, roughness: 1 })); bed.position.set(-hw + 0.85, 0.28, -hd + 1.2); g.add(bed);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), new THREE.MeshStandardMaterial({ color: 0xfff0b0, emissive: 0xffcf6a, emissiveIntensity: 0.8 })); lamp.position.set(hw - 0.7, H - 0.6, 0); g.add(lamp);
    // nicer exterior — entrance canopy, ground-floor front windows, rooftop parapet + vent
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(doorHalf * 2 + 0.7, 0.14, 1.0), trim); canopy.position.set(0, DOOR_H + 0.15, hd + 0.5); canopy.castShadow = true; g.add(canopy);
    for (const sgn of [-1, 1]) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, DOOR_H, 0.1), trim); post.position.set(sgn * (doorHalf + 0.2), DOOR_H / 2, hd + 0.95); g.add(post); }
    for (const sgn of [-1, 1]) { const gw = new THREE.Mesh(new THREE.BoxGeometry(flankW * 0.7, 1.0, 0.05), glass); gw.position.set(sgn * (doorHalf + hw) / 2, 1.3, hd + 0.03); g.add(gw); }
    for (const seg of [[Wd + 0.3, 0.1, 0, -(hd + 0.1)], [Wd + 0.3, 0.1, 0, hd + 0.1], [0.1, Dp + 0.3, -(hw + 0.1), 0], [0.1, Dp + 0.3, hw + 0.1, 0]]) { const r = new THREE.Mesh(new THREE.BoxGeometry(seg[0], 0.42, seg[1]), trim); r.position.set(seg[2], H + 0.5, seg[3]); g.add(r); }
    const vent = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.5, 0.9), trim); vent.position.set(hw - 1.1, H + 0.55, -hd + 1.1); vent.castShadow = true; g.add(vent);
    g.userData = { Wd, Dp, wallCols: houseWallCols(hw, hd, doorHalf), wallR: 0.35 };
    W.util.solidify(g);
    return g;
  }

  // --- Futuristic: an ENTERABLE sleek glowing pod-house (walk in the front door) ---
  function makeFuturisticHouse() {
    const g = new THREE.Group();
    const shell = new THREE.MeshStandardMaterial({ color: 0xdfe6ee, roughness: 0.35, metalness: 0.5, flatShading: true, side: THREE.DoubleSide });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2a2f3a, roughness: 0.5, metalness: 0.6, flatShading: true });
    const neon = new THREE.MeshStandardMaterial({ color: 0x38f0ff, emissive: 0x22d6ee, emissiveIntensity: 1.3, roughness: 0.3 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x101828, emissive: 0x0a2436, emissiveIntensity: 0.6, roughness: 0.2, metalness: 0.4 });
    const Wd = U.rand(5.4, 6.4), Dp = U.rand(5.4, 6.4), H = 4.8, hw = Wd / 2, hd = Dp / 2, TH = 0.22, doorHalf = 1.0, DOOR_H = 2.2;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(hw * 1.16, hw * 1.24, 0.5, 8), dark); base.position.y = 0.25; base.castShadow = true; g.add(base);
    const floor = new THREE.Mesh(new THREE.BoxGeometry(Wd, 0.14, Dp), dark); floor.position.y = 0.5; floor.receiveShadow = true; g.add(floor);
    const yb = 0.5;   // interior floor sits on the base
    const back = new THREE.Mesh(new THREE.BoxGeometry(Wd, H, TH), shell); back.position.set(0, yb + H / 2, -hd); back.castShadow = true; g.add(back);
    for (const sx of [-hw, hw]) { const w = new THREE.Mesh(new THREE.BoxGeometry(TH, H, Dp), shell); w.position.set(sx, yb + H / 2, 0); w.castShadow = true; g.add(w); }
    const flankW = hw - doorHalf;
    for (const sgn of [-1, 1]) { const fw = new THREE.Mesh(new THREE.BoxGeometry(flankW, H, TH), shell); fw.position.set(sgn * (doorHalf + hw) / 2, yb + H / 2, hd); fw.castShadow = true; g.add(fw); }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(doorHalf * 2, H - DOOR_H, TH), shell); lintel.position.set(0, yb + DOOR_H + (H - DOOR_H) / 2, hd); g.add(lintel);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(hw * 0.92, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), shell); dome.position.y = yb + H; g.add(dome);
    for (const fy of [yb + 1.4, yb + H - 0.4]) { const strip = new THREE.Mesh(new THREE.BoxGeometry(Wd + 0.06, 0.12, Dp + 0.06), neon); strip.position.y = fy; g.add(strip); }   // glowing accent strips
    for (const sx of [-hw - 0.02, hw + 0.02]) { const win = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.6, Dp * 0.55), glass); win.position.set(sx, yb + 2.3, 0); g.add(win); }
    const bed = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.4, 1.9), new THREE.MeshStandardMaterial({ color: 0x1b2a3a, emissive: 0x0d2233, emissiveIntensity: 0.5, roughness: 0.6 })); bed.position.set(-hw + 0.85, yb + 0.28, -hd + 1.2); g.add(bed);
    const light = new THREE.PointLight(0x38f0ff, 0.7, 9); light.position.set(0, yb + 2.4, 0); g.add(light);
    // nicer exterior — glowing landing ring, antenna mast, angled solar panel, neon door frame
    const ring = new THREE.Mesh(new THREE.TorusGeometry(hw * 1.2, 0.08, 6, 24), neon); ring.rotation.x = Math.PI / 2; ring.position.y = 0.52; g.add(ring);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 1.6, 5), dark); mast.position.set(hw * 0.5, yb + H + hw * 0.6, 0); g.add(mast);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), neon); tip.position.set(hw * 0.5, yb + H + hw * 0.6 + 0.9, 0); g.add(tip);
    const panel = new THREE.Mesh(new THREE.BoxGeometry(Wd * 0.7, 0.08, Dp * 0.5), new THREE.MeshStandardMaterial({ color: 0x14324a, emissive: 0x0a2a44, emissiveIntensity: 0.5, roughness: 0.3, metalness: 0.5, flatShading: true })); panel.position.set(0, yb + H + 0.5, -hd * 0.4); panel.rotation.x = -0.5; g.add(panel);
    for (const sx of [-doorHalf, doorHalf]) { const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.08, DOOR_H, 0.1), neon); jamb.position.set(sx, yb + DOOR_H / 2, hd + 0.02); g.add(jamb); }
    g.userData = { Wd, Dp, wallCols: houseWallCols(hw, hd, doorHalf), wallR: 0.35 };
    W.util.solidify(g);
    return g;
  }

  // build a defensive wall ring; style 'concrete' = solid segments (colliders),
  // 'energy' = glowing panels that DON'T block but zap you (hazard points).
  const TOWN_WALL_H = 5.5;   // town perimeter walls — tall enough to really shut foes out
  function buildWallRing(scene, cx, cz, R, style, gateAngles) {
    const seg = 20, gate = gateAngles || [0, Math.PI];
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2;
      if (gate.some((ga) => Math.abs(((a0 - ga + Math.PI) % (Math.PI * 2)) - Math.PI) < 0.32)) continue;   // leave gateways open
      const a1 = ((i + 1) / seg) * Math.PI * 2, am = (a0 + a1) / 2;
      const x0 = cx + Math.cos(a0) * R, z0 = cz + Math.sin(a0) * R, x1 = cx + Math.cos(a1) * R, z1 = cz + Math.sin(a1) * R;
      const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, len = Math.hypot(x1 - x0, z1 - z0) + 0.4, ry = Math.atan2(x1 - x0, z1 - z0);
      const y = world.heightAt(mx, mz);
      if (style === 'concrete') {
        const steelMat = new THREE.MeshStandardMaterial({ color: 0x8a9099, roughness: 0.4, metalness: 0.75, flatShading: true });
        const wall = new THREE.Mesh(new THREE.BoxGeometry(0.6, TOWN_WALL_H, len), new THREE.MeshStandardMaterial({ color: 0x8b9199, roughness: 0.95, flatShading: true }));
        wall.position.set(mx, y + TOWN_WALL_H / 2, mz); wall.rotation.y = ry; wall.castShadow = true; wall.receiveShadow = true; scene.add(wall);
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.3, len), steelMat);   // riveted steel cap
        cap.position.set(mx, y + TOWN_WALL_H + 0.15, mz); cap.rotation.y = ry; scene.add(cap);
        const beam = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.35, len), steelMat); beam.position.set(mx, y + 0.4, mz); beam.rotation.y = ry; scene.add(beam);   // steel base beam
        const post0 = new THREE.Mesh(new THREE.BoxGeometry(0.5, TOWN_WALL_H + 0.7, 0.5), steelMat); post0.position.set(x0, world.heightAt(x0, z0) + (TOWN_WALL_H + 0.7) / 2, z0); post0.castShadow = true; scene.add(post0);   // steel pillar
        for (let t = 0; t <= 1; t += 0.25) { world.colliders.push({ x: x0 + (x1 - x0) * t, z: z0 + (z1 - z0) * t, r: 0.6 }); }
      } else {   // energy wall — glowing panel between two pylons; a hazard, not a collider
        const panelMat = new THREE.MeshBasicMaterial({ color: 0x39d6ff, transparent: true, opacity: 0.28, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
        const panel = new THREE.Mesh(new THREE.PlaneGeometry(len, TOWN_WALL_H), panelMat); panel.position.set(mx, y + TOWN_WALL_H / 2, mz); panel.rotation.y = ry + Math.PI / 2; scene.add(panel);
        const pyl = (x, z) => { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, TOWN_WALL_H + 0.4, 6), new THREE.MeshStandardMaterial({ color: 0x2a3340, metalness: 0.6, roughness: 0.4, flatShading: true })); p.position.set(x, world.heightAt(x, z) + (TOWN_WALL_H + 0.4) / 2, z); p.castShadow = true; scene.add(p); const cap = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 6), new THREE.MeshBasicMaterial({ color: 0x8ff6ff })); cap.position.set(x, world.heightAt(x, z) + TOWN_WALL_H + 0.4, z); scene.add(cap); };
        pyl(x0, z0); pyl(x1, z1);
        for (let t = 0; t <= 1; t += 0.2) { world.energyWalls.push({ x: x0 + (x1 - x0) * t, z: z0 + (z1 - z0) * t, r: 1.1 }); }
      }
    }
  }

  // place a maxim-gun emplacement ON TOP OF THE WALL (the gunner itself is spawned by enemies.js)
  function maximPlatform(scene, x, z, style) {
    const gy = world.heightAt(x, z);
    const topY = gy + TOWN_WALL_H + 0.3;   // just above the (taller) wall cap
    const mat = new THREE.MeshStandardMaterial({ color: style === 'energy' ? 0x3a4553 : 0x6a7079, roughness: 0.7, metalness: 0.45, flatShading: true });
    const pad = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.3, 2.0), mat); pad.position.set(x, topY, z); pad.castShadow = true; pad.receiveShadow = true; scene.add(pad);
    const rail = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.12, 6, 14), mat); rail.rotation.x = Math.PI / 2; rail.position.set(x, topY + 0.38, z); scene.add(rail);   // emplacement rail
    return { x, z, y: topY + 0.15 };   // the gun stands on the platform on top of the wall
  }

  function buildTownHouses(scene, cx, cz, style, n, innerR, outerR) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + U.rand(-0.05, 0.05);
      const rr = (i % 2 === 0) ? innerR : outerR;
      const hx = cx + Math.cos(a) * rr, hz = cz + Math.sin(a) * rr;
      const h = style === 'modern' ? makeModernHouse() : makeFuturisticHouse();
      const hy = world.heightAt(hx, hz); h.position.set(hx, hy, hz);
      const ry = Math.atan2(cx - hx, cz - hz); h.rotation.y = ry; scene.add(h);   // door (+Z) faces the plaza
      const cs = Math.cos(ry), sn = Math.sin(ry);
      for (const lp of h.userData.wallCols) { world.colliders.push({ x: hx + lp.x * cs + lp.z * sn, z: hz - lp.x * sn + lp.z * cs, r: h.userData.wallR, ref: h }); }   // walls block you; doorway left open
      world.bedZones = world.bedZones || []; world.bedZones.push({ x: hx, z: hz, r: Math.max(h.userData.Wd, h.userData.Dp) * 0.6 + 0.6 });
    }
  }

  function buildModernTown(scene) {
    const s = townSpot(); const cx = s.x, cz = s.z;
    buildTownHouses(scene, cx, cz, 'modern', U.randInt(12, 16), 15, 26);
    buildWallRing(scene, cx, cz, 34, 'concrete', [0, Math.PI]);
    const gunSpots = [];
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i / 4) * Math.PI * 2;
      const spot = maximPlatform(scene, cx + Math.cos(a) * 34, cz + Math.sin(a) * 34, 'concrete');   // ON the wall
      spot.facing = Math.atan2(Math.cos(a), Math.sin(a)); spot.arc = Math.PI / 4; spot.manned = true;   // a soldier mans it; 90° arc — can't shoot behind the wall
      gunSpots.push(spot);
    }
    const guardSpots = [];
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; guardSpots.push({ x: cx + Math.cos(a) * 12, z: cz + Math.sin(a) * 12 }); }
    world.placeCampfire(cx, cz);
    world.towns.push({ x: cx, z: cz, style: 'modern', gunSpots, guardSpots });
  }

  function buildFuturisticTown(scene) {
    const s = townSpot(); const cx = s.x, cz = s.z;
    buildTownHouses(scene, cx, cz, 'futuristic', U.randInt(12, 16), 15, 26);
    buildWallRing(scene, cx, cz, 34, 'energy', [0, Math.PI]);
    const gunSpots = [];
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i / 4) * Math.PI * 2;
      const spot = maximPlatform(scene, cx + Math.cos(a) * 34, cz + Math.sin(a) * 34, 'energy');   // ON the wall
      spot.facing = 0; spot.arc = Math.PI; spot.manned = false;   // UNMANNED auto-turret; 360° — turns any way, shoots behind too
      gunSpots.push(spot);
    }
    const guardSpots = [];
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; guardSpots.push({ x: cx + Math.cos(a) * 12, z: cz + Math.sin(a) * 12 }); }
    world.placeCampfire(cx, cz);
    world.towns.push({ x: cx, z: cz, style: 'futuristic', gunSpots, guardSpots });
  }

  // extra MEDIEVAL villages (beyond the main one) — cosy houses + a campfire + archer guards, no maxim guns
  function buildMedievalTown(scene) {
    const s = townSpot(); const cx = s.x, cz = s.z;
    const n = U.randInt(10, 14);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + U.rand(-0.05, 0.05);
      const rr = (i % 2 === 0) ? 14 : 24;
      const hx = cx + Math.cos(a) * rr, hz = cz + Math.sin(a) * rr;
      const h = makeHouse(); const hy = world.heightAt(hx, hz); h.position.set(hx, hy, hz);
      const ry = Math.atan2(cx - hx, cz - hz); h.rotation.y = ry; scene.add(h);
      const cs = Math.cos(ry), sn = Math.sin(ry);
      for (const lp of h.userData.wallCols) world.colliders.push({ x: hx + lp.x * cs + lp.z * sn, z: hz - lp.x * sn + lp.z * cs, r: h.userData.wallR, ref: h });
      world.bedZones = world.bedZones || []; world.bedZones.push({ x: hx, z: hz, r: Math.max(h.userData.Wd, h.userData.Dp) * 0.6 + 0.6 });
    }
    world.placeCampfire(cx, cz);
    const guardSpots = [];
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; guardSpots.push({ x: cx + Math.cos(a) * 10, z: cz + Math.sin(a) * 10 }); }
    world.towns.push({ x: cx, z: cz, style: 'medieval', gunSpots: [], guardSpots });
  }

  // energy-wall hazard: standing on/near a futuristic wall zaps you (call each frame)
  world.tickTownHazards = function (dt, playerPos) {
    if (!playerPos || !world.energyWalls.length) return;
    world._energyHurt -= dt;
    if (world._energyHurt > 0) return;
    for (const w of world.energyWalls) {
      if (U.dist2(playerPos.x, playerPos.z, w.x, w.z) < w.r) {
        world._energyHurt = 0.6;
        if (W.player && W.player.takeDamage) W.player.takeDamage(14);
        if (W.sfx && W.sfx.zap) W.sfx.zap();
        if (W.hud && W.hud.toast) W.hud.toast('⚡ ZAP! The energy wall burns — keep your distance!');
        break;
      }
    }
  };

  // A simple villager NPC (varied clothes/skin/hair) that wanders the plaza.
  const VILLAGER_TOPS = [0x8a4a4a, 0x4a6a8a, 0x5f8a4a, 0x8a7a4a, 0x7a5a8a, 0xb5853f, 0xb0b0b8, 0x9a5a8a];
  const SKINS = [0xe2b48c, 0xc9966a, 0x8a5a3a, 0xf0c9a0];
  const HAIRS = [0x2a1c10, 0x5a3a1a, 0x8a8a90, 0x3a2a16, 0xc0a050];
  function makeVillager() {
    const g = new THREE.Group();
    const top = new THREE.MeshStandardMaterial({ color: VILLAGER_TOPS[U.randInt(0, VILLAGER_TOPS.length - 1)], roughness: 1, flatShading: true });
    const pants = new THREE.MeshStandardMaterial({ color: U.chance(0.5) ? 0x3a3528 : 0x46362a, roughness: 1, flatShading: true });
    const skin = new THREE.MeshStandardMaterial({ color: SKINS[U.randInt(0, SKINS.length - 1)], roughness: 1 });
    const hair = new THREE.MeshStandardMaterial({ color: HAIRS[U.randInt(0, HAIRS.length - 1)], roughness: 1, flatShading: true });
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.66, 0.28), top); torso.position.y = 1.02; torso.castShadow = true; g.add(torso);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 0.32), skin); head.position.y = 1.55; head.castShadow = true; g.add(head);
    const hairM = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.16, 0.36), hair); hairM.position.y = 1.66; g.add(hairM);
    const legs = [];
    for (const sx of [-0.12, 0.12]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.66, 0.16), pants); leg.position.set(sx, 0.33, 0); leg.castShadow = true; g.add(leg); legs.push(leg); }
    for (const sx of [-0.3, 0.3]) { const arm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.56, 0.13), top); arm.position.set(sx, 1.02, 0); g.add(arm); legs.push(arm); }
    g.userData = { type: 'villager', legs };
    return g;
  }
  function buildVillagers(scene, vx, vz) {
    world.villagers = [];
    const n = U.randInt(18, 26);
    for (let i = 0; i < n; i++) {
      const a = U.rand(0, Math.PI * 2), r = U.rand(2, 26);
      const x = vx + Math.cos(a) * r, z = vz + Math.sin(a) * r;
      const v = makeVillager();
      v.position.set(x, world.heightAt(x, z), z); v.rotation.y = U.rand(0, 6.28);
      scene.add(v);
      world.villagers.push({ group: v, hx: vx, hz: vz, heading: U.rand(0, 6.28), t: U.rand(0, 6), next: 0, moving: U.chance(0.6), legs: v.userData.legs, hp: 30 });
    }
  }
  // Villagers are mortal — the player (or a stray shot) can hurt & kill them.
  world.villagerGroups = function () { return (world.villagers || []).map((v) => v.group); };
  world.damageVillager = function (g, dmg, fromPos) {
    if (!world.villagers) return false;
    const v = world.villagers.find((x) => x.group === g);
    if (!v || v.dead) return false;
    v.hp = (v.hp == null ? 30 : v.hp) - dmg;
    if (fromPos) { const dx = g.position.x - fromPos.x, dz = g.position.z - fromPos.z, d = Math.hypot(dx, dz) || 1; g.position.x += (dx / d) * 0.5; g.position.z += (dz / d) * 0.5; }   // knockback
    if (v.hp <= 0) {
      v.dead = true;
      if (g.parent) g.parent.remove(g);
      world.villagers = world.villagers.filter((x) => x !== v);
      return true;   // killed
    }
    return false;
  };

  // --- Bandit outposts: fortified camps, guarded by bandits -------------------

  function makeCrate() {
    const s = U.rand(0.5, 0.8);
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(s, s, s),
      new THREE.MeshStandardMaterial({ color: 0x8a6a3a, roughness: 1, flatShading: true }));
    body.position.y = s / 2; body.castShadow = true; g.add(body);
    const band = new THREE.Mesh(new THREE.BoxGeometry(s * 1.02, 0.07, s * 1.02),
      new THREE.MeshStandardMaterial({ color: 0x5a4426, roughness: 1 }));
    band.position.y = s / 2; g.add(band);
    g.userData = { s };
    return g;
  }

  function makeWatchtower() {
    const g = new THREE.Group();
    const wood = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x4a3220, roughness: 1, flatShading: true });
    const H = 4.2, half = 1.0;
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.13, H, 0.13), wood);
      post.position.set(sx * half, H / 2, sz * half); post.castShadow = true; g.add(post);
    }
    const plat = new THREE.Mesh(new THREE.BoxGeometry(half * 2 + 0.5, 0.16, half * 2 + 0.5), dark);
    plat.position.y = H; plat.castShadow = true; g.add(plat);
    for (const [sx, sz, rot] of [[0, -1, 0], [0, 1, 0], [-1, 0, Math.PI / 2], [1, 0, Math.PI / 2]]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(half * 2 + 0.5, 0.5, 0.08), wood);
      rail.position.set(sx * (half + 0.2), H + 0.35, sz * (half + 0.2)); rail.rotation.y = rot; g.add(rail);
    }
    const roof = new THREE.Mesh(new THREE.ConeGeometry(half * 1.8, 1.1, 4),
      new THREE.MeshStandardMaterial({ color: 0x5a3b2a, roughness: 1, flatShading: true }));
    roof.position.y = H + 1.15; roof.rotation.y = Math.PI / 4; roof.castShadow = true; g.add(roof);
    return g;
  }

  // A bandit's own campfire — flickers, but is NOT a player haven.
  function makeOutpostFire() {
    const g = new THREE.Group();
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x6a6c72, roughness: 1, flatShading: true });
    for (let i = 0; i < 7; i++) { const a = (i / 7) * Math.PI * 2; const s = new THREE.Mesh(new THREE.IcosahedronGeometry(U.rand(0.14, 0.22), 0), stoneMat); s.position.set(Math.cos(a) * 0.55, 0.06, Math.sin(a) * 0.55); g.add(s); }
    const logMat = new THREE.MeshStandardMaterial({ color: 0x3f2a18, roughness: 1, flatShading: true });
    for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2 + 0.4; const log = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.8, 6), logMat); log.position.set(Math.cos(a) * 0.18, 0.32, Math.sin(a) * 0.18); log.rotation.x = Math.sin(a) * 0.5; log.rotation.z = -Math.cos(a) * 0.5; g.add(log); }
    const flames = [];
    [0xff5a16, 0xffab3a, 0xffe07a].forEach((col, i) => { const f = new THREE.Mesh(new THREE.ConeGeometry(0.2 - i * 0.05, 0.6 - i * 0.12, 7), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.9, fog: false })); f.position.y = 0.28 + i * 0.04; g.add(f); flames.push(f); });
    const light = new THREE.PointLight(0xff7a33, 1.5, 16, 1.6); light.position.set(0, 0.7, 0); g.add(light);
    g.userData = { flames, light };
    return g;
  }

  function buildOutpost(scene, ox, oz) {
    const grp = new THREE.Group();
    const gy = world.heightAt(ox, oz);

    // spiked palisade ring with an entrance gap
    const R = 7.5, logH = 2.0;
    const palMat = new THREE.MeshStandardMaterial({ color: 0x5a3d22, roughness: 1, flatShading: true });
    const tipMat = new THREE.MeshStandardMaterial({ color: 0x4a3018, roughness: 1, flatShading: true });
    const N = 30;
    for (let i = 0; i < N; i++) {
      const t = i / N;
      if (t > 0.2 && t < 0.32) continue;          // leave an entrance gap
      const a = t * Math.PI * 2;
      const px = ox + Math.cos(a) * R, pz = oz + Math.sin(a) * R, py = world.heightAt(px, pz);
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, logH, 6), palMat);
      log.position.set(px, py + logH / 2, pz); log.castShadow = true; grp.add(log);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.35, 6), tipMat);
      tip.position.set(px, py + logH + 0.15, pz); grp.add(tip);
      world.colliders.push({ x: px, z: pz, r: 0.3 });
    }

    // watchtower toward the back
    const tower = makeWatchtower();
    const tx = ox + Math.cos(Math.PI) * 3.8, tz = oz + Math.sin(Math.PI) * 3.8;
    tower.position.set(tx, world.heightAt(tx, tz), tz); grp.add(tower);
    for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) world.colliders.push({ x: tx + lx, z: tz + lz, r: 0.25 });

    // a shack (reuse the village house model)
    const shack = makeHouse();
    const hx = ox + 3.0, hz = oz + 3.0;
    const sry = U.rand(0, 6.28);
    shack.position.set(hx, world.heightAt(hx, hz), hz); shack.rotation.y = sry; grp.add(shack);
    const scs = Math.cos(sry), ssn = Math.sin(sry);
    for (const lp of shack.userData.wallCols) {
      world.colliders.push({ x: hx + lp.x * scs + lp.z * ssn, z: hz - lp.x * ssn + lp.z * scs, r: shack.userData.wallR, ref: shack });
    }
    // a hidden loot stash in this bandit shack: 50 treeling coins, split into 5 pickups
    if (W.coins) { for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; W.coins.place(hx + Math.cos(a) * 0.9, hz + Math.sin(a) * 0.9, 10); } }

    // their campfire (decorative, flickers — not a haven)
    const fire = makeOutpostFire();
    fire.position.set(ox, gy, oz); grp.add(fire);
    world._extraFires.push({ flames: fire.userData.flames, light: fire.userData.light, t: U.rand(0, 5) });
    world.colliders.push({ x: ox, z: oz, r: 0.7 });

    // scattered loot crates
    for (let i = 0; i < 4; i++) {
      const c = makeCrate();
      const cx2 = ox + U.rand(-3.5, 3.5), cz2 = oz + U.rand(-3.5, 3.5);
      c.position.set(cx2, world.heightAt(cx2, cz2), cz2); c.rotation.y = U.rand(0, 6.28); grp.add(c);
      world.colliders.push({ x: cx2, z: cz2, r: c.userData.s * 0.6 });
    }

    scene.add(grp);
    world.outposts.push({ x: ox, z: oz });
  }

  function buildBanditOutposts(scene) {
    // The small village-side outposts are GONE. The scattered ones out in the wilds
    // are now full-blown BANDIT TOWNS (walled, garrisoned, no respawn) — bandittown.js
    // reads these sites and builds them. We only pick where they go here.
    world.banditTownSites = [];
    let tries = 0;
    while (world.banditTownSites.length < 2 && tries < 200) {     // a couple of towns, well spread out
      tries++;
      const a = U.rand(0, Math.PI * 2), r = U.rand(C.WORLD_RADIUS * 0.3, C.WORLD_RADIUS * 0.82);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (world.heightAt(x, z) <= C.WATER_LEVEL + 1.2) continue;
      if (world.villagePos && U.dist2(x, z, world.villagePos.x, world.villagePos.z) < 200) continue;   // not next to the village
      if (U.dist2(x, z, 0, 0) < 200) continue;                                                          // not on top of the home camp
      if (world.banditTownSites.some((o) => U.dist2(x, z, o.x, o.z) < 320)) continue;                   // keep towns far apart
      world.banditTownSites.push({ x, z });
    }
  }

  // The base haven: heal, infinite stamina, recover hunger/thirst near ANY campfire
  // (the spawn camp plus any campfire you craft to set up a base elsewhere).
  world.nearCamp = function (pos) {
    return world.campfires.some((c) => U.dist2(pos.x, pos.z, c.x, c.z) < 8);
  };

  // Nearest seat (chair) within range, so the player can sit on it.
  world.nearestSeat = function (pos, range) {
    let best = null, bd = range || 1.8;
    for (const s of world.seats) {
      const d = U.dist2(pos.x, pos.z, s.x, s.z);
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  };

  // --- Tents: zip up the entrance so nothing can get in -----------------------

  const _tv = new THREE.Vector3(), _tq = new THREE.Quaternion(), _ev = new THREE.Vector3(), _ep = new THREE.Vector3();

  // Which tent (if any) the player is standing inside.
  world.insideTent = function (pos) {
    for (const t of world.tents) {
      _tv.set(pos.x - t.x, 0, pos.z - t.z).applyQuaternion(_tq.copy(t.quat).invert());
      if (Math.abs(_tv.x) < t.Wd / 2 + 0.25 && Math.abs(_tv.z) < t.Dp / 2 + 0.25) return t;
    }
    return null;
  };

  // You can sleep in a bed: inside a tent, a lake hotel, or a village house.
  world.canSleep = function (pos) {
    if (world.insideTent(pos)) return true;
    for (const list of [world.hotelZones, world.bedZones]) {
      if (!list) continue;
      for (const z of list) {
        if (U.dist2(pos.x, pos.z, z.x, z.z) < z.r) return true;
      }
    }
    return false;
  };

  // Crafting is only allowed near a workbench, a village house, or a hotel.
  world.canCraftHere = function (pos) {
    if (world.nearCraftTable(pos, 3.6)) return true;
    for (const list of [world.hotelZones, world.bedZones]) {
      if (!list) continue;
      for (const z of list) {
        if (U.dist2(pos.x, pos.z, z.x, z.z) < z.r + 1.5) return true;
      }
    }
    return false;
  };

  // --- Stuffies: enemies that get inside a tent smash them ---------------------
  world.intactStuffies = function () { return world.stuffies.reduce((n, s) => n + (s.alive ? 1 : 0), 0); };

  // A hostile creature at `pos` wrecks one stuffie in the tent it's standing in.
  world.damageStuffieAt = function (pos) {
    const t = world.insideTent(pos);
    if (!t) return false;
    const idx = world.tents.indexOf(t);
    const s = world.stuffies.find((x) => x.alive && x.tentIdx === idx);
    if (!s) return false;
    s.alive = false; s.mesh.visible = false;
    if (W.hud) W.hud.toast('🧸💥 A beast wrecked a stuffie!');
    if (world.stuffies.length && world.stuffies.every((x) => !x.alive)) {
      world.stuffiesBroken = true; world._stuffieBreakDay = world._dayCount;
      if (W.hud) W.hud.banner('STUFFIES DESTROYED', 'No sleeping until they mend — 5 days', '#ff7b7b');
    }
    return true;
  };

  // Bring every stuffie back (after the 5-day mend).
  world.reviveStuffies = function () {
    for (const s of world.stuffies) { s.alive = true; s.mesh.visible = true; }
    world.stuffiesBroken = false; world._stuffieBreakDay = -1;
    if (W.hud) W.hud.banner('STUFFIES MENDED', 'Your plushies are back — you can sleep again 🧸', '#8fd36a');
  };

  // Nearest tent you can reach the zipper of — inside OR within ~1.4m outside.
  world.tentForZip = function (pos) {
    let best = null, bestD = 1e9;
    for (const t of world.tents) {
      _tv.set(pos.x - t.x, 0, pos.z - t.z).applyQuaternion(_tq.copy(t.quat).invert());
      const ox = Math.max(0, Math.abs(_tv.x) - t.Wd / 2);
      const oz = Math.max(0, Math.abs(_tv.z) - t.Dp / 2);
      const out = Math.hypot(ox, oz);             // 0 when inside the footprint
      if (out < 2.0 && out < bestD) { bestD = out; best = t; }   // reach the zipper from outside
    }
    return best;
  };

  // Seal (or re-open) a tent's open front. Synced across the network by index.
  world.applyTentZip = function (idx, zipped) {
    const t = world.tents[idx];
    if (!t || t.zipped === zipped) return;
    t.zipped = zipped;
    if (zipped) {
      t.flapHp = 100;                // fresh flap; beasts can claw it open
      const mat = new THREE.MeshStandardMaterial({ color: t.color, roughness: 1, flatShading: true, side: THREE.DoubleSide });
      const flap = new THREE.Mesh(new THREE.BoxGeometry(t.Wd, t.Hw, 0.1), mat);
      flap.position.set(0, t.Hw / 2, t.Dp / 2); flap.castShadow = true;
      const seam = new THREE.Mesh(new THREE.BoxGeometry(0.06, t.Hw, 0.12),
        new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.5, metalness: 0.3 }));
      seam.position.set(0, t.Hw / 2, t.Dp / 2 + 0.02);
      t.group.add(flap); t.group.add(seam); t.flap = flap; t.seam = seam;
      // collider beads across the entrance: stop movement, bites and line of sight
      for (let lx = -t.Wd / 2; lx <= t.Wd / 2 + 0.01; lx += 0.42) {
        const p = new THREE.Vector3(lx, 0, t.Dp / 2).applyQuaternion(t.quat).add(new THREE.Vector3(t.x, 0, t.z));
        const bead = { x: p.x, z: p.z, r: 0.3 };
        world.colliders.push(bead); world.tentWalls.push(bead); t.beads.push(bead);
      }
    } else {
      if (t.flap) { t.group.remove(t.flap); t.flap = null; }
      if (t.seam) { t.group.remove(t.seam); t.seam = null; }
      for (const b of t.beads) {
        let i = world.colliders.indexOf(b); if (i >= 0) world.colliders.splice(i, 1);
        i = world.tentWalls.indexOf(b); if (i >= 0) world.tentWalls.splice(i, 1);
      }
      t.beads = [];
    }
  };

  // Toggle the nearest reachable tent (works from outside too). Returns {idx, zipped} or null.
  world.toggleTentZip = function (pos) {
    const t = world.tentForZip(pos);
    if (!t) return null;
    const idx = world.tents.indexOf(t);
    world.applyTentZip(idx, !t.zipped);
    return { idx, zipped: t.zipped };
  };

  // --- Richer visuals --------------------------------------------------------

  function buildSkyDome(scene) {
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        top: { value: new THREE.Color('#2e6fb0') },
        bottom: { value: new THREE.Color('#bfe0ff') },
        exponent: { value: 0.7 },
      },
      vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 top; uniform vec3 bottom; uniform float exponent; varying vec3 vP; void main(){ float h = max(normalize(vP).y, 0.0); gl_FragColor = vec4(mix(bottom, top, pow(h, exponent)), 1.0); }',
    });
    world.skyDome = new THREE.Mesh(new THREE.SphereGeometry(700, 24, 16), mat);   // follows the player; small enough for a tight far plane
    world.skyDome.renderOrder = -1;
    scene.add(world.skyDome);
  }

  function buildMountains(scene) {
    const rock = new THREE.MeshStandardMaterial({ color: 0x8a8f99, roughness: 1, flatShading: true });
    const snow = new THREE.MeshStandardMaterial({ color: 0xeef3fb, roughness: 1, flatShading: true });
    const grp = new THREE.Group();
    const count = 20;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + U.rand(-0.12, 0.12);
      const r = U.rand(C.WORLD_RADIUS * 1.05, C.WORLD_RADIUS * 1.32);   // ring the world's edge
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const baseY = world.heightAt(x, z) - 5;
      const radius = U.rand(95, 180), height = U.rand(160, 320);  // bigger so they read from afar
      const m = new THREE.Mesh(new THREE.ConeGeometry(radius, height, 5, 1), rock);
      m.position.set(x, baseY + height / 2, z); m.rotation.y = U.rand(0, 6.28); grp.add(m);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(radius * 0.46, height * 0.42, 5, 1), snow);
      cap.position.set(x, baseY + height * 0.8, z); cap.rotation.y = m.rotation.y; grp.add(cap);
    }
    scene.add(grp);
    world.mountains = grp;
  }

  function buildGrass(scene) {
    const blade = new THREE.PlaneGeometry(0.04, 0.17, 1, 1);
    blade.translate(0, 0.085, 0);
    const base = new THREE.Color('#2c5520'), tip = new THREE.Color('#5fa03a'), cols = [];
    const pos = blade.attributes.position;
    for (let i = 0; i < pos.count; i++) { const t = U.clamp(pos.getY(i) / 0.17, 0, 1); const c = base.clone().lerp(tip, t); cols.push(c.r, c.g, c.b); }
    blade.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide });
    // gentle wind: sway the blade tips (scaled by local height) using a time uniform
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = { value: 0 };
      world._grassUniform = shader.uniforms.uTime;
      shader.vertexShader = 'uniform float uTime;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         float ph = instanceMatrix[3].x * 0.6 + instanceMatrix[3].z * 0.5;
         float h = position.y * 6.0;
         transformed.x += sin(uTime * 1.6 + ph) * 0.05 * h;
         transformed.z += cos(uTime * 1.2 + ph) * 0.04 * h;`,
      );
    };
    const N = 90000;                                 // small but very dense grass
    const inst = new THREE.InstancedMesh(blade, mat, N);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3(), col = new THREE.Color();
    let n = 0;
    for (let i = 0; i < N; i++) {
      const pt = U.pointInDisc(40);
      const h = world.heightAt(pt.x, pt.z);
      if (h <= C.WATER_LEVEL + 0.5) continue;
      e.set(U.rand(-0.08, 0.08), U.rand(0, Math.PI * 2), U.rand(-0.08, 0.08)); q.setFromEuler(e);
      const sc = U.rand(0.7, 1.2); s.set(sc, sc * U.rand(0.9, 1.4), sc); p.set(pt.x, h, pt.z);
      m.compose(p, q, s); inst.setMatrixAt(n, m);
      col.setHSL(0.28, 0.25, 0.82 + U.rand(-0.16, 0.12)); inst.setColorAt(n, col);
      n++;
    }
    inst.count = n; inst.instanceMatrix.needsUpdate = true; if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    scene.add(inst);
    world.grass = inst;
  }

  function buildFlowers(scene) {
    // tiny geometry merger (no BufferGeometryUtils dependency)
    const mergeParts = (parts) => {
      const pos = [], nrm = [];
      for (const part of parts) {
        const g = part.geo.index ? part.geo.toNonIndexed() : part.geo.clone();
        g.applyMatrix4(part.m);
        const pa = g.attributes.position.array, na = g.attributes.normal && g.attributes.normal.array;
        for (let i = 0; i < pa.length; i++) pos.push(pa[i]);
        if (na) for (let i = 0; i < na.length; i++) nrm.push(na[i]);
      }
      const out = new THREE.BufferGeometry();
      out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      if (nrm.length === pos.length) out.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
      else out.computeVertexNormals();
      return out;
    };

    const HEAD_Y = 0.22;
    // flower head: a ring of flattened petals (tinted per flower)
    const petal = new THREE.SphereGeometry(1, 6, 4);
    const petalParts = [], PET = 6;
    for (let k = 0; k < PET; k++) {
      const ang = (k / PET) * Math.PI * 2;
      const mm = new THREE.Matrix4()
        .makeTranslation(Math.cos(ang) * 0.06, HEAD_Y, Math.sin(ang) * 0.06)
        .multiply(new THREE.Matrix4().makeScale(0.05, 0.018, 0.05));
      petalParts.push({ geo: petal, m: mm });
    }
    const headGeo = mergeParts(petalParts);
    const headMat = new THREE.MeshStandardMaterial({ roughness: 0.7, flatShading: true });

    const stemGeo = new THREE.CylinderGeometry(0.008, 0.012, HEAD_Y, 5);
    stemGeo.translate(0, HEAD_Y / 2, 0);
    const stemMat = new THREE.MeshStandardMaterial({ color: 0x3f7a32, roughness: 1, flatShading: true });

    const coreGeo = new THREE.SphereGeometry(0.032, 6, 5);
    coreGeo.translate(0, HEAD_Y + 0.004, 0);
    const coreMat = new THREE.MeshStandardMaterial({ color: 0xf2d23a, roughness: 0.6, emissive: 0x33280a, emissiveIntensity: 0.25 });

    const palette = ['#e8702a', '#f2c33a', '#f25a7a', '#f6f1e7', '#c25ad8', '#6aa6ff', '#ff8fbf'];
    const N = 1000;
    const heads = new THREE.InstancedMesh(headGeo, headMat, N);
    const stems = new THREE.InstancedMesh(stemGeo, stemMat, N);
    const cores = new THREE.InstancedMesh(coreGeo, coreMat, N);
    const m = new THREE.Matrix4(), p = new THREE.Vector3(), s = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler(), col = new THREE.Color();
    let n = 0;
    for (let i = 0; i < N; i++) {
      const pt = U.pointInDisc(62);
      const h = world.heightAt(pt.x, pt.z);
      if (h <= C.WATER_LEVEL + 0.5) continue;
      const sc = U.rand(0.7, 1.4); s.set(sc, sc, sc); p.set(pt.x, h, pt.z);
      e.set(0, U.rand(0, Math.PI * 2), 0); q.setFromEuler(e);
      m.compose(p, q, s);
      heads.setMatrixAt(n, m); stems.setMatrixAt(n, m); cores.setMatrixAt(n, m);
      col.set(palette[U.randInt(0, palette.length - 1)]); heads.setColorAt(n, col);
      n++;
    }
    heads.count = stems.count = cores.count = n;
    heads.instanceMatrix.needsUpdate = stems.instanceMatrix.needsUpdate = cores.instanceMatrix.needsUpdate = true;
    if (heads.instanceColor) heads.instanceColor.needsUpdate = true;
    scene.add(stems); scene.add(heads); scene.add(cores);
    world.flowers = heads;
  }

  // Soft drifting clouds high overhead — they follow the player so the sky is
  // always full, and slowly drift on the wind.
  function buildClouds(scene) {
    const grp = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, transparent: true, opacity: 0.82, fog: false, flatShading: false });
    for (let i = 0; i < 16; i++) {
      const cloud = new THREE.Group();
      const puffs = U.randInt(5, 9);
      for (let j = 0; j < puffs; j++) {
        const r = U.rand(7, 14);
        const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), mat);   // perf: lighter cloud puffs
        puff.position.set(U.rand(-16, 16), U.rand(-2, 2), U.rand(-10, 10));
        puff.scale.y = 0.5;
        cloud.add(puff);
      }
      const a = U.rand(0, Math.PI * 2), rad = U.rand(40, 260);
      cloud.position.set(Math.cos(a) * rad, U.rand(120, 200), Math.sin(a) * rad);
      cloud.userData.drift = U.rand(0.4, 1.1);
      grp.add(cloud);
    }
    scene.add(grp);
    world.clouds = grp;
  }

  // Flocks of birds gliding & flapping overhead (follow the player → always alive).
  function buildBirds(scene) {
    const grp = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: 0x2a2a2e, roughness: 1, flatShading: true, side: THREE.DoubleSide });
    for (let i = 0; i < 26; i++) {
      const bird = new THREE.Group();
      const lw = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.8, 3), mat); lw.rotation.z = Math.PI / 2; lw.position.x = -0.4; bird.add(lw);
      const rw = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.8, 3), mat); rw.rotation.z = -Math.PI / 2; rw.position.x = 0.4; bird.add(rw);
      bird.userData = { wings: [lw, rw], r: U.rand(20, 90), h: U.rand(28, 60), a: U.rand(0, Math.PI * 2), sp: U.rand(0.1, 0.25), flap: U.rand(6, 10), ph: U.rand(0, 6) };
      grp.add(bird);
    }
    scene.add(grp);
    world.birds = grp;
  }

  // Butterflies fluttering around the meadow near camp.
  function buildButterflies(scene) {
    const grp = new THREE.Group();
    const cols = [0xf2c33a, 0xf25a7a, 0xe8702a, 0xa56be0, 0xf6f1e7];
    for (let i = 0; i < 40; i++) {
      const b = new THREE.Group();
      const mat = new THREE.MeshStandardMaterial({ color: cols[U.randInt(0, cols.length - 1)], roughness: 0.7, flatShading: true, side: THREE.DoubleSide });
      const lw = new THREE.Mesh(new THREE.CircleGeometry(0.07, 6), mat); lw.position.x = -0.05; b.add(lw);
      const rw = new THREE.Mesh(new THREE.CircleGeometry(0.07, 6), mat); rw.position.x = 0.05; b.add(rw);
      const a = U.rand(0, Math.PI * 2), rad = U.rand(4, 34);
      b.userData = { wings: [lw, rw], bx: Math.cos(a) * rad, bz: Math.sin(a) * rad, ph: U.rand(0, 6), sp: U.rand(0.4, 1.0) };
      grp.add(b);
    }
    scene.add(grp);
    world.butterflies = grp;
  }

  // A glowing gold "★ HOTEL ★" sign (always-bright sprite).
  function makeHotelSign() {
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 96;
    const ctx = cv.getContext('2d');
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(40,28,0,0.85)';
    ctx.font = "bold 30px 'Trebuchet MS', sans-serif";
    ctx.strokeText('★★★★★', 128, 26); ctx.fillStyle = '#ffd76a'; ctx.fillText('★★★★★', 128, 26);
    ctx.font = "bold 36px 'Trebuchet MS', sans-serif";
    ctx.strokeText('HOTEL', 128, 66); ctx.fillStyle = '#fff6d8'; ctx.fillText('HOTEL', 128, 66);
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), depthTest: true, transparent: true }));
    spr.scale.set(3.4, 1.28, 1);
    return spr;
  }
  // A small "★★★★★" plaque for the facade.
  function makeStarPlaque() {
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64;
    const ctx = cv.getContext('2d'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = "bold 40px 'Trebuchet MS', sans-serif";
    ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(40,28,0,0.85)'; ctx.strokeText('★★★★★', 128, 34);
    ctx.fillStyle = '#ffd76a'; ctx.fillText('★★★★★', 128, 34);
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), depthTest: true, transparent: true }));
    spr.scale.set(2.6, 0.65, 1); return spr;
  }

  // A tiny luxury resort hotel (cream walls, gold trim, glass, entrance canopy,
  // infinity pool + sun loungers facing the lake).
  function makeLuxuryHotel() {
    const g = new THREE.Group();
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xf4ece0, roughness: 0.6 });
    const marble = new THREE.MeshStandardMaterial({ color: 0xece3d2, roughness: 0.3, metalness: 0.1 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1, flatShading: true });
    const gold = new THREE.MeshStandardMaterial({ color: 0xd4af37, roughness: 0.32, metalness: 0.75 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x244a66, roughness: 0.08, metalness: 0.35, emissive: 0x0c2236, emissiveIntensity: 0.45 });
    const waterM = new THREE.MeshStandardMaterial({ color: 0x36bcd8, roughness: 0.12, metalness: 0.2, emissive: 0x0a3a4a, emissiveIntensity: 0.35 });
    const carpetMat = new THREE.MeshStandardMaterial({ color: 0x9a1f2a, roughness: 0.95 });
    const W = 22, D = 15, FLOOR = 3.2, H = FLOOR * 2, TH = 0.2, ENT = 1.7;
    const hw = W / 2, hd = D / 2;
    const SX0 = -hw, SX1 = -hw + 4, SZ0 = -hd, SZ1 = -0.5;   // staircase footprint (back-left)
    const STP = 0.62;
    const wcols = [], plats = [];

    const spans = (a, b, gaps) => {
      let segs = [[a, b]];
      for (const [g0, g1] of (gaps || [])) {
        const out = [];
        for (const [s, e] of segs) { if (g1 <= s || g0 >= e) { out.push([s, e]); continue; } if (g0 > s) out.push([s, g0]); if (g1 < e) out.push([g1, e]); }
        segs = out;
      }
      return segs;
    };
    const visX = (z, x1, x2, gaps, yb, h) => { for (const [s, e] of spans(x1, x2, gaps)) { if (e - s < 0.02) continue; const m = new THREE.Mesh(new THREE.BoxGeometry(e - s, h, TH), wallMat); m.position.set((s + e) / 2, yb + h / 2, z); m.castShadow = true; m.receiveShadow = true; g.add(m); } };
    const visZ = (x, z1, z2, gaps, yb, h) => { for (const [s, e] of spans(z1, z2, gaps)) { if (e - s < 0.02) continue; const m = new THREE.Mesh(new THREE.BoxGeometry(TH, h, e - s), wallMat); m.position.set(x, yb + h / 2, (s + e) / 2); m.castShadow = true; m.receiveShadow = true; g.add(m); } };
    const colX = (z, x1, x2, gaps, minY) => { for (const [s, e] of spans(x1, x2, gaps)) for (let x = s; x <= e + 0.001; x += STP) { const o = { x, z }; if (minY !== undefined) o.minY = minY; wcols.push(o); } };
    const colZ = (x, z1, z2, gaps, minY) => { for (const [s, e] of spans(z1, z2, gaps)) for (let z = s; z <= e + 0.001; z += STP) { const o = { x, z }; if (minY !== undefined) o.minY = minY; wcols.push(o); } };
    const slab = (x0, x1, z0, z1, y) => { const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 0.16, z1 - z0), marble); m.position.set((x0 + x1) / 2, y, (z0 + z1) / 2); m.receiveShadow = true; g.add(m); };

    // marble floors: ground, the two second-floor slabs (around the stairwell), and the roof
    slab(-hw, hw, -hd, hd, 0.06);
    slab(SX1, hw, -hd, hd, FLOOR);
    slab(-hw, SX1, SZ1, hd, FLOOR);
    slab(-hw, hw, -hd, hd, H);

    // outer shell — full height, with the ground-floor grand entrance
    visX(-hd, -hw, hw, [], 0, H);
    visZ(-hw, -hd, hd, [], 0, H); visZ(hw, -hd, hd, [], 0, H);
    visX(hd, -hw, hw, [[-ENT, ENT]], 0, FLOOR);
    visX(hd, -hw, hw, [], FLOOR, H - FLOOR);
    colX(-hd, -hw, hw, []);
    colZ(-hw, -hd, hd, []); colZ(hw, -hd, hd, []);
    colX(hd, -hw, -ENT, []); colX(hd, ENT, hw, []);
    colX(hd, -ENT, ENT, [], FLOOR - 0.4);

    // second-floor guest rooms: a 2x2 grid (these walls only block upstairs)
    const M2 = FLOOR - 0.4;
    const z0gaps = [[-1.6, 1.6], [SX0 - 0.1, SX1 + 0.5]];   // central doorway + an opening above the staircase landing
    visZ(0, -hd, hd, [[-1.6, 1.6]], FLOOR, FLOOR);
    visX(0, -hw, hw, z0gaps, FLOOR, FLOOR);
    colZ(0, -hd, hd, [[-1.6, 1.6]], M2);
    colX(0, -hw, hw, z0gaps, M2);

    // staircase (visible steps; walking uses the smooth ramp platform)
    const STEPS = 9, sdepth = (SZ1 - SZ0) / STEPS;
    for (let i = 0; i < STEPS; i++) {
      const sh = (i + 1) / STEPS * FLOOR;
      const st = new THREE.Mesh(new THREE.BoxGeometry(SX1 - SX0 - 0.2, sh, sdepth + 0.02), wood);
      st.position.set((SX0 + SX1) / 2, sh / 2, SZ0 + (i + 0.5) * sdepth); st.castShadow = true; g.add(st);
    }
    for (let i = 0; i <= STEPS; i += 2) { const ry = i / STEPS * FLOOR; const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.95, 6), gold); post.position.set(SX1 - 0.1, ry + 0.47, SZ0 + i * (SZ1 - SZ0) / STEPS); g.add(post); }

    // platforms (local; world base added when the hotel is placed)
    plats.push({ x0: -hw, x1: hw, z0: -hd, z1: hd, y: 0 });
    plats.push({ x0: SX0, x1: SX1, z0: SZ0, z1: SZ1, yLow: 0, yHigh: FLOOR, ramp: true });
    plats.push({ x0: SX1, x1: hw, z0: -hd, z1: hd, y: FLOOR });
    plats.push({ x0: -hw, x1: SX1, z0: SZ1, z1: hd, y: FLOOR });

    // a furnished bed in each upstairs room
    const blankets = [0x9a1f2a, 0x2f5aa0, 0x2f7a3a, 0x8a3fae];
    const addBed = (cx, cz, y0, col) => {
      const fr = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.4, 2.5), wood); fr.position.set(cx, y0 + 0.2, cz); g.add(fr);
      const mt = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.26, 2.5), new THREE.MeshStandardMaterial({ color: 0xf4f1e8, roughness: 1 })); mt.position.set(cx, y0 + 0.5, cz); g.add(mt);
      const bl = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.14, 1.5), new THREE.MeshStandardMaterial({ color: col, roughness: 1 })); bl.position.set(cx, y0 + 0.6, cz + 0.45); g.add(bl);
      const pw = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.2, 0.55), new THREE.MeshStandardMaterial({ color: 0xfbf7ee, roughness: 1 })); pw.position.set(cx, y0 + 0.64, cz - 0.95); g.add(pw);
      const hb = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.1, 0.16), gold); hb.position.set(cx, y0 + 0.75, cz - 1.22); g.add(hb);
      const ns = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.55, 0.55), wood); ns.position.set(cx + 1.25, y0 + 0.27, cz - 0.95); g.add(ns);
      const lp = new THREE.Mesh(new THREE.SphereGeometry(0.17, 8, 6), new THREE.MeshStandardMaterial({ color: 0xfff0b0, emissive: 0xffd76a, emissiveIntensity: 0.85 })); lp.position.set(cx + 1.25, y0 + 0.66, cz - 0.95); g.add(lp);
    };
    addBed(-4.0, -4.6, FLOOR, blankets[0]);
    addBed(5.5, -4.6, FLOOR, blankets[1]);
    addBed(-5.5, 4.6, FLOOR, blankets[2]);
    addBed(5.5, 4.6, FLOOR, blankets[3]);
    const runner = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.04, 3.0), carpetMat); runner.position.set(0, FLOOR + 0.1, 0); g.add(runner);
    const ch2 = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8), new THREE.MeshStandardMaterial({ color: 0xfff0b0, emissive: 0xffd76a, emissiveIntensity: 0.9 })); ch2.position.set(0, H - 0.5, 0); g.add(ch2);

    // ground-floor lobby
    const desk = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.0, 0.8), gold); desk.position.set(hw - 2.6, 0.55, hd - 1.4); g.add(desk);
    const deskTop = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.12, 0.95), marble); deskTop.position.set(hw - 2.6, 1.08, hd - 1.4); g.add(deskTop);
    const rug = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.04, 4.2), carpetMat); rug.position.set(2, 0.14, 2); g.add(rug);
    const chand = new THREE.Mesh(new THREE.SphereGeometry(0.42, 10, 8), new THREE.MeshStandardMaterial({ color: 0xfff0b0, emissive: 0xffd76a, emissiveIntensity: 0.9 })); chand.position.set(2, FLOOR - 0.5, 2); g.add(chand);
    for (const sx of [-hw + 1.2, hw - 1.2]) { const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.3, 0.5, 8), gold); pot.position.set(sx, 0.25, hd - 1.0); g.add(pot); const palm = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1.3, 6), new THREE.MeshStandardMaterial({ color: 0x2f7a3a, roughness: 1, flatShading: true })); palm.position.set(sx, 1.15, hd - 1.0); g.add(palm); }

    // gold bands + cornice + ribbon windows (both floors)
    const band = new THREE.Mesh(new THREE.BoxGeometry(W + 0.14, 0.14, D + 0.14), gold); band.position.y = FLOOR; g.add(band);
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(W + 0.4, 0.3, D + 0.4), gold); cornice.position.y = H; g.add(cornice);
    for (const f of [0, 1]) {
      const y = f * FLOOR + FLOOR * 0.55;
      for (const zf of [hd + 0.04, -hd - 0.04]) { const s = new THREE.Mesh(new THREE.BoxGeometry(W * 0.82, 1.4, 0.06), glass); s.position.set(0, y, zf); g.add(s); }
      for (const xf of [hw + 0.04, -hw - 0.04]) { const s = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.4, D * 0.82), glass); s.position.set(xf, y, 0); g.add(s); }
    }

    // grand entrance: canopy, columns, carpet, star plaque
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.18, 2.0), gold); canopy.position.set(0, FLOOR + 0.1, hd + 1.1); g.add(canopy);
    for (const sx of [-1.9, 1.9]) { const col = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, FLOOR, 10), gold); col.position.set(sx, FLOOR / 2, hd + 1.9); g.add(col); }
    const carpet = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.04, 3.4), carpetMat); carpet.position.set(0, 0.14, hd + 2.0); g.add(carpet);
    const plaque = makeStarPlaque(); plaque.scale.multiplyScalar(1.5); plaque.position.set(0, H - 0.4, hd + 0.06); g.add(plaque);

    // infinity pool + loungers
    const rim = new THREE.Mesh(new THREE.BoxGeometry(6.0, 0.2, 3.4), wallMat); rim.position.set(0, 0.1, hd + 5.4); g.add(rim);
    const pool = new THREE.Mesh(new THREE.BoxGeometry(5.4, 0.28, 2.8), waterM); pool.position.set(0, 0.2, hd + 5.4); g.add(pool);
    for (const sx of [-4.0, 4.0]) { const seat = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.1, 1.3), wallMat); seat.position.set(sx, 0.24, hd + 5.0); g.add(seat); }

    // rooftop dome, spire, finials, balcony, fountain, lamp posts, glowing sign
    const dome = new THREE.Mesh(new THREE.SphereGeometry(2.4, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2), gold); dome.position.y = H + 0.3; g.add(dome);
    const spire = new THREE.Mesh(new THREE.ConeGeometry(0.26, 2.4, 8), gold); spire.position.y = H + 3.0; g.add(spire);
    const spireBall = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), new THREE.MeshStandardMaterial({ color: 0xfff0b0, emissive: 0xffd76a, emissiveIntensity: 0.9 })); spireBall.position.y = H + 4.3; g.add(spireBall);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const fin = new THREE.Mesh(new THREE.ConeGeometry(0.32, 1.3, 6), gold); fin.position.set(sx * (hw - 0.6), H + 0.95, sz * (hd - 0.6)); g.add(fin); }
    const balSlab = new THREE.Mesh(new THREE.BoxGeometry(W * 0.5, 0.14, 1.1), marble); balSlab.position.set(0, FLOOR + 0.1, hd + 0.55); g.add(balSlab);
    const balRail = new THREE.Mesh(new THREE.BoxGeometry(W * 0.5, 0.5, 0.08), gold); balRail.position.set(0, FLOOR + 0.4, hd + 1.05); g.add(balRail);
    const fz = hd + 3.6;
    const basin = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 2.0, 0.5, 16), marble); basin.position.set(0, 0.25, fz); g.add(basin);
    const fw1 = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 0.12, 16), waterM); fw1.position.set(0, 0.47, fz); g.add(fw1);
    const fspout = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.1, 0.9, 8), gold); fspout.position.set(0, 1.1, fz); g.add(fspout);
    for (const sx of [-2.9, 2.9]) { const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 2.6, 8), gold); post.position.set(sx, 1.3, hd + 0.7); g.add(post); const glob = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), new THREE.MeshStandardMaterial({ color: 0xfff3c0, emissive: 0xffe08a, emissiveIntensity: 0.95 })); glob.position.set(sx, 2.7, hd + 0.7); g.add(glob); }
    const sign = makeHotelSign(); sign.scale.multiplyScalar(1.9); sign.position.set(0, H + 2.0, 0); g.add(sign);

    g.userData = { type: 'hotel', R: Math.max(W, D) * 0.6 + 0.3, halfW: hw, halfD: hd, wallCols: wcols, wallR: 0.55, platforms: plats };
    return g;
  }

  // Drop a few tiny luxury hotels on lake shores, facing the water.
  function buildLakeHotels(scene) {
    const HD = 7.5, MIN_SP = 50;                                  // hotel half-depth + min spacing
    world.hotelZones = [];                                        // areas where you can sleep in a hotel bed
    const spots = [];
    let placed = 0, tries = 0;
    while (placed < 24 && tries++ < 14000) {
      const p = U.pointInDisc(C.WORLD_RADIUS * 0.92);
      if (U.dist2(p.x, p.z, 0, 0) < 90) continue;                 // not on top of camp
      const h = world.heightAt(p.x, p.z);
      if (h <= C.WATER_LEVEL + 0.4 || h > C.WATER_LEVEL + 2.6) continue;  // low shore land only
      // find the nearest water and its direction
      let wx = 0, wz = 0, found = false, near = 1e9;
      for (let a = 0; a < 16; a++) {
        const ang = (a / 16) * Math.PI * 2, cx = Math.cos(ang), cz = Math.sin(ang);
        for (let d = 3; d <= 16; d += 2.5) {
          if (world.heightAt(p.x + cx * d, p.z + cz * d) <= C.WATER_LEVEL + 0.1) {
            if (d < near) { near = d; wx = cx; wz = cz; found = true; }
            break;
          }
        }
      }
      if (!found) continue;
      const back = HD + 1 - near;                                 // push so the pool/entrance sits at the shore
      const hx = p.x - wx * back, hz = p.z - wz * back;
      // footprint must be on land (centre + back wall)
      if (world.heightAt(hx, hz) <= C.WATER_LEVEL + 0.4) continue;
      if (world.heightAt(hx - wx * HD, hz - wz * HD) <= C.WATER_LEVEL + 0.4) continue;
      let clash = false; for (const s of spots) { if (U.dist2(hx, hz, s.x, s.z) < MIN_SP) { clash = true; break; } }
      if (clash) continue;                                         // keep them spread out
      spots.push({ x: hx, z: hz });
      world.hotelZones.push({ x: hx, z: hz, r: HD });            // sleep here in a hotel bed
      const hotel = makeLuxuryHotel();
      hotel.position.set(hx, world.heightAt(hx, hz) - 0.05, hz);
      const ry = Math.atan2(wx, wz);                              // front (+Z) faces the lake
      hotel.rotation.y = ry;
      scene.add(hotel);
      const base = hotel.position.y;
      const cs = Math.cos(ry), sn = Math.sin(ry);
      // wall colliders (per-floor via minY) — leave the doorways open so you can walk in
      for (const lp of hotel.userData.wallCols) {
        const o = { x: hx + lp.x * cs + lp.z * sn, z: hz - lp.x * sn + lp.z * cs, r: hotel.userData.wallR, ref: hotel };
        if (lp.minY !== undefined) o.minY = base + lp.minY;
        world.colliders.push(o);
      }
      // walkable floor/stair platforms (ground floor, staircase ramp, second floor)
      for (const pf of hotel.userData.platforms) {
        const plat = { cx: hx, cz: hz, cos: cs, sin: sn, x0: pf.x0, x1: pf.x1, z0: pf.z0, z1: pf.z1 };
        if (pf.ramp) { plat.ramp = true; plat.yLow = base + pf.yLow; plat.yHigh = base + pf.yHigh; }
        else plat.y = base + pf.y;
        world.platforms.push(plat);
      }
      placed++;
    }
    world._hotelCount = placed;
  }

  // A climbable tree house: a cabin on a deck up a big tree, reached by a ramp.
  // Returns local wall colliders (minY = only solid once you're up on the deck) +
  // walkable platforms (deck + ramp), placed/rotated like the hotels.
  function makeTreehouse() {
    const g = new THREE.Group();
    const bark = new THREE.MeshStandardMaterial({ color: 0x5a3d22, roughness: 1, flatShading: true });
    const plank = new THREE.MeshStandardMaterial({ color: 0x8a5a2e, roughness: 1, flatShading: true });
    const wallM = new THREE.MeshStandardMaterial({ color: 0x9a6a3a, roughness: 1, flatShading: true });
    const roofM = new THREE.MeshStandardMaterial({ color: 0x6a3b2a, roughness: 1, flatShading: true });
    const leaf = new THREE.MeshStandardMaterial({ color: 0x2f7a34, roughness: 1, flatShading: true });
    const H = 4.5, DW = 5, DD = 5, TH = 0.16;
    const M2 = H - 0.4;                                    // colliders active only up on the deck
    const wcols = [], plats = [];

    // trunk + roots + canopy
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 1.1, H + 6, 8), bark);
    trunk.position.y = (H + 6) / 2; trunk.castShadow = true; g.add(trunk);
    for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; const rt = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.3, 1.3, 6), bark); rt.position.set(Math.cos(a) * 0.85, 0.2, Math.sin(a) * 0.85); rt.rotation.set(-Math.sin(a) * 0.5, 0, Math.cos(a) * 0.5); g.add(rt); }
    for (let i = 0; i < 4; i++) { const c = new THREE.Mesh(new THREE.ConeGeometry(4.4 - i * 0.75, 2.6, 8), leaf); c.position.y = H + 5.4 + i * 1.4; c.castShadow = true; g.add(c); }

    // deck slab + corner support posts
    const deck = new THREE.Mesh(new THREE.BoxGeometry(DW, 0.3, DD), plank); deck.position.y = H - 0.15; deck.castShadow = true; deck.receiveShadow = true; g.add(deck);
    for (const sx of [-DW / 2 + 0.4, DW / 2 - 0.4]) for (const sz of [-DD / 2 + 0.4, DD / 2 - 0.4]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, H, 6), plank); p.position.set(sx, H / 2, sz); g.add(p); }

    // cabin on the back half of the deck (walls with a doorway on the +Z front + roof)
    const cw = 3.6, cd = 3.0, ch = 2.4, czc = -0.7, hw = cw / 2, hd = cd / 2, doorHalf = 0.7;
    const wmesh = (sx, sz, w, d) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, ch, d), wallM); m.position.set(sx, H + ch / 2, sz); m.castShadow = true; g.add(m); };
    wmesh(0, czc - hd, cw, TH);
    wmesh(-hw, czc, TH, cd); wmesh(hw, czc, TH, cd);
    const seg = hw - doorHalf;
    wmesh(-(doorHalf + hw) / 2, czc + hd, seg, TH); wmesh((doorHalf + hw) / 2, czc + hd, seg, TH);
    const above = new THREE.Mesh(new THREE.BoxGeometry(doorHalf * 2, ch - 2.0, TH), wallM); above.position.set(0, H + 2.0 + (ch - 2.0) / 2, czc + hd); g.add(above);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.hypot(cw, cd) / 2 * 1.06, 1.5, 4), roofM); roof.position.set(0, H + ch + 0.75, czc); roof.rotation.y = Math.PI / 4; roof.castShadow = true; g.add(roof);

    // ramp up to the deck front-right (visual board) + climbable ramp platform
    const RUN = 6.5, rx0 = 0.8, rx1 = 2.4, zTop = DD / 2, zBot = DD / 2 + RUN;
    const rampLen = Math.hypot(RUN, H);
    const ramp = new THREE.Mesh(new THREE.BoxGeometry(rx1 - rx0, 0.14, rampLen), plank);
    ramp.position.set((rx0 + rx1) / 2, H / 2, (zTop + zBot) / 2); ramp.rotation.x = Math.atan2(H, RUN); ramp.castShadow = true; g.add(ramp);
    for (let k = 1; k < 9; k++) { const rz = zBot - (RUN * k / 9), ry2 = H * k / 9; const rung = new THREE.Mesh(new THREE.BoxGeometry(rx1 - rx0 + 0.1, 0.06, 0.14), plank); rung.position.set((rx0 + rx1) / 2, ry2 + 0.06, rz); g.add(rung); }

    // railings around the deck (visual rail + collider beads), gap on +Z for the ramp
    const railMat = plank;
    const railSeg = (x1, y1, z1, x2, y2, z2) => { const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz); const m = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, len), railMat); m.position.set((x1 + x2) / 2, y1, (z1 + z2) / 2); m.rotation.y = Math.atan2(dx, dz); g.add(m); };
    const e = DW / 2;
    railSeg(-e, H + 0.9, -e, e, H + 0.9, -e); railSeg(-e, H + 0.9, e, -0.6, H + 0.9, e); railSeg(2.6, H + 0.9, e, e, H + 0.9, e);
    railSeg(-e, H + 0.9, -e, -e, H + 0.9, e); railSeg(e, H + 0.9, -e, e, H + 0.9, e);
    for (const [x, z] of [[-e, 0], [e, 0], [0, -e], [-e, -e], [e, -e], [-e, e], [e, e]]) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.9, 0.08), railMat); post.position.set(x, H + 0.45, z); g.add(post); }

    // --- colliders (local) ---
    wcols.push({ x: 0, z: 0, r: 1.0 });                           // solid trunk (all heights)
    const bead = (x, z) => wcols.push({ x, z, minY: M2 });
    for (let x = -e; x <= e + 0.001; x += 0.55) { if (x > 0.5 && x < 2.7) continue; bead(x, e); }   // front railing (ramp gap)
    for (let x = -e; x <= e + 0.001; x += 0.55) bead(x, -e);                                        // back railing
    for (let z = -e; z <= e + 0.001; z += 0.55) { bead(-e, z); bead(e, z); }                        // side railings
    for (let x = -hw; x <= hw + 0.001; x += 0.5) bead(x, czc - hd);                                 // cabin back
    for (let z = czc - hd; z <= czc + hd + 0.001; z += 0.5) { bead(-hw, z); bead(hw, z); }          // cabin sides
    for (let x = -hw; x <= hw + 0.001; x += 0.5) { if (Math.abs(x) < doorHalf + 0.1) continue; bead(x, czc + hd); }   // cabin front (door open)

    // --- platforms (local) ---
    plats.push({ x0: -DW / 2, x1: DW / 2, z0: -DD / 2, z1: DD / 2, y: H });                         // deck
    plats.push({ x0: rx0, x1: rx1, z0: zTop, z1: zBot, yLow: H, yHigh: 0, ramp: true });            // ramp: z=zTop→H, z=zBot→0

    g.userData = { type: 'treehouse', wallCols: wcols, wallR: 0.42, platforms: plats };
    return g;
  }

  function buildTreehouses(scene) {
    // a little grove of 4 tree houses on grassland, away from camp/water/desert/snow
    let cx = 0, cz = 0, guard = 0, ok = false;
    do {
      const p = U.pointInDisc(C.WORLD_RADIUS * 0.5);
      cx = p.x; cz = p.z;
      ok = U.dist2(cx, cz, 0, 0) > 90 && world.heightAt(cx, cz) > C.WATER_LEVEL + 1 &&
           world.desertAt(cx, cz) < 0.3 && world.snowAt(cx, cz) < 0.3;
    } while (!ok && guard++ < 80);
    world.treehouseGrove = { x: cx, z: cz };
    let placed = 0;
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      const tx = cx + Math.cos(a) * 17, tz = cz + Math.sin(a) * 17;
      if (world.heightAt(tx, tz) <= C.WATER_LEVEL + 0.5) continue;
      const th = makeTreehouse();
      const base = world.heightAt(tx, tz);
      th.position.set(tx, base, tz);
      const ry = Math.atan2(cx - tx, cz - tz);                   // ramp/front faces the grove centre
      th.rotation.y = ry;
      scene.add(th);
      const cs = Math.cos(ry), sn = Math.sin(ry);
      for (const lp of th.userData.wallCols) {
        const o = { x: tx + lp.x * cs + lp.z * sn, z: tz - lp.x * sn + lp.z * cs, r: lp.r !== undefined ? lp.r : th.userData.wallR, ref: th };
        if (lp.minY !== undefined) o.minY = base + lp.minY;
        world.colliders.push(o);
      }
      for (const pf of th.userData.platforms) {
        const plat = { cx: tx, cz: tz, cos: cs, sin: sn, x0: pf.x0, x1: pf.x1, z0: pf.z0, z1: pf.z1 };
        if (pf.ramp) { plat.ramp = true; plat.yLow = base + pf.yLow; plat.yHigh = base + pf.yHigh; }
        else plat.y = base + pf.y;
        world.platforms.push(plat);
      }
      placed++;
    }
    world._treehouseCount = placed;
  }

  // --- Public API ------------------------------------------------------------

  // --- Lootable chests --------------------------------------------------------
  world.chests = []; world._chestAnim = [];
  world.placeChest = function (x, z, yaw) {
    const g = new THREE.Group();
    const wood = new THREE.MeshStandardMaterial({ color: 0x7a5025, roughness: 1, flatShading: true });
    const iron = new THREE.MeshStandardMaterial({ color: 0x6a6f78, roughness: 0.5, metalness: 0.45 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.5, 0.55), wood); body.position.y = 0.25; body.castShadow = true; g.add(body);
    for (const by of [0.12, 0.38]) { const band = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.05, 0.57), iron); band.position.y = by; g.add(band); }
    const lid = new THREE.Group();
    const lidMesh = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.22, 0.59), wood); lidMesh.position.y = 0.11; lidMesh.castShadow = true; lid.add(lidMesh);
    lid.position.set(0, 0.5, -0.275); g.add(lid);          // hinge at the back
    const lock = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.14, 0.06), iron); lock.position.set(0, 0.46, 0.29); g.add(lock);
    g.position.set(x, world.heightAt(x, z), z); g.rotation.y = yaw || 0;
    world.scene.add(g);
    const chest = { x, z, group: g, lid, opened: false };
    world.chests.push(chest);
    world.colliders.push({ x, z, r: 0.5, ref: g });
    return chest;
  };
  // Open the nearest unopened chest and return its loot (or null).
  world.openChestNear = function (pos, range) {
    let best = null, bd = range || 2.6;
    for (const c of world.chests) {
      if (c.opened) continue;
      const d = U.dist2(pos.x, pos.z, c.x, c.z);
      if (d < bd) { bd = d; best = c; }
    }
    if (!best) return null;
    best.opened = true; world._chestAnim.push(best);
    const loot = { wood: U.randInt(8, 22) };
    if (U.chance(0.55)) loot.berries = U.randInt(1, 3);
    if (U.chance(0.4)) loot.bandaids = U.randInt(1, 2);
    if (U.chance(0.4)) loot.shells = U.randInt(2, 5);
    if (U.chance(0.45)) loot.food = U.randInt(15, 30);
    if (U.chance(0.05)) { loot.rifle = true; loot.rounds = 120; }   // rare 5% — a rifle + 120 rounds
    return loot;
  };
  function buildChests(scene) {
    // drop a cluster of chests on solid ground around a centre
    const cluster = (cx, cz, r0, r1, count, minGap) => {
      for (let i = 0; i < count; i++) {
        for (let t = 0; t < 24; t++) {
          const a = U.rand(0, 6.28), r = U.rand(r0, r1);
          const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
          if (world.heightAt(x, z) <= C.WATER_LEVEL + 0.6) continue;
          if (world.chests.some((c) => U.dist2(x, z, c.x, c.z) < (minGap || 8))) continue;
          world.placeChest(x, z, U.rand(0, 6.28)); break;
        }
      }
    };
    cluster(0, 0, 14, 40, 5, 8);                                   // easy finds near the home camp (grab the bow early)
    if (world.villagePos) cluster(world.villagePos.x, world.villagePos.z, 8, 42, 5, 8);   // more around the village
    // and a denser scattering across the rest of the map
    let n = 0, tries = 0;
    while (n < 60 && tries < 2500) {
      tries++;
      const p = U.pointInDisc(C.WORLD_RADIUS * 0.95);
      if (world.heightAt(p.x, p.z) <= C.WATER_LEVEL + 0.6) continue;
      if (U.dist2(p.x, p.z, 0, 0) < 44) continue;
      if (world.chests.some((c) => U.dist2(p.x, p.z, c.x, c.z) < 30)) continue;
      world.placeChest(p.x, p.z, U.rand(0, 6.28)); n++;
    }
  }

  // --- Fish swimming in the lakes (ambient) -----------------------------------
  world.fish = [];
  function buildFish(scene) {
    const cols = [0x6a8fd8, 0xd88a4a, 0x9aa0ac, 0xe0c050, 0xc85a5a];
    for (const lk of world._lakes) {
      if (lk.r < 22) continue;                              // only the bigger lakes hold fish
      const count = U.randInt(4, 9);
      for (let i = 0; i < count; i++) {
        const f = new THREE.Group();
        const mat = new THREE.MeshStandardMaterial({ color: cols[U.randInt(0, cols.length - 1)], roughness: 0.5, flatShading: true });
        const body = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.5, 5), mat); body.rotation.z = -Math.PI / 2; f.add(body);
        const tail = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.18, 4), mat); tail.rotation.z = Math.PI / 2; tail.position.x = -0.32; f.add(tail);
        f.userData = { lk, a: U.rand(0, Math.PI * 2), rad: U.rand(0.25, 0.75) * lk.r / lk.aspect, sp: U.rand(0.25, 0.6), ph: U.rand(0, 6) };
        scene.add(f); world.fish.push(f);
      }
    }
  }

  // --- Rideable horses --------------------------------------------------------
  world.horses = [];
  const HORSE_COATS = [0x7a5230, 0x4a3526, 0x9a9aa0, 0x2a2420, 0xcaa46a];
  function makeHorse() {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: HORSE_COATS[U.randInt(0, HORSE_COATS.length - 1)], roughness: 1, flatShading: true });
    const mane = new THREE.MeshStandardMaterial({ color: 0x2a2018, roughness: 1, flatShading: true });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.9, 1.7), mat); body.position.y = 1.25; body.castShadow = true; g.add(body);
    const neck = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.8, 0.5), mat); neck.position.set(0, 1.75, 0.85); neck.rotation.x = -0.5; neck.castShadow = true; g.add(neck);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.5, 0.8), mat); head.position.set(0, 2.1, 1.2); head.rotation.x = 0.3; head.castShadow = true; g.add(head);
    const mh = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.72, 0.55), mane); mh.position.set(0, 1.95, 0.72); mh.rotation.x = -0.5; g.add(mh);
    const legs = [];
    for (const [lx, lz] of [[-0.26, 0.6], [0.26, 0.6], [-0.26, -0.6], [0.26, -0.6]]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.0, 0.18), mat); leg.position.set(lx, 0.5, lz); leg.castShadow = true; g.add(leg); legs.push(leg);
    }
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.7, 0.12), mane); tail.position.set(0, 1.2, -0.95); tail.rotation.x = 0.5; g.add(tail);
    const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.18, 0.7), new THREE.MeshStandardMaterial({ color: 0x4a2f1a, roughness: 1 })); saddle.position.set(0, 1.74, 0.1); g.add(saddle);
    g.userData = { type: 'horse', legs };
    if (W.util.solidify) W.util.solidify(g);   // never look hollow
    return g;
  }
  function buildHorses(scene) {
    let n = 0, tries = 0;
    while (n < 12 && tries < 500) {
      tries++;
      const p = U.pointInDisc(C.WORLD_RADIUS * 0.85);
      if (world.heightAt(p.x, p.z) <= C.WATER_LEVEL + 0.6) continue;
      if (U.dist2(p.x, p.z, 0, 0) < 22) continue;
      if (world.desertAt(p.x, p.z) > 0.5 || world.snowAt(p.x, p.z) > 0.5) continue;
      const h = makeHorse();
      h.position.set(p.x, world.heightAt(p.x, p.z), p.z); h.rotation.y = U.rand(0, 6.28);
      scene.add(h);
      world.horses.push({ group: h, ridden: false, t: U.rand(0, 6) });
      n++;
    }
  }
  // spawn a fresh horse at (x,z) and return its record (used by royals for their starting steed)
  world.spawnHorseAt = function (x, z, scene) {
    scene = scene || (W.player && W.player.scene);
    const h = makeHorse();
    h.position.set(x, world.heightAt(x, z), z); h.rotation.y = U.rand(0, 6.28);
    if (scene) scene.add(h);
    const rec = { group: h, ridden: false, t: U.rand(0, 6) };
    world.horses.push(rec);
    return rec;
  };
  world.nearestHorse = function (pos, range) {
    let best = null, bd = range || 3.4;
    for (const h of world.horses) {
      if (h.ridden) continue;
      const d = U.dist2(pos.x, pos.z, h.group.position.x, h.group.position.z);
      if (d < bd) { bd = d; best = h; }
    }
    return best;
  };

  // Make structures read as solid, not see-through: double-side every building material
  // so walls never vanish or look hollow. Skips terrain, trees & instanced foliage (perf),
  // and sky domes (which are intentionally back-faced).
  function solidify(scene) {
    scene.traverse((o) => {
      if (!o.isMesh || o.isInstancedMesh || o.name === 'terrain') return;
      for (let p = o; p; p = p.parent) { if (p.userData && p.userData.type === 'tree') return; }
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) { if (m && m.isMeshStandardMaterial && m.side !== THREE.BackSide) m.side = THREE.DoubleSide; }
    });
  }

  // A ring of breakable sandbags around the camp. Low enough to JUMP over (top ~1.15,
  // and jump apex ~1.55m), but solid on the ground — so bandits pile up and smash through it.
  function buildSandbagWall(scene) {
    const R = 13, SEG = 60;                    // ring radius, number of sandbag piles
    const bagCols = [0xbfa86a, 0xac9459, 0xccb87c, 0xb59b60];
    const bagMats = bagCols.map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 1, flatShading: true }));
    for (let i = 0; i < SEG; i++) {
      const a = (i / SEG) * Math.PI * 2;
      const x = Math.cos(a) * R, z = Math.sin(a) * R;
      const g = new THREE.Group();
      // a little pyramid of sandbags: 3 on the bottom, 2 mid, 1 top
      const rows = [[-0.5, 0, 0.5], [-0.25, 0.25], [0]];
      for (let row = 0; row < rows.length; row++) {
        const y = 0.19 + row * 0.36;
        for (const bx of rows[row]) {
          const bag = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.32, 0.72), bagMats[(row + (bx > 0 ? 1 : 0) + i) % bagMats.length]);
          bag.position.set(bx, y, (U.rand(-1, 1)) * 0.05);
          bag.rotation.set(U.rand(-0.05, 0.05), U.rand(-0.12, 0.12), U.rand(-0.05, 0.05));
          bag.castShadow = true; bag.receiveShadow = true;
          g.add(bag);
        }
      }
      const baseY = world.heightAt(x, z);
      g.position.set(x, baseY, z);
      g.rotation.y = Math.atan2(-Math.cos(a), -Math.sin(a));   // run along the ring (tangent)
      scene.add(g);
      const col = { x, z, r: 0.7, top: 1.15, ref: g };         // top: hop over it
      world.colliders.push(col);
      world.sandbags.push({ x, z, group: g, hp: 40, maxHp: 40, col, baseY });
    }
  }

  // A bandit chews the sandbag pile down; when it's gone the collider + mesh are removed,
  // opening a breach in the wall. Called from enemies.update for each attacking bandit.
  world.damageSandbag = function (sb, dmg) {
    if (!sb || sb.hp <= 0) return;
    sb.hp -= dmg;
    const frac = Math.max(0, sb.hp / sb.maxHp);
    sb.group.scale.y = 0.15 + 0.85 * frac;                     // pile sinks/flattens as it's torn apart
    sb.group.position.y = sb.baseY - (1 - (0.15 + 0.85 * frac)) * 0.15;
    if (sb.hp <= 0) {
      if (sb.group.parent) sb.group.parent.remove(sb.group);
      const ci = world.colliders.indexOf(sb.col); if (ci >= 0) world.colliders.splice(ci, 1);
      const si = world.sandbags.indexOf(sb); if (si >= 0) world.sandbags.splice(si, 1);
    }
  };

  world.init = function (scene) {
    genLakes();                        // carve lakes before the terrain reads heights
    buildTerrain(scene);
    buildSky(scene);
    buildSkyDome(scene);
    buildMountains(scene);
    buildWater(scene);
    buildClouds(scene);
    scatter(scene);
    // v0.0 legacy mode: a bare forest — no camp, village, outposts, hotels, chests or horses
    if (!W.LEGACY) {
      buildCamp(scene);
      buildSandbagWall(scene);         // breakable sandbag ring — jump over it, bandits smash through
      buildVillage(scene);             // the main medieval village (archers, villagePos)
      buildMedievalTown(scene); buildMedievalTown(scene);   // more medieval villages
      buildModernTown(scene); buildModernTown(scene);       // concrete+steel walls, 2-storey houses, wall maxim guns, soldiers
      buildFuturisticTown(scene); buildFuturisticTown(scene);   // energy walls (zap!), auto-turrets, robot soldiers
      buildBanditOutposts(scene);
      buildLakeHotels(scene);          // tiny luxury hotels on the lake shores
      buildChests(scene);              // lootable chests scattered around
      buildHorses(scene);              // rideable horses out in the grass
    }
    buildFish(scene);                  // fish swimming in the lakes
    // buildGrass(scene);              // tall grass removed (user request)
    buildFlowers(scene);
    buildBirds(scene);                 // ambient life: birds overhead + butterflies
    buildButterflies(scene);
    solidify(scene);                   // no hollow / see-through walls
  };

  // dayT in [0,1): 0 = dawn, 0.25 = noon, 0.5 = dusk, 0.75 = midnight
  world.update = function (dt, dayT, playerPos) {
    if (world.tickTownHazards) world.tickTownHazards(dt, playerPos);   // futuristic energy walls zap the player
    const ang = dayT * Math.PI * 2;            // sun travels a full circle
    const sunDir = new THREE.Vector3(Math.cos(ang) * 0.5, Math.sin(ang), Math.cos(ang) * 0.85).normalize();
    const elev = sunDir.y;                      // -1..1
    // Night is the bottom slice of the cycle: with a 420s cycle this gives ~2 min
    // of night and ~5 min of day, with dusk/dawn at the boundary.
    const NIGHT = -0.63;
    const day = U.clamp((elev - NIGHT) / 0.45, 0, 1);
    world.daylight = day;
    const wasNight = world._isNight;
    world._isNight = elev < NIGHT;

    // --- stuffies: count days, let enemies smash them, mend after 5 days ---
    if (wasNight && !world._isNight) world._dayCount += 1;        // a new dawn
    if (world.stuffiesBroken && world._dayCount - world._stuffieBreakDay >= 5) world.reviveStuffies();
    // hostile creatures claw at a zipped tent's flap until it tears open
    if (W.enemies && W.enemies.list) {
      for (let ti = 0; ti < world.tents.length; ti++) {
        const t = world.tents[ti];
        if (!t.zipped) continue;
        _ev.set(0, 0, t.Dp / 2).applyQuaternion(t.quat).add(_ep.set(t.x, 0, t.z));   // entrance in world space
        let clawing = false;
        for (const e of W.enemies.list) {
          if (!e.alive) continue;
          if (Math.hypot(e.group.position.x - _ev.x, e.group.position.z - _ev.z) < 2.4) { clawing = true; break; }
        }
        if (clawing) {
          const before = t.flapHp != null ? t.flapHp : 100;
          t.flapHp = before - dt * 6;                  // ~17s to tear open with one attacker
          if (before > 40 && t.flapHp <= 40 && W.hud) W.hud.toast('🪓 Something is tearing at your tent!');
          if (t.flapHp <= 0) {
            world.applyTentZip(ti, false);
            if (W.hud) W.hud.banner('TENT BREACHED', 'The beasts tore your tent open! 🐺', '#ff7b7b');
          }
        }
      }
    }
    if (W.enemies && W.enemies.list && world.intactStuffies() > 0) {
      world._stuffieT = (world._stuffieT || 0) - dt;
      if (world._stuffieT <= 0) {
        for (const e of W.enemies.list) {
          if (!e.alive) continue;
          if (world.damageStuffieAt(e.group.position)) { world._stuffieT = 1.4; break; }
        }
      }
    }

    // --- landmark discovery: reveal on the minimap once you (or a teammate) get close ---
    const finders = [playerPos];
    if (W.net && W.net.remote) { for (const id in W.net.remote) { const r = W.net.remote[id]; if (r && r.pose) finders.push(r.pose); } }
    const nearAny = (x, z, rng) => finders.some((f) => Math.hypot(f.x - x, f.z - z) < rng);
    if (world.villagePos && !world.discovered.village && nearAny(world.villagePos.x, world.villagePos.z, 50)) {
      world.discovered.village = true; if (W.hud) W.hud.toast('🏘️ Discovered a village');
    }
    if (world.banditCampPos && !world.discovered.bandit && nearAny(world.banditCampPos.x, world.banditCampPos.z, 55)) {
      world.discovered.bandit = true; if (W.hud) W.hud.toast('🏴‍☠️ Found the bandit hideout');
    }
    for (const o of world.outposts) {
      if (!o.found && nearAny(o.x, o.z, 50)) { o.found = true; if (W.hud) W.hud.toast('🏚️ Discovered a bandit outpost'); }
    }

    const dusk = U.clamp(1 - Math.abs(elev - NIGHT) / 0.3, 0, 1);
    const sky = U.mixColor(SKY_NIGHT, SKY_DAY, U.smooth(day)).lerp(new THREE.Color(SKY_DUSK), dusk * 0.55);

    if (world.scene) world.scene.background = sky;
    if (world.scene.fog) {
      world.scene.fog.color.copy(sky);
      world.scene.fog.density = U.lerp(0.012, 0.0075, day); // perf: shorter view distance (thicker haze hides the tree-cull edge); nightmare-dark at night
    }
    // perf: only render trees near the player — distant ones are lost in the fog anyway.
    // (2900 trees; drawing only the ~few hundred within range is a big frame-time win.)
    // Re-cull ~7x/sec instead of every frame, and compare squared distance (no sqrt).
    world._cullAcc = (world._cullAcc || 0) + dt;
    if (world.trees && playerPos && world._cullAcc >= 0.14) {
      world._cullAcc = 0;
      const R2 = 240 * 240, px = playerPos.x, pz = playerPos.z, trees = world.trees;
      for (let i = 0; i < trees.length; i++) {
        const t = trees[i], ddx = px - t.position.x, ddz = pz - t.position.z;
        t.visible = ddx * ddx + ddz * ddz < R2;
      }
    }
    // gradient sky dome: horizon = sky colour, zenith = a deeper blue
    if (world.skyDome) {
      world.skyDome.position.copy(playerPos);
      const u = world.skyDome.material.uniforms;
      u.bottom.value.copy(sky);
      u.top.value.copy(sky).lerp(new THREE.Color('#1c4f8c'), 0.6 * day);
    }

    world.hemi.intensity = U.lerp(0.1, 0.55, day);   // nightmare: nights are near-pitch black
    world.hemi.color.copy(U.mixColor('#24406a', '#cfe6ff', day));
    world.hemi.groundColor.copy(U.mixColor(GROUND_NIGHT, GROUND_DAY, day));

    world.sun.intensity = U.lerp(0.07, 1.28, day);   // nightmare: only the faintest moonlight; bright, crisp midday
    world.sun.color.copy(U.mixColor('#8ea2d8', '#fff0cf', day)); // moonlight -> warm sunlight
    world.sun.position.copy(playerPos).addScaledVector(sunDir, 90);
    world.sun.target.position.copy(playerPos);
    world.sun.target.updateMatrixWorld();

    world.sunDisc.position.copy(playerPos).addScaledVector(sunDir, 380);
    world.sunDisc.visible = elev > -0.05;

    // Sun scatter-glow: sits on the sun, blooms warmest low on the horizon (dawn/dusk).
    if (world.sunGlow) {
      world.sunGlow.position.copy(playerPos).addScaledVector(sunDir, 370);
      const low = U.clamp(1 - Math.abs(elev) / 0.5, 0, 1);            // strongest near the horizon
      world.sunGlow.material.opacity = U.clamp(day, 0, 1) * (0.5 + 0.5 * low);
      const sc = 150 + 150 * low;                                     // fatter halo at sunrise/sunset
      world.sunGlow.scale.set(sc, sc, 1);
      world.sunGlow.material.color.copy(U.mixColor('#ff9a4a', '#fff2c0', U.clamp(elev * 2.5, 0, 1)));
      world.sunGlow.visible = elev > -0.08;
    }

    // Moon: opposite the sun, so it rises as the sun sets.
    const moonDir = sunDir.clone().multiplyScalar(-1);
    world.moon.position.copy(playerPos).addScaledVector(moonDir, 360);
    world.moon.lookAt(playerPos);
    world.moon.visible = moonDir.y > -0.08;

    world.stars.position.copy(playerPos);
    world.stars.material.opacity = U.clamp(1 - day * 1.6, 0, 1);

    // flicker the campfire
    if (world.campfire) {
      const cf = world.campfire;
      cf.t += dt;
      const fl = 1 + Math.sin(cf.t * 12) * 0.12 + Math.sin(cf.t * 7.3) * 0.08;
      cf.light.intensity = cf.base * fl * (world._isNight ? 1.4 : 0.7);
      cf.flames.forEach((f, i) => {
        f.scale.y = fl + Math.sin(cf.t * (9 + i * 3)) * 0.18;
        f.scale.x = 1 + Math.sin(cf.t * (8 + i * 2)) * 0.1;
        f.rotation.y = cf.t * 2;
      });
    }

    // grow farm-plot crops (full + ripe after ~60s)
    for (const p of world.plots) {
      if (!p.ripe) {
        p.t += dt;
        p.crop.scale.setScalar(0.05 + Math.min(p.t / 60, 1) * 0.95);
        if (p.t >= 60) p.ripe = true;
      }
    }

    // animate the water shader (waves + sun glint + sky reflection)
    if (world._waterMat) {
      world._time += dt;
      const u = world._waterMat.uniforms;
      u.uTime.value = world._time;
      u.uSky.value.copy(sky);
      u.uSun.value.copy(sunDir);
    }

    // sway the grass on the wind
    if (world._grassUniform) world._grassUniform.value = world._time;

    // drift the clouds and keep them centred over the player; tint them with the sky
    if (world.clouds) {
      world.clouds.position.x = playerPos.x;
      world.clouds.position.z = playerPos.z;
      for (const c of world.clouds.children) {
        c.position.x += c.userData.drift * dt;
        if (c.position.x > 280) c.position.x = -280;
      }
      const cloudCol = U.mixColor('#3a4660', '#ffffff', world.daylight);
      world.clouds.children.forEach((c) => c.children.forEach((p) => p.material.color.copy(cloudCol)));
    }

    // birds circle overhead and flap (kept near the player so the sky is alive)
    if (world.birds) {
      const tt = world._time;
      for (const b of world.birds.children) {
        const u = b.userData;
        u.a += u.sp * dt;
        b.position.set(playerPos.x + Math.cos(u.a) * u.r, u.h + Math.sin(u.a * 1.7) * 3, playerPos.z + Math.sin(u.a) * u.r);
        b.rotation.y = -u.a + Math.PI / 2;
        const flap = Math.sin(tt * u.flap + u.ph) * 0.6;
        u.wings[0].rotation.x = flap; u.wings[1].rotation.x = flap;
      }
    }
    // butterflies flutter around the meadow near camp
    if (world.butterflies) {
      const tt = world._time;
      for (const b of world.butterflies.children) {
        const u = b.userData;
        const x = u.bx + Math.sin(tt * u.sp + u.ph) * 2.2;
        const z = u.bz + Math.cos(tt * u.sp * 0.8 + u.ph) * 2.2;
        b.position.set(x, world.heightAt(x, z) + 0.7 + Math.sin(tt * 2 + u.ph) * 0.3, z);
        b.rotation.y = tt * u.sp + u.ph;
        const flap = Math.sin(tt * 14 + u.ph) * 1.1;
        u.wings[0].rotation.y = flap; u.wings[1].rotation.y = -flap;
      }
    }

    // village lampposts glow as night falls
    if (world._villageLamps) {
      const glow = 0.25 + (1 - world.daylight) * 1.9;
      for (const m of world._villageLamps) m.emissiveIntensity = glow;
    }
    // villagers stroll around the plaza
    if (world.villagers) {
      for (const vv of world.villagers) {
        vv.t += dt;
        const g = vv.group;
        if (vv.t > vv.next) { vv.next = vv.t + U.rand(2, 5); vv.heading = U.rand(0, Math.PI * 2); vv.moving = U.chance(0.7); }
        if (vv.moving) {
          const nx = g.position.x + Math.sin(vv.heading) * 1.15 * dt;
          const nz = g.position.z + Math.cos(vv.heading) * 1.15 * dt;
          if (U.dist2(nx, nz, vv.hx, vv.hz) > 14) vv.heading += Math.PI;   // turn back toward the plaza
          else { g.position.x = nx; g.position.z = nz; g.rotation.y = vv.heading; }
          const sw = Math.sin(vv.t * 8) * 0.5;
          vv.legs[0].rotation.x = sw; vv.legs[3].rotation.x = sw;
          vv.legs[1].rotation.x = -sw; vv.legs[2].rotation.x = -sw;
        } else {
          for (const l of vv.legs) l.rotation.x *= 0.85;
        }
        g.position.y = world.heightAt(g.position.x, g.position.z);
      }
    }

    // opened chests swing their lids up
    for (let i = world._chestAnim.length - 1; i >= 0; i--) {
      const c = world._chestAnim[i];
      c.lid.rotation.x = Math.max(c.lid.rotation.x - dt * 6, -1.45);
      if (c.lid.rotation.x <= -1.45) world._chestAnim.splice(i, 1);
    }
    // fish swim slow loops near the surface of their lake
    if (world.fish.length) {
      const tt = world._time;
      for (const f of world.fish) {
        const u = f.userData;
        u.a += u.sp * dt;
        const x = u.lk.x + Math.cos(u.a) * u.rad * u.lk.aspect, z = u.lk.z + Math.sin(u.a) * u.rad;
        f.position.set(x, C.WATER_LEVEL - 0.1 + Math.sin(tt * 1.6 + u.ph) * 0.07, z);
        f.rotation.y = -u.a;
      }
    }

    // advance tree-fall animations
    for (let i = world._falling.length - 1; i >= 0; i--) {
      const f = world._falling[i];
      f.t += dt;
      const k = U.clamp(f.t / 0.9, 0, 1);
      f.group.rotation.z = f.dir * k * 1.5;
      f.group.position.y = f.baseY - k * 0.4;
      if (k >= 1) {
        f.group.visible = false;
        world.scene.remove(f.group);
        world._falling.splice(i, 1);
      }
    }

    // regrow felled trees after a while (reuse the slot so net indices stay valid)
    for (let i = world._treeRegrow.length - 1; i >= 0; i--) {
      const r = world._treeRegrow[i];
      r.t += dt;
      if (r.t >= 75) {
        const nt = makeTree(r.big);
        nt.position.set(r.x, world.heightAt(r.x, r.z) - 0.1, r.z);
        nt.rotation.y = U.rand(0, Math.PI * 2);
        world.scene.add(nt);
        world.trees[r.idx] = nt;
        world.colliders.push({ x: r.x, z: r.z, r: r.big ? 0.9 : 0.5, ref: nt });
        world._treeRegrow.splice(i, 1);
      }
    }

    // grow planted saplings into full, choppable trees
    for (let i = world._growing.length - 1; i >= 0; i--) {
      const s = world._growing[i];
      s.t += dt;
      const k = Math.min(s.t / s.grow, 1);
      s.group.scale.setScalar(0.08 + k * 0.92);
      if (k >= 1) {
        world.trees.push(s.group);
        world.colliders.push({ x: s.x, z: s.z, r: 0.5, ref: s.group });
        world._growing.splice(i, 1);
      }
    }

    // flicker crafted campfires
    for (const cf of world._extraFires) {
      cf.t += dt;
      const fl = 1 + Math.sin(cf.t * 12) * 0.12 + Math.sin(cf.t * 7.3) * 0.08;
      cf.light.intensity = 2.0 * fl * (world._isNight ? 1.4 : 0.7);
      cf.flames.forEach((f, k) => { f.scale.y = fl + Math.sin(cf.t * (9 + k * 3)) * 0.18; });
    }

    // spin/bob dropped pickups so they're easy to spot
    for (const pk of world.pickups) {
      pk.mesh.rotation.y += dt * 1.6;
      pk.mesh.position.y = world.heightAt(pk.x, pk.z) + 0.6 + Math.sin(world._time * 2) * 0.1;
    }
  };

  // Damage a tree; returns wood gained when it falls (0 otherwise).
  world.chopTree = function (tree, dmg) {
    if (!tree.userData.alive) return 0;
    tree.userData.hp -= (dmg || 10);
    // little shake
    tree.position.x += U.rand(-0.04, 0.04);
    if (tree.userData.hp <= 0) {
      tree.userData.alive = false;
      const idx = world.colliders.findIndex((c) => c.ref === tree);
      if (idx >= 0) world.colliders.splice(idx, 1);
      world._falling.push({ group: tree, t: 0, dir: U.chance(0.5) ? 1 : -1, baseY: tree.position.y });
      const big = tree.userData.big;
      const ti = world.trees.indexOf(tree);              // schedule a sapling to grow back here
      if (ti >= 0) world._treeRegrow.push({ idx: ti, x: tree.position.x, z: tree.position.z, t: 0, big });
      return big ? U.randInt(9, 15) : U.randInt(2, 4);   // giant trees yield much more wood
    }
    return 0;
  };

  // True if a tent wall lies on the segment A->B (blocks a bite / line of sight).
  world.wallBetween = function (ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az;
    const len2 = dx * dx + dz * dz || 1e-6;
    for (const w of world.tentWalls) {
      let t = ((w.x - ax) * dx + (w.z - az) * dz) / len2;
      t = Math.max(0, Math.min(1, t));
      const px = ax + dx * t, pz = az + dz * t;
      if (Math.hypot(w.x - px, w.z - pz) < w.r) return true;
    }
    return false;
  };

  // Place a crafted wooden barricade (a solid wall that blocks wolves).
  world.placeBarricade = function (x, z, yaw) {
    const Wd = 1.9, H = 1.35, T = 0.18;
    const grp = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1, flatShading: true });
    const wall = new THREE.Mesh(new THREE.BoxGeometry(Wd, H, T), mat);
    wall.position.y = H / 2; wall.castShadow = true; grp.add(wall);
    for (const sx of [-Wd / 2, Wd / 2]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, H + 0.25, 6), mat);
      post.position.set(sx, (H + 0.25) / 2, 0); post.castShadow = true; grp.add(post);
    }
    grp.position.set(x, world.heightAt(x, z), z);
    grp.rotation.y = yaw;
    world.scene.add(grp);

    // collider beads along the wall's width (so it stops movement + bites + your axe)
    // `top` lets the player hop over it; wolves (resolved at ground) still can't pass.
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    const top = world.heightAt(x, z) + H;
    for (let t = -Wd / 2; t <= Wd / 2 + 0.01; t += 0.38) {
      const bead = { x: x + cos * t, z: z - sin * t, r: 0.3, top };
      world.colliders.push(bead);
      world.tentWalls.push(bead);
    }
    return grp;
  };

  // Barbed wire: blocks movement and hurts enemies that touch it.
  world.placeBarbedWire = function (x, z, yaw) {
    const Wd = 1.8;
    const grp = new THREE.Group();
    const post = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1 });
    const wire = new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.6, metalness: 0.4 });
    for (const t of [-Wd / 2, 0, Wd / 2]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.7, 6), post); p.position.set(t, 0.35, 0); p.castShadow = true; grp.add(p); }
    for (const hy of [0.28, 0.55]) { const w = new THREE.Mesh(new THREE.BoxGeometry(Wd, 0.03, 0.03), wire); w.position.set(0, hy, 0); grp.add(w); }
    for (let i = -3; i <= 3; i++) { const b = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.1, 4), wire); b.position.set(i * 0.28, 0.42, 0); b.rotation.z = Math.PI / 4; grp.add(b); }
    grp.position.set(x, world.heightAt(x, z), z); grp.rotation.y = yaw;
    world.scene.add(grp);
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    const top = world.heightAt(x, z) + 0.6;       // low enough to hop over
    for (let t = -Wd / 2; t <= Wd / 2 + 0.01; t += 0.4) {
      const bead = { x: x + cos * t, z: z - sin * t, r: 0.28, top };
      world.colliders.push(bead); world.tentWalls.push(bead);
    }
    world.hazards.push({ x, z, r: 1.3, dps: 6 });
  };

  // Stacked logs: a chunky obstacle that blocks movement.
  world.placeLogs = function (x, z, yaw) {
    const L = 1.7;
    const grp = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1, flatShading: true });
    let y = 0.18;
    for (const row of [[-0.2, 0.2], [0]]) {
      for (const off of row) { const log = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, L, 8), mat); log.rotation.z = Math.PI / 2; log.position.set(off, y, 0); log.castShadow = true; grp.add(log); }
      y += 0.34;
    }
    grp.position.set(x, world.heightAt(x, z), z); grp.rotation.y = yaw;
    world.scene.add(grp);
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    const top = world.heightAt(x, z) + 0.78;      // stacked logs you can hop over
    for (let t = -L / 2; t <= L / 2 + 0.01; t += 0.4) {
      const bead = { x: x + cos * t, z: z - sin * t, r: 0.32, top };
      world.colliders.push(bead); world.tentWalls.push(bead);
    }
  };

  // Farm plot: grows a crop over ~1 minute; harvest with E for food.
  world.placeFarmPlot = function (x, z) {
    const grp = new THREE.Group();
    const soil = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.12, 1.4), new THREE.MeshStandardMaterial({ color: 0x5a3d28, roughness: 1 }));
    soil.position.y = 0.06; soil.receiveShadow = true; grp.add(soil);
    const furrow = new THREE.MeshStandardMaterial({ color: 0x432d1c, roughness: 1 });
    for (const fx of [-0.35, 0, 0.35]) { const f = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.13, 1.3), furrow); f.position.set(fx, 0.08, 0); grp.add(f); }
    const crop = new THREE.Group();
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.045, 0.3, 5), new THREE.MeshStandardMaterial({ color: 0x3a7a35, roughness: 1 })); stem.position.y = 0.15; crop.add(stem);
    const veg = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), new THREE.MeshStandardMaterial({ color: 0xe07a2a, roughness: 1, flatShading: true })); veg.position.y = 0.34; crop.add(veg);
    const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.2, 5), new THREE.MeshStandardMaterial({ color: 0x3a8a3a, roughness: 1 })); leaf.position.y = 0.52; crop.add(leaf);
    crop.position.y = 0.12; crop.scale.setScalar(0.05); grp.add(crop);
    grp.position.set(x, world.heightAt(x, z), z);
    world.scene.add(grp);
    world.plots.push({ group: grp, crop, x, z, t: 0, ripe: false });
  };

  // A crafting table / workbench.
  world.placeCraftTable = function (x, z, yaw) {
    const grp = new THREE.Group();
    const wood = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x4a3320, roughness: 1 });
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.12, 0.9), wood);
    top.position.y = 0.85; top.castShadow = true; grp.add(top);
    for (const [lx, lz] of [[-0.6, -0.35], [0.6, -0.35], [-0.6, 0.35], [0.6, 0.35]]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.85, 0.1), dark);
      leg.position.set(lx, 0.42, lz); grp.add(leg);
    }
    const anvil = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.18, 0.22),
      new THREE.MeshStandardMaterial({ color: 0x6a6f78, roughness: 0.5, metalness: 0.3 }));
    anvil.position.set(-0.4, 1.0, 0); anvil.castShadow = true; grp.add(anvil);
    const saw = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.02, 0.1),
      new THREE.MeshStandardMaterial({ color: 0xb9c0c9, roughness: 0.4, metalness: 0.4 }));
    saw.position.set(0.35, 0.93, -0.2); saw.rotation.y = -0.4; grp.add(saw);
    const plank = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.16), dark);
    plank.position.set(0.32, 0.95, 0.12); plank.rotation.y = 0.3; grp.add(plank);
    grp.position.set(x, world.heightAt(x, z), z); grp.rotation.y = yaw;
    world.scene.add(grp);
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    for (const lx of [-0.5, 0.5]) world.colliders.push({ x: x + cos * lx, z: z - sin * lx, r: 0.5 });
    world.craftTables.push({ x, z });
    return grp;
  };

  // --- Build placement: a green hologram you aim, then click to place --------

  const GHOST_DIMS = {
    barricade: [1.9, 1.35, 0.2], barbed: [1.8, 0.6, 0.2], logs: [1.7, 0.7, 0.5],
    farm: [1.4, 0.14, 1.4], table: [1.4, 0.85, 0.9],
    tent: [3.2, 3.3, 3.6], campfire: [1.5, 0.7, 1.5],
    wall: [3, 2.6, 0.2], doorway: [3, 2.6, 0.2], window: [3, 2.6, 0.2],
    floor: [3, 0.16, 3], roof: [3.2, 0.2, 2.0], pillar: [0.4, 2.6, 0.4],
  };

  // --- Modular building pieces (place with the Build menu) ---------------------
  const PLANK = () => new THREE.MeshStandardMaterial({ color: 0x8a5a30, roughness: 1, flatShading: true });
  const PLANK_D = () => new THREE.MeshStandardMaterial({ color: 0x6b4522, roughness: 1, flatShading: true });

  world.placeWall = function (x, z, yaw) {
    const W_ = 3, H = 2.6, T = 0.2;
    const g = new THREE.Group();
    const wall = new THREE.Mesh(new THREE.BoxGeometry(W_, H, T), PLANK()); wall.position.y = H / 2; wall.castShadow = wall.receiveShadow = true; g.add(wall);
    g.position.set(x, world.heightAt(x, z), z); g.rotation.y = yaw; world.scene.add(g);
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    for (let t = -W_ / 2; t <= W_ / 2 + 0.01; t += 0.42) world.colliders.push({ x: x + cos * t, z: z - sin * t, r: 0.28 });
    return g;
  };
  world.placeDoorway = function (x, z, yaw) {
    const W_ = 3, H = 2.6, T = 0.2, DW = 1.0;
    const g = new THREE.Group();
    for (const sx of [-(W_ + DW) / 4, (W_ + DW) / 4]) {   // two side panels leaving a doorway gap
      const seg = new THREE.Mesh(new THREE.BoxGeometry((W_ - DW) / 2, H, T), PLANK()); seg.position.set(sx, H / 2, 0); seg.castShadow = true; g.add(seg);
    }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(W_, H - 2.1, T), PLANK()); lintel.position.y = 2.1 + (H - 2.1) / 2; lintel.castShadow = true; g.add(lintel);
    g.position.set(x, world.heightAt(x, z), z); g.rotation.y = yaw; world.scene.add(g);
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    for (const t of [-1.375, -1.0, 1.0, 1.375]) world.colliders.push({ x: x + cos * t, z: z - sin * t, r: 0.28 });   // solid sides, open middle
    return g;
  };
  world.placeWindowWall = function (x, z, yaw) {
    const W_ = 3, H = 2.6, T = 0.2;
    const g = new THREE.Group();
    const bottom = new THREE.Mesh(new THREE.BoxGeometry(W_, 1.0, T), PLANK()); bottom.position.y = 0.5; g.add(bottom);
    const top = new THREE.Mesh(new THREE.BoxGeometry(W_, 0.8, T), PLANK()); top.position.y = H - 0.4; g.add(top);
    for (const sx of [-1.15, 1.15]) { const side = new THREE.Mesh(new THREE.BoxGeometry(0.5, H, T), PLANK()); side.position.set(sx, H / 2, 0); g.add(side); }
    const glass = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.9, 0.05), new THREE.MeshStandardMaterial({ color: 0x9fd0e8, transparent: true, opacity: 0.4, roughness: 0.2 })); glass.position.y = 1.55; g.add(glass);
    g.position.set(x, world.heightAt(x, z), z); g.rotation.y = yaw; g.traverse((o) => { if (o.isMesh) o.castShadow = true; }); world.scene.add(g);
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    for (let t = -W_ / 2; t <= W_ / 2 + 0.01; t += 0.42) world.colliders.push({ x: x + cos * t, z: z - sin * t, r: 0.28 });
    return g;
  };
  world.placeFloor = function (x, z, yaw) {
    const S = 3, H = 0.16, top = world.heightAt(x, z) + 0.14;
    const g = new THREE.Group();
    const slab = new THREE.Mesh(new THREE.BoxGeometry(S, H, S), PLANK_D()); slab.position.y = H / 2; slab.receiveShadow = true; g.add(slab);
    g.position.set(x, top - H / 2, z); g.rotation.y = yaw; world.scene.add(g);
    // walkable: register as a platform so you stand on top of it
    world.platforms.push({ cx: x, cz: z, cos: Math.cos(yaw), sin: Math.sin(yaw), x0: -S / 2, x1: S / 2, z0: -S / 2, z1: S / 2, y: top });
    return g;
  };
  world.placeRoof = function (x, z, yaw) {
    const W_ = 3.2, L = 2.4;
    const g = new THREE.Group();
    const panel = new THREE.Mesh(new THREE.BoxGeometry(W_, 0.16, L), new THREE.MeshStandardMaterial({ color: 0x7a3b2a, roughness: 1, flatShading: true }));
    panel.rotation.x = 0.5; panel.position.y = 2.5; panel.castShadow = true; g.add(panel);
    g.position.set(x, world.heightAt(x, z), z); g.rotation.y = yaw; world.scene.add(g);
    return g;   // overhead cover, no collider
  };
  world.placePillar = function (x, z, yaw) {
    const H = 2.6;
    const g = new THREE.Group();
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.34, H, 0.34), PLANK()); post.position.y = H / 2; post.castShadow = true; g.add(post);
    g.position.set(x, world.heightAt(x, z), z); g.rotation.y = yaw; world.scene.add(g);
    world.colliders.push({ x, z, r: 0.28 });
    return g;
  };

  // A translucent green preview of a buildable, for the placement cursor.
  world.makeGhost = function (kind) {
    const d = GHOST_DIMS[kind] || GHOST_DIMS.table;
    const geo = new THREE.BoxGeometry(d[0], d[1], d[2]);
    const g = new THREE.Group();
    const box = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x16622f, transparent: true, opacity: 0.4, depthWrite: false }));
    box.position.y = d[1] / 2 + 0.03; g.add(box);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0x3a8f54 }));
    edges.position.copy(box.position); g.add(edges);
    return g;
  };

  // Place a buildable by its craft id (shared by local placement + network sync).
  world.buildById = function (id, x, z, yaw) {
    if (id === '1') world.placeBarricade(x, z, yaw);
    else if (id === '4') world.placeBarbedWire(x, z, yaw);
    else if (id === '5') world.placeLogs(x, z, yaw);
    else if (id === '8') world.placeFarmPlot(x, z);
    else if (id === '9') world.placeCraftTable(x, z, yaw);
    else if (id === 'tent') world.placeTent(x, z, yaw);
    else if (id === 'fire') world.placeCampfire(x, z);
    else if (id === 'wall') world.placeWall(x, z, yaw);
    else if (id === 'doorway') world.placeDoorway(x, z, yaw);
    else if (id === 'window') world.placeWindowWall(x, z, yaw);
    else if (id === 'floor') world.placeFloor(x, z, yaw);
    else if (id === 'roof') world.placeRoof(x, z, yaw);
    else if (id === 'pillar') world.placePillar(x, z, yaw);
  };

  // A craftable tent for building a base out in the world (sleepable + zippable).
  world.placeTent = function (x, z, yaw) {
    const Wd = 3.2, Dp = 3.6, Hw = 2.2, Rh = 1.1, wallT = 0.1, color = 0xb5853f;
    const tent = new THREE.Group();
    tent.position.set(x, world.heightAt(x, z), z);
    tent.rotation.y = yaw;                              // entrance faces the player
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 1, flatShading: true, side: THREE.DoubleSide });
    const floor = new THREE.Mesh(new THREE.BoxGeometry(Wd - 0.04, 0.08, Dp - 0.04),
      new THREE.MeshStandardMaterial({ color: 0x7a5734, roughness: 1, flatShading: true }));
    floor.position.set(0, 0.05, 0); floor.receiveShadow = true; tent.add(floor);
    const lw = new THREE.Mesh(new THREE.BoxGeometry(wallT, Hw, Dp), mat); lw.position.set(-Wd / 2, Hw / 2, 0); lw.castShadow = true;
    const rw = new THREE.Mesh(new THREE.BoxGeometry(wallT, Hw, Dp), mat); rw.position.set(Wd / 2, Hw / 2, 0); rw.castShadow = true;
    const bw = new THREE.Mesh(new THREE.BoxGeometry(Wd, Hw, wallT), mat); bw.position.set(0, Hw / 2, -Dp / 2); bw.castShadow = true;
    tent.add(lw, rw, bw);
    const thetaR = Math.atan2(Wd / 2, Rh), Lr = Math.hypot(Rh, Wd / 2);
    const roofGeo = new THREE.BoxGeometry(wallT, Lr, Dp);
    const lr = new THREE.Mesh(roofGeo, mat); lr.position.set(-Wd / 4, Hw + Rh / 2, 0); lr.rotation.z = -thetaR; lr.castShadow = true;
    const rr = new THREE.Mesh(roofGeo, mat); rr.position.set(Wd / 4, Hw + Rh / 2, 0); rr.rotation.z = thetaR; rr.castShadow = true;
    tent.add(lr, rr);
    const gable = new THREE.Shape();
    gable.moveTo(-Wd / 2, 0); gable.lineTo(Wd / 2, 0); gable.lineTo(0, Rh); gable.lineTo(-Wd / 2, 0);
    const gg = new THREE.ShapeGeometry(gable);
    const gB = new THREE.Mesh(gg, mat); gB.position.set(0, Hw, -Dp / 2); tent.add(gB);
    const gF = new THREE.Mesh(gg, mat); gF.position.set(0, Hw, Dp / 2); tent.add(gF);
    const bed = new THREE.Group();
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.24, 2.0), new THREE.MeshStandardMaterial({ color: 0x5e3f23, roughness: 1 }));
    frame.position.y = 0.18; bed.add(frame);
    const mattress = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.18, 1.9), new THREE.MeshStandardMaterial({ color: 0xdcd2bd, roughness: 1, flatShading: true }));
    mattress.position.y = 0.36; bed.add(mattress);
    bed.position.set(-0.5, 0, -0.4); tent.add(bed);
    world.scene.add(tent);
    const addBead = (lx, lz) => {
      const p = new THREE.Vector3(lx, 0, lz).applyQuaternion(tent.quaternion).add(tent.position);
      const b = { x: p.x, z: p.z, r: 0.3 }; world.colliders.push(b); world.tentWalls.push(b);
    };
    for (let s = -Dp / 2; s <= Dp / 2 + 0.01; s += 0.42) { addBead(-Wd / 2, s); addBead(Wd / 2, s); }
    for (let s = -Wd / 2 + 0.42; s <= Wd / 2 - 0.42 + 0.01; s += 0.42) addBead(s, -Dp / 2);
    world.tents.push({ group: tent, x, z, quat: tent.quaternion.clone(), Wd, Dp, Hw, color, zipped: false, flap: null, seam: null, beads: [] });
    return tent;
  };

  // A craftable campfire — makes a new safe-haven (heal/stamina/food) anywhere.
  world.placeCampfire = function (x, z) {
    const fire = new THREE.Group();
    fire.position.set(x, world.heightAt(x, z), z);
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x7d7f86, roughness: 1, flatShading: true });
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; const s = new THREE.Mesh(new THREE.IcosahedronGeometry(U.rand(0.16, 0.26), 0), stoneMat); s.position.set(Math.cos(a) * 0.7, 0.08, Math.sin(a) * 0.7); fire.add(s); }
    const logMat = new THREE.MeshStandardMaterial({ color: 0x4a3120, roughness: 1 });
    for (let i = 0; i < 3; i++) { const log = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.9, 6), logMat); log.position.set(0, 0.14 + i * 0.02, 0); log.rotation.z = Math.PI / 2; log.rotation.y = i * (Math.PI / 3) + 0.3; log.castShadow = true; fire.add(log); }
    const flames = [];
    [0xff6a18, 0xffab3a, 0xffe07a].forEach((col, i) => { const f = new THREE.Mesh(new THREE.ConeGeometry(0.24 - i * 0.06, 0.75 - i * 0.14, 7), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.92, fog: false })); f.position.y = 0.34 + i * 0.04; fire.add(f); flames.push(f); });
    const light = new THREE.PointLight(0xff7a33, 2.0, 22, 1.6); light.position.set(0, 0.9, 0); fire.add(light);
    world.scene.add(fire);
    world.campfires.push({ x, z });
    world._extraFires.push({ flames, light, t: U.rand(0, 5) });
    world.colliders.push({ x, z, r: 0.8 });
    return fire;
  };

  // The bandit boss's hideout: a flickering campfire, ragged tents, loot crates & a red banner.
  world.placeBanditCamp = function (x, z) {
    if (world._banditCamp) {
      world.scene.remove(world._banditCamp);
      const i = world._extraFires.indexOf(world._banditFireEntry);
      if (i >= 0) world._extraFires.splice(i, 1);
    }
    const camp = new THREE.Group();
    const gy = world.heightAt(x, z);
    camp.position.set(x, gy, z);
    const H = (lx, lz) => world.heightAt(x + lx, z + lz) - gy;

    // campfire (flickers via _extraFires, but is NOT a player safe-haven)
    const fire = new THREE.Group();
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x6a6a70, roughness: 1, flatShading: true });
    for (let i = 0; i < 7; i++) { const a = (i / 7) * Math.PI * 2; const s = new THREE.Mesh(new THREE.IcosahedronGeometry(U.rand(0.16, 0.24), 0), stoneMat); s.position.set(Math.cos(a) * 0.6, 0.08, Math.sin(a) * 0.6); s.castShadow = true; fire.add(s); }
    const logMat = new THREE.MeshStandardMaterial({ color: 0x33240f, roughness: 1, flatShading: true });
    for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2; const log = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.85, 6), logMat); log.position.set(Math.cos(a) * 0.18, 0.36, Math.sin(a) * 0.18); log.rotation.x = Math.sin(a) * 0.6; log.rotation.z = -Math.cos(a) * 0.6; fire.add(log); }
    const flames = [];
    [0xff5212, 0xffab2e, 0xffd86a].forEach((col, i) => { const f = new THREE.Mesh(new THREE.ConeGeometry(0.22 - i * 0.05, 0.72 - i * 0.13, 7), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.92, fog: false })); f.position.y = 0.3 + i * 0.04; fire.add(f); flames.push(f); });
    const light = new THREE.PointLight(0xff7a33, 1.8, 18, 1.8); light.position.set(0, 0.9, 0); fire.add(light);
    camp.add(fire);
    const fireEntry = { flames, light, t: U.rand(0, 5) };
    world._extraFires.push(fireEntry); world._banditFireEntry = fireEntry;

    // ragged tents around the fire
    const canvasMat = new THREE.MeshStandardMaterial({ color: 0x5a4632, roughness: 1, flatShading: true, side: THREE.DoubleSide });
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.6, r = 4.2;
      const tx = Math.cos(a) * r, tz = Math.sin(a) * r;
      const t = new THREE.Group(); t.position.set(tx, H(tx, tz), tz);
      const Wd = 2.2, Hd = 1.7, theta = Math.atan2(Wd / 2, Hd), L = Math.hypot(Hd, Wd / 2);
      const panel = new THREE.BoxGeometry(0.06, L, 2.6);
      const left = new THREE.Mesh(panel, canvasMat); left.position.set(-Wd / 4, Hd / 2, 0); left.rotation.z = -theta; left.castShadow = true;
      const right = new THREE.Mesh(panel, canvasMat); right.position.set(Wd / 4, Hd / 2, 0); right.rotation.z = theta; right.castShadow = true;
      t.add(left, right); t.rotation.y = a; camp.add(t);
    }

    // loot crates strewn about
    const crateMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1, flatShading: true });
    for (let i = 0; i < 5; i++) {
      const a = U.rand(0, Math.PI * 2), r = U.rand(1.6, 3.4), cxp = Math.cos(a) * r, czp = Math.sin(a) * r, sz = U.rand(0.4, 0.6);
      const crate = new THREE.Mesh(new THREE.BoxGeometry(sz, sz, sz), crateMat);
      crate.position.set(cxp, H(cxp, czp) + sz / 2, czp); crate.rotation.y = U.rand(0, 3); crate.castShadow = true; camp.add(crate);
    }

    // a red bandit banner on a pole
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 3, 6), new THREE.MeshStandardMaterial({ color: 0x352616, roughness: 1 }));
    pole.position.set(2.4, H(2.4, -2.2) + 1.5, -2.2); pole.castShadow = true; camp.add(pole);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.6), new THREE.MeshStandardMaterial({ color: 0x8a2b2b, roughness: 1, side: THREE.DoubleSide }));
    flag.position.set(2.86, H(2.4, -2.2) + 2.55, -2.2); camp.add(flag);

    world.scene.add(camp);
    world._banditCamp = camp;
    world.banditCampPos = { x, z };
  };

  // Drop a sawed-off shotgun pickup at a spot (left by the slain bandit).
  world.dropShotgun = function (x, z) {
    const g = new THREE.Group();
    const metal = new THREE.MeshStandardMaterial({ color: 0x55585e, roughness: 0.4, metalness: 0.5 });
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.7), metal); barrel.position.z = 0.2; g.add(barrel);
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.18, 0.34), new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 1 })); stock.position.z = -0.2; g.add(stock);
    g.position.set(x, world.heightAt(x, z) + 0.6, z);
    world.scene.add(g);
    world.pickups.push({ x, z, mesh: g, kind: 'shotgun' });
    return g;
  };

  // Grab the nearest shotgun pickup within range (removes it). Returns true if taken.
  world.takeShotgunNear = function (pos, range) {
    for (let i = 0; i < world.pickups.length; i++) {
      const pk = world.pickups[i];
      if (pk.kind === 'shotgun' && U.dist2(pos.x, pos.z, pk.x, pk.z) < range) {
        world.scene.remove(pk.mesh); world.pickups.splice(i, 1); return true;
      }
    }
    return false;
  };

  // Crafting only works near a workbench.
  world.nearCraftTable = function (pos, range) {
    return world.craftTables.some((t) => U.dist2(pos.x, pos.z, t.x, t.z) < (range || 3.5));
  };

  // Plant a sapling that grows into a choppable tree over ~22s.
  world.plantSapling = function (x, z) {
    const tree = makeTree(false);
    tree.position.set(x, world.heightAt(x, z) - 0.1, z);
    tree.rotation.y = U.rand(0, Math.PI * 2);
    tree.scale.setScalar(0.08);
    world.scene.add(tree);
    world._growing.push({ group: tree, x, z, t: 0, grow: 22 });
    return tree;
  };

  world.treeIndex = function (tree) { return world.trees.indexOf(tree); };

  // Fell a tree by index (used to mirror another player's chop over the network).
  world.felByIndex = function (idx) {
    const t = world.trees[idx];
    if (!t || !t.userData.alive) return;
    t.userData.hp = 1;
    world.chopTree(t);
  };

  // Resolve player/enemy against solid colliders. Mutates pos {x,z}.
  // feetY (optional): when given, low obstacles with a `top` are skipped if you're above them (jumping over).
  // Highest building floor/stair surface you can stand on at (x,z), given your feet
  // are at feetY (you can only mount a surface within STEP of your feet).
  world.standHeight = function (x, z, feetY) {
    const ps = world.platforms;
    if (!ps || !ps.length) return -Infinity;
    let best = -Infinity; const STEP = 0.6;
    for (let i = 0; i < ps.length; i++) {
      const pl = ps[i];
      const dx = x - pl.cx, dz = z - pl.cz;
      const lx = pl.cos * dx - pl.sin * dz;   // world -> building-local
      const lz = pl.sin * dx + pl.cos * dz;
      if (lx < pl.x0 || lx > pl.x1 || lz < pl.z0 || lz > pl.z1) continue;
      let surf;
      if (pl.ramp) {
        const t = Math.max(0, Math.min(1, (lz - pl.z0) / (pl.z1 - pl.z0)));
        surf = pl.yLow + (pl.yHigh - pl.yLow) * t;
      } else surf = pl.y;
      if (surf <= feetY + STEP && surf > best) best = surf;
    }
    return best;
  };

  // Spatial hash grid over the colliders so each query only checks nearby ones
  // (was O(all colliders) per call — costly with thousands of hotel/house walls
  // and many enemies each resolving every frame). Rebuilds when the count changes.
  const GRID_CELL = 8;
  function buildColliderGrid() {
    const grid = new Map();
    for (const c of world.colliders) {
      const key = Math.floor(c.x / GRID_CELL) + ',' + Math.floor(c.z / GRID_CELL);
      let a = grid.get(key); if (!a) grid.set(key, a = []); a.push(c);
    }
    world._cgrid = grid; world._cgridLen = world.colliders.length;
  }
  world.resolveCollision = function (pos, radius, feetY) {
    if (!world._cgrid || world.colliders.length !== world._cgridLen) buildColliderGrid();
    const grid = world._cgrid;
    const pcx = Math.floor(pos.x / GRID_CELL), pcz = Math.floor(pos.z / GRID_CELL);
    for (let gx = pcx - 1; gx <= pcx + 1; gx++) {
      for (let gz = pcz - 1; gz <= pcz + 1; gz++) {
        const arr = grid.get(gx + ',' + gz);
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const c = arr[i];
          if (c.top !== undefined && feetY !== undefined && feetY > c.top) continue;
          if (c.minY !== undefined && feetY !== undefined && feetY < c.minY) continue;
          const dx = pos.x - c.x, dz = pos.z - c.z;
          const d = Math.hypot(dx, dz), min = radius + c.r;
          if (d < min && d > 0.0001) {
            const push = (min - d);
            pos.x += (dx / d) * push;
            pos.z += (dz / d) * push;
          }
        }
      }
    }
  };

  W.world = world;
})();
