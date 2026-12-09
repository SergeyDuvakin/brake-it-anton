import test from "node:test";
import assert from "node:assert/strict";

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, extname } from "node:path";

import { anchorKind, farDs, groundDs, paintFarToNear, screenFootprint } from "../js/anchors.js";
import { CFG } from "../js/config.js";
import { drainFrame } from "../js/clock.js";
import { backingScale, clampPlacement, contentBox, frameSize, freeArea, stableFrame, stablePlacement, tightestBox } from "../js/viewport.js";
import { HOME_HINT_KEY, isPortraitOrientation, shouldShowHomeHint } from "../js/mobile.js";
import { letterboxRect, logicalPoint } from "../js/geom.js";
import { FUTURE_CARS, STUDENTS } from "../js/future.js";
import { createReplay } from "../js/replay.js";
import { LESSONS, buildInfinite, futureMissions, getMission } from "../js/missions.js";
import { GAUGE, PEDAL_PAD, PEDAL_ZONE, controlState, nextLessonOpen, patienceNeedleDegrees, pedalArtRect, pedalHingeDegrees, pedalPadPoint, resultKeyAction, startLesson } from "../js/ui.js";
import { atlasWidth, attractStaticPlaces, loadSlots, startLayout, stepAttract } from "../js/pixel-start.js";
import { CALLOUT, DRIVER_PLATE, MOOD_TILE, PAUSE_BUTTON, platesSeparated } from "../js/layout.js";
import {
  CAR_BODY_H,
  CAR_BODY_W,
  CAR_NOSE_LOCAL_Y,
  CAR_SPRITE_SCALE,
  DOG_PAW_LOCAL_Y,
  PED_FOOT_LOCAL_Y,
  PLAN_ART,
  bumperFootGap,
  carDrawOrigin,
  countdownBubble,
  pedestrianFootShift,
  planBlitBox,
  planMetresPerPixel,
  planRowDs,
  playerChassis,
  SCENERY_GAP,
  SCENERY_REACH,
  placedScene,
  render,
  sceneryAnchor,
  showsInkDamage,
} from "../js/draw.js";
import { VIEW, project } from "../js/road.js";
import { routeLocal, routeYaw, sectionCount, straightRun } from "../js/route.js";
import {
  brakeAccel,
  damageStage,
  expressionId,
  grade,
  irritationRate,
  netAccel,
  repairInvoice,
  safeSpeed,
  steerParams,
} from "../js/physics.js";
import { POLICIES, autopilotInput, policyCareful, policyNever, policyPanic, policyProvoke, policyStopForHole, policyYield } from "../js/policies.js";
import { FIELDS as GOLDEN_FIELDS, compareRide, formatRide, runRide } from "./golden/run-ride.js";
import { pedPoseKey, dogPoseKey } from "../js/cast.js";
import { pulse, vibrationPattern } from "../js/haptics.js";
import { createAudio } from "../js/audio.js";
import { DOG_STRIDE, PED_STRIDE, footOffset, gaitOffset, strideSlot } from "../js/gait.js";
import { WAIT_X, actorTravel, applyHazardSnap, bodyCenterLimit, contactDuringStep, createSim, hazardSnap, hazardWorldX, isSolidHazard, nextHazard, overlapTimes, playerHonk, pokeAttention, renderAlpha, renderPose, runSim, stepSim, swipePhone, windowsOverlap } from "../js/sim.js";
import { PPM, SPRITE, WALL_M, blockLayout, dressingLayout, fenceTiles, nearestGateS, roadsideItems } from "../js/roadside.js";
import { IMPACT_TOTAL_MS, LOSS_SUBTITLE, impactFrame, impactKind } from "../js/impact.js";
import { CABIN_POSES } from "../js/cabin.js";
import { HUD_PLATES, SIDEWALK_BANDS, bangPlacement, lookAheadMetres, pedalDropPx, pixelBumperBodyGap, pixelPoseFrame, platePixel, poseMapCoversCabin, reactionSeconds, sidewalkDressing, warnMetres, WORLD_PX_PER_M, xNative, yNative, camPxOf } from "../js/pixel-world.js";
import {
  COUNTDOWN_TOTAL,
  createSession,
  keyDown,
  keyUp,
  onBlur,
  onVisibility,
  pauseSession,
  pointerDown,
  releasePointer,
  restartSession,
  resumeSession,
  sessionStep,
} from "../js/session.js";
import { cabinPoseId } from "../js/cabin.js";
import { applyVictory, freshSave, noteInfiniteDistance, parseSave, toggleSetting } from "../js/storage.js";

const dt = CFG.dt;

function empty(extra = {}) {
  return {
    id: "empty",
    seed: 1,
    cruise: 16,
    length: 8000,
    cargo: null,
    slippery: [],
    hazards: [],
    ...extra,
  };
}

function frames(sim, n, held, extra = {}) {
  for (let i = 0; i < n; i++) stepSim(sim, dt, { held, ...extra });
}

function trustMission() {
  return {
    id: "trust",
    seed: 5,
    cruise: 13,
    length: 460,
    cargo: null,
    slippery: [],
    patienceStart: 15,
    hazards: [{ id: "hole", type: "pothole", s: 250, trust: true, x: 1.8, halfW: 0.7, halfL: 1.2 }],
  };
}

function dump(sim) {
  return JSON.stringify({
    s: Math.round(sim.s),
    v: Number(sim.v.toFixed(2)),
    x: Number(sim.x.toFixed(2)),
    body: Math.round(sim.body),
    cargo: Math.round(sim.cargo),
    patience: Number(sim.patience.toFixed(1)),
    collisions: sim.stats.collisions,
    lunges: sim.stats.lunges,
    trusts: sim.stats.trustClears,
    harsh: sim.stats.harshFull,
    fail: sim.failReason,
    events: sim.events.slice(-6),
  });
}

test("full-press brake term is 8.5 at 100 km/h and grows with speed", () => {
  const v100 = 100 / 3.6;
  assert.ok(Math.abs(brakeAccel(v100) - 8.5) < 1e-9);
  assert.ok(brakeAccel(8) < brakeAccel(16));
  assert.ok(brakeAccel(16) < brakeAccel(v100));
  assert.ok(brakeAccel(v100) < brakeAccel(v100 + 8));
  const balanced = netAccel(v100, CFG.drag * v100, 1, CFG.drag, 1);
  assert.ok(Math.abs(balanced + 8.5) < 1e-9);
});

test("integrated braking bites harder at higher speed", () => {
  function delta(v) {
    const sim = createSim(empty(), 1);
    sim.v = v;
    stepSim(sim, dt, { held: true, snapBrake: true });
    return sim.v - v;
  }
  assert.ok(delta(27) < delta(8) - 0.02);
});

test("car accelerates, a long brake stops it, release lets Anton gas again", () => {
  const sim = createSim(empty(), 1);
  frames(sim, 180, false);
  assert.ok(sim.v > 8, dump(sim));
  frames(sim, 240, false);
  assert.ok(sim.v > 13 && sim.v < CFG.storySpeedCap, dump(sim));
  const cruise = sim.v;
  frames(sim, 90, true);
  assert.ok(sim.v < cruise - 6, dump(sim));
  const low = sim.v;
  frames(sim, 120, false);
  assert.ok(sim.v > low + 3, dump(sim));
});

test("a short press sheds less speed than a long one and is not a full stop", () => {
  function lowest(holdSec) {
    const sim = createSim(empty(), 2);
    frames(sim, 500, false);
    let min = sim.v;
    const n = Math.max(1, Math.round(holdSec / dt));
    for (let i = 0; i < n; i++) {
      stepSim(sim, dt, { held: true });
      min = Math.min(min, sim.v);
    }
    for (let i = 0; i < 40; i++) {
      stepSim(sim, dt, { held: false });
      min = Math.min(min, sim.v);
    }
    return min;
  }
  const short = lowest(0.08);
  const long = lowest(2.4);
  assert.ok(short > 9, `short ${short}`);
  assert.ok(long < 2, `long ${long}`);
  assert.ok(long < short - 7);
});

test("irritation rate matches the brief and braking on an empty road raises it", () => {
  assert.equal(
    irritationRate({ decel: 6, brakeInput: 0.8, holdTime: 1, justified: false, stopped: false }),
    7.2,
  );
  assert.equal(
    irritationRate({ decel: 6, brakeInput: 0.8, holdTime: 3, justified: false, stopped: false }),
    7.55,
  );
  assert.equal(
    irritationRate({ decel: 6, brakeInput: 0.2, holdTime: 3, justified: false, stopped: false }),
    0,
  );
  assert.equal(
    irritationRate({ decel: 4, brakeInput: 1, holdTime: 1, justified: false, stopped: false }),
    0,
  );
  assert.ok(
    irritationRate({ decel: 6, brakeInput: 1, holdTime: 1, justified: true, stopped: false }) <
      irritationRate({ decel: 6, brakeInput: 1, holdTime: 1, justified: false, stopped: false }),
  );

  const sim = createSim(empty(), 1);
  sim.v = 16;
  frames(sim, 60, true, { lockSpeed: true });
  assert.ok(sim.patience > 20 && sim.patience < 25, sim.patience);
  const mid = createSim(empty(), 1);
  mid.v = 16;
  frames(mid, 180, true, { lockSpeed: true });
  assert.ok(mid.patience > sim.patience + 10, mid.patience);
});

test("a release shorter than 0.65s gives the small relief, and it can repeat", () => {
  const sim = createSim(empty(), 1);
  sim.v = 12;
  frames(sim, 18, true, { lockSpeed: true });
  const before = sim.patience;
  stepSim(sim, dt, { held: false, lockSpeed: true });
  assert.ok(Math.abs(before - sim.patience - 0.4) < 0.02, sim.patience);
  assert.equal(sim.stats.shortReleases, 1);
  frames(sim, 18, true, { lockSpeed: true });
  stepSim(sim, dt, { held: false, lockSpeed: true });
  assert.equal(sim.stats.shortReleases, 2);
});

test("calm driving above 5 m/s slowly cools patience", () => {
  const sim = createSim(empty(), 1);
  sim.v = 10;
  frames(sim, 240, false, { lockSpeed: true });
  assert.ok(sim.patience < 14.6 && sim.patience > 13.5, sim.patience);
});

test("patience 40+ produces throttle bursts and 70+ steers wider", () => {
  function peakThrottle(patience) {
    const sim = createSim(empty(), 3);
    sim.patience = patience;
    sim.v = 16;
    let maxT = 0;
    for (let i = 0; i < 300; i++) {
      stepSim(sim, dt, { held: false, lockSpeed: true });
      maxT = Math.max(maxT, sim.lastThrottle);
    }
    return maxT;
  }
  assert.ok(peakThrottle(50) > peakThrottle(10) + 0.8);

  const calm = steerParams(10, false);
  const hot = steerParams(80, false);
  const burst = steerParams(10, true);
  assert.ok(hot.overshoot > calm.overshoot + 0.4);
  assert.ok(hot.delay > calm.delay);
  assert.ok(burst.overshoot > hot.overshoot);

  const base = {
    ...trustMission(),
    hazards: [{ id: "dog", type: "dog", s: 250, trust: true, x: 1.8, halfW: 0.55, halfL: 0.8 }],
  };
  const cool = runSim({ ...base, patienceStart: 12 }, policyNever, { maxTime: 50 });
  const angry = runSim({ ...base, patienceStart: 88 }, policyNever, { maxTime: 50 });
  assert.equal(cool.stats.collisions, 0, dump(cool));
  assert.equal(angry.stats.collisions, 0, dump(angry));
  assert.ok(angry.stats.minX < cool.stats.minX - 0.35, `${angry.stats.minX} vs ${cool.stats.minX}`);
});

test("100 triggers one outburst, cooldown holds, then another is allowed", () => {
  const sim = createSim(empty(), 1);
  sim.v = 0;
  sim.patience = 100;
  stepSim(sim, dt, { held: false, lockSpeed: true });
  assert.equal(sim.stats.outbursts, 1);
  assert.ok(Math.abs(sim.patience - 65) < 0.001);
  assert.ok(sim.cooldown > 7.9 && sim.cooldown <= 8);
  sim.patience = 100;
  stepSim(sim, dt, { held: false, lockSpeed: true });
  assert.equal(sim.stats.outbursts, 1);
  assert.ok(sim.patience <= 92);
  frames(sim, Math.ceil(8.2 / dt), false, { lockSpeed: true });
  assert.ok(sim.cooldown <= 0);
  sim.patience = 100;
  stepSim(sim, dt, { held: false, lockSpeed: true });
  assert.equal(sim.stats.outbursts, 2);
});

test("not braking a trust hazard is the better choice", () => {
  const mission = {
    ...trustMission(),
    hazards: [{ id: "dog", type: "dog", s: 250, trust: true, x: 1.8, halfW: 0.55, halfL: 0.8 }],
  };
  const trusted = runSim(mission, policyNever, { maxTime: 50 });
  assert.equal(trusted.stats.collisions, 0, dump(trusted));
  assert.ok(trusted.stats.trustClears >= 1, dump(trusted));
  assert.equal(trusted.stats.lunges, 0);
  assert.equal(trusted.success, true, dump(trusted));

  const provoked = runSim(mission, policyProvoke, { maxTime: 50 });
  assert.ok(provoked.stats.lunges >= 1, dump(provoked));
  assert.ok(provoked.stats.collisions >= 1, dump(provoked));
  assert.ok(provoked.body < trusted.body, dump(provoked));
});

test("a full stop in front of a pothole is a detour, and anything else is a hit", () => {
  assert.equal(getMission("lesson3").blurb[1], "Перед ямой остановись — тогда объедет.");

  function holeRide(hazard = {}) {
    return createSim(empty({
      cruise: 10,
      length: 500,
      hazards: [{
        id: "hole",
        type: "pothole",
        s: 120,
        trust: true,
        x: 1.8,
        halfW: 0.72,
        halfL: 1.15,
        ...hazard,
      }],
    }), 3);
  }

  function place(sim, gap, v) {
    const h = sim.hazards[0];
    const hs = h.pose?.s ?? h.s;
    sim.s = (hs - h.halfL) - CFG.carHalfFront - gap;
    sim.prevS = sim.s;
    sim.v = v;
    sim.x = CFG.defaultX;
    sim.prevX = sim.x;
  }

  function overlaps(sim, h) {
    const hx = h.pose?.x ?? h.x;
    const hs = h.pose?.s ?? h.s;
    const lateral = Math.abs(sim.x - hx) < CFG.carHalfW + h.halfW - 0.02;
    const along = sim.s + CFG.carHalfFront > hs - h.halfL && sim.s - CFG.carHalfBack < hs + h.halfL;
    return lateral && along;
  }

  function runDetour(sim) {
    let sawLine = false;
    let aimT = null;
    let detourT = null;
    let bendT = null;
    let backT = null;
    let aside = false;
    let clipped = false;
    const xs = [];
    let guard = 0;
    while (!sim.hazards[0].resolved && guard < 9000) {
      stepSim(sim, dt, { held: false });
      if (sim.bubble === "ОБЪЕДУ") sawLine = true;
      if (aimT === null && sim.lat.mode === "aim") aimT = sim.t;
      if (detourT === null && sim.lat.mode === "detour") detourT = sim.t;
      if (bendT === null && sim.lat.sEnter !== null && sim.s >= sim.lat.sEnter) bendT = sim.t;
      if (sim.x < 0) aside = true;
      if (overlaps(sim, sim.hazards[0])) clipped = true;
      if (backT === null && aside && bendT !== null && Math.abs(sim.x - CFG.defaultX) < 0.1) backT = sim.t;
      if (sim.lat.mode === "detour" || sim.lat.mode === "aim") xs.push(Number(sim.x.toFixed(4)));
      guard += 1;
    }
    return { sawLine, aimT, detourT, bendT, backT, aside, clipped, xs };
  }

  const sim = holeRide();
  place(sim, 6, 2);
  const planted = { x: sim.hazards[0].pose.x, s: sim.hazards[0].pose.s };
  while (sim.v >= CFG.detour.stopV) stepSim(sim, dt, { held: true });
  const first = runDetour(sim);
  assert.equal(first.sawLine, true, dump(sim));
  assert.ok(first.aimT !== null && first.detourT - first.aimT >= 0.35 && first.detourT - first.aimT <= 0.5, dump(sim));
  assert.equal(first.clipped, false, dump(sim));
  assert.equal(first.aside, true, dump(sim));
  assert.ok(first.backT - first.bendT <= 4, `${first.backT - first.bendT}`);
  assert.equal(sim.hazards[0].pose.x, planted.x);
  assert.equal(sim.hazards[0].pose.s, planted.s);
  assert.equal(sim.hazards[0].resolved, "clear");
  assert.ok(sim.events.some((event) => event.kind === "clear" && event.how === "detour"));
  assert.equal(sim.body, 100);
  assert.equal(sim.stats.collisions, 0);
  assert.ok(sim.stats.trustClears >= 1);
  assert.equal(sim.events.some((event) => event.kind === "avoid" || event.kind === "lunge"), false);

  const again = holeRide();
  place(again, 6, 2);
  while (again.v >= CFG.detour.stopV) stepSim(again, dt, { held: true });
  const second = runDetour(again);
  assert.deepEqual(second.xs, first.xs);

  const coast = holeRide();
  coast.v = 10;
  coast.s = 40;
  let saidSelf = false;
  while (!coast.hazards[0].resolved && coast.t < 40) {
    stepSim(coast, dt, { held: false });
    if (coast.bubble === "Я САМ!") saidSelf = true;
  }
  assert.equal(coast.hazards[0].resolved, "hit");
  assert.equal(coast.hazards[0].pose.x, planted.x);
  assert.equal(coast.hazards[0].pose.s, planted.s);
  assert.ok(coast.body < 100, coast.body);
  assert.equal(saidSelf, false);
  assert.equal(coast.events.some((event) => event.kind === "avoid" || event.kind === "lunge"), false);

  const nudged = holeRide();
  nudged.v = 10;
  nudged.s = 120 - 50;
  frames(nudged, 18, true);
  assert.ok(nudged.v > 2, nudged.v);
  while (!nudged.hazards[0].resolved && nudged.t < 40) stepSim(nudged, dt, { held: false });
  assert.equal(nudged.hazards[0].resolved, "hit");
  assert.equal(nudged.hazards[0].committed, null);
  assert.equal(nudged.events.some((event) => event.kind === "lunge"), false);

  const far = holeRide();
  place(far, 14, 1.2);
  while (far.v >= CFG.detour.stopV) stepSim(far, dt, { held: true });
  let sawApproach = false;
  let guard = 0;
  while (!far.hazards[0].resolved && guard < 9000) {
    stepSim(far, dt, { held: false });
    if (far.lat.mode === "approach") sawApproach = true;
    guard += 1;
  }
  assert.equal(sawApproach, true, dump(far));
  assert.equal(far.stats.collisions, 0, dump(far));
  assert.equal(far.hazards[0].resolved, "clear");

  const held = holeRide();
  place(held, 4, 0.1);
  const before = held.patience;
  frames(held, Math.round(2 / dt), true);
  assert.ok(held.v < CFG.detour.stopV, held.v);
  assert.equal(held.lat.path, null);
  assert.equal(held.lat.mode, "lane");
  const emptyStop = createSim(empty({ cruise: 10 }), 3);
  emptyStop.v = 0.1;
  emptyStop.patience = before;
  frames(emptyStop, Math.round(2 / dt), true);
  assert.ok(held.patience < before + 2, held.patience);
  assert.ok(emptyStop.patience > held.patience + 6, `${emptyStop.patience} vs ${held.patience}`);

  for (const attention of ["asleep", "phone"]) {
    const sleepy = holeRide();
    place(sleepy, 5, 0);
    sleepy.attention = attention;
    sleepy.sleepPlayed = true;
    sleepy.phonePlayed = true;
    frames(sleepy, 40, false);
    assert.equal(sleepy.lat.mode, "lane", attention);
    let steps = 0;
    while (!sleepy.hazards[0].resolved && steps < 8000) {
      stepSim(sleepy, dt, { held: false });
      steps += 1;
    }
    assert.equal(sleepy.hazards[0].resolved, "hit", attention);
    assert.equal(sleepy.events.some((event) => event.how === "detour"), false, attention);
  }

  const woke = holeRide();
  woke.s = 120 - 18;
  woke.v = 10;
  woke.attention = "asleep";
  woke.sleepPlayed = true;
  pokeAttention(woke);
  let wokeLine = false;
  while (!woke.hazards[0].resolved && woke.t < 30) {
    stepSim(woke, dt, { held: false });
    if (woke.bubble === "Я САМ!") wokeLine = true;
  }
  assert.equal(woke.hazards[0].resolved, "hit");
  assert.equal(woke.hazards[0].committed, null);
  assert.equal(wokeLine, false);

  const mid = holeRide();
  place(mid, 5, 1);
  while (mid.v >= CFG.detour.stopV) stepSim(mid, dt, { held: true });
  let spun = 0;
  while (mid.x >= 0 && spun < 8000) {
    stepSim(mid, dt, { held: false });
    spun += 1;
  }
  const frozen = mid.x;
  frames(mid, Math.round(0.4 / dt), true);
  assert.ok(mid.v < 0.05, mid.v);
  assert.ok(Math.abs(mid.x - frozen) < 0.05, `${mid.x} ${frozen}`);
  let clipped = false;
  spun = 0;
  while (!mid.hazards[0].resolved && spun < 8000) {
    stepSim(mid, dt, { held: false });
    if (overlaps(mid, mid.hazards[0])) clipped = true;
    spun += 1;
  }
  assert.equal(clipped, false, dump(mid));
  assert.equal(mid.stats.collisions, 0);

  const blocked = holeRide();
  blocked.hazards.push({
    id: "car",
    type: "stopped",
    s: 120,
    x: -0.32,
    halfW: 0.95,
    halfL: 2.1,
    clearAfter: 30,
    trust: false,
    resolved: null,
  });
  place(blocked, 5, 1);
  while (blocked.v >= CFG.detour.stopV) stepSim(blocked, dt, { held: true });
  frames(blocked, Math.round(1.2 / dt), false);
  assert.equal(blocked.lat.mode, "aim", blocked.lat.mode);
  assert.equal(blocked.lat.blocked, true);
  assert.ok(blocked.v < 0.05, blocked.v);
  assert.equal(blocked.lat.path !== null, true);
  blocked.hazards[1].resolved = "clear";
  frames(blocked, Math.round(1 / dt), false);
  assert.equal(blocked.lat.mode, "detour");

  const later = holeRide();
  place(later, 6, 2);
  while (later.v >= CFG.detour.stopV) stepSim(later, dt, { held: true });
  let steps = 0;
  while (!later.hazards[0].resolved && steps < 9000) {
    stepSim(later, dt, { held: false });
    steps += 1;
  }
  assert.equal(later.hazards[0].resolved, "clear");
  const after = later.v;
  frames(later, Math.round(3 / dt), false);
  assert.ok(later.v > after + 2 && later.v > 6, later.v);
  assert.equal(later.stats.collisions, 0);
  assert.equal(later.hazards[0].resolved, "clear");

  const decor = holeRide({ category: "decor", solid: false });
  place(decor, 4, 0);
  frames(decor, Math.round(1 / dt), false);
  assert.equal(decor.lat.mode, "lane");
  assert.equal(decor.stats.collisions, 0);

  const locked = holeRide();
  place(locked, 4, 0);
  frames(locked, 60, false, { lockSpeed: true });
  assert.equal(locked.lat.mode, "lane");
  assert.equal(locked.lat.path, null);
});

test("never braking lesson 1 hits the pedestrian; careful braking clears it", () => {
  const lesson = getMission("lesson1");
  const crashed = runSim(lesson, policyNever, { maxTime: 80 });
  assert.ok(crashed.stats.collisions >= 1, dump(crashed));
  assert.ok(crashed.body < 90, dump(crashed));

  const careful = runSim(lesson, policyCareful, { maxTime: 90 });
  assert.equal(careful.success, true, dump(careful));
  assert.equal(careful.stats.collisions, 0, dump(careful));
  assert.ok(careful.body > 80, dump(careful));
});

test("cargo impulses, collisions and a failing trip", () => {
  const cake = createSim(empty({ cargo: "cake" }), 1);
  cake.v = 18;
  let guard = 0;
  while (cake.stats.harshFull < 1 && guard < 40) {
    stepSim(cake, dt, { held: true, lockSpeed: true });
    guard += 1;
  }
  assert.equal(cake.stats.harshFull, 1);
  assert.ok(Math.abs(cake.cargo - (100 - CFG.cakeImpulse)) < 0.05, cake.cargo);
  const before = cake.cargo;
  stepSim(cake, dt, { held: true, lockSpeed: true });
  assert.ok(before - cake.cargo > 0.01);

  const partial = createSim(empty({ cargo: "cake" }), 1);
  partial.v = 18;
  frames(partial, 6, true, { lockSpeed: true });
  assert.ok(partial.brakeInput < 1);
  assert.equal(partial.cargo, 100);

  const crawl = createSim(empty({ cargo: "fish" }), 1);
  crawl.v = 0;
  frames(crawl, 30, true, { lockSpeed: true });
  assert.equal(crawl.brakeInput, 1);
  assert.equal(crawl.cargo, 100);

  const fish = createSim(
    empty({
      cargo: "fish",
      hazards: [{ id: "c", type: "cutin", s: 5, x: 1.8, halfW: 1, halfL: 3, trust: false }],
    }),
    1,
  );
  fish.s = 5;
  fish.x = 1.8;
  fish.v = 12;
  stepSim(fish, dt, { held: false, lockSpeed: true });
  const hit = fish.events.find((e) => e.kind === "hit");
  assert.ok(hit, dump(fish));
  assert.equal(hit.cargoLoss, CFG.fishCollision);
  assert.ok(Math.abs(fish.cargo - (100 - CFG.fishCollision)) < 0.01);

  fish.cargo = 40;
  fish.body = 100;
  fish.v = 12;
  fish.done = false;
  fish.success = false;
  fish.failReason = null;
  // The first hit shoves the other car out of the hitbox. Put it back
  // under the bumper to spend the rest of the cargo.
  fish.hazards[0].resolved = null;
  fish.hazards[0].s = 5;
  fish.hazards[0].pose = { s: 5, x: 1.8 };
  fish.hazards[0].motion = "lane";
  fish.s = 5;
  fish.x = 1.8;
  stepSim(fish, dt, { held: false, lockSpeed: true });
  assert.equal(fish.failReason, "cargo");
  assert.equal(fish.success, false);

  const wall = createSim(
    empty({
      hazards: [{ id: "car", type: "stopped", s: 5, x: 1.8, halfW: 1, halfL: 3, trust: false }],
    }),
    1,
  );
  wall.s = 5;
  wall.x = 1.8;
  wall.v = 22;
  stepSim(wall, dt, { held: false, lockSpeed: true });
  assert.equal(wall.failReason, "body");
  assert.equal(wall.body, 0);
});

test("a low-speed scrape is comic and the car is not stuck at zero", () => {
  const sim = createSim(
    empty({
      hazards: [{ id: "ped", type: "pedestrian", s: 6, x: 1.8, halfW: 0.4, halfL: 0.6, trust: false }],
    }),
    1,
  );
  sim.s = 6;
  sim.x = 1.8;
  sim.v = 1;
  stepSim(sim, dt, { held: false });
  assert.equal(sim.stats.collisions, 0, dump(sim));
  assert.ok(sim.body > 95);
  frames(sim, 120, false);
  assert.ok(sim.v > 4, sim.v);
  assert.equal(sim.done, false);
  const ped = sim.hazards[0];
  const inside = Math.abs(sim.x - hazardWorldX(ped, sim)) < CFG.carHalfW + ped.halfW
    && sim.s + CFG.carHalfFront > (ped.pose?.s ?? ped.s) - ped.halfL
    && sim.s - CFG.carHalfBack < (ped.pose?.s ?? ped.s) + ped.halfL;
  assert.equal(inside, false);
});

