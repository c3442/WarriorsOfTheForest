/* Forest Mist: the thrower resolves the landing, each peer checks its own position. */
(function () {
  const W = window.WOTF;
  const RADIUS = 5, DURATION = 10, RATE = 5;
  const clouds = [];
  let flight = null, cooldown = 0;
  const material = (color, opacity = 1) => new THREE.MeshBasicMaterial({
    color, opacity, transparent: opacity < 1, depthWrite: opacity === 1
  });

  function remove(group) {
    W.player.scene.remove(group);
    for (const child of group.children) {
      child.geometry.dispose();
      child.material.dispose();
    }
  }

  function throwMist() {
    const p = W.player;
    if (!p.active || !p.alive || p.downed || p.ghost || p.sleeping || p.building ||
        p.craftOpen || p.buildOpen || p.invOpen || W.builder?.isOn?.()) return;
    if (cooldown > 0 || flight) {
      W.hud.toast('Forest Mist ready in ' + Math.ceil(cooldown) + 's');
      return;
    }
    const bottle = new THREE.Group();
    bottle.add(new THREE.Mesh(new THREE.CylinderGeometry(.1, .1, .27, 12), material(0x47e7a2)));
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(.075, .075, .07, 12), material(0xffdc83));
    cap.position.y = .17;
    bottle.add(cap);
    bottle.position.copy(p.pos);
    bottle.position.y -= .2;
    p.scene.add(bottle);
    const velocity = p.camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(7);
    velocity.y += 3;
    flight = { bottle, velocity };
    cooldown = DURATION;
  }

  function bloom(x, y, z) {
    if (!W.player.scene || ![x, y, z].every(Number.isFinite) ||
        Math.hypot(x, z) > W.CONFIG.WORLD_RADIUS + 30 || Math.abs(y) > 1000) return false;
    const group = new THREE.Group();
    group.position.set(x, y, z);
    const ring = new THREE.Mesh(new THREE.RingGeometry(RADIUS - .09, RADIUS, 64), material(0x83ffaf, .85));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = .09;
    group.add(ring);
    for (let i = 0; i < 14; i++) {
      const a = i * 2.4, r = 3.8 * Math.sqrt(i / 14);
      const puff = new THREE.Mesh(new THREE.SphereGeometry(1.45, 12, 8), material(0x64ffb1, .14));
      puff.scale.y = .55;
      puff.position.set(r * Math.cos(a), .65, r * Math.sin(a));
      group.add(puff);
    }
    W.player.scene.add(group);
    clouds.push({ group, remaining: DURATION });
    W.hud.toast('🌿 Forest Mist · Stay in the green circle for +5 HP/s for 10s');
    return true;
  }

  function stepFlight(dt) {
    const { bottle, velocity } = flight;
    const pos = bottle.position;
    const oldY = pos.y;
    velocity.y -= 20 * dt;
    pos.addScaledVector(velocity, dt);
    bottle.rotation.z += 8 * dt;
    const floor = Math.max(W.world.heightAt(pos.x, pos.z), W.world.standHeight(pos.x, pos.z, oldY));
    if (pos.y > floor) return;
    remove(bottle);
    flight = null;
    if (bloom(pos.x, floor, pos.z) && W.net.role) W.net.sendForestMist(pos.x, floor, pos.z);
  }

  function update(dt) {
    const p = W.player;
    cooldown = Math.max(0, cooldown - dt);
    let exposure = 0;
    for (let i = clouds.length - 1; i >= 0; i--) {
      const cloud = clouds[i], g = cloud.group, center = g.position;
      const distance = Math.hypot(p.pos.x - center.x, p.pos.z - center.z);
      if (distance <= RADIUS && Math.abs(p.pos.y - W.CONFIG.EYE_HEIGHT - center.y) <= 3) {
        exposure = Math.max(exposure, Math.min(dt, cloud.remaining));
      }
      cloud.remaining -= dt;
      if (cloud.remaining <= 1e-9) {
        remove(g);
        clouds.splice(i, 1);
        continue;
      }
      g.rotation.y += dt * .22;
      for (let j = 1; j < g.children.length; j++) {
        const puff = g.children[j];
        puff.position.y = .75 + .35 * Math.sin(cloud.remaining * 2 + j);
        puff.material.opacity = .14 * Math.min(1, cloud.remaining);
      }
    }
    if (exposure && p.alive && !p.ghost && !p.downed && p.health > 0) {
      p.health = Math.min(p.maxHealth || 100, p.health + RATE * exposure);
    }
    if (flight) stepFlight(dt);
  }

  W.forestMist = { throwMist, bloom, update };
})();
