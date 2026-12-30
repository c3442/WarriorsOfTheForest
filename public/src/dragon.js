// Dragon Warrior. The host owns rider health, movement, targeting and damage.
(function () {
  const W = window.WOTF, p = W.player, C = W.CONFIG;
  const testing = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
    && new URLSearchParams(location.search).get('dragonTest') === '1';
  const cooldown = [10, 16, 30, 60, 300], ready = cooldown.map(() => 0);
  const orders = ['Follow', 'Stay', 'Attack'];
  const names = ['Fury', 'Flash', '100 Jabs', 'Shield', 'Cavalry'];
  const direction = new THREE.Vector3(), delta = new THREE.Vector3();
  let time = 0, armed = false, fury = false, shield, panel, buttons;
  let jabStart = 0, remaining = 0, lastPopup = 0, lastUI = -1;
  const scarlet = 0xff3035, gold = 0xffc156, dark = 0x38151b;

  function init() {
    if (!p.isDragon) return;
    const spear = p.spear = new THREE.Group();
    function part(parent, geometry, color, x, y, z, tilt = 0) {
      const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({color, metalness: .32, roughness: .45}));
      mesh.position.set(x, y, z);
      mesh.rotation.z = tilt;
      parent.add(mesh);
      return mesh;
    }
    part(spear, new THREE.CylinderGeometry(.023,.029,1.65,8), dark,0,0,0);
    for (const y of [.18,.22,.65,.73,.78]) part(spear,new THREE.CylinderGeometry(.037,.037,.03,8),gold,0,y,0);
    part(spear,new THREE.OctahedronGeometry(1),scarlet,0,.99,0).scale.set(.084,.31,.05);
    for (const sign of [-1,1]) part(spear,new THREE.ConeGeometry(.045,.26,5),gold,.082*sign,.83,0,-sign*.42);
    spear.position.set(.36,-.36,-.48);
    spear.rotation.set(-1.33,0,.14,'YXZ');
    spear.userData.home = spear.position.clone();
    spear.userData.rest = spear.rotation.clone();
    p.camera.add(spear);

    shield = new THREE.Group();
    part(shield,new THREE.CylinderGeometry(.59,.59,.1,8),gold,0,0,0).rotation.x = Math.PI/2;
    part(shield,new THREE.CylinderGeometry(.53,.53,.13,8),dark,0,0,0).rotation.x = Math.PI/2;
    part(shield,new THREE.OctahedronGeometry(.32),scarlet,0,0,0).scale.set(.7,1,.48);
    shield.visible = false;
    p.scene.add(shield);

    panel = document.createElement('div');
    panel.style.cssText = 'position:fixed;bottom:86px;left:50%;transform:translateX(-50%);display:flex;gap:3px;z-index:6;white-space:nowrap';
    const commandBar = document.createElement('div');
    commandBar.style.cssText = 'position:absolute;bottom:calc(100% + 4px);left:50%;transform:translateX(-50%);display:flex;gap:4px';
    panel.appendChild(commandBar);
    buttons = ['E', ...names, ...orders].map((_, i) => {
      const b = document.createElement('button');
      b.style.cssText = 'font:bold clamp(10px,1.3vw,14px) system-ui;border:1px solid #aa8844;border-radius:6px;background:#320e14ed;padding:7px .55vw;touch-action:manipulation';
      b.onpointerdown = ev => { ev.stopPropagation(); input({code:i ? 'Digit'+i : 'KeyE', stopImmediatePropagation() {}}); };
      (i > 5 ? commandBar : panel).appendChild(b);
      return b;
    });
    document.body.appendChild(panel);
    drawUI();
  }

  function drawUI() {
    lastUI = time;
    panel.style.display = playable() ? 'flex' : 'none';
    buttons[0].textContent = armed ? 'E · Hotbar' : 'E · Dragon skills';
    buttons[0].style.color = '#ffdb90';
    const army = squads.get(local);
    const count = army?.riders.length;
    orders.forEach((order,i) => {
      const b = buttons[i+6], selected = army?.order === order;
      b.hidden = !count || (!armed && !selected);
      b.textContent = armed ? (i+6)+' '+order : 'Army · '+order;
      b.style.background = selected ? '#a21b29' : '#320e14ed';
      b.style.color = selected ? '#fff1c8' : '#ffc7b5';
      b.setAttribute('aria-pressed',String(selected));
    });
    const statuses = [fury && '×3', '', remaining, shield.visible && '◆', count];
    for (let i=0; i<5; i++) {
      const b = buttons[i+1], wait = Math.ceil(ready[i]-time);
      const status = statuses[i];
      b.hidden = !armed && !status;
      b.style.color = status ? '#ff8585' : wait > 0 ? '#bac2c5' : '#ffe7ae';
      const label = (armed ? (i+1)+' ' : '') + names[i] + (status ? ' '+status : '') + (wait > 0 ? ' '+wait+'s' : '');
      if (b.textContent !== label) b.textContent = label;
    }
  }

  function playable() {
    return p.active && p.alive && !p.downed && !p.ghost && !p.sleeping && !p.craftOpen && !p.buildOpen && !p.invOpen && !W.builder?.isOn?.();
  }

  function input(e) {
    if (!playable()) return false;
    const toggle = e.code === 'KeyE' && !e.shiftKey;
    const test = testing && (e.code === 'F8' || e.code === 'F9');
    const key = armed && /^(Digit|Numpad)[1-8]$/.test(e.code) ? Number(e.code.slice(-1)) : 0;
    if (!toggle && !test && !key) return false;
    if (key > 5 && !squads.get(local)?.riders.length) return false;
    e.stopImmediatePropagation();
    e.preventDefault?.();
    if (e.repeat) return true;
    if (toggle) armed = !armed;
    else if (test && e.code === 'F8') {
      ready.fill(0);
      W.hud.toast('Dragon cooldowns reset');
    } else if (test) {
      const n = W.enemies.list.length;
      W.enemies.spawn(p.pos, 1);
      for (const enemy of W.enemies.list.slice(n)) {
        const x = p.pos.x-4*Math.sin(p.yaw), z = p.pos.z-4*Math.cos(p.yaw);
        enemy.group.position.set(x,W.world.heightAt(x,z),z);
      }
    } else if (key > 5) {
      const order = orders[key-6];
      if (W.net.role === 'client') W.net.commandCavalry(order);
      else command(local,order);
      W.hud.toast('🐎 Cavalry · '+order);
    } else cast(key-1);
    drawUI();
    return true;
  }

  function cast(i) {
    if (time+1e-7 < ready[i]) return;
    if (i === 0) {
      if (fury) return;
      fury = true;
    } else if (i === 1) {
      if (p.sitting) return;
      const feet = p.pos.y-C.EYE_HEIGHT;
      p.pos.x -= 20*Math.sin(p.yaw);
      p.pos.z -= 20*Math.cos(p.yaw);
      const radius = Math.hypot(p.pos.x,p.pos.z);
      if (radius > C.WORLD_RADIUS+6) {
        p.pos.x *= (C.WORLD_RADIUS+6)/radius;
        p.pos.z *= (C.WORLD_RADIUS+6)/radius;
      }
      W.world.resolveCollision(p.pos,C.PLAYER_RADIUS,feet);
      const {x,z} = p.pos;
      p.pos.y = Math.max(W.world.heightAt(x,z), W.world.standHeight(x,z,feet)) + C.EYE_HEIGHT;
      p.camera.position.copy(p.pos);
    } else if (i === 2) {
      if (remaining) return;
      p.currentWeapon = 'spear';
      p.equipCurrent();
      jabStart = time;
      remaining = 100;
    } else if (i === 3) {
      if (shield.visible) return;
      shield.visible = true;
    } else {
      p.mountRoyalSteed();
      if (W.net.role === 'client') W.net.requestCavalry();
      else rally(local, p.pos);
    }
    ready[i] = time + cooldown[i];
    W.hud.toast('🐉 '+names[i]);
  }

  function animateSpear(dt, moving) {
    const s = p.spear;
    let thrust = 0;
    if (remaining) thrust = .5-.5*Math.cos((time-jabStart)*Math.PI*24);
    else if (p.swing != null) {
      p.swing += dt;
      if (p.swing >= .33) p.swing = undefined;
      else thrust = Math.sin(p.swing*Math.PI/.33);
    }
    s.position.copy(s.userData.home);
    s.position.y += Math.sin(time*10)*(moving ? .025 : .005) + thrust*.1;
    s.position.x -= thrust*.17;
    s.position.z -= thrust*.42;
  }

  // Batch thrusts due this frame into one hit. Re-aim every frame of the burst.
  function jab() {
    const count = Math.min(remaining, Math.floor((time-jabStart)*40+1e-7) - (100-remaining));
    if (count <= 0) return;
    remaining -= count;
    p.camera.getWorldDirection(direction);
    let target, nearest = 6;
    for (const e of W.enemies.list) {
      if (!e.alive) continue;
      const pos = e.group.position;
      delta.subVectors(pos,p.camera.position);
      delta.y += 1;
      const along = delta.dot(direction);
      if (along <= 0 || along > nearest || delta.lengthSq()-along*along > 1.44) continue;
      if (W.world.wallBetween(p.pos.x,p.pos.z,pos.x,pos.z)) continue;
      nearest = along;
      target = e;
    }
    if (!target) return;
    const damage = count*Math.round(15*p.combatMultiplier());
    const pos = target.group.position;
    if (W.net.role === 'client') W.net.sendHit(target.group.userData.id,damage,pos);
    else if (W.enemies.damage(target.group,damage,pos)) p.creditKill(target.kind);
    if (time-lastPopup > .2) { p.popDamage(pos,damage,false); lastPopup = time; }
  }

  const local = Symbol('local'), squads = new Map(), cap = 50;
  const transform = new THREE.Object3D(), matrix = new THREE.Matrix4();
  // One instanced draw per squad. Each part stores its local transform and gait.
  const parts = [];
  function box(color,x,y,z,w,h,d,gait=0) {
    const base = new THREE.Matrix4().makeScale(w,h,d).setPosition(x,y,z);
    parts.push({color:new THREE.Color(color),base,gait});
  }
  const coat = 0x79482f;
  box(coat,0,1,0,.74,.64,1.7);
  box(coat,0,1.43,.71,.43,.88,.48);
  box(coat,0,1.8,.99,.48,.42,.82);
  box(dark,0,1.82,.52,.27,.6,.18);
  box(gold,0,1.8,1.19,.5,.44,.08);
  box(dark,0,.92,-.9,.22,.83,.2);
  for (const side of [-1,1]) {
    box(coat,.15*side,2.05,.71,.1,.22,.13);
    for (const end of [-1,1]) box(0x412622,.25*side,.4,.56*end,.2,.82,.21,side*end);
    box(dark,.41*side,1.36,0,.2,.69,.36);
    box(gold,.38*side,1.95,0,.23,.24,.45);
  }
  box(0xb51624,0,1.66,0,.63,.77,.45);
  box(dark,0,2.28,0,.49,.48,.48);
  box(gold,0,2.27,.25,.39,.09,.04);
  box(scarlet,0,2.55,-.08,.12,.19,.54);
  box(gold,.48,1.86,.53,.057,.057,2.8,2);
  box(scarlet,.48,1.86,2,.12,.12,.35,2);
  box(dark,-.51,1.72,.22,.15,.74,.65);
  box(scarlet,-.6,1.72,.22,.06,.36,.36);

  function squad(id) {
    if (!squads.has(id)) {
      const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(),new THREE.MeshLambertMaterial(),cap*parts.length);
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      for (let i=0; i<mesh.count; i++) mesh.setColorAt(i,parts[i%parts.length].color);
      mesh.count = 0;
      p.scene.add(mesh);
      squads.set(id,{mesh,riders:[],next:0,order:'Attack'});
    }
    return squads.get(id);
  }

  function removeSquad(id,s) {
    p.scene.remove(s.mesh);
    s.mesh.dispose();
    s.mesh.geometry.dispose();
    s.mesh.material.dispose();
    squads.delete(id);
  }

  function command(id,order) {
    const s = squads.get(id);
    if (!s || !orders.includes(order) || s.order === order) return;
    s.order = order;
    for (const r of s.riders) {
      r.target = null;
      r.scan = time+(r.slot%5)*.04;
    }
  }

  function rally(id,leader) {
    const s = squad(id);
    if (time < s.next && id !== local) return;
    s.next = time+300;
    command(id,'Attack');
    const occupied = new Set(s.riders.map(r=>r.slot));
    for (let slot=0; slot<cap; slot++) {
      if (occupied.has(slot)) continue;
      const angle = slot*2.39996, radius = Math.sqrt(slot+4)*1.88;
      const x = Math.cos(angle)*radius, z = Math.sin(angle)*radius;
      s.riders.push({slot,x,z,pos:new THREE.Vector3(leader.x+x,0,leader.z+z),hp:100,
        attack:0, scan:time+(slot%5)*.04, yaw:0, onBite(dmg) { this.hp -= dmg; }});
    }
  }

  function stepRider(r,leader,dt,id,order) {
    const a = r.pos;
    const pursue = order === 'Attack', hold = order === 'Stay';
    // Follow and Stay can strike in reach without chasing enemies.
    if (time >= r.scan) {
      r.scan = time+.2;
      r.target = null;
      let best = pursue ? 24*24 : 2.6*2.6;
      for (const e of W.enemies.list) {
        if (!e.alive) continue;
        const b = e.group.position;
        const d2 = (b.x-a.x)**2+(b.z-a.z)**2;
        if (d2 < best && (!pursue || (b.x-leader.x)**2+(b.z-leader.z)**2 < 36**2)) {
          best = d2;
          r.target = e;
        }
      }
    }
    // Regroup stragglers left behind after a long mounted sprint.
    if (!hold && (leader.x-a.x)**2+(leader.z-a.z)**2 > 75**2) {
      a.x = leader.x+r.x;
      a.z = leader.z+r.z;
      r.target = null;
      W.world.resolveCollision(a,.37,W.world.heightAt(a.x,a.z));
    }
    const enemy = r.target?.alive && r.target;
    const b = enemy && enemy.group.position;
    const chase = pursue && enemy;
    const dx = (chase ? b.x : leader.x+r.x)-a.x;
    const dz = (chase ? b.z : leader.z+r.z)-a.z;
    const distance = Math.hypot(dx,dz);
    const move = hold ? 0 : Math.min(15.6*dt,distance-(chase ? 1.28 : .12));
    r.running = move > 0;
    if (r.running) r.yaw = Math.atan2(dx,dz);
    else if (enemy) r.yaw = Math.atan2(b.x-a.x,b.z-a.z);
    if (r.running) {
      a.x += move*dx/distance;
      a.z += move*dz/distance;
      W.world.resolveCollision(a,.37,a.y);
    }
    a.y = W.world.heightAt(a.x,a.z);
    if (enemy && r.attack <= time+1e-7 && (b.x-a.x)**2+(b.z-a.z)**2 <= 2.6**2 && !W.world.wallBetween(a.x,a.z,b.x,b.z)) {
      r.yaw = Math.atan2(b.x-a.x,b.z-a.z);
      r.attack = time+3.6;
      if (W.enemies.damage(enemy.group,30,a)) {
        if (id === local) p.creditKill(enemy.kind);
        else if (id.open) id.send({t:'killcredit',kind:enemy.kind==='werewolf' ? 1 : 0});
      }
    }
  }

  function render(s) {
    let index = 0;
    for (const r of s.riders) {
      const gait = r.running ? Math.sin(time*19+index)*.17 : 0;
      const thrust = r.attack-time > 3.35 ? .48 : 0;
      transform.position.copy(r.pos);
      transform.position.y += Math.abs(gait)*.38;
      transform.rotation.y = r.yaw;
      transform.updateMatrix();
      for (const part of parts) {
        matrix.copy(part.base);
        matrix.elements[14] += part.gait===2 ? thrust : gait*part.gait;
        matrix.premultiply(transform.matrix);
        s.mesh.setMatrixAt(index++,matrix);
      }
    }
    s.mesh.count = index;
    s.mesh.instanceMatrix.needsUpdate = true;
  }

  function closerRider(pos,distance) {
    let best = distance*distance, closest;
    for (const s of squads.values()) for (const r of s.riders) {
      const d = (r.pos.x-pos.x)**2+(r.pos.z-pos.z)**2;
      if (r.hp>0 && d<best) { best=d; closest=r; }
    }
    return closest;
  }

  // Only send position, facing and animation flags. Clients never run rider AI.
  function snapshot() {
    if (!squads.size) return;
    const data = [];
    for (const [id,s] of squads) {
      const rows = [];
      for (const r of s.riders) rows.push(Math.round(r.pos.x*10),Math.round(r.pos.z*10),
        Math.round(r.yaw*100), (r.running ? 1 : 0) | (r.attack-time>3.35 ? 2 : 0));
      data.push([id===local ? 'host' : id.peer,rows,s.order]);
    }
    return data;
  }

  function receive(data=[]) {
    const seen = new Set();
    for (const [peer,rows,order='Attack'] of data) {
      const id = peer===W.net._peer.id ? local : peer;
      seen.add(id);
      const s = squad(id);
      s.order = order;
      for (let i=0; i<rows.length; i+=4) {
        const r = s.riders[i/4] ||= {pos:new THREE.Vector3()};
        const x=rows[i]/10, z=rows[i+1]/10;
        r.pos.set(x,W.world.heightAt(x,z),z);
        r.yaw = rows[i+2]/100;
        r.running = rows[i+3]&1;
        r.attack = rows[i+3]&2 ? time+3.6 : 0;
      }
      s.riders.length = rows.length/4;
    }
    for (const [id,s] of squads) if (!seen.has(id)) removeSquad(id,s);
  }

  let elapsed = 0;
  function update(dt) {
    time += dt;
    if (p.isDragon) {
      if (p.ghost || p.downed || !p.alive) {
        remaining = 0;
        fury = shield.visible = false;
      }
      if (remaining) jab();
      if (shield.visible) {
        const angle = time*3;
        shield.position.set(p.pos.x+1.6*Math.sin(angle),p.pos.y-.32,p.pos.z+1.6*Math.cos(angle));
        shield.rotation.y = angle;
      }
      if (time-lastUI >= .1) drawUI();
    }
    if (!squads.size) return;
    elapsed += dt;
    if (elapsed < 1/30-1e-7) return;
    for (const [id,s] of squads) {
      if (W.net.role !== 'client') {
        const leader = id===local ? p.pos : W.net.remote[id.peer]?.pose;
        if (!leader) { removeSquad(id,s); continue; }
        for (let i=s.riders.length-1; i>=0; i--) {
          const r=s.riders[i];
          if (r.hp <= 0) s.riders.splice(i,1);
          else stepRider(r,leader,elapsed,id,s.order);
        }
      }
      render(s);
    }
    elapsed = 0;
  }

  W.dragon = {
    testing,init,input,update,animateSpear,closerRider,snapshot,receive,
    command(conn,pose,order) {
      if (pose?.dragon && !pose.down && !pose.ghost) command(conn,order);
    },
    request(conn,pose) {
      if (pose?.dragon && !pose.down && !pose.ghost) rally(conn,pose);
    },
    barrage: () => remaining>0,
    swing() { const mult = fury ? 3 : 1; fury=false; return mult; },
    block() {
      if (!shield?.visible) return false;
      shield.visible=false;
      W.hud.toast('🛡 Dragon Shield blocked the hit');
      return true;
    }
  };
})();