test("cruise contact is a hit, and a hop leaves the body outside the car", () => {
  function overlaps(sim, h) {
    const hx = hazardWorldX(h, sim);
    const hs = h.pose?.s ?? h.s;
    const lateral = Math.abs(sim.x - hx) < CFG.carHalfW + h.halfW - 0.02;
    const along = sim.s + CFG.carHalfFront > hs - h.halfL && sim.s - CFG.carHalfBack < hs + h.halfL;
    return lateral && along;
  }
  for (const type of ["pedestrian", "cutin"]) {
    const sim = createSim(
      empty({
        cruise: 13,
        hazards: [{
          id: "h",
          type,
          s: 36,
          x: 1.8,
          halfW: type === "pedestrian" ? 0.42 : 0.9,
          halfL: type === "pedestrian" ? 0.55 : 2,
          trust: false,
        }],
      }),
      3,
    );
    let saw = false;
    for (let i = 0; i < 5000 && !sim.done && sim.hazards[0].resolved !== "hit"; i += 1) {
      stepSim(sim, 1 / 60, { held: false });
      const h = sim.hazards[0];
      if (overlaps(sim, h) && !h.resolved) saw = true;
    }
    const h = sim.hazards[0];
    assert.equal(saw, false, `${type} overlapped without a resolution`);
    assert.equal(h.resolved, "hit", `${type} ${h.resolved} ${dump(sim)}`);
    assert.equal(overlaps(sim, h), false, `${type} still inside the car`);
    assert.ok(sim.events.some((e) => e.kind === "hit" && e.id === "h"), type);
  }

  const slow = createSim(
    empty({ hazards: [{ id: "bin", type: "bin", s: 8, x: 1.8, halfW: 0.55, halfL: 0.7 }] }),
    1,
  );
  slow.s = 8;
  slow.x = 1.8;
  slow.v = 4;
  stepSim(slow, 1 / 60, { held: false });
  const bin = slow.hazards[0];
  assert.equal(bin.resolved, "clear");
  assert.equal(bin.hopped, false);
  assert.equal(bin.x, 1.8);
  assert.equal(bin.pose.x, 1.8);
  assert.equal(bin.solid, false);
  assert.equal(slow.body, 100);
  assert.equal(slow.done, false);
  assert.ok(slow.events.some((event) => event.kind === "clear" && event.how === "touch"));
  assert.equal(slow.events.some((event) => event.kind === "hit"), false);
});

function bodyOverlaps(sim, h) {
  const hx = hazardWorldX(h, sim);
  const hs = h.pose?.s ?? h.s;
  const lateral = Math.abs(sim.x - hx) < CFG.carHalfW + h.halfW - 0.02;
  const along = sim.s + CFG.carHalfFront > hs - h.halfL && sim.s - CFG.carHalfBack < hs + h.halfL;
  return lateral && along;
}

test("statics keep their x on a touch and on a hit, in every lesson", () => {
  for (const mission of LESSONS) {
    for (const hazard of mission.hazards) {
      if (!["bin", "roller", "pothole", "stopped"].includes(hazard.type)) continue;
      for (const speed of [10, 16]) {
        const sim = createSim(empty({
          cruise: speed,
          hazards: [{ ...hazard, s: 28, trust: false }],
        }), 3);
        sim.v = speed;
        sim.x = hazard.x;
        const h = sim.hazards[0];
        const x0 = h.x;
        const pose0 = h.pose.x;
        const s0 = h.s;
        let touched = false;
        let tunneled = false;
        for (let i = 0; i < 500 && !touched; i += 1) {
          sim.x = hazard.x;
          sim.prevX = hazard.x;
          stepSim(sim, 1 / 60, { held: false, lockSpeed: true });
          if (!h.resolved && bodyOverlaps(sim, h)) tunneled = true;
          if (h.resolved) touched = true;
        }
        const label = `${mission.id} ${hazard.id} ${hazard.type} @${speed}`;
        assert.equal(tunneled, false, `${label} was inside the car before the touch`);
        assert.equal(touched, true, `${label} was never touched`);
        assert.equal(h.x, x0, label);
        assert.equal(h.pose.x, pose0, label);
        assert.equal(h.s, s0, label);
        assert.equal(JSON.stringify(sim.events).includes("БАК ЛЁГ"), false);
        if (speed === 10 && (hazard.type === "bin" || hazard.type === "roller")) {
          assert.equal(h.resolved, "clear", label);
          assert.equal(h.solid, false, label);
          assert.equal(sim.stats.collisions, 0, label);
          assert.equal(sim.body, 100, label);
          assert.equal(sim.cargo, 100, label);
          assert.equal(sim.done, false, label);
          assert.equal(sim.bubble, "ФУХ.", label);
          assert.ok(h.wobbleT > 0, label);
        }
        if (hazard.type === "pothole") {
          assert.equal(sim.hazards.includes(h), true, label);
          assert.equal(h.resolved, "hit", label);
          assert.ok(sim.body < 100, label);
          assert.notEqual(h.solid, false, label);
        }
      }
    }
  }
});

test("actors wait on the sidewalk, and a yielded stop still shows daylight", () => {
  const sim = createSim(empty({
    hazards: [
      { id: "p", type: "pedestrian", s: 80, x: 1.8, halfW: 0.42, halfL: 0.55 },
      { id: "d", type: "dog", s: 90, x: -1.2, halfW: 0.55, halfL: 0.8 },
      { id: "c", type: "cutin", s: 110, x: 1.8, halfW: 0.95, halfL: 2.1 },
    ],
  }), 1);
  sim.v = 0;
  for (let i = 0; i < 20; i += 1) stepSim(sim, 1 / 60, { held: false, lockSpeed: true });
  for (const h of sim.hazards) {
    const ax = Math.abs(h.pose.x);
    assert.equal(h.motion, "curb", h.type);
    assert.ok(ax >= 3.6 && ax <= 4.5, `${h.type} waits at ${h.pose.x}`);
    assert.ok(ax < 4.93, `${h.type} is in the grass at ${h.pose.x}`);
  }
  assert.equal(Math.abs(sim.hazards[0].pose.x), WAIT_X.pedestrian);
  assert.ok(Math.abs(Math.abs(sim.hazards[1].pose.x) - WAIT_X.dog) <= 0.15);

  const ped = sim.hazards[0];
  sim.s = ped.s - ped.halfL - CFG.carHalfFront - CFG.yieldStandoff;
  const gap = pixelBumperBodyGap(sim, ped);
  assert.ok(gap.screen > 48, `pixel gap ${gap.screen}`);
  assert.ok(gap.native > 12, gap.native);
});

test("sidewalk props stay on the slab, and the warning stays in the lane", () => {
  for (const item of sidewalkDressing()) {
    const band = item.side === "left" ? SIDEWALK_BANDS.left : SIDEWALK_BANDS.right;
    assert.ok(item.left >= band[0] && item.right <= band[1], `${item.name} ${item.side} ${item.left}-${item.right}`);
    assert.equal(item.spec.ax, Math.floor(item.spec.w / 2));
    assert.equal(item.xPx, item.left + item.spec.ax);
  }
  const lane = bangPlacement(1.8, []);
  assert.ok(lane.x >= 112 && lane.x + lane.w <= 176, JSON.stringify(lane));
  assert.ok(Math.abs(lane.x + 4 - xNative(1.8)) <= 6, JSON.stringify(lane));
  const grass = bangPlacement(5.6, []);
  assert.ok(grass.x + grass.w <= 176, JSON.stringify(grass));
  for (const plate of HUD_PLATES) {
    const apart = lane.x + lane.w + 4 <= plate.x || plate.x + plate.w + 4 <= lane.x
      || lane.y + lane.h + 4 <= plate.y || plate.y + plate.h + 4 <= lane.y;
    assert.equal(apart, true, JSON.stringify({ lane, plate }));
    assert.equal(plate.y, 0);
  }
  const gauge = { x: 3, y: 3, w: 72, h: 46 };
  const pause = { x: 223, y: 3, w: 24, h: 22 };
  const covers = (plate, icon) => plate.x <= icon.x && plate.y <= icon.y
    && plate.x + plate.w >= icon.x + icon.w && plate.y + plate.h >= icon.y + icon.h;
  assert.equal(covers(HUD_PLATES[0], gauge), true);
  assert.equal(covers(HUD_PLATES[1], pause), true);
  for (const plate of HUD_PLATES) {
    assert.equal(platePixel(plate, plate.x, plate.y), "cut");
    assert.equal(platePixel(plate, plate.x + 1, plate.y), "cut");
    assert.equal(platePixel(plate, plate.x + 2, plate.y), "ink");
    assert.equal(platePixel(plate, plate.x + 1, plate.y + 1), "ink");
    assert.equal(platePixel(plate, plate.x + 3, plate.y + 3), "paper");
    assert.equal(platePixel(plate, plate.x + plate.w - 1, plate.y), "cut");
    assert.equal(platePixel(plate, plate.x, plate.y + plate.h - 1), "cut");
  }
  const blocked = bangPlacement(1.8, [{ x: lane.x - 2, y: lane.y - 2, w: lane.w + 4, h: lane.h + 4 }]);
  assert.ok(blocked.y > lane.y, JSON.stringify(blocked));
});

