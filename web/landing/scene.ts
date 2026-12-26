// The 3D ground behind the landing page. It does two jobs:
//   1. An over you can bat. Timing decides the shot: the ball reaches the bat at a known
//      moment, and the gap between that and your swing is the whole game.
//   2. A camera that moves with the scroll, from the crease to the ball, the tins, the
//      stumps and out over the stadium.
import * as T from 'three';
import { makePlayer, newPose } from './players.ts';
import type { Noise } from './sound.ts';
import { COLOURS, breakWicket, makeBall, makeBat, makeFarWicket, makeGround, makePlates, makeWicket } from './props.ts';

export type Shot = { runs: number; out: boolean; metres: number | null; timing: 'early' | 'late' | 'good' | 'none' };
export type SceneEvents = { onShot(shot: Shot): void; onReady(): void; onNoise(noise: Noise): void };

export type Scene = {
  /** 0 at the crease, 1 the ball, 2 the tins, 3 the stumps, 4 above the ground. */
  setStage(stage: number): void;
  /** True while a visitor is batting; false lets the ground play by itself. */
  setPlaying(playing: boolean): void;
  swing(): void;
  setPaused(paused: boolean): void;
  dispose(): void;
};

/** Seconds from the bowler's hand to the bat. */
const FLIGHT = 1.25;
/** From a tap to the bat meeting the ball. */
const SWING_LEAD = 0.09;
/** How long the bowler runs before letting go. */
const RUN_UP = 1.4;
const RUN_SPEED = 5.4;
/** A clean hit slows time, which then eases back to full speed. */
const SLOW = 0.6;
const WINDOWS = { six: 0.055, four: 0.115, run: 0.2 };

/** Pure, so it can be tested: how well-timed was the swing? `late` is in seconds. */
export function judge(late: number): { runs: number; hit: boolean } {
  const off = Math.abs(late);
  if (off <= WINDOWS.six) return { runs: 6, hit: true };
  if (off <= WINDOWS.four) return { runs: 4, hit: true };
  if (off <= WINDOWS.run) return { runs: off < 0.16 ? 2 : 1, hit: true };
  return { runs: 0, hit: false };
}

const BALL_SPOT = new T.Vector3(30, 11, 0);
const TIN_SPOT = new T.Vector3(-30, 10, 0);
const VIEWS = [
  { from: new T.Vector3(1.05, 1.75, 4.3), to: new T.Vector3(0.1, 1.15, -7) },
  { from: new T.Vector3(30, 11.15, 4.1), to: BALL_SPOT },
  { from: new T.Vector3(-29.2, 10.3, 6.4), to: TIN_SPOT },
  { from: new T.Vector3(1.7, 0.75, 3.1), to: new T.Vector3(0, 0.55, 0.7) },
  { from: new T.Vector3(8, 30, 48), to: new T.Vector3(-7, 0, -10) },
];
const ease = (x: number): number => T.MathUtils.smoothstep(x, 0.2, 0.8);

