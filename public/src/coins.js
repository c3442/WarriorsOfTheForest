/* Pick-up Treeling Coins. Coins never spawn on their own — they only exist where
   they're placed via W.coins.place(x, z, value). Walk over one to collect it; the
   value is banked to your persistent treeling wallet. The owner can drop coins in
   front of them with the O key to seed the map. */
(function () {
  const W = (window.WOTF = window.WOTF || {});

  const coins = { list: [], scene: null, _t: 0 };

  function makeCoin(value) {
    const g = new THREE.Group();
    const gold = new THREE.MeshStandardMaterial({ color: 0xffcf4a, emissive: 0xffa300, emissiveIntensity: 0.55, metalness: 0.7, roughness: 0.35 });
    const face = new THREE.MeshStandardMaterial({ color: 0xffe38a, emissive: 0xffbe1a, emissiveIntensity: 0.75, metalness: 0.6, roughness: 0.4 });
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.06, 18), gold);
    disc.rotation.x = Math.PI / 2; g.add(disc);                       // stand the coin on edge
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.035, 8, 22), gold);
    g.add(rim);
    const boss = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.08, 16), face);
    boss.rotation.x = Math.PI / 2; g.add(boss);                       // raised centre
    g.userData.value = value;
    return g;
  }

  coins.init = function (scene) { coins.scene = scene; coins.list = []; coins._t = 0; };

  // Place a coin (worth `value` treeling) at a world spot. Returns the mesh.
  coins.place = function (x, z, value) {
    if (!coins.scene) return null;
    const v = Math.max(1, (value | 0) || 1);
    const g = makeCoin(v);
    const baseY = (W.world && W.world.heightAt) ? W.world.heightAt(x, z) : 0;
    g.position.set(x, baseY + 0.35, z);
    coins.scene.add(g);
    coins.list.push({ group: g, x, z, baseY, value: v, phase: Math.random() * 6.28, arm: 0 });
    return g;
  };

  coins.clear = function () {
    for (const c of coins.list) if (coins.scene) coins.scene.remove(c.group);
    coins.list = [];
  };

  coins.update = function (dt, playerPos) {
    coins._t += dt;
    for (let i = coins.list.length - 1; i >= 0; i--) {
      const c = coins.list[i], g = c.group;
      c.arm += dt;
      g.rotation.y += dt * 3.4;                                       // spin
      g.position.y = c.baseY + 0.35 + Math.sin(coins._t * 3 + c.phase) * 0.12;   // bob
      if (c.arm > 0.5 && playerPos && Math.hypot(playerPos.x - c.x, playerPos.z - c.z) < 1.5) {
        const v = c.value;
        if (W.player) W.player.treelingCoins = W.classes ? W.classes.addCoins(v) : (W.player.treelingCoins || 0) + v;
        else if (W.classes) W.classes.addCoins(v);
        if (W.sfx && W.sfx.coin) W.sfx.coin();
        if (W.hud && W.hud.toast) W.hud.toast('🪙 +' + v + ' Treeling Coin' + (v > 1 ? 's' : '') + '!');
        coins.scene.remove(g);
        coins.list.splice(i, 1);
      }
    }
  };

  W.coins = coins;
})();