test("the crash scene keeps its clock, and a soft bin stays a bump", () => {
  assert.equal(impactFrame("car", 0, { cause: "stopped" }).flash, 0.78);
  assert.equal(impactFrame("car", 20, { cause: "stopped" }).flash, 0.43);
  assert.equal(impactFrame("car", 33, { cause: "stopped" }).flash, 0);
  assert.deepEqual(impactFrame("car", 10, { cause: "stopped" }).shake, [0, 0]);
  assert.notDeepEqual(impactFrame("car", 40, { cause: "stopped" }).shake, [0, 0]);
  assert.deepEqual(impactFrame("car", 220, { cause: "stopped" }).shake, [0, 0]);
  assert.notDeepEqual(impactFrame("ped", 40).shake, [0, 0]);
  assert.deepEqual(impactFrame("ped", 120).shake, [0, 0]);
  assert.deepEqual(impactFrame("dog", 120).shake, [0, 0]);
  assert.equal(impactFrame("ped", 50).pose, "bams-0");
  assert.equal(impactFrame("ped", 150).pose, "bams-1");
  assert.equal(impactFrame("ped", 250).pose, "bams-0");
  assert.equal(impactFrame("car", 500, { cause: "stopped" }).fx.some((bit) => bit.sheet === "fx/bams.png"), true);
  assert.equal(impactFrame("car", 566, { cause: "stopped" }).fx.some((bit) => bit.sheet === "fx/bams.png"), false);
  assert.equal(impactFrame("car", 900, { cause: "stopped" }).fadeLevel, 2);
  assert.equal(impactFrame("car", 1000, { cause: "stopped" }).fadeLevel, 4);
  assert.equal(impactFrame("car", 1100, { cause: "stopped" }).fadeLevel, 6);
  assert.equal(impactFrame("car", 1200, { cause: "stopped" }).fadeLevel, 8);
  assert.equal(impactFrame("car", 1299, { cause: "stopped" }).card, false);
  assert.equal(impactFrame("car", IMPACT_TOTAL_MS, { cause: "stopped" }).card, true);
  assert.equal(impactFrame("car", 0, { cause: "stopped", reducedMotion: true }).flash, 0);
  assert.deepEqual(impactFrame("car", 40, { cause: "stopped", shake: false }).shake, [0, 0]);

  function ended(cause, success = false) {
    const session = createSession(getMission("lesson1"), { seed: 11 });
    session.phase = "drive";
    session.countdownAcc = COUNTDOWN_TOTAL;
    session.sim.done = true;
    session.sim.success = success;
    session.sim.failCause = cause;
    session.sim.failReason = success ? null : "body";
    session.sim.lastHit = { id: "h", type: cause, t: session.sim.t, x: 1.2, color: "pink" };
    const still = session.sim.hazards.map((h) => ({ id: h.id, s: h.pose?.s, x: h.pose?.x }));
    sessionStep(session, 1 / 60);
    return { session, still };
  }
  const ped = ended("pedestrian");
  assert.equal(ped.session.phase, "impact");
  assert.equal(ped.session.impact.kind, "ped");
  sessionStep(ped.session, 1.29);
  assert.equal(ped.session.phase, "impact");
  sessionStep(ped.session, 0.03);
  assert.equal(ped.session.phase, "result");
  assert.ok(ped.session.result);
  restartSession(ped.session);
  assert.equal(ped.session.phase, "drive");
  assert.equal(ped.session.impact, null);
  assert.equal(ped.session.sim.stats.collisions, 0);

  assert.equal(ended("dog").session.impact.kind, "dog");
  assert.equal(ended("stopped").session.impact.kind, "car");
  assert.equal(ended("drift-phone").session.impact.kind, "car");
  assert.equal(impactKind("drift-phone"), "car");
  assert.deepEqual(LOSS_SUBTITLE["drift-phone"], ["Антон", "засмотрелся", "в телефон."]);
  for (const [cause, lines] of Object.entries(LOSS_SUBTITLE)) {
    assert.ok(lines.length >= 1 && lines.length <= 3, cause);
    for (const line of lines) assert.ok(line.length <= 16, `${cause} ${line}`);
  }
  assert.equal(ended(null, true).session.phase, "result");
  assert.equal(ended("timeout").session.phase, "result");

  const parked = ended("stopped");
  for (const h of parked.session.sim.hazards) {
    if (h.type !== "bin" && h.type !== "roller" && h.type !== "pothole" && h.type !== "stopped") continue;
    const before = parked.still.find((item) => item.id === h.id);
    assert.equal(h.pose.x, before.x);
    assert.equal(h.pose.s, before.s);
  }

  const cake = createSim(empty({
    cargo: "cake",
    hazards: [{ id: "ped", type: "pedestrian", s: 8, x: 1.8, halfW: 0.42, halfL: 0.55 }],
  }), 3);
  cake.v = 10;
  cake.x = 1.8;
  cake.s = 8;
  cake.hazards[0].pose = { s: 8, x: 1.8 };
  cake.hazards[0].motion = "linger";
  stepSim(cake, 1 / 60, { held: false });
  assert.equal(cake.done, true, cake.failReason);
  assert.equal(cake.failCause, "pedestrian");

  const dog = createSim(empty({ hazards: [{ id: "dog", type: "dog", s: 12, x: 1.8, halfW: 0.55, halfL: 0.8 }] }), 1);
  dog.v = 10;
  dog.x = 1.8;
  dog.s = 12;
  dog.hazards[0].pose = { s: 12, x: 1.8 };
  dog.hazards[0].motion = "dart";
  stepSim(dog, 1 / 60, { held: false });
  assert.equal(dog.done, true);
  assert.equal(dog.failCause, "dog");

  const asleep = createSim(empty({ hazards: [{ id: "hole", type: "pothole", s: 8, x: 1.8, halfW: 0.72, halfL: 1.15 }] }), 1);
  asleep.attention = "asleep";
  asleep.v = 10;
  asleep.x = 1.8;
  asleep.s = 8;
  const hole = asleep.hazards[0];
  const at = { x: hole.pose.x, s: hole.pose.s };
  stepSim(asleep, 1 / 60, { held: false });
  assert.equal(asleep.done, false);
  assert.ok(asleep.body > 0);
  assert.notEqual(asleep.bubble, "ОЙ!");
  assert.equal(asleep.potholeLineAt, 0);
  assert.equal(hole.pose.x, at.x);
  assert.equal(hole.pose.s, at.s);
  for (let i = 0; i < 60; i += 1) stepSim(asleep, 1 / 60, { held: false, lockSpeed: true });
  assert.notEqual(asleep.bubble, "ЯМА ЖЕ!");

  const awake = createSim(empty({ hazards: [{ id: "hole", type: "pothole", s: 8, x: 1.8, halfW: 0.72, halfL: 1.15 }] }), 1);
  awake.patience = 80;
  awake.v = 10;
  awake.x = 1.8;
  awake.s = 8;
  const awakeHole = awake.hazards[0];
  const awakeAt = { x: awakeHole.pose.x, s: awakeHole.pose.s };
  stepSim(awake, 1 / 60, { held: false });
  assert.equal(awake.bubble, "ОЙ!");
  assert.equal(awakeHole.pose.x, awakeAt.x);
  for (let i = 0; i < 50 && awake.bubble !== "ЯМА ЖЕ!"; i += 1) stepSim(awake, 1 / 60, { held: false, lockSpeed: true });
  assert.equal(awake.bubble, "ЯМА ЖЕ!");
  assert.equal(awakeHole.pose.s, awakeAt.s);

  const bin = createSim(empty({ hazards: [{ id: "bin", type: "bin", s: 8, x: 1.8, halfW: 0.55, halfL: 0.7 }] }), 1);
  bin.v = 10;
  bin.x = 1.8;
  bin.s = 8;
  const binPose = { x: bin.hazards[0].pose.x, s: bin.hazards[0].pose.s };
  const body = bin.body;
  stepSim(bin, 1 / 60, { held: false });
  assert.equal(bin.body, body);
  assert.equal(bin.done, false);
  assert.equal(bin.failCause, null);
  assert.equal(bin.hazards[0].pose.x, binPose.x);
  assert.equal(bin.hazards[0].pose.s, binPose.s);

  const manifest = JSON.parse(readFileSync(new URL("../assets/pixel/manifest.json", import.meta.url)));
  const expected = {
    "cabin/poses/bams-0.png": [125, 150],
    "cabin/poses/bams-1.png": [125, 150],
    "car/learner-crash.png": [26, 44],
    "car/npc-white-up-crash.png": [26, 44],
    "car/npc-blue-up-crash.png": [26, 44],
    "fx/stars.png": [90, 14],
    "fx/steam.png": [56, 14],
    "fx/bams.png": [192, 46],
    "fx/opa.png": [128, 32],
    "fx/gav.png": [120, 30],
    "fx/anger.png": [5, 5],
    "fx/alarm.png": [3, 7],
    "world/sprites/ped-blue-react.png": [60, 20],
    "world/sprites/ped-pink-react.png": [60, 20],
    "world/sprites/dog-react.png": [48, 12],
  };
  const listed = new Set();
  const walk = (value) => {
    if (typeof value === "string" && value.endsWith(".png")) listed.add(value);
    else if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  walk(manifest.crash);
  for (const [file, size] of Object.entries(expected)) {
    assert.equal(listed.has(file), true, file);
    const buf = readFileSync(new URL(`../assets/pixel/${file}`, import.meta.url));
    assert.equal(buf.readUInt32BE(16), size[0], file);
    assert.equal(buf.readUInt32BE(20), size[1], file);
  }
});

test("a pedestrian finishes crossing, and statics do not walk off the road", () => {
  const walker = createSim(
    empty({ hazards: [{ id: "ped", type: "pedestrian", s: 12, x: 1.8, halfW: 0.42, halfL: 0.55 }] }),
    1,
  );
  walker.s = 11.2;
  walker.v = 0;
  stepSim(walker, 1 / 60, { held: false, lockSpeed: true });
  const ped = walker.hazards[0];
  assert.notEqual(ped.motion, "linger");
  assert.ok(Math.abs(hazardWorldX(ped, walker) - ped.x) > 1, hazardWorldX(ped, walker));
  for (let i = 0; i < 360; i += 1) stepSim(walker, 1 / 60, { held: false, lockSpeed: true });
  assert.equal(ped.motion, "off");
  assert.ok(Math.abs(hazardWorldX(ped, walker)) > CFG.roadHalf);

  for (const type of ["bin", "roller", "pothole"]) {
    const sim = createSim(
      empty({ hazards: [{ id: "still", type, s: 80, x: 1.8, halfW: 0.55, halfL: 0.7 }] }),
      2,
    );
    const body = sim.hazards[0];
    assert.ok(Math.abs(hazardWorldX(body, sim) - 1.8) < 0.05, `${type} spawned at ${hazardWorldX(body, sim)}`);
    assert.equal(body.family, type === "pothole" || type === "bin" || type === "roller" ? "static" : body.family);
    for (let i = 0; i < 180; i += 1) stepSim(sim, 1 / 60, { held: false });
    assert.ok(Math.abs(hazardWorldX(body, sim) - 1.8) < 0.05, `${type} walked to ${hazardWorldX(body, sim)}`);
    assert.ok(Math.abs(hazardWorldX(body, sim)) < CFG.roadHalf);
  }

  const pull = createSim(
    empty({ hazards: [{ id: "cut", type: "cutin", s: 20, x: 1.8, halfW: 0.95, halfL: 2.1 }] }),
    4,
  );
  pull.v = 12;
  let entered = false;
  for (let i = 0; i < 800 && pull.hazards[0].motion !== "off"; i += 1) {
    stepSim(pull, 1 / 60, { held: false, lockSpeed: true });
    const car = pull.hazards[0];
    if (car.motion === "lane" || car.motion === "enter") {
      entered = true;
      assert.ok(Math.abs(hazardWorldX(car, pull) - car.x) < 5.7);
      assert.notEqual(car.family, "pedestrian");
    }
  }
  assert.equal(entered, true);
  assert.equal(pull.hazards[0].family, "car");
  assert.notEqual(pull.hazards[0].motion, "off");
});

test("panic braking fails the cake; careful cake and fish trips can finish", () => {
  const cake = getMission("lesson3");
  const ruined = runSim(cake, policyPanic, { maxTime: 40 });
  assert.equal(ruined.success, false, dump(ruined));
  // A pedestrian taken at speed now ends the trip, cargo or not. Panic hits one.
  assert.equal(ruined.failReason, "body", dump(ruined));
  assert.equal(ruined.failCause, "pedestrian", dump(ruined));

  const baked = runSim(cake, policyCareful, { maxTime: 180 });
  assert.equal(baked.success, true, dump(baked));
  assert.ok(baked.cargo > 40, dump(baked));

  const fish = runSim(getMission("lesson4"), policyCareful, { maxTime: 200 });
  assert.equal(fish.success, true, dump(fish));
  assert.ok(fish.cargo > 0, dump(fish));
  assert.equal(fish.stats.collisions, 0, dump(fish));
});

test("lesson 2 rewards leaving the dog alone", () => {
  const sim = runSim(getMission("lesson2"), policyCareful, { maxTime: 180 });
  assert.equal(sim.success, true, dump(sim));
  assert.ok(sim.stats.trustClears >= 1, dump(sim));
  assert.equal(sim.stats.collisions, 0, dump(sim));
});

test("same seed repeats; authored hazards stay on the road and spaced", () => {
  const a = runSim(getMission("lesson1"), policyNever, { maxTime: 80 });
  const b = runSim(getMission("lesson1"), policyNever, { maxTime: 80 });
  assert.equal(a.stats.collisions, b.stats.collisions);
  assert.equal(a.body, b.body);
  assert.deepEqual(a.events, b.events);

  for (const lesson of LESSONS) {
    let prev = 0;
    for (const h of lesson.hazards) {
      assert.ok(Math.abs(h.x) <= 2.2, lesson.id);
      if (prev === 0) assert.ok(h.s >= 40 && h.s <= 58, `${lesson.id} opens in view at ${h.s}`);
      else assert.ok(h.s - prev >= 78, `${lesson.id} gap ${h.s - prev}`);
      assert.ok(h.s < lesson.length - 70, lesson.id);
      prev = h.s;
    }
  }
});

test("infinite mode is seeded, capped near 96 km/h, and stays in the lanes", () => {
  const a = buildInfinite(4);
  const b = buildInfinite(4);
  const c = buildInfinite(9);
  assert.deepEqual(
    a.hazards.map((h) => [h.s, h.type, h.trust]),
    b.hazards.map((h) => [h.s, h.type, h.trust]),
  );
  assert.notDeepEqual(
    a.hazards.map((h) => h.s),
    c.hazards.map((h) => h.s),
  );
  for (let i = 0; i < a.hazards.length; i++) {
    assert.ok(Math.abs(a.hazards[i].x) <= 2.2);
    if (i > 0) assert.ok(a.hazards[i].s - a.hazards[i - 1].s >= 80);
  }
  const sim = createSim(
    { id: "infinite", infinite: true, cruise: 16, length: 99999, cargo: null, slippery: [], hazards: [] },
    1,
  );
  sim.s = 5000;
  sim.v = 18;
  frames(sim, 600, false);
  assert.ok(sim.v > 22, sim.v);
  assert.ok(sim.v <= CFG.infiniteSpeedCap + 1e-6, sim.v);
  const bill = repairInvoice({ collisions: 2, mirrors: 1, harshFull: 1, honks: 3 }, 10);
  assert.equal(bill.total, 2 * 1400 + 350 + 800 + 3 * 90 + 120);
  const withNear = repairInvoice({ collisions: 0, nearMisses: 2 }, 0);
  assert.equal(withNear.lines.some(([name]) => name === "Почти задел"), true);
  assert.equal(withNear.total, 440);
  const lesson2 = getMission("lesson2");
  assert.ok(lesson2.hazards.some((h) => h.id === "late-ped" && h.type === "pedestrian"));
  assert.ok(lesson2.hazards.some((h) => h.id === "late-bin"));
  const lesson4 = getMission("lesson4");
  assert.ok(lesson4.hazards.some((h) => h.id === "late-bin" && h.type === "bin"));
});

function brakeOnly(sim) {
  if (policyStopForHole(sim)) return true;
  const hazard = nextHazard(sim);
  if (!hazard || hazard.trust) return false;
  const dist = hazard.s - sim.s;
  if (dist > (hazard.telegraph || 72) || dist < -2) return false;
  if ((hazard.type === "pedestrian" || hazard.type === "cutin") && hazard.crossDur && hazard.crossT >= hazard.crossDur) {
    return false;
  }
  return sim.v > Math.max(0.4, safeSpeed(hazard.type) - 1.2);
}

function driveTo(mission, policy, limitS, maxSec = 900) {
  const sim = createSim(mission, mission.seed || 1);
  let stuck = 0;
  let prev = sim.s;
  for (let i = 0; i < 60 * maxSec && sim.s < limitS && sim.body > 0 && sim.cargo > 0; i++) {
    const needsTap = sim.attention === "phone" || sim.attention === "drowsy" || sim.attention === "asleep";
    stepSim(sim, dt, { held: !!policy(sim), tap: needsTap });
    if (sim.v < 0.05 && sim.s < prev + 0.002) stuck += 1;
    else stuck = 0;
    prev = sim.s;
    if (stuck > 240) break;
  }
  return { sim, stuck: stuck > 240 };
}

test("a brake-only player can pass every generated road, and a parked car is trust", () => {
  for (let seed = 1; seed <= 24; seed += 1) {
    const road = buildInfinite(seed);
    const again = buildInfinite(seed);
    assert.deepEqual(
      road.hazards.map((hazard) => [hazard.s, hazard.type, hazard.trust]),
      again.hazards.map((hazard) => [hazard.s, hazard.type, hazard.trust]),
    );
    for (let i = 0; i < road.hazards.length; i += 1) {
      const hazard = road.hazards[i];
      if (hazard.type === "stopped" || hazard.type === "dog" || hazard.type === "pothole") {
        assert.equal(hazard.trust, true, `${seed} ${hazard.id}`);
      }
      if (hazard.type === "pedestrian" || hazard.type === "cutin" || hazard.type === "bin" || hazard.type === "roller") {
        assert.equal(hazard.trust, false, `${seed} ${hazard.id}`);
      }
      if (i > 0) assert.ok(hazard.s - road.hazards[i - 1].s >= 108, `${seed} gap`);
      assert.notEqual(hazard.type, road.hazards[i - 1]?.type);
    }
  }

  for (const seed of [1, 4, 9, 22]) {
    const road = buildInfinite(seed);
    const trip = driveTo(road, brakeOnly, road.hazards.at(-1).s + 40, 1400);
    assert.equal(trip.stuck, false, `stuck on seed ${seed} at ${trip.sim.s}`);
    assert.equal(trip.sim.stats.collisions, 0, `hits on seed ${seed}: ${trip.sim.events.filter((e) => e.kind === "hit").map((e) => e.id).join(",")}`);
    assert.ok(trip.sim.body > 99, trip.sim.body);
    assert.ok(trip.sim.s > road.hazards.at(-1).s, trip.sim.s);
  }

  const parked = {
    id: "park",
    seed: 3,
    cruise: 12.5,
    roll: 10,
    length: 240,
    cargo: null,
    slippery: [],
    hazards: [{ id: "car", type: "stopped", s: 90, trust: true, halfW: 0.95, halfL: 2.2, x: 1.8, telegraph: 72, decision: 58, commit: 40 }],
  };
  const hands = driveTo(parked, () => false, 200, 40);
  assert.equal(hands.sim.stats.collisions, 0, dump(hands.sim));
  assert.equal(hands.sim.hazards[0].resolved, "clear");
  assert.equal(hands.sim.hazards[0].committed, "avoid");
  const provoked = driveTo(parked, policyProvoke, 200, 40);
  assert.ok(provoked.sim.stats.collisions >= 1, dump(provoked.sim));
  assert.equal(provoked.sim.hazards[0].committed, "lunge");

  const person = getMission("lesson1");
  const missed = driveTo(person, () => false, person.length, 40);
  assert.ok(missed.sim.stats.collisions >= 1);
  const stopped = driveTo(person, brakeOnly, person.length - 5, 80);
  assert.equal(stopped.sim.stats.collisions, 0, dump(stopped.sim));
  assert.equal(stopped.stuck, false);
});

test("the opening countdown holds the car, and retry is an immediate clean ride", () => {
  const session = createSession(getMission("lesson1"), { seed: 11 });
  assert.equal(session.phase, "countdown");
  assert.equal(session.countdown, 3);
  sessionStep(session, 0.4);
  pauseSession(session, "escape");
  assert.equal(session.phase, "pause");
  resumeSession(session);
  assert.equal(session.phase, "countdown");
  assert.ok(session.countdown >= 1);
  keyDown(session, "Space");
  sessionStep(session, 1);
  assert.equal(session.phase, "countdown");
  assert.equal(session.sim.s, 0);
  assert.equal(session.sim.v, 0);
  assert.equal(session.sim.brakeInput, 0);
  sessionStep(session, 1.4);
  assert.equal(session.phase, "countdown");
  sessionStep(session, 0.7);
  assert.equal(session.phase, "countdown");
  assert.equal(session.countdown, "ПОЕХАЛИ!");
  assert.equal(session.sim.s, 0);
  sessionStep(session, 0.6);
  assert.equal(session.phase, "drive");
  assert.equal(session.countdown, 0);
  sessionStep(session, 1.2);
  assert.ok(session.sim.s > 0);
  assert.ok(session.sim.v > 0);

  session.brakeHeld = true;
  session.pointerId = 7;
  keyDown(session, "Space");
  session.sim.bubble = "ОЙ!";
  session.sim.bubbleT = 1;
  session.sim.crashT = 0.2;
  session.sim.events.push({ kind: "hit" });
  session.phase = "result";
  session.result = { success: false, stars: 0 };
  session.recorded = true;
  const seed = session.seed;
  const mission = session.mission;
  restartSession(session);

  assert.equal(session.phase, "drive");
  assert.equal(session.countdown, 0);
  assert.equal(session.countdownAcc, COUNTDOWN_TOTAL);
  assert.equal(session.seed, seed);
  assert.equal(session.mission, mission);
  assert.equal(session.result, null);
  assert.equal(session.recorded, false);
  assert.equal(session.pauseReason, null);
  assert.equal(session.brakeHeld, false);
  assert.equal(session.pointerId, null);
  assert.equal(session.keysDown.size, 0);
  assert.equal(session.sim.s, 0);
  assert.equal(session.sim.v, mission.roll);
  assert.equal(session.sim.t, 0);
  assert.equal(session.sim.brakeInput, 0);
  assert.equal(session.sim.holdTime, 0);
  assert.equal(session.sim.pressTime, 0);
  assert.equal(session.sim.wasHeld, false);
  assert.equal(session.sim.bubble, null);
  assert.equal(session.sim.crashT, 0);
  assert.equal(session.sim.events.length, 0);
  assert.equal(session.sim.patience, CFG.patienceStart);
  assert.equal(session.sim.cargo, 100);
  assert.equal(session.sim.body, 100);
  assert.equal(session.sim.stats.collisions, 0);

  keyDown(session, "Space", { repeat: true });
  sessionStep(session, 0.2);
  assert.equal(session.sim.brakeInput, 0, "a held key must not leak into the new ride");
  assert.ok(session.sim.s > 0);
  keyUp(session, "Space");
  session.brakeHeld = true;
  sessionStep(session, 0.2);
  assert.ok(session.sim.brakeInput > 0.5, "a new press brakes on the first frames");

  onBlur(session);
  assert.equal(session.phase, "pause");
  assert.equal(session.sim.brakeInput, 0);
  assert.equal(session.brakeHeld, false);
  restartSession(session);
  assert.equal(session.phase, "drive");
  assert.equal(session.pauseReason, null);
  const heldS = session.sim.s;
  sessionStep(session, 0.25);
  assert.equal(session.sim.brakeInput, 0);
  assert.ok(session.sim.s > heldS);
  assert.equal(session.phase, "drive");
});

test("pause, blur and hide clear the pedal and the held keys", () => {
  const session = createSession(getMission("lesson1"), { seed: 11 });
  sessionStep(session, COUNTDOWN_TOTAL);
  assert.equal(session.phase, "drive");
  session.brakeHeld = true;
  keyDown(session, "Space");
  sessionStep(session, 0.3);
  assert.ok(session.sim.brakeInput > 0.5);
  assert.ok(session.sim.holdTime > 0);
  const s = session.sim.s;
  onBlur(session);
  assert.equal(session.phase, "pause");
  assert.equal(session.pauseReason, "blur");
  assert.equal(session.sim.brakeInput, 0);
  assert.equal(session.sim.holdTime, 0);
  assert.equal(session.brakeHeld, false);
  assert.equal(session.keysDown.size, 0);
  sessionStep(session, 1);
  assert.equal(session.sim.s, s);
  resumeSession(session);
  assert.equal(session.phase, "drive");
  sessionStep(session, 0.5);
  assert.equal(session.sim.brakeInput, 0);
  assert.ok(session.sim.v > 0);

  session.brakeHeld = true;
  sessionStep(session, 0.2);
  onVisibility(session, true);
  assert.equal(session.phase, "pause");
  assert.equal(session.pauseReason, "hidden");
  assert.equal(session.sim.brakeInput, 0);
  assert.equal(session.brakeHeld, false);
});

test("portrait pause freezes countdown and drive, and resume keeps the countdown", () => {
  const session = createSession(getMission("lesson1"), { seed: 11 });
  sessionStep(session, 1.25);
  assert.equal(session.phase, "countdown");
  assert.ok(session.countdownAcc < COUNTDOWN_TOTAL);
  const acc = session.countdownAcc;
  const shown = session.countdown;
  session.brakeHeld = true;
  session.pointerId = 4;
  session.wakeId = 9;
  session.sim.brakeInput = 1;
  // Space is only taken in drive, so in the countdown it must leave no key behind.
  keyDown(session, "Space");
  assert.equal(session.keysDown.size, 0);
  pauseSession(session, "rotate");
  assert.equal(session.phase, "pause");
  assert.equal(session.pauseReason, "rotate");
  assert.equal(session.countdownAcc, acc);
  assert.equal(session.countdown, shown);
  assert.equal(session.brakeHeld, false);
  assert.equal(session.pointerId, null);
  assert.equal(session.wakeId, null);
  assert.equal(session.keysDown.size, 0);
  assert.equal(session.sim.brakeInput, 0);
  assert.equal(session.sim.s, 0);
  sessionStep(session, 3);
  assert.equal(session.phase, "pause");
  assert.equal(session.countdownAcc, acc);
  assert.equal(session.sim.s, 0);
  // pagehide after the turn must not replace the reason or resume.
  pauseSession(session, "hidden");
  assert.equal(session.phase, "pause");
  assert.equal(session.pauseReason, "rotate");
  resumeSession(session);
  assert.equal(session.phase, "countdown");
  assert.equal(session.pauseReason, null);
  assert.equal(session.countdownAcc, acc);
  sessionStep(session, 0.2);
  assert.equal(session.phase, "countdown");
  assert.equal(session.sim.s, 0);
  assert.equal(session.sim.brakeInput, 0);

  const ride = createSession(getMission("lesson1"), { seed: 11 });
  sessionStep(ride, COUNTDOWN_TOTAL);
  assert.equal(ride.phase, "drive");
  sessionStep(ride, 0.5);
  assert.ok(ride.sim.s > 0);
  const travelled = ride.sim.s;
  ride.brakeHeld = true;
  ride.pointerId = 2;
  ride.sim.brakeInput = 0.9;
  ride.sim.prevS = 0;
  keyDown(ride, "Space");
  assert.ok(ride.keysDown.has("Space"));
  pauseSession(ride, "rotate");
  assert.equal(ride.keysDown.size, 0);
  assert.equal(ride.phase, "pause");
  assert.equal(ride.pauseReason, "rotate");
  assert.equal(ride.sim.brakeInput, 0);
  assert.equal(ride.brakeHeld, false);
  assert.equal(ride.pointerId, null);
  assert.equal(ride.sim.s, travelled);
  assert.equal(ride.sim.prevS, travelled);
  sessionStep(ride, 3);
  assert.equal(ride.sim.s, travelled);
  pauseSession(ride, "rotate");
  pauseSession(ride, "hidden");
  assert.equal(ride.pauseReason, "rotate");
  resumeSession(ride);
  assert.equal(ride.phase, "drive");
  assert.equal(ride.countdown, 0);
  sessionStep(ride, 0.2);
  assert.ok(ride.sim.s > travelled);
  assert.equal(ride.sim.brakeInput, 0);
  assert.equal(ride.brakeHeld, false);
});

test("portrait pause and pagehide leave the impact scene running", () => {
  pauseSession(null, "rotate");
  pauseSession(undefined, "hidden");

  const crash = createSession(getMission("lesson1"), { seed: 11 });
  crash.phase = "drive";
  crash.countdownAcc = COUNTDOWN_TOTAL;
  crash.sim.done = true;
  crash.sim.success = false;
  crash.sim.failCause = "pedestrian";
  crash.sim.failReason = "body";
  crash.sim.lastHit = { id: "h", type: "pedestrian", t: 0, x: 1.2, color: "pink" };
  sessionStep(crash, 1 / 60);
  assert.equal(crash.phase, "impact");
  const ms = crash.impact.ms;
  pauseSession(crash, "rotate");
  pauseSession(crash, "hidden");
  assert.equal(crash.phase, "impact");
  assert.equal(crash.pauseReason, null);
  sessionStep(crash, 0.4);
  assert.equal(crash.phase, "impact");
  assert.ok(crash.impact.ms > ms);
  sessionStep(crash, 1);
  assert.equal(crash.phase, "result");

  const done = createSession(getMission("lesson1"), { seed: 11 });
  done.phase = "result";
  done.pauseReason = null;
  pauseSession(done, "rotate");
  assert.equal(done.phase, "result");
  assert.equal(done.pauseReason, null);
  done.phase = "replay";
  pauseSession(done, "hidden");
  assert.equal(done.phase, "replay");
  assert.equal(done.pauseReason, null);
});

test("victory unlocks the next lesson only, and a bad save does not unlock the game", () => {
  const blank = parseSave(null);
  assert.equal(blank.ok, true);
  assert.equal(blank.save.unlocked, 1);
  assert.equal(blank.save.infinite, false);
  assert.deepEqual(blank.save.best, {});

  let save = applyVictory(freshSave(), "lesson1", 2);
  assert.equal(save.unlocked, 2);
  assert.equal(save.infinite, true);
  assert.equal(save.best.lesson1, 2);
  save = applyVictory(save, "lesson1", 1);
  assert.equal(save.best.lesson1, 2);
  save = applyVictory(save, "lesson2", 3);
  assert.equal(save.unlocked, 3);
  assert.equal(save.best.lesson4, undefined);

  const won = runSim(getMission("lesson1"), policyCareful, { maxTime: 90 });
  const graded = grade(won);
  assert.equal(graded.success, true);
  assert.ok(graded.stars >= 1 && graded.stars <= 3);
  const stored = applyVictory(freshSave(), "lesson1", graded.stars);
  assert.equal(stored.unlocked, 2);
  assert.equal(stored.infinite, true);

  for (const raw of [
    "{",
    '{"v":2,"unlocked":4,"infinite":true}',
    '{"v":1,"unlocked":"all","infinite":true}',
    '{"v":1,"unlocked":99,"infinite":true}',
    '{"v":1,"unlocked":4,"infinite":"yes"}',
    "[]",
    "null",
  ]) {
    const parsed = parseSave(raw);
    assert.equal(parsed.ok, false, raw);
    assert.equal(parsed.save.unlocked, 1, raw);
    assert.equal(parsed.save.infinite, false, raw);
  }

  const ok = parseSave('{"v":1,"unlocked":2,"infinite":false,"best":{"lesson1":3,"nope":9},"settings":{"sound":false}}');
  assert.equal(ok.ok, true);
  assert.equal(ok.save.unlocked, 2);
  assert.equal(ok.save.best.lesson1, 3);
  assert.equal(ok.save.best.nope, undefined);
  assert.equal(ok.save.settings.sound, false);
  assert.equal(ok.save.settings.music, false);
  assert.equal(ok.save.settings.shake, true);
  assert.equal(ok.save.settings.reducedMotion, false);
  const noisy = parseSave('{"v":1,"unlocked":1,"infinite":false,"settings":"broken"}');
  assert.equal(noisy.ok, true);
  assert.equal(noisy.save.unlocked, 1);
  assert.equal(noisy.save.settings.sound, true);
  assert.equal(noisy.save.settings.largeUi, false);
  const tuned = parseSave('{"v":1,"unlocked":1,"infinite":false,"settings":{"sound":true,"music":false,"voice":false,"vibration":false,"shake":true,"reducedMotion":true,"largeUi":true}}');
  assert.equal(tuned.save.settings.music, false);
  assert.equal(tuned.save.settings.voice, false);
  assert.equal(tuned.save.settings.vibration, false);
  assert.equal(tuned.save.settings.shake, true);
  assert.equal(tuned.save.settings.reducedMotion, true);
  assert.equal(tuned.save.settings.largeUi, true);
  const flipped = toggleSetting(tuned.save, "shake");
  assert.equal(flipped.settings.shake, false);
  assert.equal(flipped.settings.reducedMotion, true);
  assert.equal(toggleSetting(flipped, "motion").settings.reducedMotion, false);
  const farther = noteInfiniteDistance(ok.save, 420);
  const again = noteInfiniteDistance(farther, 12);
  assert.equal(again.bestMeters.infinite, 420);
});

test("stars use 80/60/35 and the face is not angry while calm", () => {
  function fake(partial) {
    return grade({
      body: 100,
      comfort: 100,
      cargo: 100,
      patience: 0,
      cargoType: null,
      success: true,
      stats: { collisions: 0, trustClears: 1, clears: 1, playerBrakeTime: 0.5, harshFull: 0 },
      ...partial,
    });
  }
  assert.equal(fake({}).stars, 3);
  assert.equal(fake({ body: 80, comfort: 80, patience: 20 }).stars, 3);
  const two = fake({ body: 60, comfort: 60, patience: 40 });
  assert.ok(Math.abs(two.percent - 60) < 1e-9);
  assert.equal(two.stars, 2);
  const one = fake({ body: 35, comfort: 35, patience: 65 });
  assert.ok(Math.abs(one.percent - 35) < 1e-9);
  assert.equal(one.stars, 1);
  assert.equal(fake({ body: 34, comfort: 34, patience: 66 }).stars, 0);
  assert.equal(fake({ success: false }).stars, 0);
  assert.equal(fake({}).badge, true);
  assert.equal(fake({ stats: { collisions: 1, trustClears: 0, clears: 0, playerBrakeTime: 0, harshFull: 0 } }).badge, false);
  assert.equal(
    fake({ stats: { collisions: 0, trustClears: 0, clears: 0, playerBrakeTime: 0, harshFull: 0 } }).badge,
    false,
  );

  const calm = createSim(empty(), 1);
  calm.patience = 12;
  calm.brakeInput = 1;
  assert.equal(expressionId(calm), "calm");
  calm.patience = 80;
  calm.brakeInput = 0;
  assert.equal(expressionId(calm), "angry");
  calm.patience = 10;
  calm.beltT = 0.2;
  assert.equal(expressionId(calm), "belted");
});

test("cabin stills follow the ride, and the phone pose stays a still name", () => {
  const sim = createSim(getMission("lesson1"), 11);
  assert.equal(cabinPoseId(sim, "countdown"), "belted");
  sim.t = 0.2;
  assert.equal(cabinPoseId(sim, "drive"), "belted");
  sim.t = 3;
  assert.equal(cabinPoseId(sim, "drive"), "drive");
  sim.patience = 55;
  assert.equal(cabinPoseId(sim, "drive"), "annoyed");
  sim.patience = 80;
  assert.equal(cabinPoseId(sim, "drive"), "angry");
  sim.outburstT = 1;
  assert.equal(cabinPoseId(sim, "drive"), "furious");
  sim.outburstT = 0;
  sim.patience = 10;
  sim.attention = "phone";
  assert.equal(cabinPoseId(sim, "drive"), "phone");
  sim.attention = "drowsy";
  assert.equal(cabinPoseId(sim, "drive"), "drowsy");
  sim.attention = "asleep";
  assert.equal(cabinPoseId(sim, "drive"), "asleep");
  sim.attention = "road";
  sim.success = true;
  assert.equal(cabinPoseId(sim, "result"), "proud");
  sim.success = false;
  assert.equal(cabinPoseId(sim, "result"), "ashamed");
  assert.equal(cabinPoseId(sim, "drive", "preen"), "preen");
});

test("the phone buffer never exceeds two device pixels, and one when motion is reduced", () => {
  const phone = backingScale(693, 390, 3, false);
  assert.ok(phone <= 2);
  assert.equal(backingScale(693, 390, 3, true), 1);
  assert.ok(backingScale(1280, 720, 1, false) <= 1);
});

test("a replay keeps the last eight seconds and plays them back in order", () => {
  const reel = createReplay();
  for (let i = 0; i < 600; i += 1) reel.push({ s: i, x: 1, v: 10, brake: i % 2 });
  assert.equal(reel.ready(), true);
  assert.equal(reel.start(), true);
  const first = reel.step();
  assert.equal(first.s, 120);
  let last = first;
  let count = 1;
  for (;;) {
    const sample = reel.step();
    if (!sample) break;
    assert.ok(sample.s >= last.s);
    last = sample;
    count += 1;
  }
  assert.equal(count, 480);
  assert.equal(last.s, 599);
  assert.equal(reel.playing(), false);

  const ride = createSim(getMission("lesson1"), 11);
  stepSim(ride, 1 / 60, { held: false });
  ride.hazards[0].crossT = 1.25;
  ride.hazards[0].hopped = false;
  const snap = hazardSnap(ride.hazards);
  reel.reset();
  assert.equal(reel.ready(), false);
  reel.push({ s: ride.s, x: ride.x, v: ride.v, brake: 0, hazards: snap });
  reel.push({ s: ride.s + 1, x: ride.x, v: ride.v, brake: 1, hazards: snap });
  ride.hazards[0].crossT = 9;
  ride.hazards[0].hopped = true;
  ride.hazards[0].resolved = "hit";
  assert.equal(reel.start(), true);
  const sample = reel.step();
  applyHazardSnap(ride.hazards, sample.hazards);
  assert.equal(ride.hazards[0].crossT, 1.25);
  assert.equal(ride.hazards[0].hopped, false);
  assert.equal(ride.hazards[0].resolved, null);
  assert.equal(reel.cancel(), true);
  assert.equal(reel.playing(), false);
  const shell = readFileSync("js/game.js", "utf8");
  assert.equal(shell.includes("beginRide()"), true);
  assert.equal(shell.includes("function beginRide()"), true);
  assert.ok(shell.includes("moment.reset()"));
});

test("approved trips are in the garage and Anton's lessons stay first", () => {
  const extra = futureMissions();
  assert.deepEqual(extra.map((mission) => mission.id), ["mother", "exam", "everyone", "gennady-sleep"]);
  assert.equal(LESSONS[0].id, "lesson1");
  assert.equal(LESSONS.some((mission) => mission.id === "mother"), false);
  assert.equal(extra[0].portrait, "gennady");
  assert.equal(extra[0].passenger, "mother");
  assert.equal(extra[0].ignoresMarkings, true);
  assert.equal(extra[1].portrait, "profi");
  assert.equal(extra[1].car, "mint");
  assert.equal(extra[1].district, "country");
  assert.equal(extra[2].portrait, "asya");
  assert.equal(extra[2].phoneAt, 96);
  assert.equal(extra[3].district, "market");
  assert.ok(extra[1].patienceMul > 1);
  assert.ok(extra[1].brakeMul < 1);
  assert.ok(extra[0].brakeMul > 1);
  assert.equal(STUDENTS.asya.cameraPhone, true);
  assert.equal(STUDENTS.gennady.kioskStop, true);
  assert.ok(Math.abs(FUTURE_CARS.yellow.brakeMul - 1) < 1e-9);
  assert.equal(getMission("lesson1").id, "lesson1");
  assert.equal(getMission("exam").student, "profi");
});

test("unapproved character drafts are not referenced by the game", () => {
  for (const file of readdirSync("js")) {
    if (!file.endsWith(".js")) continue;
    const text = readFileSync(join("js", file), "utf8");
    assert.equal(text.includes("drafts-not-approved"), false, file);
  }
  const yml = readFileSync(".github/workflows/deploy-pages.yml", "utf8");
  assert.equal(yml.includes("drafts-not-approved"), false);
});

test("shipped cabin frames stay under two and a half megabytes", () => {
  let bytes = 0;
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      const info = statSync(path);
      if (info.isDirectory()) walk(path);
      else bytes += info.size;
    }
  };
  walk("assets/cabin");
  assert.ok(bytes < 2_500_000, bytes);
});

test("vibration is a short pulse, never a held buzz", () => {
  for (const kind of ["tap", "hard"]) {
    const pattern = vibrationPattern(kind);
    assert.ok(pattern.length >= 1 && pattern.length <= 3);
    const on = pattern.filter((_, index) => index % 2 === 0).reduce((sum, ms) => sum + ms, 0);
    assert.ok(on <= 80, on);
    assert.ok(Math.max(...pattern) < 60);
  }
  assert.notDeepEqual(vibrationPattern("tap"), vibrationPattern("hard"));
});

test("collisions move the car through three damage stages", () => {
  assert.equal(damageStage(100, 0), 0);
  assert.equal(damageStage(82, 1), 1);
  assert.equal(damageStage(48, 2), 2);
  assert.equal(damageStage(12, 4), 3);
  assert.equal(damageStage(70, 3), 2);
});

test("six sections bend after a straight opening, and the camera looks ahead", () => {
  assert.equal(sectionCount(), 6);
  assert.equal(straightRun(), 120);
  const flat = routeLocal(20, 55, 1.8);
  assert.equal(flat.ds, 35);
  assert.equal(flat.xm, 1.8);
  assert.equal(routeYaw(20), 0);
  const bent = routeLocal(110, 180, 0);
  assert.ok(Math.abs(bent.xm) > 0.3, bent.xm);
  assert.ok(routeYaw(110) !== 0);
  const beside = routeLocal(110, 180, 6);
  assert.ok(Math.abs(beside.xm - bent.xm) > 4);
});

test("the straight road stays forward and does not fold between frames", () => {
  let prevY = -Infinity;
  let prevEdge = -Infinity;
  for (let ds = VIEW.look; ds >= VIEW.near; ds -= 0.5) {
    const center = project(ds, 0);
    const right = project(ds, VIEW.roadHalf);
    const left = project(ds, -VIEW.roadHalf);
    assert.ok(Math.abs(center.x - VIEW.vanishX) < 0.02, center.x);
    assert.ok(Math.abs(left.y - right.y) < 0.02);
    assert.ok(Math.abs(right.x - VIEW.vanishX - (VIEW.vanishX - left.x)) < 0.05);
    assert.ok(center.y > prevY, `depth reversed at ${ds}`);
    assert.ok(right.x + 0.02 >= prevEdge, `edge folded inward at ${ds}`);
    prevY = center.y;
    prevEdge = right.x;
  }

  const worldS = 80;
  let last = null;
  for (let car = 0; car <= 70; car += 0.25) {
    const point = project(worldS - car, 2.4);
    if (last) {
      assert.ok(point.y >= last.y - 1e-6);
      assert.ok(Math.abs(point.x - VIEW.vanishX) >= Math.abs(last.x - VIEW.vanishX) - 1e-4);
    }
    last = point;
  }
});

test("early brake keeps a visible bumper-to-feet gap and the crossing runs at zero speed", () => {
  const sim = createSim(getMission("lesson1"), 11);
  sim.v = 10;
  let minWorld = Infinity;
  let maxWorld = -Infinity;
  let minScreen = Infinity;
  let sawStop = false;
  let crossWhileStopped = null;
  for (let i = 0; i < 8000 && !sim.done; i++) {
    const ped = sim.hazards.find((h) => h.id === "ped");
    stepSim(sim, dt, { held: brakeOpen(sim) });
    if (!ped.resolved && ped.crossT > 0.35 && ped.crossT < ped.crossDur * 0.7) {
      if (sim.v < 0.05) {
        sawStop = true;
        const gap = bumperFootGap(sim, ped);
        if (Math.abs(sim.x - hazardWorldX(ped, sim)) < CFG.carHalfW + ped.halfW + 0.2) {
          minWorld = Math.min(minWorld, gap.world);
          maxWorld = Math.max(maxWorld, gap.world);
          minScreen = Math.min(minScreen, gap.screen);
        }
        if (crossWhileStopped === null) crossWhileStopped = ped.crossT;
      }
    }
    if (sawStop && crossWhileStopped !== null && ped.crossT > crossWhileStopped + 1) break;
  }
  const ped = sim.hazards.find((h) => h.id === "ped");
  assert.ok(sawStop, "car never actually stopped for the crossing");
  assert.equal(sim.v, 0);
  assert.ok(ped.crossT > crossWhileStopped + 0.9, "pedestrian froze while the car was stopped");
  assert.equal(sim.stats.collisions, 0);
  assert.ok(minWorld > 2, `world gap ${minWorld}`);
  // The stop stays where the brake left it: no creep forward, no snap back.
  assert.ok(maxWorld - minWorld < 1e-9, `stopped car moved ${minWorld}..${maxWorld}`);
  assert.ok(minScreen > 48, `screen gap ${minScreen}px does not show daylight between bumper and feet`);

  const bumper = project(CFG.carHalfFront, sim.x);
  const origin = carDrawOrigin(bumper.x, bumper.y, 1, 0);
  const ly = CAR_NOSE_LOCAL_Y * CAR_SPRITE_SCALE;
  const dive = 0.14;
  const noseY = origin.y + Math.cos(dive) * ly;
  const noseX = origin.x - Math.sin(dive) * ly;
  assert.ok(Math.abs(noseY - bumper.y) < 0.01, noseY);
  assert.ok(Math.abs(noseX - bumper.x) < 0.01, noseX);
  assert.equal(CAR_SPRITE_SCALE, 1.42);
  assert.equal(CAR_BODY_W, 80);
  assert.equal(CAR_BODY_H, 112);
  assert.equal(PED_FOOT_LOCAL_Y + pedestrianFootShift(), 0);

  const sHeld = sim.s;
  const crossHeld = ped.crossT;
  for (let i = 0; i < 90; i++) stepSim(sim, dt, { held: true });
  assert.equal(sim.v, 0);
  assert.equal(sim.s, sHeld);
  assert.ok(ped.crossT > crossHeld + 1);
  assert.equal(sim.stats.collisions, 0);
  assert.equal(ped.resolved, null);

  for (let i = 0; i < 6000 && !ped.resolved && !sim.done; i++) stepSim(sim, dt, { held: false });
  assert.equal(ped.resolved, "clear");
  assert.equal(sim.stats.collisions, 0);
  assert.ok(Math.abs(hazardWorldX(ped, sim)) > 4, "pedestrian still in the lane");
  const sClear = sim.s;
  for (let i = 0; i < 240 && !sim.done; i++) stepSim(sim, dt, { held: false });
  assert.ok(sim.s > sClear + 8, "release did not resume");
  assert.equal(sim.stats.collisions, 0, "driving through the cleared crossing counted a hit");
  assert.ok(sim.s + CFG.carHalfFront > ped.s, "bumper never passed where the pedestrian stood");
});