export function createScene(canvas: HTMLCanvasElement, events: SceneEvents, reducedMotion: boolean): Scene {
  // Choosing to bat is asking for movement, so an over plays even with motion turned down.
  let still = reducedMotion;
  const small = Math.min(window.innerWidth, window.innerHeight) < 600;
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.debug.checkShaderErrors = false; // asking for errors makes the browser wait for the driver
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;

  const scene = new T.Scene();
  scene.background = new T.Color(COLOURS.night);
  scene.fog = new T.Fog(COLOURS.night, 45, 170);
  const camera = new T.PerspectiveCamera(46, 1, 0.05, 260);

  scene.add(new T.HemisphereLight(0xe8f0ea, 0x3a4a30, 1.35));
  const key = new T.DirectionalLight(0xfff6e4, 2.6);
  key.position.set(18, 30, 24);
  key.target.position.set(0, 0, -8);
  key.castShadow = true;
  key.shadow.mapSize.setScalar(1024);
  key.shadow.normalBias = 0.02;
  Object.assign(key.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 5, far: 90 });
  key.shadow.radius = 3;
  renderer.shadowMap.enabled = true;
  const rim = new T.DirectionalLight(0xcfe6ff, 1.9);
  rim.position.set(-24, 18, -30);
  scene.add(key, key.target, rim);

  const ground = makeGround(small ? 5000 : 9000);
  const bat = makeBat();
  const wicket = makeWicket();
  const farWicket = makeFarWicket();
  const ball = makeBall(0.075, 28);
  const hero = makeBall(1, 96);
  const plates = makePlates();
  bat.scale.setScalar(0.8);
  const batter = makePlayer({ shirt: 0xd99a2b, trousers: 0xe9e6da, trim: 0x123b27, batting: true });
  const bowler = makePlayer({ shirt: 0x2c5b9e, trousers: 0xe9e6da, trim: 0xf6f8f3, batting: false });
  wicket.group.position.z = 0.7;
  farWicket.position.z = -17.6;
  hero.position.copy(BALL_SPOT);
  const tins = new T.Group();
  tins.position.copy(TIN_SPOT);
  for (const p of plates) tins.add(p.group);


  // The trail behind a struck ball, and the puff when bat meets ball.
  const TRAIL = 26;
  const trailAt = new Float32Array(TRAIL * 3);
  const trailMaterial = new T.MeshBasicMaterial({ color: COLOURS.gold, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false });
  const trail = new T.InstancedMesh(new T.SphereGeometry(0.045, 8, 6), trailMaterial, TRAIL);
  const bead = new T.Matrix4();
  function drawTrail(): void {
    for (let i = 0; i < TRAIL; i += 1) {
      const size = (1 - i / TRAIL) * (1 + ball.position.distanceTo(camera.position) * 0.05);
      bead.makeScale(size, size, size).setPosition(trailAt[i * 3]!, trailAt[i * 3 + 1]!, trailAt[i * 3 + 2]!);
      trail.setMatrixAt(i, bead);
    }
    trail.instanceMatrix.needsUpdate = true;
  }
  trail.frustumCulled = false;
  const SPARKS = 40;
  const sparkAt = new Float32Array(SPARKS * 3);
  const sparkGo = Array.from({ length: SPARKS }, () => new T.Vector3());
  const sparkGeometry = new T.BufferGeometry();
  sparkGeometry.setAttribute('position', new T.BufferAttribute(sparkAt, 3));
  const sparks = new T.Points(sparkGeometry, new T.PointsMaterial({ color: 0xffe2a6, size: 0.05, transparent: true, opacity: 0, depthWrite: false }));
  sparks.frustumCulled = false;

  scene.add(ground.group, bat, wicket.group, farWicket, ball, hero, tins, trail, sparks, batter.group, bowler.group);
  for (const thing of [bat, wicket.group, farWicket, ball, tins]) thing.traverse((o) => (o.castShadow = true));

  // Three bursts over the stand for a six.
  const FLARES = small ? 240 : 420;
  const flareAt = new Float32Array(FLARES * 3);
  const flareColour = new Float32Array(FLARES * 3);
  const flareGo = Array.from({ length: FLARES }, () => new T.Vector3());
  const flareGeometry = new T.BufferGeometry();
  flareGeometry.setAttribute('position', new T.BufferAttribute(flareAt, 3));
  flareGeometry.setAttribute('color', new T.BufferAttribute(flareColour, 3));
  const flareMaterial = new T.PointsMaterial({ size: 0.75, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, fog: false });
  const flares = new T.Points(flareGeometry, flareMaterial);
  flares.frustumCulled = false;
  flares.visible = false;
  scene.add(flares);
  let flareAge = 9;

  function fireworks(): void {
    if (still) return;
    const colours = [0xf0b429, 0xf6f8f3, 0xe2574c].map((c) => new T.Color(c));
    for (let i = 0; i < FLARES; i += 1) {
      const burst = i % 3;
      flareAt.set([[-24, 14, 34][burst]!, [27, 33, 25][burst]!, [-68, -72, -62][burst]!], i * 3);
      flareGo[i]!.randomDirection().multiplyScalar(7 + Math.random() * 7);
      colours[burst]!.toArray(flareColour, i * 3);
    }
    flareGeometry.attributes.color!.needsUpdate = true;
    flareAge = -0.35;
  }

  function showFireworks(dt: number): void {
    flareAge += dt;
    flares.visible = flareAge > 0 && flareAge < 2.4;
    if (!flares.visible) return;
    const drag = Math.exp(-1.5 * dt);
    flareGo.forEach((go, i) => {
      go.multiplyScalar(drag);
      go.y -= 2.6 * dt;
      flareAt[i * 3] = flareAt[i * 3]! + go.x * dt;
      flareAt[i * 3 + 1] = flareAt[i * 3 + 1]! + go.y * dt;
      flareAt[i * 3 + 2] = flareAt[i * 3 + 2]! + go.z * dt;
    });
    flareGeometry.attributes.position!.needsUpdate = true;
    flareMaterial.opacity = 1 - T.MathUtils.smoothstep(flareAge, 0.7, 2.4);
  }

  // ---------- state ----------
  let stageWanted = 0;
  let stage = 0;
  let playing = false;
  let paused = false;
  let clock = 0; // seconds since this ball left the hand; negative is the run-up
  let phase: 'coming' | 'hit' | 'missed' = 'coming';
  let judged: Shot | null = null;
  let swungAt: number | null = null;
  let autoOff = 0;
  let line = 0;
  let excitement = 0;
  let slow = 0;
  let shake = 0;
  let broken = 0;
  let tick = 0; // match time that passed this frame, slow motion included
  const speed = new T.Vector3();
  /** Where the ball left the bowler's hand. */
  const release = new T.Vector3(0.3, 2.05, -16.9);
  const follow = new T.Vector3().copy(VIEWS[0]!.to);

  function nextBall(pause: number): void {
    clock = -pause;
    phase = 'coming';
    judged = null;
    swungAt = null;
    broken = 0;
    line = (Math.random() - 0.5) * 0.16;
    // Left alone, the ground mostly finds the middle of the bat.
    autoOff = (Math.random() - 0.5) * 0.2;
    trailMaterial.opacity = 0;
  }

  /** Where the ball is on its way down: out of the hand, off the pitch, on to the bat. */
  function delivery(t: number): void {
    const k = t / FLIGHT;
    const bounce = 0.74;
    const z = T.MathUtils.lerp(release.z, 0, k);
    const y =
      k < bounce
        ? T.MathUtils.lerp(release.y, 0.08, (k / bounce) ** 1.7)
        : 0.08 + Math.sin(((k - bounce) / (1 - bounce)) * Math.PI * 0.5) * 0.52;
    ball.position.set(T.MathUtils.lerp(release.x, 0.34 + line, k), y, z);
  }

  function strike(late: number): void {
    const { runs, hit } = judge(late);
    if (!hit) return;
    phase = 'hit';
    const side = T.MathUtils.clamp(-late * 7, -1, 1) + (Math.random() - 0.5) * 0.5;
    if (runs === 6) speed.set(side * 9, 15 + Math.random() * 2.5, -27);
    else if (runs === 4) speed.set(side * 17, 3.4, -26);
    else speed.set(side * 12, 1.6, -11);
    // The carry of a six comes from the same numbers that move the ball.
    const air = (speed.y + Math.sqrt(speed.y ** 2 + 2 * 9.8 * 0.6)) / 9.8;
    const metres = runs === 6 ? Math.round(Math.hypot(speed.x, speed.z) * air) : null;
    judged = { runs, out: false, metres, timing: 'good' };
    events.onShot(judged);
    events.onNoise(runs === 6 ? 'six' : runs === 4 ? 'four' : 'edge');
    if (runs === 6) fireworks();
    excitement = runs === 6 ? 1 : runs === 4 ? 0.65 : 0.12;
    slow = runs >= 4 ? SLOW : 0;
    shake = runs >= 4 ? 1 : 0.3;
    for (let i = 0; i < SPARKS; i += 1) {
      ball.position.toArray(sparkAt, i * 3);
      sparkGo[i]!.set((Math.random() - 0.5) * 4, Math.random() * 3.2, -Math.random() * 4);
    }
    (sparks.material as T.PointsMaterial).opacity = 1;
    for (let i = 0; i < TRAIL; i += 1) ball.position.toArray(trailAt, i * 3);
    trailMaterial.opacity = 0;
  }

  function step(real: number): void {
    const dt = real * (1 - 0.88 * T.MathUtils.smoothstep(slow / SLOW, 0, 1));
    slow = Math.max(0, slow - real);
    const inHand = clock < 0;
    clock += dt;
    tick = dt;
    if (clock < 0) return; // the bowler still has it
    if (inHand) release.copy(ball.position);

    if (!playing && swungAt === null && clock >= FLIGHT + autoOff - SWING_LEAD) swungAt = clock;

    if (phase === 'coming') {
      if (clock >= FLIGHT * 0.74 && clock - dt < FLIGHT * 0.74) events.onNoise('bounce');
      delivery(Math.min(clock, FLIGHT + 0.25));
      ball.rotation.x -= dt * 22;
      if (swungAt !== null && clock >= Math.max(FLIGHT, swungAt + SWING_LEAD)) strike(swungAt + SWING_LEAD - FLIGHT);
      if (phase === 'coming' && clock > FLIGHT + 0.07) {
        // Past the bat: nothing left but the stumps.
        const late = swungAt === null ? null : swungAt + SWING_LEAD - FLIGHT;
        if (late === null || late < 0 || clock > FLIGHT + WINDOWS.run) {
          phase = 'missed';
          judged = { runs: 0, out: true, metres: null, timing: late === null ? 'none' : late < 0 ? 'early' : 'late' };
          events.onShot(judged);
          events.onNoise('bowled');
          shake = 0.5;
        }
      }
    } else if (phase === 'hit') {
      speed.y -= 9.8 * dt;
      ball.position.addScaledVector(speed, dt);
      ball.rotation.x += dt * 26;
      if (ball.position.y < 0.08) {
        ball.position.y = 0.08;
        speed.y = Math.abs(speed.y) * 0.42;
        speed.multiplyScalar(0.86);
      }
      trailAt.copyWithin(3, 0, (TRAIL - 1) * 3);
      ball.position.toArray(trailAt, 0);
      drawTrail();
      if (clock > FLIGHT + (judged!.runs === 6 ? 3.1 : 2.4)) nextBall(RUN_UP);
    } else {
      broken = Math.min(1, broken + dt * 2.2);
      ball.position.z = Math.min(1.1, ball.position.z + dt * 9);
      ball.position.y = Math.max(0.08, ball.position.y - dt * 1.4);
      if (clock > FLIGHT + 2.2) nextBall(RUN_UP);
    }
  }

  const mix = T.MathUtils.lerp;
  const ramp = T.MathUtils.smoothstep;

  // The path of the hands and bat through a drive: time since the swing began, the angle of
  // the bat, where the hands are, and the tilt of the face. The curve through these passes
  // through the ball at SWING_LEAD and slows into a high finish.
  type Key = readonly [number, number, number, number, number, number];
  const REST: Key = [0, 0, 0.24, 1.02, 0.02, 0.2];
  const TOP: Key = [0, -1.2, 0.12, 1.22, 0.34, 0.26];
  const DRIVE: Key[] = [
    TOP,
    [SWING_LEAD, 0.05, 0.27, 1.0, -0.06, 0.13],
    [0.19, 1.1, 0.24, 1.1, -0.42, 0.02],
    [0.34, 2.05, 0.06, 1.38, -0.46, -0.24],
    [0.62, 2.72, -0.1, 1.52, -0.24, -0.5],
    [1.05, 2.62, -0.1, 1.5, -0.22, -0.48],
  ];
  const wielded = [0, 0, 0, 0, 0, 0];
  const lifted = [0, 0, 0, 0, 0, 0];

  /** A smooth curve through the keys, with no corner at any of them. */
  function along(keys: readonly Key[], t: number, out: number[]): void {
    const end = keys.length - 1;
    let k = 0;
    while (k < end - 1 && t > keys[k + 1]![0]) k += 1;
    const a = keys[k]!;
    const b = keys[k + 1]!;
    const before = keys[Math.max(0, k - 1)]!;
    const after = keys[Math.min(end, k + 2)]!;
    const span = b[0] - a[0];
    const u = T.MathUtils.clamp((t - a[0]) / span, 0, 1);
    for (let c = 1; c < 6; c += 1) {
      const leaveA = k === 0 ? 0 : ((b[c]! - before[c]!) / (b[0] - before[0])) * span;
      const arriveB = k + 1 === end ? 0 : ((after[c]! - a[c]!) / (after[0] - a[0])) * span;
      out[c] =
        (2 * u ** 3 - 3 * u ** 2 + 1) * a[c]! + (u ** 3 - 2 * u ** 2 + u) * leaveA + (3 * u ** 2 - 2 * u ** 3) * b[c]! + (u ** 3 - u ** 2) * arriveB;
    }
  }

  const target = newPose();
  /** Bodies have weight: hips, chest and head arrive a moment after they are asked to. */
  function follow3(at: T.Vector3, to: T.Vector3, rate: number): void {
    at.lerp(to, tick > 0 ? 1 - Math.exp(-rate * tick) : posed ? 0 : 1);
  }
  let posed = false;

  function poseBatter(): void {
    const now = performance.now() / 1000;
    const lift = T.MathUtils.smootherstep(clock, -0.25, 0.8);
    for (let c = 1; c < 6; c += 1) lifted[c] = mix(REST[c]!, TOP[c]!, lift);
    if (clock < -0.3 && !still) lifted[1]! -= Math.max(0, Math.sin(now * 5.2)) ** 3 * 0.12; // tapping the crease

    let drive = 0; // how far the weight has gone into the shot
    let back = 0;
    if (swungAt !== null) {
      const t = clock - swungAt;
      along(DRIVE, t, wielded);
      // A swing that began before the bat was fully raised starts from where the bat was.
      const early = (1 - T.MathUtils.smootherstep(swungAt, -0.25, 0.8)) * (1 - T.MathUtils.smoothstep(t, 0, SWING_LEAD));
      for (let c = 1; c < 6; c += 1) wielded[c] = mix(wielded[c]!, lifted[c]!, early);
      drive = T.MathUtils.smootherstep(t, 0, 0.42);
      back = T.MathUtils.smootherstep(t, 1.15, 2.25);
    } else {
      for (let c = 1; c < 6; c += 1) wielded[c] = lifted[c]!;
      if (phase === 'missed') back = T.MathUtils.smootherstep(clock, FLIGHT + 0.5, FLIGHT + 1.8);
    }
    for (let c = 1; c < 6; c += 1) wielded[c] = mix(wielded[c]!, REST[c]!, back);
    drive *= 1 - back;
    const load = lift * (1 - drive) * (1 - back);
    const step = T.MathUtils.smootherstep(clock, 0.62, 1.14) * (1 - back);

    const breathe = still ? 0 : Math.sin(now * 1.5) * 0.007;
    target.hip.set(-0.4 + drive * 0.03, 0.88 + breathe - step * 0.035 + drive * 0.03, 0.05 + load * 0.05 - step * 0.17 - drive * 0.1);
    target.chest.set(-0.2 - drive * 0.1 + load * 0.02, 1.33 + breathe - step * 0.03 + drive * 0.07, 0.04 + load * 0.08 - step * 0.2 - drive * 0.12);
    target.facing.set(1, 0, load * 0.28 - 0.2 - drive * 1.7).normalize();
    // Eyes on the ball, wherever it goes.
    target.look.subVectors(ball.position, batter.pose.chest).setY(ball.position.y - 1.6).normalize();
    if (target.look.z > -0.25) target.look.set(0.3, -0.35, -0.8);
    target.footL.set(-0.26, 0.075 + Math.sin(Math.PI * step) * 0.07 * (1 - back), mix(-0.17, -0.55, step));
    target.footR.set(-0.33, 0.075 + drive * 0.035, 0.29 - drive * 0.08);

    const p = batter.pose;
    follow3(p.hip, target.hip, 15);
    follow3(p.chest, target.chest, 17);
    follow3(p.facing, target.facing, 14);
    follow3(p.look, target.look, 9);
    follow3(p.footL, target.footL, 22);
    follow3(p.footR, target.footR, 14);

    bat.position.set(wielded[2]!, wielded[3]!, wielded[4]!);
    bat.rotation.set(wielded[1]!, 0, wielded[5]!);
    bat.updateMatrixWorld();
    bat.localToWorld(p.handL.set(0, -0.07, 0));
    bat.localToWorld(p.handR.set(0, -0.2, 0));
    batter.apply();
    posed = true;
  }

  // The bowler's legs are driven by the ground he covers, so his feet do not slide.
  const MARK = -17.35 - RUN_UP * RUN_SPEED;
  let bowlerAt = MARK;
  let gait = 0;
  let stridePace = 0;
  let turned = 0; // 0 faces the batter, 1 faces his mark
  const bowling = newPose();

  function poseBowler(): void {
    let wanted = MARK;
    let top = 4.7;
    if (clock < 1) {
      wanted = clock < 0 ? -17.35 + clock * RUN_SPEED : -17.35 + 2.5 * (1 - (1 - clock) ** 2);
      top = 9;
    }
    if (clock < -RUN_UP) wanted = MARK;
    const before = bowlerAt;
    if (still) bowlerAt = -15;
    else bowlerAt += T.MathUtils.clamp(wanted - bowlerAt, -top * tick, top * tick);
    const pace = tick > 0 ? (bowlerAt - before) / tick : 0;
    const strideBefore = Math.floor(gait / Math.PI);
    gait += Math.abs(bowlerAt - before) / 0.44;
    if (clock < 0 && Math.floor(gait / Math.PI) !== strideBefore) events.onNoise('step');
    const leaving = clock > 1.05 && bowlerAt > MARK + 0.6;
    turned += ((leaving ? 1 : 0) - turned) * Math.min(1, tick * 6);

    stridePace += (Math.abs(pace) - stridePace) * (tick > 0 ? 1 - Math.exp(-9 * tick) : 0);
    const run = ramp(stridePace, 0.2, 4);
    const act = ramp(clock, -0.34, -0.14) * (1 - ramp(clock, 0.3, 0.6));
    const legs = run * (1 - act);
    const yaw = turned * Math.PI;
    const ahead = new T.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const right = new T.Vector3(-ahead.z, 0, ahead.x);
    const bob = (1 - Math.cos(gait * 2)) * 0.028 * legs;
    const spot = (out: T.Vector3, r: number, y: number, f: number): T.Vector3 =>
      out.set(0.56, y, bowlerAt).addScaledVector(right, r).addScaledVector(ahead, f);

    const p = bowler.pose;
    const leap = Math.sin(Math.PI * ramp(clock, -0.36, -0.06)) * 0.14;
    spot(p.hip, 0, 0.9 + bob + leap - act * 0.05, 0);
    spot(p.chest, 0, 1.36 + bob + leap - act * 0.05, 0.05 + legs * 0.09 + ramp(clock, -0.08, 0.25) * act * 0.24);
    p.facing.copy(ahead).addScaledVector(right, act * (1 - ramp(clock, -0.12, 0.04)) * 0.8).normalize();
    p.look.copy(ahead).setY(-0.08);

    const swing = Math.sin(gait);
    const lift = Math.cos(gait);
    const foot = (out: T.Vector3, r: number, sign: 1 | -1, planted: number): void => {
      spot(out, r, 0.075 + Math.max(0, lift * sign) ** 1.6 * 0.3 * legs + leap, swing * sign * 0.44 * legs);
      spot(foothold, r * 0.7, 0.075 + leap * (sign > 0 ? 0.3 : 1), planted);
      out.lerp(foothold, act);
    };
    foot(p.footL, -0.1, 1, 0.5);
    foot(p.footR, 0.1, -1, -0.42);

    // Running arms pump against the legs.
    spot(p.handR, 0.25, 1.05 + swing * 0.12 * legs - (1 - legs) * 0.22, 0.12 * legs + swing * 0.3 * legs);
    spot(p.handL, -0.25, 1.05 - swing * 0.12 * legs - (1 - legs) * 0.22, 0.12 * legs - swing * 0.3 * legs);

    // The bowling arm is one straight wheel: down, back, over the top at release, and through.
    const wheel = mix(0.5, Math.PI * 1.04, ramp(clock, -0.4, 0.0)) + T.MathUtils.smootherstep(clock, -0.03, 0.42) * 2.1;
    spot(bowling.handR, 0.22, 1.36 + leap - Math.cos(wheel) * 0.62, 0.06 - Math.sin(wheel) * 0.6);
    const front = ramp(clock, -0.34, -0.2) * 2.75 - ramp(clock, -0.14, 0.12) * 2.3;
    spot(bowling.handL, -0.22, 1.36 + leap - Math.cos(front) * 0.5, 0.05 + Math.sin(front) * 0.5);
    p.handR.lerp(bowling.handR, act);
    p.handL.lerp(bowling.handL, act);
    bowler.apply();
    if (clock < 0) ball.position.copy(p.handR).addScaledVector(ahead, 0.03).setY(p.handR.y + mix(-0.05, 0.06, act));
  }
  const foothold = new T.Vector3();

  // ---------- camera ----------
  let lens = 43;
  let squeeze = 0; // the lens closes in as the bowler does, and opens as the ball flies
  const from = new T.Vector3();
  const to = new T.Vector3();
  const pointer = new T.Vector2();
  const lean = new T.Vector2();
  const onPointer = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse') pointer.set((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1);
  };
  window.addEventListener('pointermove', onPointer, { passive: true });
  function placeCamera(dt: number): void {
    stage += (stageWanted - stage) * Math.min(1, dt * 4.5);
    if (still || Math.abs(stageWanted - stage) < 0.0005) stage = stageWanted;
    const i = Math.min(VIEWS.length - 2, Math.floor(stage));
    const k = ease(stage - i);
    from.lerpVectors(VIEWS[i]!.from, VIEWS[i + 1]!.from, k);
    to.lerpVectors(VIEWS[i]!.to, VIEWS[i + 1]!.to, k);

    // At the crease the eyes follow a struck ball.
    const atCrease = 1 - T.MathUtils.smoothstep(stage, 0.05, 0.4);
    const wanted = phase === 'hit' && clock > 0 ? ball.position : VIEWS[0]!.to;
    follow.lerp(wanted, Math.min(1, dt * (phase === 'hit' ? 2.6 : 1.7)));
    if (!still) to.lerp(follow, atCrease * 0.42);

    shake = Math.max(0, shake - dt * 3.5);
    camera.position.copy(from);
    if (!still) {
      camera.position.x += Math.sin(performance.now() / 23) * 0.022 * shake * atCrease;
      camera.position.y += Math.cos(performance.now() / 19) * 0.018 * shake * atCrease;
    }
    if (!still) {
      // The camera is held by a person: it breathes a little, and leans with the pointer.
      lean.lerp(pointer, Math.min(1, dt * 2.5));
      const t = performance.now() / 1000;
      const reach = stage > 3.2 ? 3 : 0.22;
      camera.position.x += Math.sin(t * 0.42) * 0.035 + lean.x * reach;
      camera.position.y += Math.sin(t * 0.57) * 0.022 - lean.y * reach * 0.4;
    }
    const tension = phase === 'coming' ? T.MathUtils.smoothstep(clock, -RUN_UP, FLIGHT * 0.8) * atCrease : 0;
    squeeze += (tension - squeeze) * Math.min(1, dt * 1.8);
    camera.fov = lens - squeeze * (still ? 0 : 6);
    camera.lookAt(to);

    // Words sit on the left of a wide screen and the foot of a tall one, so the picture
    // moves right or up to make room.
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const middle = T.MathUtils.smoothstep(stage, 0.3, 0.8) * (1 - T.MathUtils.smoothstep(stage, 3.3, 3.9));
    const wide = w > h;
    const crease = playing ? 0 : 1 - T.MathUtils.smoothstep(stage, 0.1, 0.6);
    const x = wide ? -w * (0.2 * middle + 0.17 * crease) : 0;
    const y = wide ? 0 : h * (0.17 * middle + 0.1 * crease);
    camera.setViewOffset(w, h, x, y, w, h);
  }

  function poseScenery(now: number): void {
    // The scenes further down are scrubbed by the scroll itself, not by a timer.
    hero.visible = stage > 0.15 && stage < 1.9;
    hero.rotation.set(0.15 + stage * 0.5, stage * 3.4 + (still ? 0 : now / 6000), 0.6);
    tins.visible = stage > 1.1 && stage < 2.9;
    const near = T.MathUtils.smoothstep(stage, 1.45, 2.1);
    plates.forEach((p, i) => {
      const turn = T.MathUtils.clamp(near * 1.7 - i * 0.3, 0, 1);
      p.group.rotation.x = (1 - turn) * -Math.PI * 0.9;
      const chosen = i === 1 ? T.MathUtils.smoothstep(stage, 1.86, 1.99) : 0;
      p.group.position.z = chosen * 0.6;
      p.group.position.y = chosen * 0.16;
      p.face.color.setRGB(1, 1 - chosen * 0.35, 1 - chosen * 0.92);
    });
    const scrubbed = T.MathUtils.smoothstep(stage, 2.72, 3.3);
    const atStumps = stage > 2 && stage < 3.5;
    breakWicket(wicket, atStumps ? scrubbed : broken);
    // The close-ups have the ground to themselves; play goes on in the first and last scenes.
    const inPlay = stage < 1.4 || stage > 3.5;
    for (const thing of [bat, ball, batter.group, bowler.group]) thing.visible = inPlay;
    trail.visible = inPlay && trailMaterial.opacity > 0.005;
  }

  // ---------- loop ----------
  let frame = 0;
  let before = performance.now();
  let onScreen = true;
  let quality = Math.min(window.devicePixelRatio || 1, small ? 1.75 : 1.25);
  let slowFrames = 0;
  let frames = 0;
  let width = 0;
  let height = 0;

  function resize(): void {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    renderer.setPixelRatio(quality);
    renderer.setSize(width, height, false);
    lens = width > height ? 43 : 56;
    // A tall screen sees less to each side, so it stands further back and straighter.
    if (width > height) VIEWS[0]!.from.set(1.05, 1.8, 4.5);
    else VIEWS[0]!.from.set(0.62, 2, 5.4);
    tins.scale.setScalar(width > height ? 1 : 0.68); // all three fit across a phone
    camera.aspect = width / Math.max(1, height);
    camera.updateProjectionMatrix();
    if (ready && (still || paused)) draw(0);
  }

  function draw(dt: number): void {
    tick = 0;
    if (dt > 0 && (stage < 1.4 || stage > 3.5)) step(dt);
    poseBatter();
    poseBowler();
    excitement = Math.max(0, excitement - dt * 0.55);
    ground.cheer(still ? 0 : Math.max(excitement, stage > 3.4 ? 0.12 : 0), performance.now() / 1000);
    if (phase === 'hit') {
      // Faint off the bat, clearest in the air, gone before the next ball.
      const flown = clock - FLIGHT;
      trailMaterial.opacity = (judged!.runs >= 4 ? 0.34 : 0.1) * T.MathUtils.smoothstep(flown, 0.08, 0.5) * (1 - T.MathUtils.smoothstep(flown, 1.5, 2.3));
    }
    showFireworks(dt);
    const sparkling = sparks.material as T.PointsMaterial;
    if (sparkling.opacity > 0) {
      sparkling.opacity = Math.max(0, sparkling.opacity - dt * 1.9);
      sparkGo.forEach((go, i) => {
        go.y -= 6 * dt;
        sparkAt[i * 3] = sparkAt[i * 3]! + go.x * dt;
        sparkAt[i * 3 + 1] = sparkAt[i * 3 + 1]! + go.y * dt;
        sparkAt[i * 3 + 2] = sparkAt[i * 3 + 2]! + go.z * dt;
      });
      sparkGeometry.attributes.position!.needsUpdate = true;
    }
    frames += 1;
    if (!renderer.shadowMap.autoUpdate && frames % 3 === 0) renderer.shadowMap.needsUpdate = true;
    placeCamera(dt);
    poseScenery(performance.now());
    renderer.render(scene, camera);
  }

  function loop(now: number): void {
    frame = 0;
    const real = (now - before) / 1000;
    // Sixty a second is smooth. A faster screen would only spend battery on the rest.
    if (real < 0.0105) {
      run();
      return;
    }
    before = now;
    draw(Math.min(0.05, Math.max(0.001, real)));
    // A phone that cannot keep up gets fewer pixels, not fewer frames.
    slowFrames = frames > 60 && real > 0.026 && real < 0.5 ? slowFrames + 1 : Math.max(0, slowFrames - 0.5);
    if (slowFrames > 25 && quality > 0.5) {
      quality = Math.max(0.5, quality * 0.75);
      slowFrames = 0;
      // Turning shadows off would rebuild every material and freeze the page, so they
      // are drawn less often instead.
      renderer.shadowMap.autoUpdate = quality > 0.9;
      resize();
    }
    run();
  }

  function run(): void {
    const should = ready && onScreen && !document.hidden && !paused && !still;
    if (should && !frame) frame = requestAnimationFrame(loop);
    if (!should && frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  }
  function wake(): void {
    before = performance.now();
    run();
  }

  const watcher = new IntersectionObserver(([entry]) => {
    onScreen = entry?.isIntersecting ?? true;
    wake();
  });
  watcher.observe(canvas);
  const sizer = new ResizeObserver(resize);
  sizer.observe(canvas);
  document.addEventListener('visibilitychange', wake);

  nextBall(RUN_UP + 0.3);
  if (still) {
    // Reduced motion: one held moment, just before bat meets ball.
    clock = FLIGHT * 0.9;
    delivery(clock);
  }
  // The driver prepares every material in the background. The page stays usable, and the
  // ground fades in once the first frame can be drawn without a stall.
  let ready = false;
  let gone = false;
  resize();
  void renderer.compileAsync(scene, camera).then(() => {
    if (gone) return;
    ready = true;
    draw(0);
    events.onReady();
    wake();
  });

  return {
    setStage(next) {
      stageWanted = T.MathUtils.clamp(next, 0, VIEWS.length - 1);
      if (ready && (still || paused)) draw(0);
    },
    setPlaying(next) {
      playing = next;
      still = reducedMotion && !next;
      paused = paused && !next;
      nextBall(RUN_UP + 0.5);
      wake();
    },
    swing() {
      // One swing a ball, and none while the bowler is still running in.
      if (playing && phase === 'coming' && swungAt === null && clock > 0.25) {
        swungAt = clock;
        events.onNoise('swing');
      }
    },
    setPaused(next) {
      paused = next;
      wake();
    },
    dispose() {
      gone = true;
      ready = false;
      cancelAnimationFrame(frame);
      paused = true;
      watcher.disconnect();
      sizer.disconnect();
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('pointermove', onPointer);
      scene.traverse((o) => {
        const m = o as T.Mesh;
        m.geometry?.dispose();
        for (const mat of [m.material].flat()) {
          if (!mat) continue;
          (mat as T.MeshStandardMaterial).map?.dispose();
          mat.dispose();
        }
      });
      renderer.dispose();
    },
  };
}