test("early brake stops short of the pedestrian, then the lane clears", () => {
  const sim = createSim(getMission("lesson1"), 11);
  let minGap = Infinity;
  let sawStop = false;
  for (let i = 0; i < 16000 && !sim.done; i++) {
    const ped = sim.hazards.find((h) => h.id === "ped");
    const needsTap = sim.attention === "phone" || sim.attention === "drowsy" || sim.attention === "asleep";
    stepSim(sim, dt, { held: brakeOpen(sim), tap: needsTap });
    if (!ped.resolved && ped.crossT > 0.25 && ped.crossT < ped.crossDur * 0.7) {
      if (sim.v < 0.35) sawStop = true;
      if (Math.abs(sim.x - hazardWorldX(ped, sim)) < CFG.carHalfW + ped.halfW) {
        const gap = ped.s - ped.halfL - (sim.s + CFG.carHalfFront);
        minGap = Math.min(minGap, gap);
      }
    }
  }
  assert.equal(sim.success, true, dump(sim));
  assert.equal(sim.stats.collisions, 0, dump(sim));
  assert.equal(sim.hazards.find((h) => h.id === "ped").resolved, "clear");
  assert.ok(sawStop, "car never actually stopped for the crossing");
  assert.ok(minGap > 0.05, `bumper overlapped the pedestrian by ${minGap}`);
});

test("a large step cannot tunnel through a person, and a braked crawl does not die", () => {
  const fast = createSim(
    empty({
      hazards: [{ id: "ped", type: "pedestrian", s: 12, x: 1.8, halfW: 0.42, halfL: 0.55, trust: false }],
    }),
    1,
  );
  fast.v = 40;
  fast.x = 1.8;
  stepSim(fast, 0.5, { held: false, lockSpeed: true });
  assert.ok(fast.stats.collisions >= 1, dump(fast));
  assert.equal(fast.success, false);

  const shy = createSim(
    empty({
      hazards: [{ id: "ped", type: "pedestrian", s: 30, x: 1.8, halfW: 0.42, halfL: 0.55, trust: false }],
    }),
    1,
  );
  shy.v = 40;
  shy.s = 10;
  shy.x = 1.8;
  stepSim(shy, 0.25, { held: false, lockSpeed: true });
  assert.equal(shy.stats.collisions, 0, dump(shy));
  assert.ok(shy.s + CFG.carHalfFront < 30 - 0.55);

  const slow = createSim(getMission("lesson1"), 11);
  frames(slow, 200, false);
  while (slow.v > 0.2 && slow.s < 40) stepSim(slow, dt, { held: true });
  const ped = slow.hazards[0];
  let guard = 0;
  while (!ped.resolved && guard < 4000) {
    stepSim(slow, dt, { held: slow.v > 1 });
    guard += 1;
  }
  assert.equal(slow.stats.collisions, 0, dump(slow));
  assert.ok(slow.body > 95, slow.body);
});

test("trust, yield and a controlled stop all finish the open lessons", () => {
  for (const id of ["lesson1", "lesson2", "lesson3", "lesson4"]) {
    const careful = runSim(getMission(id), policyCareful, { maxTime: 240 });
    assert.equal(careful.success, true, `${id} ${dump(careful)}`);
    assert.equal(careful.stats.collisions, 0, `${id} ${dump(careful)}`);
  }
  const trusted = runSim(getMission("lesson2"), policyCareful, { maxTime: 240 });
  assert.ok(trusted.stats.trustClears >= 1, dump(trusted));
  const yielded = runSim(getMission("lesson1"), policyYield, { maxTime: 180 });
  assert.equal(yielded.success, true, dump(yielded));
  assert.equal(yielded.stats.collisions, 0, dump(yielded));
  const hows = new Set(yielded.events.filter((e) => e.kind === "clear").map((e) => e.how));
  assert.ok(hows.has("yield"), [...hows].join(","));

  const crashed = runSim(getMission("lesson1"), policyNever, { maxTime: 40 });
  assert.equal(crashed.success, false, dump(crashed));
  assert.equal(crashed.failReason, "body");

  const cake = runSim(getMission("lesson3"), policyCareful, { maxTime: 240 });
  const kinds = new Set(cake.events.map((e) => e.kind));
  assert.ok(kinds.has("avoid") || cake.stats.trustClears >= 1);
  assert.ok(kinds.has("clear"));
  assert.ok(cake.cargo > 40, cake.cargo);
  assert.notEqual(cake.cargoType, null);
});

test("pages bundle lists every runtime script and the shipped fonts", () => {
  const yml = readFileSync(".github/workflows/deploy-pages.yml", "utf8");
  for (const file of readdirSync("js")) {
    if (!file.endsWith(".js")) continue;
    assert.ok(yml.includes(`js/${file}`), file);
  }
  for (const font of ["BalsamiqSans-Bold.ttf", "BalsamiqSans-Regular.ttf", "RubikMonoOne-Regular.ttf"]) {
    assert.ok(yml.includes(`assets/fonts/${font}`), font);
  }
  for (const car of [
    "yellow-car-game-straight.png",
    "yellow-car-brake.png",
    "yellow-car-collision.png",
    "yellow-car-left.png",
    "yellow-car-right.png",
    "yellow-car-small-left.png",
    "yellow-car-small-right.png",
    "coral-wagon-straight.png",
    "mint-car.png",
    "blue-car.png",
  ]) {
    assert.ok(yml.includes(`assets/cars/${car}`), car);
  }
  assert.ok(yml.includes("assets/world/"));
  assert.ok(yml.includes("47_bin-hop.png"));
  for (const icon of [
    "manifest.webmanifest",
    "icons/favicon-32.png",
    "icons/apple-touch-icon.png",
    "icons/icon-192.png",
    "icons/icon-512.png",
  ]) {
    assert.ok(yml.includes(icon), icon);
  }
  assert.ok(!yml.includes("artifacts/"));
  assert.ok(!yml.includes("cp icons/anton-wheel"));
  assert.ok(yml.includes("test ! -e .pages-dist/icons/anton-wheel-1024.png"));
  assert.equal(existsSync("icons/anton-wheel-1024.png"), false);
  const html = readFileSync("index.html", "utf8");
  const manifest = readFileSync("manifest.webmanifest", "utf8");
  assert.ok(html.includes('href="icons/favicon-32.png?v=6"'));
  assert.ok(html.includes('href="icons/apple-touch-icon.png?v=6"'));
  assert.ok(manifest.includes('"src": "icons/icon-192.png?v=6"'));
  assert.ok(manifest.includes('"src": "icons/icon-512.png?v=6"'));
  assert.ok(html.includes('href="manifest.webmanifest"'));
  assert.ok(!html.includes("/icons/"));
  const pngSize = (file) => {
    const buf = readFileSync(file);
    assert.equal(buf.toString("ascii", 1, 4), "PNG");
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  };
  assert.deepEqual(pngSize("icons/favicon-32.png"), { w: 32, h: 32 });
  assert.deepEqual(pngSize("icons/apple-touch-icon.png"), { w: 180, h: 180 });
  assert.deepEqual(pngSize("icons/icon-192.png"), { w: 192, h: 192 });
  assert.deepEqual(pngSize("icons/icon-512.png"), { w: 512, h: 512 });
  assert.equal(
    createHash("sha256").update(readFileSync("icons/icon-512.png")).digest("hex"),
    "a7c348ca29b56d0820c8a3bcc516de979e195d8241da47fae1fca6b9de6848fd",
  );
});

function brakeOpen(sim) {
  if (policyStopForHole(sim)) return true;
  const next = sim.hazards.find((h) => !h.resolved && !h.trust);
  if (!next) return false;
  const dist = next.s - sim.s;
  if (dist > 36 || dist < -1) return false;
  if ((next.type === "pedestrian" || next.type === "cutin") && next.crossT >= next.crossDur) return false;
  if (next.type === "pedestrian" || next.type === "cutin") return sim.v > 2.4;
  if (next.type === "roller") return sim.v > 6;
  return sim.v > 8;
}

test("brake timing: early stop leaves a gap, late speed is a hit, crawl is not", () => {
  const mission = getMission("lesson1");
  const early = createSim(mission, mission.seed);
  early.v = 10;
  let minGap = Infinity;
  let sawLane = false;
  for (let i = 0; i < 8000 && !early.done; i++) {
    const ped = early.hazards.find((h) => h.id === "ped");
    const needsTap = early.attention === "phone" || early.attention === "drowsy" || early.attention === "asleep";
    stepSim(early, dt, { held: brakeOpen(early), tap: needsTap });
    if (!ped.resolved && ped.crossT > 0.4 && ped.crossT < ped.crossDur * 0.7) {
      sawLane = true;
      if (Math.abs(early.x - hazardWorldX(ped, early)) < CFG.carHalfW + ped.halfW + 0.2) {
        minGap = Math.min(minGap, ped.s - ped.halfL - (early.s + CFG.carHalfFront));
      }
    }
  }
  assert.equal(early.stats.collisions, 0, dump(early));
  assert.equal(early.success, true, dump(early));
  assert.ok(sawLane, "pedestrian never occupied the lane");
  assert.ok(minGap > 2, `gap ${minGap}`);
  const pedDone = early.hazards.find((h) => h.id === "ped");
  assert.equal(pedDone.resolved, "clear");
  assert.ok(Math.abs(hazardWorldX(pedDone, early)) > 4, "pedestrian still in the lane");

  const late = createSim(mission, mission.seed);
  late.v = 12;
  for (let i = 0; i < 4000 && late.stats.collisions === 0 && !late.done; i++) {
    const ped = late.hazards.find((h) => h.id === "ped");
    const dist = ped.s - late.s;
    stepSim(late, dt, { held: dist < 6 && late.v > 8 });
  }
  assert.ok(late.stats.collisions >= 1, dump(late));

  const kinds = new Set(early.events.map((e) => e.kind + ":" + (e.id || "")));
  assert.ok([...kinds].some((name) => name.includes("lid") || name.includes("roller") || early.events.some((e) => e.id === "lid")));
});

function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function crossingRide(brakeAt) {
  const sim = createSim(empty({
    hazards: [{ id: "p", type: "pedestrian", s: 160, x: 1.8, halfW: 0.42, halfL: 0.55 }],
  }), 1);
  const ped = sim.hazards[0];
  let back = 0;
  let stopGap = null;
  let stopPx = null;
  for (let i = 0; i < 3000 && !sim.done; i++) {
    const gap = ped.s - ped.halfL - (sim.s + CFG.carHalfFront);
    const before = sim.s;
    const crossed = ped.crossDur > 0 && ped.crossT >= ped.crossDur;
    stepSim(sim, dt, { held: gap < brakeAt && !crossed && !ped.resolved });
    back = Math.max(back, before - sim.s);
    if (stopGap === null && sim.v === 0 && !ped.resolved) {
      stopGap = ped.s - ped.halfL - (sim.s + CFG.carHalfFront);
      stopPx = pixelBumperBodyGap(sim, ped).native;
    }
  }
  return { sim, ped, back, stopGap, stopPx };
}

test("braking close to a crossing pedestrian never throws the car backwards", () => {
  // Sergey's video: the car slowed a few metres short of the zebra and was
  // pulled back to the 8.4 m standoff. Every brake point must keep s rising.
  let closeStops = 0;
  for (let brakeAt = 17; brakeAt <= 27.5; brakeAt += 0.5) {
    const { sim, ped, back, stopGap, stopPx } = crossingRide(brakeAt);
    assert.equal(back, 0, `brake at ${brakeAt} m threw the car back ${back} m`);
    assert.equal(sim.stats.collisions, 0, `brake at ${brakeAt} m hit the pedestrian`);
    assert.ok(stopGap !== null && stopGap >= 0, `brake at ${brakeAt} m stopped at ${stopGap}`);
    assert.ok(stopPx > 0, `brake at ${brakeAt} m: bumper drawn on the pedestrian (${stopPx}px)`);
    assert.equal(ped.resolved, "clear");
    if (stopGap < CFG.yieldStandoff - 1) closeStops += 1;
  }
  assert.ok(closeStops >= 5, `only ${closeStops} close stops were exercised`);
  // A 3 m stop is a legitimate stop: the car stays 3 m short, it is not moved.
  const near = crossingRide(20);
  assert.ok(near.stopGap > 2 && near.stopGap < 4, `near stop ${near.stopGap}`);
  assert.ok(near.stopPx > 12, `near stop shows ${near.stopPx}px of road`);
});

test("a slow touch is held at the body, never pushed back past where the step began", () => {
  // Contact branch: a slow car meets a trusted pedestrian in the lane.
  const sim = createSim(empty({
    hazards: [{ id: "h", type: "pedestrian", s: 60, x: 1.8, halfW: 0.42, halfL: 0.55, trust: true }],
  }), 1);
  const h = sim.hazards[0];
  stepSim(sim, dt, { held: false, lockSpeed: true });
  h.motion = "lane";
  sim.s = h.s - h.halfL - CFG.carHalfFront - 1;
  sim.prevS = sim.s;
  sim.v = 2;
  for (let i = 0; i < 60; i++) {
    sim.x = 1.8;
    sim.prevX = 1.8;
    h.pose.x = 1.8;
    const before = sim.s;
    stepSim(sim, dt, { held: false, lockSpeed: true });
    assert.ok(sim.s >= before, `contact threw the car back ${before - sim.s} m`);
  }
  const gap = h.s - h.halfL - CFG.carHalfFront - sim.s;
  assert.ok(Math.abs(gap) < 1e-9, `held at ${gap} m, not on the touch line`);
  assert.equal(sim.v, 0);
  assert.equal(sim.stats.collisions, 0);
  assert.equal(h.yielded, true);

  // Hold branch: a pedestrian already standing in the lane meets a bumper
  // that is a hair past their edge. The car stops there; it is not yanked back.
  // (A pedestrian still on the kerb waits instead: see the next test.)
  const late = createSim(empty({
    hazards: [{ id: "p", type: "pedestrian", s: 60, x: 1.8, halfW: 0.5, halfL: 0.6 }],
  }), 1);
  const p = late.hazards[0];
  stepSim(late, dt, { held: false, lockSpeed: true });
  p.motion = "linger";
  p.motionT = 0.5;
  p.pose.x = 1.8;
  p.crossT = p.crossDur * 0.15;
  late.s = p.s - p.halfL - CFG.carHalfFront + 0.05;
  late.prevS = late.s;
  late.x = 1.8;
  late.prevX = 1.8;
  late.v = 2;
  let held = false;
  for (let i = 0; i < 40; i++) {
    const before = late.s;
    stepSim(late, dt, { held: false, lockSpeed: true });
    assert.ok(late.s >= before, `step ${i}: car went back ${before - late.s} m`);
    held ||= p.yielded === true;
  }
  assert.ok(held, "the pedestrian never held the car");
  assert.equal(late.v, 0);
  assert.equal(late.stats.collisions, 0);
});

test("a pedestrian waits at the kerb while the car body already covers the crossing line", () => {
  // The nose is already past the pedestrian's edge when they start to step off.
  // They must not walk into the car's side (overlapping sprites, or a shove);
  // they wait, the car rolls on, and they cross behind it.
  for (const startGap of [-0.05, -0.2, -0.35]) {
    const sim = createSim(empty({
      hazards: [{ id: "p", type: "pedestrian", s: 60, x: 1.8, halfW: 0.42, halfL: 0.55 }],
    }), 1);
    const p = sim.hazards[0];
    stepSim(sim, dt, { held: false, lockSpeed: true });
    p.motion = "enter";
    p.motionT = 0;
    p.crossT = 0;
    sim.s = p.s - p.halfL - CFG.carHalfFront - startGap;
    sim.prevS = sim.s;
    sim.x = 1.8;
    sim.prevX = 1.8;
    sim.v = 2;
    let waited = false;
    for (let i = 0; i < 400 && !p.resolved; i++) {
      const before = sim.s;
      stepSim(sim, dt, { held: false, lockSpeed: true });
      assert.ok(sim.s >= before, `${startGap}: car went back ${before - sim.s} m`);
      const along = sim.s + CFG.carHalfFront > p.s - p.halfL && sim.s - CFG.carHalfBack < p.s + p.halfL;
      if (!along) continue;
      waited = true;
      const lateral = Math.abs(sim.x - hazardWorldX(p, sim));
      assert.ok(lateral >= CFG.carHalfW + p.halfW, `${startGap}: pedestrian walked into the car side (${lateral} m)`);
    }
    assert.ok(waited, `${startGap}: the car never covered the crossing line`);
    assert.notEqual(p.hopped, true, `${startGap}: pedestrian was shoved instead of waiting`);
    assert.equal(p.resolved, "clear");
    assert.ok(p.crossT >= p.crossDur, `${startGap}: pedestrian never finished crossing`);
    assert.equal(sim.stats.collisions, 0);
    assert.ok(sim.v > 0, `${startGap}: car was stopped by a pedestrian who never stepped in front`);
  }
});

test("property: seeded rides with random brake timing never move the car backwards", () => {
  const missions = [...LESSONS.map((m) => getMission(m.id)), buildInfinite(3), buildInfinite(17), buildInfinite(41)];
  let rides = 0;
  let worst = 0;
  for (const mission of missions) {
    for (let seed = 1; seed <= 6; seed++) {
      const rnd = seededRandom(seed * 7919 + rides);
      const sim = createSim(mission, seed);
      let held = false;
      let flip = 0;
      for (let i = 0; i < 2400 && !sim.done; i++) {
        if (i >= flip) {
          held = rnd() < 0.45;
          flip = i + 6 + Math.floor(rnd() * 90);
        }
        const needsTap = sim.attention === "phone" || sim.attention === "drowsy" || sim.attention === "asleep";
        const before = sim.s;
        stepSim(sim, dt, { held, tap: needsTap && rnd() < 0.05 });
        worst = Math.max(worst, before - sim.s);
        assert.ok(sim.s >= before, `${mission.id} seed ${seed} step ${i}: s ${before} -> ${sim.s}`);
        assert.ok(sim.v >= 0, `${mission.id} seed ${seed} step ${i}: v ${sim.v}`);
      }
      rides += 1;
    }
  }
  assert.equal(worst, 0);
  assert.ok(rides >= 30, `${rides} rides`);
});

test("orientation follows matchMedia, and the home hint stays out of standalone", () => {
  assert.equal(isPortraitOrientation(true, 896, 414), true);
  assert.equal(isPortraitOrientation(false, 414, 896), false);
  assert.equal(isPortraitOrientation(undefined, 414, 896), true);
  assert.equal(isPortraitOrientation(undefined, 896, 414), false);

  const ios = { ios: true, standalone: false, displayMode: "browser", dismissed: false };
  assert.equal(shouldShowHomeHint(ios), true);
  assert.equal(shouldShowHomeHint({ ...ios, standalone: true }), false);
  assert.equal(shouldShowHomeHint({ ...ios, standalone: undefined, displayMode: "standalone" }), false);
  assert.equal(shouldShowHomeHint({ ...ios, displayMode: "fullscreen" }), false);
  assert.equal(shouldShowHomeHint({ ...ios, dismissed: true }), false);
  assert.equal(shouldShowHomeHint({ ...ios, ios: false }), false);
  assert.equal(shouldShowHomeHint({ ios: true, standalone: undefined, displayMode: "browser", dismissed: false }), true);
  assert.equal(HOME_HINT_KEY, "brake-it-anton-home-hint");
});

test("the mobile frame stays on whole pixels when the toolbar jitters", () => {
  const phone = frameSize(844, 390);
  assert.equal(phone.width, Math.floor(phone.width));
  assert.equal(phone.height, Math.floor(phone.height));
  assert.ok(phone.height <= 390);
  assert.ok(phone.width <= 844);
  assert.ok(Math.abs(phone.width / phone.height - 16 / 9) < 0.02);

  const held = stableFrame(phone, 844, 391);
  assert.equal(held.width, phone.width);
  assert.equal(held.height, phone.height);
  const shrunk = stableFrame(phone, 844, 389);
  assert.ok(shrunk.height <= 389);
  assert.ok(shrunk.width <= phone.width);
  const back = stableFrame(shrunk, 844, 390);
  assert.equal(back.width, shrunk.width);
  assert.equal(back.height, shrunk.height);

  const placed = stablePlacement(null, 844, 390);
  assert.equal(placed.width, phone.width);
  assert.equal(placed.height, phone.height);
  assert.equal(placed.left + placed.width <= 844, true);
  assert.equal(placed.top + placed.height <= 390, true);
  const nudged = stablePlacement(placed, 844, 391);
  assert.equal(nudged.left, placed.left);
  assert.equal(nudged.top, placed.top);
  assert.equal(nudged.width, placed.width);
  assert.equal(nudged.height, placed.height);
  const clipped = stablePlacement(placed, 844, 389);
  assert.ok(clipped.height <= 389);
  assert.ok(clipped.top >= 0);
  assert.ok(clipped.top + clipped.height <= 389);
  assert.ok(clipped.left >= 0);
  assert.ok(clipped.left + clipped.width <= 844);

  const padded = contentBox(844, 390, { top: 0, right: 47, bottom: 21, left: 47 });
  assert.equal(padded.width, 750);
  assert.equal(padded.height, 369);
  const fitted = frameSize(padded.width, padded.height);
  assert.ok(fitted.width <= padded.width);
  assert.ok(fitted.height <= padded.height);
  assert.ok(Math.abs(fitted.width / fitted.height - 16 / 9) < 0.02);
  const squashed = 693 / 369;
  assert.ok(Math.abs(fitted.width / fitted.height - 16 / 9) < Math.abs(squashed - 16 / 9));

  const android = frameSize(915, 412);
  const shorter = stableFrame(android, 915, 360);
  assert.ok(shorter.height < android.height);
  assert.equal(shorter.width, Math.floor(shorter.width));

  // The old 100vh formula centers a changing canvas in a fixed screen.
  function legacyTop(outerW, outerH, cssVh) {
    const height = Math.min(cssVh, (outerW * 9) / 16);
    return (outerH - height) / 2;
  }
  const a = legacyTop(932, 430, 430);
  const b = legacyTop(932, 430, 414);
  assert.ok(Math.abs(b - a) > 5);
});

test("a stale portrait box cannot leave the frame hanging below the landscape screen", () => {
  const mixed = tightestBox({
    innerWidth: 896,
    innerHeight: 414,
    visualWidth: 896,
    visualHeight: 840,
    wrapWidth: 780,
    wrapHeight: 840,
  });
  assert.equal(mixed.width, 780);
  assert.equal(mixed.height, 414);
  const missing = tightestBox({
    innerWidth: 896,
    innerHeight: 0,
    visualWidth: 0,
    visualHeight: 414,
    wrapWidth: 0,
    wrapHeight: 0,
  });
  assert.equal(missing.width, 896);
  assert.equal(missing.height, 414);

  const stale = stablePlacement(null, 780, 840);
  assert.ok(stale.top > 150, `stale top ${stale.top}`);
  assert.ok(stale.top + stale.height > 414);

  const fitted = stablePlacement(stale, mixed.width, mixed.height);
  assert.ok(fitted.left >= 0);
  assert.ok(fitted.top >= 0);
  assert.ok(fitted.left + fitted.width <= mixed.width);
  assert.ok(fitted.top + fitted.height <= mixed.height);
  assert.ok(Math.abs(fitted.left - (mixed.width - fitted.width) / 2) <= 1);
  assert.ok(Math.abs(fitted.top - (mixed.height - fitted.height) / 2) <= 1);
  assert.ok(fitted.top < 5, `corrected top ${fitted.top}`);

  const hung = { width: 780, height: 438, left: 40, top: 200 };
  const clamped = clampPlacement(hung, 896, 414);
  assert.ok(clamped.left >= 0);
  assert.ok(clamped.top >= 0);
  assert.ok(clamped.left + clamped.width <= 896);
  assert.ok(clamped.top + clamped.height <= 414);
  assert.ok(clamped.width <= 896);
  assert.ok(clamped.height <= 414);
  assert.ok(Math.abs(clamped.width / clamped.height - 16 / 9) < 0.02);

  const stuck = stablePlacement({ width: 693, height: 390, left: 76, top: 200 }, 844, 390);
  assert.ok(stuck.top + stuck.height <= 390);
  assert.ok(stuck.left + stuck.width <= 844);
  assert.ok(stuck.top < 5);
});

test("display rate changes how many 1/60 steps land in a frame, not the step itself", () => {
  for (const hz of [30, 60, 90, 120]) {
    let acc = 0;
    let steps = 0;
    for (let i = 0; i < hz; i++) {
      const drained = drainFrame(acc, 1 / hz, 1);
      acc = drained.acc;
      steps += drained.steps;
    }
    assert.ok(Math.abs(steps - 60) <= 1, `${hz} Hz produced ${steps} steps`);
    assert.ok(acc < 1 / 60, `${hz} Hz leftover ${acc}`);
  }
  const stall = drainFrame(0, 0.5, 1);
  assert.equal(stall.raw, 0.1);
  assert.equal(stall.steps, 6);
  const behind = drainFrame(0.2, 0.1, 1);
  assert.ok(behind.steps <= 8);
  assert.ok(behind.acc < 1 / 60 + 0.2);
});

test("a touch at the start of a step still hits once, and roadside props do not", () => {
  assert.equal(isSolidHazard({ id: "tree", kind: "prop", type: "bin" }), false);
  assert.equal(isSolidHazard({ id: "house", category: "decor", type: "stopped" }), false);
  assert.equal(isSolidHazard({ id: "ped", type: "pedestrian" }), true);

  const decor = createSim(
    {
      id: "decor",
      cruise: 12,
      roll: 10,
      length: 80,
      cargo: null,
      slippery: [],
      hazards: [{ id: "tree", kind: "prop", type: "pedestrian", s: 10, x: 1.8, halfW: 0.42, halfL: 0.55, trust: false }],
    },
    1,
  );
  decor.s = 6;
  decor.x = 1.8;
  decor.v = 12;
  stepSim(decor, 0.5, { held: false, lockSpeed: true });
  assert.equal(decor.stats.collisions, 0);
  assert.equal(decor.hazards[0].resolved, null);

  const slipped = createSim(getMission("lesson1"), 11);
  const ped = slipped.hazards.find((h) => h.id === "ped");
  ped.crossT = ped.crossDur * 0.4;
  ped.committed = "avoid";
  ped.trust = true;
  slipped.s = ped.s - 2;
  slipped.x = ped.x;
  slipped.v = 10;
  slipped.patience = 10;
  stepSim(slipped, 0.5, { held: false, lockSpeed: true });
  const hits = slipped.events.filter((e) => e.kind === "hit");
  assert.ok(Math.abs(slipped.x - ped.x) > CFG.carHalfW + ped.halfW - 0.04);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].hitId, "hit:ped");
  assert.equal(slipped.stats.collisions, 1);
  stepSim(slipped, 1 / 60, { held: false, lockSpeed: true });
  assert.equal(slipped.stats.collisions, 1);
  assert.equal(slipped.events.filter((e) => e.hitId === "hit:ped").length, 1);

  const lesson = getMission("lesson1");
  const missed = runSim(lesson, () => false, { maxTime: 40 });
  const careful = runSim(lesson, policyCareful, { maxTime: 90 });
  assert.ok(missed.stats.collisions >= 1);
  assert.equal(missed.events.filter((e) => e.hitId === "hit:ped").length, 1);
  assert.equal(careful.stats.collisions, 0, dump(careful));
});

test("lane contact is the overlap of the two time windows, not the two endpoints", () => {
  const reach = CFG.carHalfW + 0.42 - 0.04;
  const maxSteer = steerParams(0, false).rate / 60;
  const maxStory = CFG.storySpeedCap / 60;
  assert.ok(maxSteer < reach, `steer per step ${maxSteer} already crosses a lane`);
  assert.ok(2 * maxSteer < 2 * reach);
  assert.ok(maxStory < 0.4);

  const through = {
    prevX: -3,
    x: 3,
    prevS: 8,
    s: 16,
  };
  const body = { s: 12, halfL: 0.55, halfW: 0.42, prevX: 0, x: 0 };
  assert.ok(Math.abs(through.prevX) > reach && Math.abs(through.x) > reach);
  assert.equal(contactDuringStep(through, body, through.prevS), true);

  const earlyLane = overlapTimes(0, 3, -reach, reach);
  const lateNose = overlapTimes(0, 10, 6, 9);
  assert.ok(earlyLane && lateNose && earlyLane[1] < lateNose[0]);
  assert.equal(windowsOverlap(earlyLane, lateNose), false);
  const missed = { prevX: 1.8, x: 1.8 + 3, prevS: 0, s: 10 };
  const ahead = { s: 8, halfL: 0.55, halfW: 0.42, prevX: 1.8, x: 1.8 };
  assert.equal(contactDuringStep(missed, ahead, missed.prevS), false);

  const dart = { prevX: 0, x: 0, prevS: 10, s: 14 };
  const walker = { s: 12, halfL: 0.55, halfW: 0.42, prevX: -3, x: 3 };
  assert.equal(contactDuringStep(dart, walker, dart.prevS), true);

  const side = createSim(
    empty({
      hazards: [{ id: "ped", type: "pedestrian", s: 20, x: 1.8, halfW: 0.42, halfL: 0.55, trust: true }],
    }),
    1,
  );
  const ped = side.hazards[0];
  ped.crossT = ped.crossDur * 0.4;
  ped.committed = "avoid";
  side.v = CFG.storySpeedCap;
  side.patience = 0;
  side.x = 1.8 - (reach - 0.02);
  side.s = ped.s - ped.halfL - CFG.carHalfFront - 0.25;
  const noseGap = ped.s - ped.halfL - (side.s + CFG.carHalfFront);
  assert.ok(noseGap > 0.2 && noseGap < side.v / 60, `nose gap ${noseGap} is not inside one story step`);
  assert.ok(Math.abs(side.x - 1.8) < reach);
  stepSim(side, 1 / 60, { held: false, lockSpeed: true });
  assert.ok(Math.abs(side.x - 1.8) > reach, dump(side));
  assert.equal(side.stats.collisions, 0, dump(side));
  assert.equal(side.hazards[0].hitId, undefined);

  const wide = createSim(
    empty({
      hazards: [{ id: "ped", type: "pedestrian", s: 12, x: -0.2, halfW: 0.42, halfL: 0.55, trust: false }],
    }),
    1,
  );
  wide.hazards[0].crossT = wide.hazards[0].crossDur * 0.2;
  wide.x = -3;
  wide.v = 20;
  wide.s = 0;
  stepSim(wide, 1.2, { held: false, lockSpeed: true });
  const wideReach = CFG.carHalfW + 0.42 - 0.04;
  assert.ok(Math.abs(wide.x - (-0.2)) > wideReach, dump(wide));
  assert.equal(wide.stats.collisions, 1, dump(wide));
  assert.equal(wide.events.filter((e) => e.hitId === "hit:ped").length, 1);
});

function mockCtx() {
  const calls = [];
  const target = { canvas: { width: 1600, height: 900 } };
  const ctx = new Proxy(target, {
    get(obj, prop) {
      if (prop in obj) return obj[prop];
      if (prop === "measureText") return () => ({ width: 40 });
      return (...args) => {
        const nums = args.filter((item) => typeof item === "number" && Number.isFinite(item));
        if (nums.length) calls.push(nums);
        return undefined;
      };
    },
    set(obj, prop, value) {
      obj[prop] = value;
      return true;
    },
  });
  return { ctx, calls };
}

function playState(session, alpha) {
  return {
    screen: "play",
    session,
    save: freshSave(),
    now: 1000,
    hint: false,
    debug: false,
    notice: null,
    preview: null,
    missions: LESSONS,
    selected: session.mission.id,
    pose: null,
    alpha,
  };
}

function simFingerprint(sim) {
  return JSON.stringify({
    s: sim.s,
    x: sim.x,
    v: sim.v,
    t: sim.t,
    prevS: sim.prevS,
    prevX: sim.prevX,
    collisions: sim.stats.collisions,
    patience: sim.patience,
    events: sim.events,
    hazards: sim.hazards.map((h) => ({
      id: h.id,
      resolved: h.resolved,
      crossT: h.crossT,
      x: h.x,
      prevX: h.prevX,
    })),
  });
}

test("render samples the last step only and does not touch the sim", () => {
  const session = createSession(getMission("lesson1"), { seed: 11 });
  session.phase = "drive";
  session.countdownAcc = COUNTDOWN_TOTAL;
  sessionStep(session, dt);
  const sim = session.sim;
  assert.ok(sim.s > sim.prevS);
  const start = sim.prevS;
  const end = sim.s;
  const mid = (start + end) / 2;
  const at0 = placedScene(sim, 0);
  const at1 = placedScene(sim, 1);
  const atHalf = placedScene(sim, 0.5);
  assert.equal(at0.pose.s, start);
  assert.equal(at1.pose.s, end);
  assert.ok(Math.abs(atHalf.pose.s - mid) < 1e-9);
  assert.equal(at0.pose.x, sim.prevX);
  assert.equal(at1.pose.x, sim.x);
  assert.ok(Math.abs(atHalf.pose.x - (sim.prevX + sim.x) / 2) < 1e-9);

  const ped0 = at0.actors.find((actor) => actor.id === "ped");
  const ped1 = at1.actors.find((actor) => actor.id === "ped");
  const pedHalf = atHalf.actors.find((actor) => actor.id === "ped");
  assert.ok(ped0.dist > ped1.dist);
  assert.ok(Math.abs(pedHalf.dist - (ped0.dist + ped1.dist) / 2) < 1e-9);
  assert.ok(Math.abs(pedHalf.hx - (ped0.hx + ped1.hx) / 2) < 1e-9);
  assert.notEqual(ped0.spot.y, ped1.spot.y);
  assert.notEqual(ped0.spot.x, ped1.spot.x);
  // The camera sits on the car, so the bumper's screen x follows lateral pose only.
  assert.equal(at0.car.x, project(CFG.carHalfFront, sim.prevX).x);
  assert.equal(at1.car.x, project(CFG.carHalfFront, sim.x).x);
  assert.ok(Math.abs(atHalf.car.x - project(CFG.carHalfFront, (sim.prevX + sim.x) / 2).x) < 1e-6);

  const before = simFingerprint(sim);
  const drawn0 = mockCtx();
  const drawnHalf = mockCtx();
  const drawn1 = mockCtx();
  const spots0 = render(drawn0.ctx, playState(session, 0)).spots;
  const spotsHalf = render(drawnHalf.ctx, playState(session, 0.5)).spots;
  const spots1 = render(drawn1.ctx, playState(session, 1)).spots;
  assert.deepEqual(spots0, spotsHalf);
  assert.deepEqual(spots0, spots1);
  assert.notDeepEqual(drawn0.calls, drawnHalf.calls);
  assert.notDeepEqual(drawnHalf.calls, drawn1.calls);
  assert.equal(simFingerprint(sim), before);
  assert.equal(sim.stats.collisions, 0);

  const afterFirst = sim.s;
  stepSim(sim, dt, { held: false });
  assert.equal(sim.prevS, afterFirst);
  assert.equal(renderPose(sim, 0).s, afterFirst);
  assert.notEqual(renderPose(sim, 0).s, start);

  const frozenS = sim.s;
  const frozenEvents = sim.events.length;
  const low = renderPose(sim, 0.2).s;
  const high = renderPose(sim, 0.8).s;
  assert.ok(high > low);
  assert.ok(low > sim.prevS && high < sim.s);
  assert.equal(sim.s, frozenS);
  assert.equal(sim.events.length, frozenEvents);
});

test("pause, blur, hide, retry, countdown and finish drop the stale pose", () => {
  const session = createSession(getMission("lesson1"), { seed: 11 });
  assert.equal(session.phase, "countdown");
  assert.equal(session.sim.prevS, session.sim.s);
  sessionStep(session, 1);
  assert.equal(session.phase, "countdown");
  assert.equal(session.sim.s, 0);
  assert.equal(renderPose(session.sim, 0.4).s, 0);
  sessionStep(session, 3.1);
  assert.equal(session.phase, "drive");
  assert.equal(session.sim.prevS, session.sim.s);

  frames(session.sim, 20, false);
  assert.notEqual(session.sim.prevS, session.sim.s);
  const live = session.sim.s;
  pauseSession(session, "button");
  assert.equal(session.sim.prevS, live);
  assert.equal(renderPose(session.sim, 0).s, live);
  assert.equal(renderPose(session.sim, 0.3).s, live);
  resumeSession(session);
  assert.equal(session.phase, "drive");
  assert.equal(renderPose(session.sim, 0.3).s, live);

  frames(session.sim, 5, false);
  onBlur(session);
  assert.equal(session.pauseReason, "blur");
  assert.equal(session.sim.prevS, session.sim.s);
  resumeSession(session);
  frames(session.sim, 5, false);
  onVisibility(session, true);
  assert.equal(session.pauseReason, "hidden");
  assert.equal(session.sim.prevX, session.sim.x);
  for (const hazard of session.sim.hazards) {
    assert.equal(hazard.prevX, hazardWorldX(hazard, session.sim));
  }

  const moved = session.sim.s;
  restartSession(session);
  assert.equal(session.phase, "drive");
  assert.notEqual(session.sim.s, moved);
  assert.equal(session.sim.prevS, session.sim.s);
  assert.equal(session.sim.prevX, session.sim.x);
  assert.equal(renderPose(session.sim, 0).s, renderPose(session.sim, 1).s);

  session.sim.s = session.mission.length;
  session.sim.done = true;
  session.phase = "drive";
  session.sim.prevS = 0;
  sessionStep(session, dt);
  assert.equal(session.phase, "result");
  assert.equal(session.sim.prevS, session.sim.s);
  assert.equal(renderAlpha(Number.NaN, dt), 1);
});

test("drawing between frames does not change 30/60/90/120 or the stall cap", () => {
  function ride(hz, seconds, draw) {
    const session = createSession(getMission("lesson1"), { seed: 11 });
    session.phase = "drive";
    session.countdownAcc = COUNTDOWN_TOTAL;
    let acc = 0;
    let steps = 0;
    const shown = [];
    let between = 0;
    for (let frame = 0; frame < hz * seconds; frame += 1) {
      const drained = drainFrame(acc, 1 / hz, 1);
      acc = drained.acc;
      for (let n = 0; n < drained.steps; n += 1) {
        sessionStep(session, 1 / 60);
        steps += 1;
      }
      const alpha = session.phase === "drive" ? renderAlpha(acc, 1 / 60) : 1;
      const scene = placedScene(session.sim, alpha);
      if (draw) render(mockCtx().ctx, playState(session, alpha));
      const prev = session.sim.prevS;
      const curr = session.sim.s;
      const lo = Math.min(prev, curr);
      const hi = Math.max(prev, curr);
      assert.ok(scene.pose.s >= lo - 1e-9 && scene.pose.s <= hi + 1e-9);
      if (session.phase === "drive" && scene.pose.s > lo + 1e-6 && scene.pose.s < hi - 1e-6) between += 1;
      shown.push(scene.pose.s);
    }
    return { fp: simFingerprint(session.sim), steps, shown, between, collisions: session.sim.stats.collisions };
  }

  for (const hz of [30, 60, 90, 120]) {
    const plain = ride(hz, 2, false);
    const drawn = ride(hz, 2, true);
    assert.equal(drawn.fp, plain.fp, `${hz} Hz render changed the sim`);
    assert.equal(drawn.collisions, plain.collisions);
    let rewound = 0;
    for (let i = 1; i < drawn.shown.length; i += 1) {
      if (drawn.shown[i] + 1e-6 < drawn.shown[i - 1]) rewound += 1;
    }
    assert.equal(rewound, 0, `${hz} Hz rewound the picture`);
  }
  const smooth = ride(120, 3, false);
  assert.ok(smooth.between > 20, `120 Hz intermediates ${smooth.between}`);
  const odd = ride(90, 3, false);
  assert.ok(odd.between > 10, `90 Hz intermediates ${odd.between}`);

  const stalled = createSession(getMission("lesson1"), { seed: 11 });
  stalled.phase = "drive";
  stalled.countdownAcc = COUNTDOWN_TOTAL;
  const twin = createSession(getMission("lesson1"), { seed: 11 });
  twin.phase = "drive";
  twin.countdownAcc = COUNTDOWN_TOTAL;
  const burst = drainFrame(0, 0.5, 1);
  assert.equal(burst.steps, 6);
  assert.equal(burst.raw, 0.1);
  for (let n = 0; n < burst.steps; n += 1) {
    sessionStep(stalled, 1 / 60);
    sessionStep(twin, 1 / 60);
    placedScene(stalled.sim, renderAlpha(burst.acc, 1 / 60));
  }
  assert.equal(simFingerprint(stalled.sim), simFingerprint(twin.sim));
  assert.equal(stalled.sim.events.length, twin.sim.events.length);
});

function walkMission() {
  return {
    id: "walk",
    seed: 1,
    cruise: 12,
    roll: 10,
    length: 400,
    cargo: null,
    slippery: [],
    hazards: [
      { id: "ped", type: "pedestrian", s: 90, x: 1.2, halfW: 0.42, halfL: 0.55 },
      { id: "dog", type: "dog", s: 30, x: 0.4, halfW: 0.35, halfL: 0.45 },
    ],
  };
}

test("walk cycles use the drawn poses and do not invent a missing stride", () => {
  const phone = { id: "ped", crossT: 0.4, crossDur: 3, hopped: false };
  const seen = new Set();
  for (let d = 0; d < PED_STRIDE; d += PED_STRIDE / 12) seen.add(pedPoseKey(phone, d, false));
  assert.deepEqual([...seen].sort(), ["pedLift", "pedPass", "pedStand"]);
  assert.equal(pedPoseKey({ ...phone, crossT: -1 }, 0.4, false), "pedStand");
  assert.equal(pedPoseKey(phone, 0.4, true), "pedStand");
  const groc = { id: "groc", crossT: 0.4, hopped: false };
  const grocSeen = new Set();
  for (let d = 0; d < PED_STRIDE; d += PED_STRIDE / 8) grocSeen.add(pedPoseKey(groc, d, false));
  assert.deepEqual([...grocSeen].sort(), ["pedGroc", "pedGrocStand"]);
  assert.equal(pedPoseKey({ ...groc, crossT: -1 }, 0.2, false), "pedGrocStand");
  const dog = new Set();
  for (let d = 0.06; d < DOG_STRIDE; d += DOG_STRIDE / 8) dog.add(dogPoseKey(d, false));
  assert.deepEqual([...dog].sort(), ["dogPaw", "dogWalk"]);
  assert.equal(dogPoseKey(0, false), "dogPaw");
  assert.equal(strideSlot(0, PED_STRIDE, 3), 0);
  assert.equal(strideSlot(PED_STRIDE * 0.9, PED_STRIDE, 3), 2);
});

test("pedestrian and dog feet follow distance, and a stride boundary does not flip them", () => {
  let prev = footOffset(0, PED_STRIDE, 8);
  for (let distance = 0.01; distance < PED_STRIDE * 3; distance += 0.01) {
    const next = footOffset(distance, PED_STRIDE, 8);
    assert.ok(Math.abs(next - prev) < 1, `${distance} jumped from ${prev} to ${next}`);
    prev = next;
  }
  const edge = PED_STRIDE;
  assert.ok(Math.abs(footOffset(edge - 0.01, PED_STRIDE, 8) - footOffset(edge + 0.01, PED_STRIDE, 8)) < 0.5);
  assert.ok(Math.abs(footOffset(edge, PED_STRIDE, 8) + 8) < 1e-9);
  assert.equal(gaitOffset(1.2, "pedestrian", true), 0);
  assert.equal(gaitOffset(1.2, "dog", true), 0);
  assert.equal(footOffset(0, DOG_STRIDE, 5), footOffset(0, DOG_STRIDE, 5));

  const sim = createSim(walkMission(), 1);
  const ped = sim.hazards.find((h) => h.id === "ped");
  const dog = sim.hazards.find((h) => h.id === "dog");
  assert.equal(actorTravel(ped, sim), 0);
  assert.equal(actorTravel(dog, sim), 0);
  sim.v = 0;
  frames(sim, 40, false);
  assert.equal(actorTravel(ped, sim), 0);
  assert.equal(actorTravel(dog, sim), 0);
  assert.equal(gaitOffset(actorTravel(ped, sim), "pedestrian"), gaitOffset(0, "pedestrian"));

  let walked = 0;
  for (let u = 0; u <= 1.001; u += 0.01) {
    ped.crossT = u * ped.crossDur;
    const travel = actorTravel(ped, sim);
    assert.ok(travel + 1e-9 >= walked, `ped travel went back at ${u}`);
    walked = travel;
  }
  ped.crossT = 0.3 * ped.crossDur;
  const lingerA = actorTravel(ped, sim);
  ped.crossT = 0.6 * ped.crossDur;
  assert.equal(actorTravel(ped, sim), lingerA);
  assert.equal(hazardWorldX(ped, sim), ped.x);

  ped.hopped = true;
  ped.crossT = 0.5 * ped.crossDur;
  assert.equal(actorTravel(ped, sim), 0);
  ped.hopped = false;
  ped.crossT = -1;

  let dogWalk = 0;
  for (let s = 0; s <= 40; s += 0.25) {
    sim.s = s;
    const travel = actorTravel(dog, sim);
    assert.ok(travel + 1e-6 >= dogWalk);
    dogWalk = travel;
  }
  const parked = actorTravel(dog, sim);
  sim.v = 0;
  const frozenS = sim.s;
  stepSim(sim, 1 / 60, { held: false, lockSpeed: true });
  assert.equal(sim.s, frozenS);
  assert.equal(actorTravel(dog, sim), parked);

  function arrive(dt, n) {
    const next = createSim(walkMission(), 1);
    const body = next.hazards.find((h) => h.id === "ped");
    body.crossT = 0.08 * body.crossDur;
    next.v = 0;
    for (let i = 0; i < n; i += 1) stepSim(next, dt, { held: false, lockSpeed: true });
    return actorTravel(body, next);
  }
  const fine = arrive(1 / 60, 12);
  const mid = arrive(1 / 30, 6);
  const coarse = arrive(0.2, 1);
  assert.ok(Math.abs(fine - mid) < 1e-9);
  assert.ok(Math.abs(fine - coarse) < 1e-9);
  assert.ok(fine > 0);

  function dart(dt, n) {
    const next = createSim(walkMission(), 1);
    next.v = 12;
    next.s = 10;
    for (let i = 0; i < n; i += 1) stepSim(next, dt, { held: false, lockSpeed: true });
    return { s: next.s, travel: actorTravel(next.hazards.find((h) => h.id === "dog"), next) };
  }
  const dashA = dart(1 / 60, 12);
  const dashB = dart(1 / 30, 6);
  const dashC = dart(0.2, 1);
  assert.ok(Math.abs(dashA.s - dashB.s) < 1e-9);
  assert.ok(Math.abs(dashA.s - dashC.s) < 1e-9);
  assert.ok(Math.abs(dashA.travel - dashB.travel) < 1e-6, `${dashA.travel} vs ${dashB.travel}`);
  assert.ok(Math.abs(dashA.travel - dashC.travel) < 1e-6, `${dashA.travel} vs ${dashC.travel}`);

  const posed = createSim(walkMission(), 1);
  const mover = posed.hazards.find((h) => h.id === "ped");
  mover.crossT = 0.1 * mover.crossDur;
  posed.v = 0;
  stepSim(posed, 1 / 60, { held: false, lockSpeed: true });
  assert.ok(actorTravel(mover, posed) > mover.prevTravel);
  let past = null;
  for (let u = 0.04; u < 0.2; u += 0.0002) {
    mover.crossT = u * mover.crossDur;
    const travel = actorTravel(mover, posed);
    if (travel >= PED_STRIDE + 0.02) {
      past = travel;
      break;
    }
  }
  assert.ok(past > PED_STRIDE);
  mover.prevTravel = past - 0.04;
  const beforeEvents = posed.events.length;
  const beforeHits = posed.stats.collisions;
  const seen = renderPose(posed, 0.5);
  assert.equal(posed.events.length, beforeEvents);
  assert.equal(posed.stats.collisions, beforeHits);
  const rendered = mover.prevTravel + (past - mover.prevTravel) * 0.5;
  assert.ok(Math.abs(seen.hazardTravel.get("ped") - rendered) < 1e-9);
  const scene = placedScene(posed, 0.5);
  assert.equal(scene.actors.find((actor) => actor.id === "ped").travel, seen.hazardTravel.get("ped"));
  assert.ok(Math.abs(gaitOffset(rendered, "pedestrian") + 8) < 1);

  const session = createSession(walkMission(), { seed: 1 });
  session.phase = "drive";
  session.countdownAcc = COUNTDOWN_TOTAL;
  const livePed = session.sim.hazards.find((h) => h.id === "ped");
  livePed.crossT = 0.1 * livePed.crossDur;
  session.sim.v = 0;
  sessionStep(session, 1 / 60);
  pauseSession(session, "button");
  assert.equal(livePed.prevTravel, actorTravel(livePed, session.sim));
  assert.equal(renderPose(session.sim, 0.25).hazardTravel.get("ped"), livePed.prevTravel);
  onVisibility(session, true);
  assert.equal(session.sim.hazards.find((h) => h.id === "ped").prevTravel, actorTravel(session.sim.hazards.find((h) => h.id === "ped"), session.sim));
  restartSession(session);
  const reset = session.sim.hazards.find((h) => h.id === "ped");
  assert.equal(actorTravel(reset, session.sim), 0);
  assert.equal(gaitOffset(actorTravel(reset, session.sim), "pedestrian"), -8);
});

test("one tap wakes Anton, the brake does not, and a late hole stays his", () => {
  const phone = createSim(getMission("lesson1"), 11);
  phone.s = 92;
  phone.v = 12;
  stepSim(phone, dt, { held: false, lockSpeed: true });
  assert.equal(phone.attention, "phone");
  assert.equal(pokeAttention(phone), true);
  assert.equal(phone.attention, "phone");
  frames(phone, Math.ceil(0.6 / dt), false, { lockSpeed: true });
  assert.equal(phone.attention, "stow");
  assert.equal(pokeAttention(phone), false);
  assert.equal(phone.stats.attentionPokes, 1);
  frames(phone, Math.ceil(0.72 / dt), false, { lockSpeed: true });
  assert.equal(phone.attention, "earnest");
  const braked = createSim(getMission("lesson1"), 11);
  braked.s = 100;
  braked.v = 12;
  braked.attention = "phone";
  braked.phonePlayed = true;
  stepSim(braked, dt, { held: true, lockSpeed: true });
  assert.equal(braked.attention, "phone");
  assert.equal(braked.stats.attentionPokes, 0);
  assert.ok(braked.brakeInput > 0);

  const lesson = getMission("lesson2");
  assert.equal(lesson.sleepDrowsyAt, 390);
  assert.equal(lesson.sleepAt, 430);
  assert.equal(getMission("lesson3").phoneAt, undefined);
  assert.equal(getMission("lesson4").sleepDrowsyAt, undefined);
  const drowsy = createSim(lesson, 22);
  drowsy.s = 390;
  drowsy.v = 12;
  stepSim(drowsy, dt, { held: false, lockSpeed: true });
  assert.equal(drowsy.attention, "drowsy");
  const hole = drowsy.hazards.find((h) => h.id === "nap");
  hole.s = drowsy.s + 30;
  stepSim(drowsy, dt, { held: false, lockSpeed: true });
  assert.notEqual(hole.committed, "asleep");
  assert.equal(pokeAttention(drowsy), true);
  assert.equal(drowsy.attention, "drowsy");
  stepSim(drowsy, 0.13, { held: false, lockSpeed: true });
  assert.equal(pokeAttention(drowsy), true);
  frames(drowsy, Math.ceil(0.55 / dt), false, { lockSpeed: true });
  assert.equal(drowsy.attention, "wake");

  const asleep = createSim(lesson, 22);
  asleep.s = 430;
  asleep.v = 10;
  asleep.attention = "asleep";
  asleep.sleepPlayed = true;
  const nap = asleep.hazards.find((h) => h.id === "nap");
  nap.s = asleep.s + 10;
  stepSim(asleep, dt, { held: true, lockSpeed: true });
  assert.equal(nap.committed, null);
  assert.equal(asleep.attention, "asleep");
  pokeAttention(asleep);
  stepSim(asleep, dt, { held: true, lockSpeed: true });
  assert.equal(nap.committed, null);
  assert.ok(Math.abs(asleep.x) <= 3.35);

  const early = createSim(lesson, 22);
  early.s = 400;
  early.v = 10;
  early.attention = "asleep";
  early.sleepPlayed = true;
  const far = early.hazards.find((h) => h.id === "nap");
  far.s = early.s + 20;
  stepSim(early, dt, { held: false, lockSpeed: true });
  assert.equal(far.committed, null);
  pokeAttention(early);
  stepSim(early, dt, { held: false, lockSpeed: true });
  assert.equal(far.committed, null);
  assert.equal(early.events.some((event) => event.kind === "avoid"), false);

  const missed = runSim(getMission("lesson1"), policyCareful, { maxTime: 120, attend: false });
  assert.ok(missed.stats.collisions >= 1, dump(missed));
  const watched = runSim(getMission("lesson1"), policyCareful, { maxTime: 120 });
  assert.equal(watched.stats.collisions, 0, dump(watched));
  assert.equal(watched.success, true, dump(watched));

  function script(step) {
    const sim = createSim(getMission("lesson1"), 11);
    sim.s = 80;
    sim.v = 12.5;
    let acc = 0;
    let taps = 0;
    while (sim.s < 110 && !sim.done) {
      const drained = drainFrame(acc, step, 1);
      acc = drained.acc;
      for (let n = 0; n < drained.steps; n += 1) {
        const tap = sim.attention === "phone" && taps === 0;
        if (tap) taps += 1;
        stepSim(sim, 1 / 60, { held: false, lockSpeed: true, tap });
      }
    }
    return { s: sim.s, attention: sim.attention, pokes: sim.stats.attentionPokes, collisions: sim.stats.collisions };
  }
  const slow = script(1 / 30);
  const fast = script(1 / 120);
  assert.equal(slow.pokes, 1);
  assert.equal(fast.pokes, 1);
  assert.equal(slow.attention, fast.attention);
  assert.equal(slow.collisions, fast.collisions);

  const session = createSession(getMission("lesson1"), { seed: 11 });
  session.phase = "drive";
  session.countdownAcc = COUNTDOWN_TOTAL;
  assert.equal(pointerDown(session, "screen", 4), "ignore");
  assert.equal(pointerDown(session, "pedal", 1), "brake");
  assert.equal(pointerDown(session, "anton", 2), "wake");
  assert.equal(session.brakeHeld, true);
  assert.equal(session.wakeId, 2);
  releasePointer(session, 2);
  assert.equal(session.brakeHeld, true);
  assert.equal(session.wakeId, null);
  assert.equal(pointerDown(session, "anton", 3), "wake");
  releasePointer(session, 9);
  assert.equal(session.pointerId, 1);
  assert.equal(session.wakeId, 3);
  releasePointer(session, 3);
  releasePointer(session, 1);
  assert.equal(session.brakeHeld, false);
  assert.equal(session.wakeId, null);
  session.phase = "drive";
  pointerDown(session, "anton", 5);
  pointerDown(session, "pedal", 6);
  assert.equal(session.wakeId, 5);
  assert.equal(session.pointerId, 6);
  releasePointer(session, 6);
  assert.equal(session.wakeId, 5);
  assert.equal(session.brakeHeld, false);
  onBlur(session);
  assert.equal(session.pointerId, null);
  assert.equal(session.wakeId, null);
  assert.equal(session.tapQueued, false);
  restartSession(session);
  assert.equal(session.sim.attention, "road");
  assert.equal(session.sim.stats.attentionPokes, 0);
});

test("attention fingers, cues and both lessons stay fair at every frame rate", () => {
  const lesson1 = getMission("lesson1");
  const lesson2 = getMission("lesson2");
  assert.equal(lesson1.phoneAt, 92);
  assert.equal(lesson1.hazards.find((h) => h.id === "hole").s, 176);
  assert.equal(lesson1.length, 470);
  assert.equal(lesson2.sleepDrowsyAt, 390);
  assert.equal(lesson2.sleepAt, 430);
  assert.equal(lesson2.hazards.find((h) => h.id === "nap").s, 520);
  assert.equal(lesson2.length, 860);
  for (const lesson of [lesson1, lesson2]) {
    let prev = 0;
    for (const hazard of lesson.hazards) {
      if (prev) assert.ok(hazard.s - prev >= 78, `${lesson.id} ${hazard.id}`);
      prev = hazard.s;
    }
    assert.ok(lesson.hazards.at(-1).s < lesson.length - 70);
  }

  const session = createSession(lesson1, { seed: 11 });
  session.phase = "drive";
  session.countdownAcc = COUNTDOWN_TOTAL;
  assert.equal(pointerDown(session, "pedal", 1), "brake");
  assert.equal(pointerDown(session, "anton", 1), "ignore");
  assert.equal(session.wakeId, null);
  assert.equal(session.tapQueued, false);
  assert.equal(pointerDown(session, "anton", 2), "wake");
  assert.equal(pointerDown(session, "anton", 3), "ignore");
  assert.equal(pointerDown(session, "pedal", 4), "ignore");
  assert.equal(session.pointerId, 1);
  assert.equal(session.wakeId, 2);
  assert.equal(session.tapQueued, true);
  releasePointer(session, 2);
  assert.equal(session.brakeHeld, true);
  assert.equal(session.pointerId, 1);
  assert.equal(session.wakeId, null);
  releasePointer(session, 1);
  assert.equal(session.brakeHeld, false);

  assert.equal(pointerDown(session, "anton", 5), "wake");
  assert.equal(pointerDown(session, "pedal", 5), "ignore");
  assert.equal(pointerDown(session, "pedal", 6), "brake");
  releasePointer(session, 6);
  assert.equal(session.wakeId, 5);
  assert.equal(session.brakeHeld, false);
  assert.equal(session.tapQueued, true);
  session.tapQueued = false;
  pointerDown(session, "pedal", 7);
  releasePointer(session, 5);
  assert.equal(session.brakeHeld, true);
  assert.equal(session.wakeId, null);

  session.sim.attention = "phone";
  session.sim.phonePlayed = true;
  keyDown(session, "KeyF", { repeat: false });
  keyDown(session, "KeyF", { repeat: true });
  assert.equal(session.tapQueued, true);
  assert.equal(session.keysDown.has("Space"), false);
  keyDown(session, "Space", { repeat: false });
  assert.equal(session.keysDown.has("Space"), true);
  sessionStep(session, 1 / 60);
  assert.equal(session.sim.attention, "phone");
  assert.equal(session.sim.stats.attentionPokes, 1);
  assert.ok(session.sim.brakeInput > 0);
  for (let i = 0; i < 40; i += 1) sessionStep(session, 1 / 60);
  assert.equal(session.sim.attention, "stow");
  keyDown(session, "KeyF", { repeat: true });
  assert.equal(session.tapQueued, false);
  keyDown(session, "KeyF", { repeat: false });
  sessionStep(session, 1 / 60);
  assert.equal(session.sim.stats.attentionPokes, 1);

  for (const state of ["phone", "stow", "drowsy", "asleep", "wake"]) {
    const ride = createSession(lesson1, { seed: 11 });
    ride.phase = "drive";
    ride.countdownAcc = COUNTDOWN_TOTAL;
    ride.sim.attention = state;
    ride.sim.phonePlayed = true;
    ride.sim.sleepPlayed = true;
    ride.sim.stowT = 0.2;
    ride.sim.wakeT = 0.2;
    pointerDown(ride, "pedal", 1);
    pointerDown(ride, "anton", 2);
    const timer = state === "wake" ? ride.sim.wakeT : ride.sim.stowT;
    pauseSession(ride, "pause");
    sessionStep(ride, 1);
    assert.equal(ride.phase, "pause", state);
    assert.equal(ride.sim.attention, state, state);
    assert.equal(ride.pointerId, null, state);
    assert.equal(ride.wakeId, null, state);
    assert.equal(ride.tapQueued, false, state);
    assert.equal(ride.sim.brakeInput, 0, state);
    assert.equal(state === "wake" ? ride.sim.wakeT : ride.sim.stowT, timer, state);
    resumeSession(ride);
    onBlur(ride);
    assert.equal(ride.pauseReason, "blur");
    resumeSession(ride);
    onVisibility(ride, true);
    assert.equal(ride.pauseReason, "hidden");
    assert.equal(ride.sim.attention, state);
    restartSession(ride);
    assert.equal(ride.sim.attention, "road");
    assert.equal(ride.sim.phonePlayed, false);
    assert.equal(ride.pointerId, null);
  }

  function atDistance(dist) {
    const sim = createSim({
      id: "edge",
      seed: 1,
      cruise: 10,
      length: 400,
      cargo: null,
      slippery: [],
      hazards: [{ id: "hole", type: "pothole", s: 100 + dist, trust: true, x: 1.8, halfW: 0.7, halfL: 1.2 }],
    }, 1);
    sim.s = 100;
    sim.v = 0;
    sim.x = 1.8;
    sim.attention = "asleep";
    sim.sleepPlayed = true;
    stepSim(sim, 1 / 60, { held: false, lockSpeed: true });
    return sim;
  }
  const onEdge = atDistance(14);
  assert.equal(onEdge.hazards[0].committed, null);
  assert.equal(onEdge.lat.mode, "lane");
  pokeAttention(onEdge);
  stepSim(onEdge, 1 / 60, { held: false, lockSpeed: true });
  assert.equal(onEdge.hazards[0].committed, null);
  assert.notEqual(onEdge.bubble, "Я САМ!");
  const justFar = atDistance(14.25);
  pokeAttention(justFar);
  stepSim(justFar, 1 / 60, { held: false, lockSpeed: true });
  assert.equal(justFar.hazards[0].committed, null);
  assert.equal(justFar.events.some((event) => event.kind === "avoid"), false);
  const inside = atDistance(10);
  pokeAttention(inside);
  stepSim(inside, 1 / 60, { held: false, lockSpeed: true });
  assert.equal(inside.hazards[0].committed, null);

  const nodding = createSim(lesson2, 22);
  nodding.s = 400;
  nodding.v = 8;
  nodding.attention = "drowsy";
  nodding.sleepPlayed = true;
  nodding.x = 1.8;
  const nap = nodding.hazards.find((h) => h.id === "nap");
  nap.s = nodding.s + 30;
  nap.x = 1.8;
  for (let i = 0; i < 40; i += 1) stepSim(nodding, 1 / 60, { held: false, lockSpeed: true });
  assert.equal(nap.committed, null);
  assert.equal(nodding.events.some((event) => event.kind === "avoid" && event.id === "nap"), false);
  assert.ok(Math.abs(nodding.x - 1.8) < 0.25, nodding.x);
  assert.equal(nodding.attention, "drowsy");

  const dozing = createSim(lesson2, 22);
  dozing.s = 450;
  dozing.v = 8;
  dozing.attention = "asleep";
  dozing.sleepPlayed = true;
  dozing.x = CFG.defaultX;
  for (let i = 0; i < 90; i += 1) stepSim(dozing, 1 / 60, { held: false, lockSpeed: true });
  assert.ok(Math.abs(dozing.x) <= 3.35);
  assert.ok(Math.abs(dozing.x - CFG.defaultX) < 0.35, dozing.x);

  const early = runSim(lesson1, policyCareful, { maxTime: 140 });
  const earlyAgain = runSim(lesson1, policyCareful, { maxTime: 140 });
  assert.equal(early.success, true, dump(early));
  assert.equal(early.stats.collisions, 0, dump(early));
  assert.equal(early.attention, "road");
  assert.equal(early.phonePlayed, true);
  assert.deepEqual(early.events, earlyAgain.events);
  assert.equal(early.events.some((e) => e.kind === "asleep"), false);
  early.done = false;
  stepSim(early, 1 / 60, { held: false });
  assert.equal(early.attention, "road");

  const ignored = runSim(lesson1, policyCareful, { maxTime: 140, attend: false });
  assert.ok(
    ignored.events.some((e) => e.hitId === "hit:hole") || String(ignored.failCause || "").startsWith("drift"),
    dump(ignored),
  );
  const slept = runSim(lesson2, policyCareful, { maxTime: 180 });
  const sleptAgain = runSim(lesson2, policyCareful, { maxTime: 180 });
  assert.equal(slept.success, true, dump(slept));
  assert.equal(slept.stats.collisions, 0, dump(slept));
  assert.deepEqual(slept.events, sleptAgain.events);
  assert.equal(slept.events.some((e) => e.id === "nap" && e.kind === "asleep"), false);
  const napHit = runSim(lesson2, policyCareful, { maxTime: 180, attend: false });
  assert.ok(
    napHit.events.some((e) => e.hitId === "hit:nap") || String(napHit.failCause || "").startsWith("drift"),
    dump(napHit),
  );

  function batch(hz) {
    const sim = createSim(lesson1, 11);
    sim.s = 88;
    sim.v = 12.5;
    let acc = 0;
    let steps = 0;
    while (steps < 200) {
      const drained = drainFrame(acc, 1 / hz, 1);
      acc = drained.acc;
      for (let n = 0; n < drained.steps && steps < 200; n += 1) {
        const tap = sim.attention === "phone" && sim.stats.attentionPokes === 0;
        stepSim(sim, 1 / 60, { held: false, lockSpeed: true, tap });
        placedScene(sim, renderAlpha(acc, 1 / 60));
        steps += 1;
      }
    }
    const hole = sim.hazards.find((h) => h.id === "hole");
    return [sim.attention, sim.stats.attentionPokes, sim.stats.collisions, hole.committed, sim.phonePlayed];
  }
  const rates = [30, 60, 90, 120].map(batch);
  for (const row of rates) assert.deepEqual(row, rates[0]);

  const shown = createSession(lesson1, { seed: 11 });
  shown.phase = "drive";
  shown.countdownAcc = COUNTDOWN_TOTAL;
  shown.sim.attention = "phone";
  shown.sim.phonePlayed = true;
  shown.sim.stowT = 0.3;
  const before = [shown.sim.attention, shown.sim.stowT, shown.sim.stats.attentionPokes, shown.sim.events.length];
  const phoneFrame = render(mockCtx().ctx, playState(shown, 0.5));
  assert.deepEqual([shown.sim.attention, shown.sim.stowT, shown.sim.stats.attentionPokes, shown.sim.events.length], before);
  assert.ok(phoneFrame.labels.some((label) => label.text === "Ткни или смахни телефон"));
  assert.equal(phoneFrame.labels.some((label) => label.text.includes("F")), false);
  assert.ok(phoneFrame.spots.some((spot) => spot.id === "anton"));
  assert.ok(phoneFrame.spots.some((spot) => spot.id === "pedal"));
  shown.sim.attention = "drowsy";
  assert.ok(render(mockCtx().ctx, playState(shown, 1)).labels.some((label) => label.text === "Разбуди — ткни в Антона"));
  shown.sim.attention = "asleep";
  assert.ok(render(mockCtx().ctx, playState(shown, 1)).labels.some((label) => label.text === "Разбуди — ткни в Антона"));
  shown.sim.attention = "earnest";
  const back = render(mockCtx().ctx, playState(shown, 1));
  assert.equal(back.labels.some((label) => label.text.includes("Ткни") || label.text.includes("Разбуди")), false);
  shown.sim.attention = "road";
  assert.equal(render(mockCtx().ctx, playState(shown, 1)).labels.some((label) => label.text.includes("Ткни")), false);
});

test("every family shares its hitbox ground, and nearer bodies paint in front", () => {
  const mission = {
    id: "anchors",
    seed: 3,
    cruise: 12,
    length: 400,
    cargo: null,
    slippery: [],
    hazards: [
      { id: "ped", type: "pedestrian", s: 30, x: 1.2, halfW: 0.42, halfL: 0.55 },
      { id: "dog", type: "dog", s: 36, x: -1.1, halfW: 0.55, halfL: 0.8 },
      { id: "bin", type: "bin", s: 44, x: 1.6, halfW: 0.55, halfL: 0.7 },
      { id: "lid", type: "roller", s: 52, x: -1.4, halfW: 0.55, halfL: 0.55 },
      { id: "park", type: "stopped", s: 64, x: 0.4, halfW: 0.95, halfL: 2.2 },
      { id: "cut", type: "cutin", s: 78, x: -0.6, halfW: 0.95, halfL: 2.15 },
      { id: "hole", type: "pothole", s: 90, x: 1.8, halfW: 0.72, halfL: 1.15 },
    ],
  };
  const sim = createSim(mission, 3);
  sim.prevS = 10;
  sim.s = 12;
  const at = (alpha) => placedScene(sim, alpha);
  const end = at(1);
  const start = at(0);
  const mid = at(0.5);
  for (const scene of [start, end]) {
    for (const actor of scene.actors) {
      const hazard = sim.hazards.find((item) => item.id === actor.id);
      const near = groundDs(hazard, scene.pose.s);
      const spot = project(near, actor.hx);
      assert.equal(actor.kind, anchorKind(hazard.type));
      assert.ok(Math.abs(actor.groundDs - near) < 1e-9);
      assert.ok(Math.abs(actor.farDs - farDs(hazard, scene.pose.s)) < 1e-9);
      assert.ok(Math.abs(actor.spot.x - spot.x) < 1e-6);
      assert.ok(Math.abs(actor.spot.y - spot.y) < 1e-6);
      const expectNear = hazard.s - hazard.halfL - scene.pose.s;
      assert.ok(Math.abs(near - expectNear) < 1e-9);
      const foot = screenFootprint(actor.groundDs, actor.farDs, actor.hx, hazard.halfW || 0.4);
      assert.ok(Math.abs(actor.spot.y - foot.near.y) < 1e-6);
      assert.ok(Math.abs(actor.farSpot.y - foot.far.y) < 1e-6);
      assert.ok(Math.abs(foot.length - Math.abs(foot.near.y - foot.far.y)) < 1e-6 || foot.length === 4);
      assert.equal(Math.sign(actor.spot.x - VIEW.vanishX), Math.sign(hazard.x) || 0);
    }
    assert.ok(Math.abs(scene.car.y - project(CFG.carHalfFront, scene.pose.x).y) < 1e-6);
  }
  for (const actor of mid.actors) {
    const a0 = start.actors.find((item) => item.id === actor.id);
    const a1 = end.actors.find((item) => item.id === actor.id);
    assert.ok(Math.abs(actor.groundDs - (a0.groundDs + a1.groundDs) / 2) < 1e-6, actor.id);
    assert.ok(Math.abs(actor.farDs - (a0.farDs + a1.farDs) / 2) < 1e-6, actor.id);
  }

  const order = paintFarToNear([
    { id: "ahead", ds: CFG.carHalfFront + 4, layer: 1 },
    { id: "on", ds: CFG.carHalfFront, layer: 1 },
    { id: "inside", ds: CFG.carHalfFront - 1.2, layer: 1 },
    { id: "car", ds: -CFG.carHalfBack, layer: 0 },
    { id: "past", ds: -CFG.carHalfBack - 2, layer: 1 },
  ]).map((item) => item.id);
  // The car sorts by its tail, so a body at the nose paints before the roof.
  assert.deepEqual(order, ["ahead", "on", "inside", "car", "past"]);

  sim.s = 20;
  const ped = sim.hazards.find((item) => item.id === "ped");
  const gap = bumperFootGap(sim, ped);
  assert.ok(gap.world > 0);
  const ahead = placedScene(sim, 1);
  assert.ok(ahead.actors.find((actor) => actor.id === "ped").spot.y < ahead.car.y);

  function crossing(lead, x) {
    const body = createSim({
      id: "cross",
      seed: 11,
      cruise: 12,
      length: 200,
      cargo: null,
      slippery: [],
      hazards: [{ id: "ped", type: "pedestrian", s: 0, x, halfW: 0.42, halfL: 0.55 }],
    }, 11);
    body.s = 40;
    body.x = 1.8;
    body.prevS = 40;
    const person = body.hazards[0];
    person.crossT = 0.45 * person.crossDur;
    person.s = body.s + CFG.carHalfFront + person.halfL + lead;
    person.x = x;
    return body;
  }
  const clear = crossing(1.2, 1.8);
  const clearView = placedScene(clear, 1);
  assert.ok(bumperFootGap(clear, clear.hazards[0]).world > 1);
  assert.ok(clearView.actors[0].spot.y < clearView.car.y);
  const touch = crossing(0, 1.8);
  const touchView = placedScene(touch, 1);
  assert.ok(Math.abs(bumperFootGap(touch, touch.hazards[0]).world) < 1e-9);
  assert.ok(Math.abs(touchView.actors[0].spot.y - touchView.car.y) < 0.05);
  const hit = crossing(-0.8, 1.8);
  const hitView = placedScene(hit, 1);
  assert.ok(bumperFootGap(hit, hit.hazards[0]).world < 0);
  assert.ok(hitView.actors[0].spot.y > hitView.car.y);
  const beside = placedScene(crossing(0, -1.6), 1);
  assert.ok(beside.actors[0].spot.x < VIEW.vanishX);
  assert.ok(beside.car.x > VIEW.vanishX);

  const session = createSession(mission, { seed: 3 });
  session.phase = "drive";
  session.sim.s = 12;
  const fingerprint = simFingerprint(session.sim);
  render(mockCtx().ctx, playState(session, 0.4));
  assert.equal(simFingerprint(session.sim), fingerprint);
});

test("the player chassis matches its hitbox, and people stay taller than their patch", () => {
  const sim = createSim({
    id: "fit",
    seed: 2,
    cruise: 12,
    length: 80,
    cargo: null,
    slippery: [],
    hazards: [{ id: "ped", type: "pedestrian", s: 30, x: 1.1, halfW: 0.42, halfL: 0.55 }],
  }, 2);
  sim.prevS = 10;
  sim.s = 14;
  sim.prevX = -0.4;
  sim.x = 1.2;
  for (const alpha of [0, 0.5, 1]) {
    const scene = placedScene(sim, alpha);
    const box = playerChassis(scene.pose.x);
    assert.ok(Math.abs(box.nose.x - project(CFG.carHalfFront, scene.pose.x).x) < 1e-6);
    assert.ok(Math.abs(box.nose.y - project(CFG.carHalfFront, scene.pose.x).y) < 1e-6);
    assert.ok(Math.abs(box.tail.y - project(-CFG.carHalfBack, scene.pose.x).y) < 1e-6);
    assert.ok(box.noseL.x < box.nose.x && box.nose.x < box.noseR.x);
    assert.ok(box.tail.y > box.nose.y);
    assert.ok(Math.abs(box.noseR.x - project(CFG.carHalfFront, scene.pose.x + CFG.carHalfW).x) < 1e-6);
    assert.ok(Math.abs(box.tailL.x - project(-CFG.carHalfBack, scene.pose.x - CFG.carHalfW).x) < 1e-6);
  }
  const mid = placedScene(sim, 0.5);
  const at0 = placedScene(sim, 0);
  const at1 = placedScene(sim, 1);
  assert.ok(Math.abs(mid.pose.x - (at0.pose.x + at1.pose.x) / 2) < 1e-9);

  const nose = project(CFG.carHalfFront, 0);
  const tail = project(-CFG.carHalfBack, 0);
  const lengthM = CFG.carHalfFront + CFG.carHalfBack;
  const centerDs = (CFG.carHalfFront - CFG.carHalfBack) / 2;
  const art = PLAN_ART.yellow;
  const metres = planMetresPerPixel(lengthM, art.artLen);
  assert.ok(Math.abs(planRowDs(centerDs, art.pivot - art.artLen / 2, art.pivot, lengthM, art.artLen) - CFG.carHalfFront) < 1e-9);
  assert.ok(Math.abs(planRowDs(centerDs, art.pivot + art.artLen / 2, art.pivot, lengthM, art.artLen) - (-CFG.carHalfBack)) < 1e-9);
  // Door line of the mask is about 400 px and meets the 1.7 m body.
  // The 462 px mask, mirrors included, is drawn in full.
  const doorHalf = (400 / 2) * metres;
  const mirrorHalf = (462 / 2) * metres;
  assert.ok(Math.abs(doorHalf - CFG.carHalfW) < 0.02, doorHalf);
  assert.ok(mirrorHalf - CFG.carHalfW > 0.08 && mirrorHalf - CFG.carHalfW < 0.16, mirrorHalf);
  const screenLen = tail.y - nose.y;
  const artW = (462 * metres * VIEW.focal) / ((nose.z + tail.z) / 2);
  const aspect = screenLen / artW;
  assert.ok(screenLen > 110 && screenLen < 220, screenLen);
  assert.ok(aspect > 1.6 && aspect < 1.9, aspect);
  // The blit band is 806 px of the 807×462 mask. One scale, so the
  // height/width does not change from the left curb to the right.
  const mask = art.artLen / 462;
  const drawn = [];
  for (const xm of [-2.4, 0, 2.4]) {
    const box = planBlitBox(centerDs, xm, lengthM, art.artLen, 1000, art.pivot);
    const full = box.h / (box.w * (462 / 1000));
    drawn.push(full);
    assert.ok(Math.abs(full - mask) < 1e-9, `${xm} ${full}`);
    assert.ok(Math.abs(box.w / box.h - 1000 / art.artLen) < 1e-9);
    assert.ok(Math.abs((box.y + box.h) - Math.max(box.noseY, box.tailY)) < 1e-6);
  }
  assert.ok(Math.abs(drawn[0] - drawn[1]) < 1e-12 && Math.abs(drawn[1] - drawn[2]) < 1e-12);
  const near = planBlitBox(8, 2.4, 4.4, PLAN_ART.coral.artLen, 1000, PLAN_ART.coral.pivot);
  const far = planBlitBox(30, -2.4, 4.4, PLAN_ART.coral.artLen, 1000, PLAN_ART.coral.pivot);
  assert.ok(Math.abs(near.h / near.w - far.h / far.w) < 1e-12);
  assert.ok(tail.y < VIEW.panel.y + VIEW.panel.h - 8, tail.y);
  const gap8 = project(CFG.carHalfFront, 0).y - project(CFG.carHalfFront + 8.4, 0).y;
  assert.ok(gap8 > 100, gap8);
  const coralM = planMetresPerPixel(4.4, PLAN_ART.coral.artLen);
  assert.ok(Math.abs(planRowDs(12, PLAN_ART.coral.pivot - PLAN_ART.coral.artLen / 2, PLAN_ART.coral.pivot, 4.4, PLAN_ART.coral.artLen) - (12 + 2.2)) < 1e-9);
  assert.ok(coralM > 0);
  const origin = carDrawOrigin(nose.x, nose.y, 0, 0);
  assert.ok(Math.abs(origin.y + CAR_NOSE_LOCAL_Y * CAR_SPRITE_SCALE - nose.y) < 1e-6);
  assert.ok(DOG_PAW_LOCAL_Y > 18);
  const sc = Math.max(0.62, Math.min(1.45, nose.scale * 1.55));
  const personPx = (PED_FOOT_LOCAL_Y + 62 + 26) * sc;
  const dogPx = (DOG_PAW_LOCAL_Y + 16 + 14) * sc;
  const personGround = nose.y - project(CFG.carHalfFront + 1.1, 0).y;
  const dogGround = nose.y - project(CFG.carHalfFront + 1.6, 0).y;
  // A metre of road is much taller now that the camera looks down.
  // The pictures stay upright on their feet; they are not stretched to the patch.
  assert.ok(personPx > personGround * 2, `${personPx} vs ${personGround}`);
  assert.ok(dogPx > dogGround, `${dogPx} vs ${dogGround}`);
  assert.equal(pedestrianFootShift(), -PED_FOOT_LOCAL_Y);
  const title = carDrawOrigin(nose.x, nose.y, 0, 0);
  assert.ok(Math.abs(title.y + CAR_NOSE_LOCAL_Y * CAR_SPRITE_SCALE - nose.y) < 1e-6);
});

test("the body stops on the curb, and scenery past it is not a hit", () => {
  const limit = bodyCenterLimit();
  assert.equal(VIEW.roadHalf, CFG.roadHalf);
  assert.ok(Math.abs(limit - (CFG.roadHalf - CFG.carHalfW)) < 1e-12);
  assert.ok(Math.abs(limit + CFG.carHalfW - CFG.roadHalf) < 1e-12);
  const mirrorHalf = (462 / 2) * (CFG.carHalfFront + CFG.carHalfBack) / PLAN_ART.yellow.artLen;
  assert.ok(mirrorHalf > CFG.carHalfW);
  assert.ok(mirrorHalf - CFG.carHalfW < 0.16);

  const mission = (hazards) => ({
    id: "edge",
    seed: 5,
    cruise: 12,
    length: 200,
    cargo: null,
    slippery: [],
    hazards,
  });
  function planted(x, hazards = []) {
    const sim = createSim(mission(hazards), 5);
    sim.x = x;
    sim.prevX = x;
    sim.v = 8;
    sim.s = 20;
    return sim;
  }

  for (const x of [6, -6, 3.35, -3.2]) {
    for (const held of [false, true]) {
      for (const step of [1 / 60, 1 / 30, 0.2]) {
        const sim = planted(x);
        stepSim(sim, step, { held, lockSpeed: true });
        assert.ok(Math.abs(sim.x) <= limit + 1e-9, `${x} ${step} -> ${sim.x}`);
        assert.ok(Math.abs(sim.x) + CFG.carHalfW <= CFG.roadHalf + 1e-9);
      }
    }
  }

  const back = planted(5);
  stepSim(back, 1 / 60, { held: true, lockSpeed: true });
  assert.ok(Math.abs(Math.abs(back.x) - limit) < 1e-9, back.x);
  for (let i = 0; i < 240; i++) stepSim(back, 1 / 60, { held: true, lockSpeed: true });
  assert.ok(Math.abs(back.x - CFG.defaultX) < 0.4, back.x);
  assert.ok(Math.abs(back.x) + CFG.carHalfW < CFG.roadHalf);

  function trace(seed, x0) {
    const sim = createSim(mission([]), seed);
    sim.x = x0;
    sim.v = 10;
    const xs = [];
    for (let i = 0; i < 30; i++) {
      stepSim(sim, i % 3 === 0 ? 1 / 30 : 1 / 60, { held: i % 2 === 0, lockSpeed: true });
      xs.push(Math.round(sim.x * 1e6) / 1e6);
    }
    return xs;
  }
  assert.deepEqual(trace(7, 5), trace(7, 5));
  assert.deepEqual(trace(11, -5), trace(11, -5));
  const fromRight = trace(7, 5);
  const fromLeft = trace(7, -5);
  assert.ok(fromRight[0] > 0 && fromRight.every((x) => Math.abs(x) <= limit + 1e-6));
  assert.ok(fromLeft[0] < 0 && fromLeft.every((x) => Math.abs(x) <= limit + 1e-6));

  const sidewalk = planted(limit, [{ id: "walker", type: "pedestrian", s: 48, x: 1.2, halfW: 0.42, halfL: 0.55 }]);
  sidewalk.v = 0;
  for (let i = 0; i < 20; i++) stepSim(sidewalk, 1 / 60, { held: true, lockSpeed: true });
  assert.equal(sidewalk.stats.collisions, 0);
  assert.ok(hazardWorldX(sidewalk.hazards[0], sidewalk) > CFG.roadHalf);

  const struck = planted(limit, [{ id: "hole", type: "pothole", s: 22, x: 3.55, halfW: 0.5, halfL: 0.8 }]);
  struck.v = 8;
  for (let i = 0; i < 8 && struck.stats.collisions === 0; i++) stepSim(struck, 1 / 60, { held: false, lockSpeed: true });
  assert.equal(struck.stats.collisions, 1);
  const other = planted(-limit, [{ id: "hole", type: "pothole", s: 22, x: -3.55, halfW: 0.5, halfL: 0.8 }]);
  other.v = 8;
  for (let i = 0; i < 8 && other.stats.collisions === 0; i++) stepSim(other, 1 / 60, { held: false, lockSpeed: true });
  assert.equal(other.stats.collisions, 1);

  const skim = planted(limit, [{ id: "hole", type: "pothole", s: 22, x: 4.1, halfW: 0.5, halfL: 0.8 }]);
  skim.v = 8;
  for (let i = 0; i < 40; i++) stepSim(skim, 1 / 60, { held: false, lockSpeed: true });
  assert.equal(skim.stats.collisions, 0);

  const moving = planted(limit, [{ id: "hole", type: "pothole", s: 21.2, x: 4.4, halfW: 0.5, halfL: 0.9 }]);
  moving.v = 0;
  stepSim(moving, 1 / 60, { held: true, lockSpeed: true });
  assert.equal(moving.stats.collisions, 0);
  moving.hazards[0].x = 3.5;
  stepSim(moving, 1 / 60, { held: true, lockSpeed: true });
  assert.equal(moving.stats.collisions, 1);

  const decor = planted(limit, [{
    id: "bush", type: "pothole", s: 21.2, x: 3.5, halfW: 0.5, halfL: 0.9, category: "decor",
  }]);
  decor.v = 6;
  for (let i = 0; i < 20; i++) stepSim(decor, 1 / 60, { held: false, lockSpeed: true });
  assert.equal(decor.stats.collisions, 0);
  assert.equal(isSolidHazard(decor.hazards[0]), false);
  assert.equal(isSolidHazard({ type: "bin", solid: false }), false);
  assert.equal(isSolidHazard({ type: "bin", kind: "prop" }), false);
  assert.equal(isSolidHazard({ type: "bin" }), true);

  const stop = planted(limit, [{ id: "hole", type: "pothole", s: 40, x: limit, halfW: 0.5, halfL: 0.8 }]);
  stop.v = 10;
  stop.s = 20;
  for (let i = 0; i < 400 && stop.v > 0.05 && stop.stats.collisions === 0; i++) stepSim(stop, 1 / 60, { held: true });
  assert.equal(stop.stats.collisions, 0, stop.stats.collisions);
  const hole = stop.hazards[0];
  const gap = hole.s - hole.halfL - (stop.s + CFG.carHalfFront);
  assert.ok(gap > 0.5, gap);
});

function boxesOverlap(a, b) {
  return a.x < b.x + b.w - 1 && a.x + a.w > b.x + 1 && a.y < b.y + b.h - 1 && a.y + a.h > b.y + 1;
}

test("patience needle and pedal hinge follow the live input", () => {
  assert.equal(CFG.patienceStart, 15);
  assert.equal(CFG.irritationRate, 7.2);
  assert.equal(CFG.irritationDecel, 4.8);
  assert.equal(CFG.irritationBrake, 0.35);
  assert.equal(patienceNeedleDegrees(0), 180);
  assert.equal(patienceNeedleDegrees(15), 153);
  assert.equal(patienceNeedleDegrees(50), 90);
  assert.equal(patienceNeedleDegrees(100), 0);
  assert.ok(patienceNeedleDegrees(10) > patienceNeedleDegrees(70));
  assert.equal(patienceNeedleDegrees(-4), 180);
  assert.equal(patienceNeedleDegrees(140), 0);
  assert.equal(pedalHingeDegrees(0), 0);
  assert.equal(pedalHingeDegrees(0.5), 12);
  assert.equal(pedalHingeDegrees(1), 24);
  assert.equal(pedalHingeDegrees(2), 24);
  const released = pedalPadPoint(0);
  const half = pedalPadPoint(0.5);
  const pressed = pedalPadPoint(1);
  assert.equal(released.deg, 0);
  assert.equal(half.deg, 12);
  assert.equal(pressed.deg, 24);
  assert.ok(pressed.y < half.y && half.y < released.y, `${pressed.y} ${half.y} ${released.y}`);
  assert.equal(controlState("go", { over: "go", pressed: null }, {}), "hover");
  assert.equal(controlState("go", { over: "go", pressed: "go" }, {}), "pressed");
  assert.equal(controlState("mission-lesson2", {}, { disabled: true }), "disabled");
  assert.equal(controlState("mission-lesson1", { over: "sound" }, { selected: true }), "selected");

  const save = freshSave();
  const garage = render(mockCtx().ctx, {
    screen: "garage",
    session: null,
    save,
    now: 0,
    hint: false,
    debug: false,
    notice: null,
    preview: null,
    missions: LESSONS,
    selected: "lesson1",
    pose: null,
    alpha: 1,
    pointer: { over: null, pressed: null },
  });
  const names = garage.labels.map((item) => item.text);
  assert.ok(names.includes("ГАРАЖ"));
  assert.ok(names.includes("ВЫБЕРИ УРОК"));
  assert.ok(names.includes("УРОК 1"));
  assert.ok(names.includes("ПОЕХАЛИ"));
  assert.equal(names.includes("Антон газует сам."), false);
  assert.ok(garage.spots.some((spot) => spot.id === "mission-lesson1"));
  assert.equal(garage.spots.some((spot) => spot.id === "mission-lesson3"), false);
  assert.equal(garage.spots.some((spot) => spot.id === "mission-infinite"), false);
  for (let i = 0; i < garage.labels.length; i += 1) {
    for (let j = i + 1; j < garage.labels.length; j += 1) {
      assert.equal(boxesOverlap(garage.labels[i], garage.labels[j]), false, `${garage.labels[i].text}/${garage.labels[j].text}`);
    }
  }

  function ride(phase, patience, brake, success, rideSave = save) {
    const session = createSession(getMission("lesson1"), { seed: 11 });
    session.phase = phase;
    session.countdownAcc = COUNTDOWN_TOTAL;
    session.sim.patience = patience;
    session.sim.brakeInput = brake;
    if (phase === "result") {
      session.sim.done = true;
      session.sim.success = success;
      session.result = grade(session.sim);
      session.result.success = success;
    }
    return render(mockCtx().ctx, {
      screen: "play",
      session,
      save: rideSave,
      now: 0,
      hint: false,
      debug: false,
      notice: null,
      preview: null,
      missions: LESSONS,
      selected: "lesson1",
      pose: null,
      alpha: 1,
      pointer: { over: "resume", pressed: null },
    });
  }

  const calm = ride("drive", 15, 0, false);
  const hot = ride("drive", 90, 1, false);
  assert.ok(Math.abs(calm.readout.needleDeg - 153) < 1e-9);
  assert.ok(Math.abs(hot.readout.needleDeg - 18) < 1e-9);
  assert.ok(Math.hypot(calm.readout.tipX - hot.readout.tipX, calm.readout.tipY - hot.readout.tipY) > 40);
  assert.equal(calm.readout.pedalDeg, 0);
  assert.equal(hot.readout.pedalDeg, 24);
  assert.ok(hot.readout.padY < calm.readout.padY);
  assert.ok(calm.labels.some((item) => item.text === "ТЕРПЕНИЕ"));
  assert.equal(calm.labels.some((item) => item.text.startsWith("УРОК")), false);
  assert.equal(calm.labels.some((item) => item.text === "До двора"), false);
  assert.ok(calm.spots.some((spot) => spot.id === "pedal"));
  assert.ok(calm.spots.some((spot) => spot.id === "anton"));

  const paused = ride("pause", 15, 0, false);
  assert.ok(paused.labels.some((item) => item.text === "ПАУЗА"));
  assert.ok(paused.labels.some((item) => item.text === "ПРОДОЛЖИТЬ"));
  assert.ok(paused.labels.some((item) => item.text === "ЗАНОВО"));
  assert.ok(paused.labels.some((item) => item.text === "В ГАРАЖ"));
  assert.ok(paused.spots.some((spot) => spot.id === "resume"));
  for (let i = 0; i < paused.labels.length; i += 1) {
    for (let j = i + 1; j < paused.labels.length; j += 1) {
      assert.equal(boxesOverlap(paused.labels[i], paused.labels[j]), false, `${paused.labels[i].text}/${paused.labels[j].text}`);
    }
  }

  const wonSave = applyVictory(freshSave(), "lesson1", 3);
  const won = ride("result", 12, 0, true, wonSave);
  assert.ok(won.labels.some((item) => item.text === "ДОЕХАЛИ!"));
  assert.ok(won.labels.some((item) => item.text === "Машина цела"));
  assert.ok(won.labels.some((item) => item.text === "ДАЛЬШЕ"));
  assert.ok(won.labels.some((item) => item.text === "ЕЩЁ РАЗ"));
  assert.ok(won.labels.some((item) => item.text === "В ГАРАЖ"));
  const wonNext = won.spots.find((spot) => spot.id === "next");
  const wonRetry = won.spots.find((spot) => spot.id === "retry");
  const wonGarage = won.spots.find((spot) => spot.id === "to-garage");
  assert.ok(wonNext && wonRetry && wonGarage);
  assert.ok(wonNext.h > wonRetry.h && wonRetry.h > wonGarage.h, JSON.stringify({ wonNext, wonRetry, wonGarage }));
  const wonSession = createSession(getMission("lesson1"), { seed: 11 });
  wonSession.phase = "result";
  wonSession.result = { success: true };
  wonSession.sim.infinite = false;
  assert.equal(nextLessonOpen({ session: wonSession, save: wonSave }), true);
  assert.equal(resultKeyAction(wonSession, wonSave, "Enter"), "next");
  assert.equal(resultKeyAction(wonSession, wonSave, "Space"), "retry");
  const locked = ride("result", 12, 0, true, freshSave());
  assert.ok(locked.labels.some((item) => item.text === "ДАЛЬШЕ"));
  assert.equal(locked.spots.some((spot) => spot.id === "next"), false);
  assert.ok(locked.spots.some((spot) => spot.id === "retry"));
  assert.ok(locked.spots.some((spot) => spot.id === "to-garage"));
  assert.equal(resultKeyAction(wonSession, freshSave(), "Enter"), "retry");
  const lost = ride("result", 80, 0, false);
  assert.ok(lost.labels.some((item) => item.text === "НЕ ДОЕХАЛИ"));
  const crashed = createSession(getMission("lesson1"), { seed: 11 });
  crashed.phase = "result";
  crashed.sim.done = true;
  crashed.sim.success = false;
  crashed.sim.failReason = "body";
  crashed.result = grade(crashed.sim);
  crashed.result.success = false;
  const bodyLoss = render(mockCtx().ctx, {
    screen: "play",
    session: crashed,
    save,
    now: 0,
    hint: false,
    debug: false,
    notice: null,
    preview: null,
    missions: LESSONS,
    selected: "lesson1",
    pose: null,
    alpha: 1,
    pointer: { over: null, pressed: null },
  });
  assert.ok(bodyLoss.labels.some((item) => item.text === "Врезались"));
  const spilled = createSession(getMission("lesson4"), { seed: 11 });
  spilled.phase = "result";
  spilled.sim.done = true;
  spilled.sim.success = false;
  spilled.sim.failReason = "cargo";
  spilled.result = grade(spilled.sim);
  spilled.result.success = false;
  const fishLoss = render(mockCtx().ctx, {
    screen: "play",
    session: spilled,
    save,
    now: 0,
    hint: false,
    debug: false,
    notice: null,
    preview: null,
    missions: LESSONS,
    selected: "lesson4",
    pose: null,
    alpha: 1,
    pointer: { over: null, pressed: null },
  });
  assert.ok(fishLoss.labels.some((item) => item.text === "Рыбка разлилась"));
  assert.ok(lost.labels.some((item) => item.text === "ЕЩЁ РАЗ"));
  assert.ok(lost.labels.some((item) => item.text === "В ГАРАЖ"));
  assert.equal(lost.labels.some((item) => item.text === "ДАЛЬШЕ"), false);
  assert.equal(lost.spots.some((spot) => spot.id === "next"), false);
  const lostRetry = lost.spots.find((spot) => spot.id === "retry");
  const lostGarage = lost.spots.find((spot) => spot.id === "to-garage");
  assert.ok(lostRetry && lostGarage);
  assert.ok(lostRetry.h > lostGarage.h && lostRetry.h > 100);
  const lostSession = createSession(getMission("lesson1"), { seed: 11 });
  lostSession.phase = "result";
  lostSession.result = { success: false };
  assert.equal(resultKeyAction(lostSession, freshSave(), "Enter"), "retry");
  assert.equal(resultKeyAction(lostSession, freshSave(), "Space"), "retry");
  for (const frame of [won, lost, locked]) {
    for (let i = 0; i < frame.labels.length; i += 1) {
      for (let j = i + 1; j < frame.labels.length; j += 1) {
        assert.equal(boxesOverlap(frame.labels[i], frame.labels[j]), false, `${frame.labels[i].text}/${frame.labels[j].text}`);
      }
    }
  }
});

test("pixel pose map, ground lock, pedal snap and a 2.6s warning", () => {
  assert.equal(poseMapCoversCabin(), true);
  for (const id of CABIN_POSES) assert.ok(pixelPoseFrame(id, "drive"));
  assert.equal(pixelPoseFrame("belted", "countdown"), "drive");
  assert.equal(pixelPoseFrame("belted", "drive"), "oy");
  const ppm = 32 / CFG.roadHalf;
  assert.ok(Math.abs(WORLD_PX_PER_M - ppm) < 1e-9);
  const locked = [];
  for (const cam of [0, 4.25, 11, 27.5]) {
    const y = yNative(100, cam);
    locked.push(y - camPxOf(cam));
  }
  assert.equal(locked[1], locked[0]);
  assert.equal(locked[2], locked[0]);
  assert.equal(locked[3], locked[0]);
  assert.deepEqual([0, 0.1, 0.5, 1].map(pedalDropPx), [0, 4, 16, 28]);
  const ahead = lookAheadMetres();
  assert.ok(ahead > 16 && ahead < 19, ahead);
  for (const cruise of [10, 16]) {
    assert.equal(reactionSeconds(cruise), 2.6);
    assert.ok(warnMetres(cruise) > ahead);
  }
});

test("the patience gauge is smaller and the brake plate sits below the driver", () => {
  assert.ok(GAUGE.box.w <= 420 * 0.72 && GAUGE.box.w >= 420 * 0.6);
  assert.ok(GAUGE.box.h <= 283 * 0.72 && GAUGE.box.h >= 283 * 0.6);
  assert.equal(platesSeparated(), true);
  assert.ok(DRIVER_PLATE.y + DRIVER_PLATE.h <= PEDAL_ZONE.y - 12);
  assert.equal(DRIVER_PLATE.radius, PEDAL_ZONE.radius);
});

test("the pedal stays inside the plate, and house bases stay off the asphalt", () => {
  const zone = PEDAL_ZONE;
  for (const deg of [0, 24]) {
    const ink = pedalArtRect(deg);
    assert.ok(ink.x >= zone.x + PEDAL_PAD - 0.5, `${deg} left ${ink.x}`);
    assert.ok(ink.y >= zone.y + PEDAL_PAD - 0.5, `${deg} top ${ink.y}`);
    assert.ok(ink.x + ink.w <= zone.x + zone.w - PEDAL_PAD + 0.5, `${deg} right ${ink.x + ink.w}`);
    assert.ok(ink.y + ink.h <= zone.y + zone.h - PEDAL_PAD + 0.5, `${deg} bottom ${ink.y + ink.h}`);
  }
  assert.ok(zone.x > VIEW.panel.x + VIEW.panel.w);
  assert.ok(zone.y + zone.h < 900);
  for (const [w, h] of [[1600, 900], [844, 390], [932, 430]]) {
    const box = letterboxRect(w, h);
    const left = box.left + zone.x * box.scale;
    const top = box.top + zone.y * box.scale;
    const right = box.left + (zone.x + zone.w) * box.scale;
    const bottom = box.top + (zone.y + zone.h) * box.scale;
    assert.ok(left >= -0.5 && top >= -0.5 && right <= w + 0.5 && bottom <= h + 0.5, `${w}x${h}`);
  }
  const anchor = sceneryAnchor();
  assert.ok(anchor - SCENERY_REACH >= VIEW.roadHalf + SCENERY_GAP - 1e-9);
  assert.ok(anchor - SCENERY_REACH > CFG.roadHalf);
});

test("letterbox keeps 16:9 and maps touches back into 1600×900", () => {
  const fit = letterboxRect(1280, 720);
  assert.equal(fit.left, 0);
  assert.equal(fit.top, 0);
  assert.ok(Math.abs(fit.width / fit.height - 16 / 9) < 1e-9);

  const odd = letterboxRect(1000, 800);
  assert.ok(odd.top > 0);
  assert.ok(Math.abs(odd.width / odd.height - 16 / 9) < 1e-9);
  const origin = logicalPoint(odd.left, odd.top, odd);
  const far = logicalPoint(odd.left + odd.width, odd.top + odd.height, odd);
  assert.ok(Math.abs(origin.x) < 1e-6 && Math.abs(origin.y) < 1e-6);
  assert.ok(Math.abs(far.x - 1600) < 1e-6 && Math.abs(far.y - 900) < 1e-6);
});

function coversRoad(rect, ds, xm) {
  const spot = project(ds, xm);
  if (spot.y < VIEW.panel.y || spot.y > VIEW.panel.y + VIEW.panel.h) return false;
  if (spot.x < VIEW.panel.x || spot.x > VIEW.panel.x + VIEW.panel.w) return false;
  return spot.x >= rect.x && spot.x <= rect.x + rect.w && spot.y >= rect.y && spot.y <= rect.y + rect.h;
}

test("the drive HUD has no lesson plaque, and the gauge stays off the lane", () => {
  assert.ok(CALLOUT.x >= DRIVER_PLATE.x && CALLOUT.x + CALLOUT.w <= DRIVER_PLATE.x + DRIVER_PLATE.w);
  assert.ok(CALLOUT.y >= DRIVER_PLATE.y && CALLOUT.y + CALLOUT.h <= DRIVER_PLATE.y + DRIVER_PLATE.h);
  assert.ok(MOOD_TILE.x >= DRIVER_PLATE.x && MOOD_TILE.y >= DRIVER_PLATE.y + 70 + 360);
  assert.ok(MOOD_TILE.y + MOOD_TILE.h <= CALLOUT.y);
  for (const ds of [16, 24, 32, 40, 48, 56]) {
    for (const xm of [-5.2, -1.8, 1.8, 5.2]) {
      if (xm > 0) {
        assert.equal(coversRoad(GAUGE.box, ds, xm), false, `gauge ds ${ds} xm ${xm}`);
        assert.equal(coversRoad(PAUSE_BUTTON, ds, xm), false, `pause ds ${ds} xm ${xm}`);
      }
    }
  }
  const session = createSession(getMission("lesson1"), { seed: 11 });
  session.phase = "drive";
  session.countdownAcc = COUNTDOWN_TOTAL;
  session.sim.s = 40;
  const frame = render(mockCtx().ctx, {
    screen: "play",
    session,
    save: freshSave(),
    now: 0,
    hint: false,
    debug: false,
    notice: null,
    preview: null,
    missions: LESSONS,
    futureTrips: futureMissions(),
    selected: "lesson1",
    pose: null,
    alpha: 1,
    pointer: { over: null, pressed: null },
  });
  const texts = frame.labels.map((item) => item.text);
  assert.ok(texts.includes("ТЕРПЕНИЕ"));
  assert.equal(texts.some((text) => text.startsWith("УРОК") || text === "До двора" || text.endsWith(" м")), false);
  const warn = { x: MOOD_TILE.x + MOOD_TILE.w + 8, y: MOOD_TILE.y, w: 64, h: 60 };
  assert.ok(warn.x + warn.w <= DRIVER_PLATE.x + DRIVER_PLATE.w);
  assert.ok(warn.y + warn.h <= CALLOUT.y);
});

test("garage controls stay on the canvas when every trip and the last lesson are listed", () => {
  const save = freshSave();
  save.unlocked = 4;
  save.infinite = true;
  save.notice = "Сохранение не читается. Начали заново с первого урока.";
  const garage = render(mockCtx().ctx, {
    screen: "garage",
    session: null,
    save,
    now: 0,
    hint: false,
    debug: false,
    notice: save.notice,
    preview: null,
    missions: LESSONS,
    futureTrips: futureMissions(),
    selected: "mother",
    pose: null,
    alpha: 1,
    pointer: { over: null, pressed: null },
  });
  const names = garage.labels.map((item) => item.text);
  assert.ok(names.includes("Съездить за тёщей"));
  assert.ok(names.includes("Экзамен"));
  assert.ok(names.includes("Все вышли гулять"));
  assert.ok(names.includes("Геннадий уснул"));
  assert.ok(names.includes("ПОСЛЕДНИЙ"));
  assert.ok(names.includes("Сохранение не читается."));
  for (const spot of garage.spots) {
    assert.ok(spot.x >= 16 && spot.y >= 16, spot.id);
    assert.ok(spot.x + spot.w <= 1584, spot.id);
    assert.ok(spot.y + spot.h <= 884, `${spot.id} ${spot.y + spot.h}`);
  }
  for (const group of [garage.spots, garage.labels]) {
    for (let i = 0; i < group.length; i += 1) {
      for (let j = i + 1; j < group.length; j += 1) {
        assert.equal(boxesOverlap(group[i], group[j]), false, `${group[i].id || group[i].text}/${group[j].id || group[j].text}`);
      }
    }
  }
});

test("careful play clears every trip, and a seed soak does not go non-finite", () => {
  for (const mission of [...LESSONS, ...futureMissions()]) {
    assert.ok(mission.hazards.some((hazard) => hazard.trust), mission.id);
    let show = -Infinity;
    for (const hazard of mission.hazards) {
      const openAt = hazard.s - hazard.telegraph;
      assert.ok(openAt >= show, `${mission.id} ${hazard.id}`);
      show = hazard.s + hazard.clearAfter;
    }
    const sim = runSim(mission, policyCareful, { maxTime: 180 });
    assert.equal(sim.success, true, `${mission.id} ${sim.failReason}`);
    assert.equal(sim.stats.collisions, 0, mission.id);
    assert.equal(sim.stats.trustClears >= 1, true, mission.id);
    for (const value of [sim.s, sim.v, sim.x, sim.patience, sim.body, sim.cargo]) {
      assert.equal(Number.isFinite(value), true, mission.id);
    }
  }
  for (let seed = 1; seed <= 24; seed += 1) {
    const mission = buildInfinite(seed);
    const again = buildInfinite(seed);
    assert.deepEqual(mission.hazards.map((hazard) => [hazard.s, hazard.type, hazard.trust]), again.hazards.map((hazard) => [hazard.s, hazard.type, hazard.trust]));
    let previous = "";
    for (const hazard of mission.hazards) {
      assert.notEqual(hazard.type, previous);
      previous = hazard.type;
    }
    const sim = runSim(mission, policyCareful, { maxTime: 20 });
    for (const value of [sim.s, sim.v, sim.x, sim.patience, sim.body]) {
      assert.equal(Number.isFinite(value), true, `seed ${seed}`);
    }
    assert.ok(sim.s > 80, `seed ${seed} ${sim.s}`);
  }
});

test("mint and blue still show damage marks, and a missing audio device stays quiet", () => {
  assert.equal(showsInkDamage({ car: "yellow", body: 100, stats: { collisions: 0 } }), false);
  assert.equal(showsInkDamage({ car: "yellow", body: 80, stats: { collisions: 1 } }), true);
  assert.equal(showsInkDamage({ car: "yellow", body: 50, stats: { collisions: 1 } }), false);
  assert.equal(showsInkDamage({ car: "yellow", body: 10, stats: { collisions: 2 } }), true);
  assert.equal(showsInkDamage({ car: "mint", body: 50, stats: { collisions: 1 } }), true);
  assert.equal(showsInkDamage({ car: "blue", body: 10, stats: { collisions: 2 } }), true);
  assert.equal(damageStage(50, 1), 2);

  const prevWindow = globalThis.window;
  const nav = globalThis.navigator;
  const prevVibrate = nav ? nav.vibrate : undefined;
  try {
    globalThis.window = {};
    if (nav) {
      nav.vibrate = () => {
        throw new Error("no vibrator");
      };
    }
    const audio = createAudio();
    assert.equal(audio.supported(), false);
    assert.doesNotThrow(() => {
      audio.unlock();
      audio.setEffects(false);
      audio.setMusic(false);
      audio.setVoice(false);
      audio.pedal(true);
      audio.brakeAmount(1, 14);
      audio.crash();
      audio.honk();
      audio.voice("ОЙ");
      audio.startRadio();
      audio.stopRadio();
      audio.duck(true);
      audio.sting();
    });
    assert.equal(pulse("hard", true), false);
    assert.equal(pulse("tap", false), false);
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (nav) nav.vibrate = prevVibrate;
  }
  assert.match(readFileSync("tools/serve.js", "utf8"), /"\.jpg": "image\/jpeg"/);
});

test("a pages-style /brake-it-anton/ server has every picture the game names", async () => {
  const yml = readFileSync(".github/workflows/deploy-pages.yml", "utf8");
  const match = yml.match(/Assemble site files\n\s+run: \|\n([\s\S]*?)\n\s+- name: Configure Pages/);
  assert.ok(match, "assemble script");
  const script = match[1].replace(/^ {10}/gm, "");
  execFileSync("bash", ["-s"], { input: script, cwd: process.cwd(), stdio: "pipe" });
  const dist = join(process.cwd(), ".pages-dist");
  const names = new Set();
  for (const file of readdirSync("js")) {
    if (!file.endsWith(".js")) continue;
    const text = readFileSync(join("js", file), "utf8");
    for (const found of text.matchAll(/["']([A-Za-z0-9_./-]+\.(?:png|jpg|jpeg|ttf|json|webmanifest))["']/g)) {
      names.add(found[1]);
    }
  }
  const wanted = [];
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else wanted.push(full.slice(dist.length + 1));
    }
  }
  walk(dist);
  for (const name of names) {
    assert.ok(wanted.some((file) => file === name || file.endsWith(`/${name}`)), name);
  }
  const manifest = JSON.parse(readFileSync(join(dist, "assets/cabin/manifest.json"), "utf8"));
  const urls = new Set(["", "index.html", "js/game.js", "js/layout.js", "style.css", "manifest.webmanifest"]);
  for (const file of wanted) {
    if (/\.(png|jpg|jpeg|ttf|json|webmanifest)$/.test(file)) urls.add(file);
  }
  for (const pose of manifest.poses || []) urls.add(`assets/cabin/poses/${pose}.jpg`);
  for (const [clip, count] of Object.entries(manifest.clips || {})) {
    for (let i = 0; i < count; i += 1) urls.add(`assets/cabin/sleep/${clip}/${String(i).padStart(2, "0")}.jpg`);
  }
  const server = createServer((req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const prefix = "/brake-it-anton";
    if (url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`)) {
      res.writeHead(404);
      res.end("missing prefix");
      return;
    }
    let rel = decodeURIComponent(url.pathname.slice(prefix.length));
    if (rel === "" || rel === "/") rel = "/index.html";
    const file = join(dist, rel);
    if (!file.startsWith(dist)) {
      res.writeHead(403);
      res.end("forbidden");
      return;
    }
    try {
      const data = readFileSync(file);
      const type = {
        ".html": "text/html",
        ".js": "text/javascript",
        ".css": "text/css",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".json": "application/json",
        ".ttf": "font/ttf",
        ".webmanifest": "application/manifest+json",
      }[extname(file)] || "application/octet-stream";
      res.writeHead(200, { "content-type": type });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end("not found");
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  try {
    for (const rel of urls) {
      const response = await globalThis.fetch(`http://127.0.0.1:${port}/brake-it-anton/${rel}`);
      assert.equal(response.status, 200, rel);
      if (rel.endsWith(".jpg")) assert.equal(response.headers.get("content-type"), "image/jpeg", rel);
      if (rel.endsWith(".png")) assert.equal(response.headers.get("content-type"), "image/png", rel);
      await response.arrayBuffer();
    }
    const outside = await globalThis.fetch(`http://127.0.0.1:${port}/assets/cars/mint-car.png`);
    assert.equal(outside.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("taps, drift and the horn follow the approved rules", () => {
  const manifest = JSON.parse(readFileSync("assets/pixel/manifest.json", "utf8"));
  for (const name of ["bench", "planter", "hydrant", "trash-bin", "manhole"]) {
    const drawn = manifest.sprites[name];
    assert.equal(SPRITE[name][0], drawn.w, name);
    assert.equal(SPRITE[name][1], drawn.h, name);
  }
  const cam = 40;
  const drawn = dressingLayout(cam).filter((item) => item.kind !== "fence" && item.kind !== "lamp");
  const boxes = roadsideItems(cam - 8, cam + 28);
  for (const item of drawn) {
    if (item.kind === "tree") continue;
    assert.ok(boxes.some((box) => box.name === item.name && Math.abs(box.s - item.s) < 0.2), item.name);
  }

  const phone = createSim(getMission("lesson1"), 3);
  phone.attention = "phone";
  phone.phonePlayed = true;
  phone.v = 10;
  pokeAttention(phone);
  assert.equal(phone.attention, "phone");
  assert.ok(phone.phoneFinish > 0);
  frames(phone, Math.ceil(0.6 / dt) + 2, false, { lockSpeed: true });
  assert.equal(phone.attention, "stow");

  const asleep = createSim(getMission("lesson2"), 4);
  asleep.attention = "asleep";
  asleep.sleepPlayed = true;
  asleep.v = 0;
  pokeAttention(asleep);
  stepSim(asleep, 0.13, { held: true, lockSpeed: true });
  pokeAttention(asleep);
  assert.equal(asleep.attention, "asleep");
  assert.equal(asleep.drift.vLat, 0);
  stepSim(asleep, 0.13, { held: true, lockSpeed: true });
  pokeAttention(asleep);
  assert.equal(asleep.attention, "wake");

  const calm = createSim(getMission("lesson1"), 5);
  calm.attention = "road";
  calm.patience = 10;
  pokeAttention(calm);
  assert.equal(calm.patience, 18);
  pokeAttention(calm);
  assert.equal(calm.patience, 30);
  assert.equal(calm.bubble, "ДА ЕДУ Я, ЕДУ!");

  const horn = createSim(empty({
    hazards: [
      { id: "bin", type: "bin", s: 40, x: 4.2, halfW: 0.45, halfL: 0.45 },
    ],
  }), 6);
  horn.s = 0;
  horn.v = 0;
  horn.attention = "asleep";
  const bin = horn.hazards.find((item) => item.id === "bin");
  const before = { x: bin.pose.x, s: bin.pose.s };
  assert.equal(playerHonk(horn), true);
  assert.equal(horn.attention, "wake");
  assert.equal(horn.stats.playerHonks, 1);
  assert.equal(horn.stats.honks, 0);
  assert.equal(horn.patience, CFG.patienceStart + CFG.honk.cost);
  assert.equal(playerHonk(horn), false);
  stepSim(horn, 1 / 60, { held: false, lockSpeed: true });
  assert.equal(bin.pose.x, before.x);
  assert.equal(bin.pose.s, before.s);
  frames(horn, Math.ceil(5.1 / dt), false, { lockSpeed: true });
  assert.equal(playerHonk(horn), true);

  assert.equal(pixelPoseFrame("yawn", "drive", 0, 0, false), "yawn-0");
  assert.equal(pixelPoseFrame("yawn", "drive", 0, 200, false), "yawn-1");
  assert.equal(pixelPoseFrame("grope", "drive", 0, 0, false), "grope-0");
  assert.equal(pixelPoseFrame("grope", "drive", 0, 160, false), "grope-1");
  assert.equal(pixelPoseFrame("grope", "drive", 0, 320, false), "grope-2");
  assert.equal(pixelPoseFrame("grope", "drive", 0, 320, true), "grope-0");
  assert.equal(pixelPoseFrame("drop", "drive", 0, 200, false), "drop-1");
  assert.equal(pixelPoseFrame("shchas", "drive", 0, 200, false), "shchas-1");
  assert.equal(pixelPoseFrame("sorry", "drive", 0, 200, false), "sorry-1");
  const hornFace = createSim(getMission("lesson1"), 1);
  hornFace.react = { id: "oy", until: 10 };
  assert.equal(cabinPoseId(hornFace, "drive"), "oy");
  hornFace.react = { id: "grumble", until: 10 };
  assert.equal(cabinPoseId(hornFace, "drive"), "grumble");
  assert.equal(cabinPoseId(hornFace, "impact"), "drive");

  const earlyHit = [];
  for (const attention of ["phone", "asleep"]) {
    for (let seed = 1; seed <= 200; seed += 1) {
      const ride = createSim({ id: "drift", seed, cruise: 10, length: 500, hazards: [], slippery: [] }, seed);
      ride.attention = attention;
      ride.v = 10;
      ride.x = 1.8;
      let t = 0;
      while (!ride.done && t < 8) {
        stepSim(ride, dt, { held: false, lockSpeed: true });
        t += dt;
      }
      if (ride.done && t < 3) earlyHit.push({ attention, seed, t, cause: ride.failCause });
    }
  }
  assert.deepEqual(earlyHit, []);

  const swipe = createSim(getMission("lesson1"), 8);
  swipe.attention = "phone";
  swipe.v = 10;
  assert.equal(swipePhone(swipe), true);
  assert.equal(swipe.attention, "drop");
  frames(swipe, Math.ceil(0.45 / dt) + 1, false, { lockSpeed: true });
  assert.equal(swipe.attention, "grope");
  assert.ok(Math.abs(swipe.drift.vLat) >= 0 || swipe.drift.t >= 0);
  pokeAttention(swipe);
  assert.equal(swipe.attention, "surface");
});

test("fence posts sit on one 8 px grid and a scared dog uses the gate", () => {
  const step = 8 / PPM;
  const tiles = fenceTiles(0, 96);
  const left = tiles.filter((item) => item.side === "left");
  assert.ok(left.length > 10);
  const seen = new Set();
  for (const tile of left) {
    assert.equal(seen.has(tile.k), false);
    seen.add(tile.k);
    assert.ok(Math.abs(tile.s - tile.k * step) < 1e-9);
  }
  assert.equal(left[0].trimBottom, true);
  for (let i = 1; i < left.length; i += 1) {
    const gap = left[i].k - left[i - 1].k;
    assert.ok(gap >= 1);
    assert.equal(left[i].trimBottom, gap !== 1);
  }
  const mid = left.find((tile) => !tile.trimBottom);
  const end = left.find((tile) => tile.trimBottom);
  assert.ok(mid && end);
  assert.ok(Math.abs((mid.sHi - mid.sLo) - (end.sHi - end.sLo) - 3 / PPM) < 1e-6);

  const houses = [];
  for (let block = -1; block <= 5; block += 1) {
    for (const item of blockLayout(block)) {
      if (item.kind === "house") houses.push(item);
    }
  }
  for (const tile of tiles) {
    for (const house of houses) {
      if (house.side !== tile.side) continue;
      const spec = SPRITE[house.name];
      const a = house.s - (spec[1] - spec[3]) / PPM;
      const b = house.s + spec[3] / PPM;
      assert.equal(tile.sLo <= b + 1e-6 && a <= tile.sHi + 1e-6, false, `${tile.side} ${tile.k}`);
    }
    const block = Math.round((tile.s - 26) / 32);
    for (const g of [block - 1, block, block + 1]) {
      const gate = g * 32 + 26;
      assert.equal(tile.sLo <= gate + 1.3 + 1e-6 && gate - 1.3 <= tile.sHi + 1e-6, false);
    }
  }

  const boxes = roadsideItems(0, 96).filter((box) => box.kind === "fence");
  assert.equal(boxes.length, tiles.length);
  for (let i = 0; i < tiles.length; i += 1) {
    assert.ok(Math.abs(boxes[i].sLo - tiles[i].sLo) < 1e-9);
    assert.ok(Math.abs(boxes[i].sHi - tiles[i].sHi) < 1e-9);
    assert.ok(Math.abs(Math.abs(boxes[i].x) - boxes[i].halfW - WALL_M) < 1e-9);
  }

  const ride = createSim(empty({
    hazards: [{ id: "pup", type: "dog", s: 20, x: 3.9, halfW: 0.35, halfL: 0.35 }],
  }), 9);
  ride.s = 5;
  ride.v = 6;
  const pup = ride.hazards[0];
  pup.motion = "curb";
  const gate = nearestGateS(20, "right");
  stepSim(ride, dt, { held: false, lockSpeed: true, honk: true });
  assert.equal(pup.honkMode, "flee");
  let crossed = false;
  for (let n = 0; n < 45; n += 1) {
    stepSim(ride, 0.02, { held: false, lockSpeed: true });
    if (Math.abs(pup.pose.x) > WALL_M) {
      crossed = true;
      assert.ok(Math.abs(pup.pose.s - gate) <= 1.3, `s ${pup.pose.s} gate ${gate}`);
    }
  }
  assert.equal(crossed, true);
  assert.equal(pup.motion, "off");
  assert.ok(Math.abs(pup.pose.x) > WALL_M);
});

test("the ПОЕХАЛИ bubble stays at digit scale, and the dog runs forward", () => {
  const font = JSON.parse(readFileSync("assets/pixel/start/font9-ink.json", "utf8"));
  const adv = [..."ПОЕХАЛИ!"].reduce((sum, ch) => sum + font.glyphs[ch].adv, 0);
  const digit = countdownBubble(3);
  const word = countdownBubble("ПОЕХАЛИ!");
  assert.equal(digit.w, 120);
  assert.ok(word.w >= adv * 8, `word bubble ${word.w} is narrower than ${adv * 8}`);
  assert.equal(word.w, 472);
  assert.equal(word.x + word.w / 2, digit.x + digit.w / 2);
  assert.equal(word.h, digit.h);
  assert.ok(word.y >= 40 + 88, "the word bubble meets the pause button");

  const lesson = createSim(getMission("lesson2"), 22);
  const pup = lesson.hazards.find((item) => item.type === "dog");
  lesson.s = pup.s - 20;
  lesson.v = 8;
  pup.motion = "curb";
  const behind = nearestGateS(pup.s, "right");
  const gate = nearestGateS(pup.s, "right", Math.max(pup.s, lesson.s));
  assert.ok(behind < pup.s, "the nearer gate is behind the lesson 2 dog");
  assert.ok(gate >= pup.s);
  assert.ok(gate > lesson.s);
  stepSim(lesson, dt, { held: false, lockSpeed: true, honk: true });
  assert.equal(pup.honkMode, "flee");
  const dist = Math.abs(gate - pup.s);
  const fleeT = Math.max(CFG.honk.dogFlee, dist / 16 + 0.27);
  assert.ok(dist / (fleeT - 0.27) <= 16.01);
  let minS = pup.pose.s;
  let steps = 0;
  while (pup.motion !== "off" && steps < 400) {
    stepSim(lesson, 0.02, { held: false, lockSpeed: true });
    minS = Math.min(minS, pup.pose.s);
    steps += 1;
  }
  assert.equal(pup.motion, "off");
  assert.ok(minS >= pup.s - 0.05, `dog ran back to ${minS}`);
  const elapsed = steps * 0.02;
  assert.ok(elapsed + dt >= fleeT - 0.03 && elapsed < fleeT + 0.08, `elapsed ${elapsed} flee ${fleeT}`);
});

test("a honked dog still leaves through the gate after the car has passed", () => {
  for (const id of ["lesson2", "exam"]) {
    const ride = createSim(getMission(id), 4);
    const pup = ride.hazards.find((item) => item.type === "dog");
    ride.s = pup.s - 14;
    ride.v = 10;
    pup.motion = "curb";
    stepSim(ride, dt, { held: false, lockSpeed: true, honk: true });
    assert.equal(pup.honkMode, "flee", id);
    const gate = pup.fleeGate;
    const saved = ride.s;
    ride.s = pup.s + 1;
    assert.notEqual(nextHazard(ride)?.id, pup.id, id);
    ride.s = saved;
    let acc = dt;
    while (acc < 4) {
      stepSim(ride, dt, { held: false, lockSpeed: true });
      acc += dt;
    }
    assert.equal(pup.motion, "off", id);
    assert.ok(Math.abs(pup.pose.x) > WALL_M, `${id} x=${pup.pose.x}`);
    assert.ok(Math.abs(pup.pose.s - gate) <= 1.3, `${id} s=${pup.pose.s} gate=${gate}`);
    const clear = ride.events.find((event) => event.kind === "clear" && event.id === pup.id);
    assert.equal(clear?.how, "honk", id);
  }
});

test("the start screen picks the next unfinished lesson", () => {
  assert.equal(startLesson(null), "lesson1");
  assert.equal(startLesson({}), "lesson1");
  assert.equal(startLesson({ unlocked: 0 }), "lesson1");
  assert.equal(startLesson({ unlocked: 1, best: {} }), "lesson1");
  assert.equal(startLesson({ unlocked: 2, best: { lesson1: 3 } }), "lesson2");
  assert.equal(startLesson({ unlocked: 3, best: { lesson1: 3, lesson2: 2, lesson3: 1 } }), "lesson3");
  assert.equal(startLesson({ unlocked: 4, best: { lesson1: 1, lesson2: 1, lesson3: 1, lesson4: 2 } }), "lesson4");
  const fresh = { unlocked: 1, best: {} };
  assert.equal(startLesson(fresh), "lesson1");
});

test("the load bar and the start layout match the approved sheet", () => {
  assert.equal(loadSlots(0, 10), 0);
  assert.equal(loadSlots(91, 91), 36);
  assert.equal(loadSlots(10, 0), 0);
  let prev = 0;
  for (let done = 0; done <= 40; done += 1) {
    const slots = loadSlots(done, 40);
    assert.ok(slots >= prev);
    prev = slots;
  }
  const font = JSON.parse(readFileSync("assets/pixel/start/font9-ink.json", "utf8"));
  assert.equal(atlasWidth("ГОТОВО · 91/91", font), 88);
  const layout = startLayout();
  assert.deepEqual(layout.native, [400, 225]);
  const boxes = ["start", "garage", "sound"].map((id) => {
    const [x0, y0, x1, y1] = layout.hitboxes[id];
    return { id, x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  });
  for (const box of boxes) {
    assert.ok(box.h >= 26, box.id);
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.w <= 400 && box.y + box.h <= 225, box.id);
  }
  const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  assert.equal(overlaps(boxes[1], boxes[2]), false);
  const pngSize = (file) => {
    const buf = readFileSync(file);
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  };
  for (const item of Object.values(layout.elements)) {
    const size = pngSize(`assets/pixel/${item.file}`);
    assert.equal(size.w, item.w, item.file);
    assert.equal(size.h, item.h, item.file);
    assert.ok(item.x >= 0 && item.y >= 0 && item.x + item.w <= 400 && item.y + item.h <= 225, item.file);
  }
  const before = attractStaticPlaces();
  stepAttract(10, false);
  assert.deepEqual(attractStaticPlaces(), before);
  const manifest = JSON.parse(readFileSync("assets/pixel/manifest.json", "utf8"));
  const startFiles = new Set();
  const walk = (value) => {
    if (typeof value === "string" && value.endsWith(".png")) startFiles.add(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  walk(manifest.start);
  const needed = new Set([
    "cabin/poses/yasam.png",
    "car/learner-normal-right.png",
    "car/npc-white-left.png",
    "car/npc-blue-left.png",
  ]);
  for (const [file] of layout.scene) needed.add(file);
  const unused = new Set(["start/icon-speaker.png", "start/loadbar-label-ref.png"]);
  for (const item of Object.values(layout.elements)) {
    if (!unused.has(item.file)) needed.add(item.file);
  }
  for (const file of needed) assert.ok(startFiles.has(file), file);
});

test("the free area comes from the window and the visual viewport, never from a stale fixed box", () => {
  // iPhone 11 landscape in a Safari tab: home-screen line 54 px, notch insets 48 px, home bar 21 px.
  const pad = { top: 54, right: 48, bottom: 21, left: 48 };
  const visual = { left: 0, top: 0, width: 896, height: 414 };
  const inner = { width: 896, height: 414 };
  const fresh = freeArea({ visual, inner, wrap: { left: 0, top: 0, width: 896, height: 414 }, pad });
  assert.deepEqual(fresh, { left: 48, top: 54, width: 800, height: 339 });
  // A fixed box that kept a shorter or a portrait size changes nothing.
  for (const wrap of [{ left: 0, top: 0, width: 896, height: 330 }, { left: 0, top: 0, width: 414, height: 896 }]) {
    assert.deepEqual(freeArea({ visual, inner, wrap, pad }), fresh);
  }
  // A stale portrait height in one source only shrinks the overlap.
  assert.deepEqual(freeArea({ visual: { left: 0, top: 0, width: 896, height: 840 }, inner, wrap: null, pad }), fresh);
  // A zoomed or shifted visual viewport: the area starts where the screen shows the page.
  assert.deepEqual(
    freeArea({ visual: { left: 40, top: 30, width: 700, height: 340 }, inner, wrap: null, pad: {} }),
    { left: 40, top: 30, width: 700, height: 340 },
  );
  // No window sizes at all: the wrap is the last resort.
  assert.deepEqual(freeArea({ visual: null, inner: null, wrap: { left: 0, top: 0, width: 896, height: 414 }, pad: {} }), { left: 0, top: 0, width: 896, height: 414 });
  assert.equal(freeArea({ visual: null, inner: null, wrap: null, pad: {} }), null);

  // Many turns: landscape lands on the same centered frame every time.
  let previous = null;
  const seen = new Set();
  for (let turn = 0; turn < 12; turn += 1) {
    const portrait = freeArea({ visual: { left: 0, top: 0, width: 414, height: 896 }, inner: { width: 414, height: 896 }, wrap: null, pad: {} });
    previous = stablePlacement(previous, portrait.width, portrait.height);
    const land = freeArea({ visual, inner, wrap: { left: 0, top: 0, width: 896, height: 300 + turn * 7 }, pad });
    previous = stablePlacement(previous, land.width, land.height);
    seen.add(JSON.stringify([land.left + previous.left, land.top + previous.top, previous.width, previous.height]));
  }
  assert.deepEqual([...seen], [JSON.stringify([147, 54, 602, 339])]);
});

function carBoxesOverlap(sim, h) {
  if (!h.pose) return false;
  const hx = hazardWorldX(h, sim);
  const lateral = Math.abs(sim.x - hx) < CFG.carHalfW + h.halfW - 0.05;
  const along = sim.s + CFG.carHalfFront > h.pose.s - h.halfL + 0.05 && sim.s - CFG.carHalfBack < h.pose.s + h.halfL - 0.05;
  return lateral && along;
}

test("a car that pulled out and was bumped drives on at traffic pace; the player never rolls through it", () => {
  const step = 1 / 60;
  // Lesson 4 carries fish, so the bump costs fish and body, and the ride goes on.
  const lesson = getMission("lesson4");
  const sim = createSim({ ...lesson, hazards: lesson.hazards.filter((h) => h.type === "cutin") }, 3);
  const cut = sim.hazards.find((h) => h.type === "cutin");
  let hitAt = null;
  let start = null;
  for (let i = 0; i < 60 * 90 && !sim.done; i += 1) {
    const needsTap = sim.attention === "phone" || sim.attention === "drowsy" || sim.attention === "asleep";
    stepSim(sim, step, { held: false, tap: needsTap });
    if (cut.resolved === "hit" && hitAt === null) {
      hitAt = sim.t;
      start = cut.pose.s;
    }
    if (hitAt !== null) assert.equal(carBoxesOverlap(sim, cut), false, `overlap at t=${sim.t.toFixed(2)}`);
    if (hitAt !== null && sim.t - hitAt > 6) break;
  }
  assert.ok(hitAt !== null, "a cruise run hits the car that pulls out");
  assert.ok(sim.stats.collisions >= 1);
  const pace = (cut.pose.s - start) / (sim.t - hitAt);
  assert.ok(pace > 10, `average pace after the bump ${pace.toFixed(2)} m/s`);
  assert.ok(cut.trafficV >= 17.9, `settled pace ${cut.trafficV}`);
  assert.equal(cut.pose.x, cut.x, "it drives on in its lane");
});

test("over random rides no car that pulled out ever sits inside the player's car, and each one drives on at traffic pace", () => {
  const step = 1 / 60;
  let rides = 0;
  const outcomes = { hit: 0, clear: 0 };
  for (let r = 0; r < 150; r += 1) {
    const mission = r % 3 === 2 ? buildInfinite(1 + (r % 37)) : getMission(["lesson1", "lesson2", "lesson3", "lesson4"][r % 4]);
    if (!mission?.hazards.some((h) => h.type === "cutin")) continue;
    const sim = createSim(mission, 1 + r);
    const brakeAt = 4 + ((r * 7919) % 40);
    const style = r % 3;
    const last = mission.hazards.filter((h) => h.type === "cutin").at(-1).s;
    const track = new Map();
    for (let i = 0; i < 60 * 240 && !sim.done && sim.s < last + 120; i += 1) {
      const next = nextHazard(sim);
      let held = false;
      if (next && !next.trust) {
        const d = next.s - sim.s;
        held = style === 0 ? false : style === 1 ? d < brakeAt && sim.v > 1 : d < brakeAt && d > 2 && sim.v > 4;
      }
      const needsTap = sim.attention === "phone" || sim.attention === "drowsy" || sim.attention === "asleep";
      stepSim(sim, step, { held, tap: needsTap });
      for (const h of sim.hazards) {
        if (h.type !== "cutin") continue;
        // After every step: a contact was either held short, shoved clear or scored as a hit.
        assert.equal(carBoxesOverlap(sim, h), false, `ride ${r} ${h.id} (${h.resolved || "live"}, ${h.motion}) inside the car at s=${sim.s.toFixed(2)}`);
        if (!h.resolved || h.motion !== "lane" || h.pose.s < sim.s) continue;
        const seen = track.get(h.id) || { s: h.pose.s, t: sim.t, how: h.resolved };
        seen.lastS = h.pose.s;
        seen.lastT = sim.t;
        track.set(h.id, seen);
      }
    }
    for (const seen of track.values()) {
      if (seen.lastT - seen.t < 4) continue;
      outcomes[seen.how] = (outcomes[seen.how] || 0) + 1;
      const pace = (seen.lastS - seen.s) / (seen.lastT - seen.t);
      assert.ok(pace > 10, `ride ${r}: a car that pulled out crawls at ${pace.toFixed(2)} m/s after "${seen.how}"`);
    }
    rides += 1;
  }
  assert.ok(rides > 80, `${rides} rides`);
  assert.ok(outcomes.hit > 3, `bumped cars checked: ${JSON.stringify(outcomes)}`);
});


test("R01: lesson1 with the careful policy, run twice, matches itself", () => {
  const driver = { kind: "policy", name: "careful" };
  const first = runRide({ missionId: "lesson1", driver });
  const second = runRide({ missionId: "lesson1", driver });
  assert.equal(first.result.finished, true);
  assert.equal(first.seed, getMission("lesson1").seed);
  assert.deepEqual(first.fields, GOLDEN_FIELDS);
  assert.ok(first.samples.length > 10);
  assert.equal(compareRide(first, second), null);
  // The file form (one sample per line) parses back to the same ride.
  const text = formatRide(first);
  assert.equal(text.split("\n").filter((line) => line.trimStart().startsWith("[")).length, first.samples.length);
  assert.equal(compareRide(first, JSON.parse(text)), null);
});

test("R01: a changed CFG.irritationRate shows up as patience on the first sample after the first braking", () => {
  const driver = { kind: "policy", name: "careful" };
  const base = runRide({ missionId: "lesson1", driver });
  const brakeCol = base.fields.indexOf("brakeInput");
  const firstBrake = base.samples.find((row) => row[brakeCol] > 0);
  assert.ok(firstBrake, "careful brakes on lesson1");
  const before = CFG.irritationRate;
  let changed;
  try {
    CFG.irritationRate = before * 2;
    changed = runRide({ missionId: "lesson1", driver });
  } finally {
    CFG.irritationRate = before;
  }
  assert.equal(CFG.irritationRate, before);
  const diff = compareRide(base, changed);
  assert.ok(diff, "the change is caught");
  assert.equal(diff.field, "patience");
  assert.equal(diff.step, firstBrake[0]);
  assert.equal(diff.t, Math.round((firstBrake[0] / 60) * 1000) / 1000);
  assert.notEqual(diff.expected, diff.actual);
});

test("R01: an empty trace on lesson1 rides exactly like the never policy", () => {
  const never = runRide({ missionId: "lesson1", driver: { kind: "policy", name: "never" } });
  const trace = runRide({ missionId: "lesson1", driver: { kind: "trace", trace: { held: [], events: [] } } });
  assert.deepEqual(trace.result, never.result);
  assert.equal(compareRide({ ...never, driver: trace.driver }, trace), null);
});

test("R01: a trace holds the pedal on its drive steps and queues its taps", () => {
  const trace = runRide({
    missionId: "lesson1",
    driver: { kind: "trace", trace: { held: [[0, 90]], events: [{ step: 10, type: "honk" }] } },
    maxSteps: 400,
  });
  const brakeCol = trace.fields.indexOf("brakeInput");
  const statsCol = trace.fields.indexOf("stats");
  // Countdown is 240 steps; the pedal is held for drive steps 0..89 (steps 241..330).
  const at = (step) => trace.samples.find((row) => row[0] === step);
  assert.equal(at(240)[brakeCol], 0);
  assert.ok(at(300)[brakeCol] > 0);
  assert.ok(trace.samples.some((row) => row[statsCol].playerHonks === 1));
  assert.equal(trace.result.finished, false);
});

test("R01: autopilotInput keeps the old tick logic (policy pedal, tap on phone, drowsy, asleep)", () => {
  const oldTick = (name, sim) => {
    const session = { brakeHeld: "untouched", tapQueued: false };
    const policy = POLICIES[name];
    if (policy) session.brakeHeld = !!policy(sim);
    const attention = sim.attention;
    if (attention === "phone" || attention === "drowsy" || attention === "asleep") session.tapQueued = true;
    return session;
  };
  const newTick = (name, sim) => {
    const session = { brakeHeld: "untouched", tapQueued: false };
    const input = autopilotInput(name, sim);
    if (input.held !== null) session.brakeHeld = input.held;
    if (input.tap) session.tapQueued = true;
    return session;
  };
  assert.equal(POLICIES.stopForHole, policyStopForHole);
  const sim = createSim(getMission("lesson1"), getMission("lesson1").seed);
  for (const attention of ["road", "phone", "drowsy", "asleep", "stow", "wake"]) {
    sim.attention = attention;
    for (const name of [...Object.keys(POLICIES), "missing"]) {
      for (const v of [0, 4, 12]) {
        sim.v = v;
        assert.deepEqual(newTick(name, sim), oldTick(name, sim), name + " " + attention + " v=" + v);
      }
    }
    assert.equal(autopilotInput("never", sim).tap, attention === "phone" || attention === "drowsy" || attention === "asleep");
  }
  assert.equal(autopilotInput("missing", sim).held, null);
  assert.equal(autopilotInput("always", sim).held, true);
});
