/**
 * Browser shell. Physics stays in sim.js; this file only pumps frames,
 * maps touches through the letterbox, and keeps the pedal from sticking.
 */

import { createAudio } from "./audio.js";
import { pulse } from "./haptics.js";
import { createReplay } from "./replay.js";
import { expressionId } from "./physics.js";
import { CFG, SAVE_KEY } from "./config.js";
import { detourGap } from "./lat.js";
import { whenCabinReady, cabinReady } from "./cabin.js";
import { classicArtForced, pixelProgress as readPixelProgress, whenPixelReady } from "./pixel-assets.js";
import { bumperFootGap, render, whenCarsReady } from "./draw.js";
import { resultKeyAction, startLesson } from "./ui.js";
import { logicalPoint, pointInRect } from "./geom.js";
import { LESSONS, futureMissions, getMission } from "./missions.js";
import { POLICIES } from "./policies.js";
import { applyHazardSnap, createSim, hazardSnap, nextHazard, renderAlpha, renderPose, snapRenderPose } from "./sim.js";
import { attractFreeze as freezeAttract, holdStartExhaust, reloadStartArt, setLoadCaption as forceLoadCaption, startMoverBoxes, stepAttract, warmStartPixels } from "./pixel-start.js";
import {
  createSession,
  keyDown,
  keyUp,
  onBlur,
  pauseSession,
  pointerDown,
  pointerMove,
  releasePointer,
  restartSession,
  resumeSession,
  sessionStep,
} from "./session.js";
import { applyVictory, freshSave, noteInfiniteDistance, parseSave, toggleSetting } from "./storage.js";
import { drainFrame } from "./clock.js";
import { backingScale, freeArea, stablePlacement } from "./viewport.js";
import { HOME_HINT_KEY, isIosDevice, isPortraitOrientation, shouldShowHomeHint } from "./mobile.js";

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const params = new URLSearchParams(location.search);
const debug = params.has("debug") || params.has("e2e");
const showDebug = params.has("debug");
let timeScale = params.has("e2e") ? 6 : 1;

const audio = createAudio();
const moment = createReplay();
let replayHold = null;
let save = loadSave();
let screen = "title";
let session = null;
let selected = "lesson1";
let hotspots = [];
let labels = [];
let readout = { needleDeg: null, pedalDeg: null, hubX: null, hubY: null, tipX: null, tipY: null, padX: null, padY: null };
let uiPointer = { over: null, pressed: null };
let autopilot = null;
let hint = true;
let notice = save.notice;
let lastHits = 0;
let lastHonks = 0;
let lastPlayerHonks = 0;
let lastCurbs = 0;
let lastSqueals = 0;
let lastThuds = 0;
let lastClears = 0;
let lastNear = 0;
let wasDown = false;
let hardPulsed = false;
let lastBubble = "";
let lastBubbleT = 0;
let lastCargo = 100;
let last = performance.now();
let acc = 0;
let presentedAlpha = 1;

const preview = createSim(getMission("lesson1"), 11);
preview.s = 30;
preview.v = 11;
preview.patience = 8;
if (preview.hazards[0]) preview.hazards[0].crossT = 0.62;

function loadSave() {
  try {
    const parsed = parseSave(localStorage.getItem(SAVE_KEY));
    if (!parsed.ok) {
      parsed.save.notice = "Сохранение не читается. Начали заново с первого урока.";
      try {
        const repaired = { ...parsed.save, notice: null };
        localStorage.setItem(SAVE_KEY, JSON.stringify(repaired));
      } catch {
        /* the fresh profile still plays, even if it cannot be written */
      }
      return parsed.save;
    }
    if (parsed.empty && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      parsed.save.settings.shake = false;
      parsed.save.settings.reducedMotion = true;
    }
    return parsed.save;
  } catch {
    const blank = freshSave();
    blank.notice = "Сохранение недоступно. Игра идёт без записи.";
    return blank;
  }
}

function persist() {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(save));
  } catch {
    /* private mode or a full disk: the attempt still plays */
  }
}

function canPlay(id) {
  if (id === "infinite") return save.infinite === true;
  const lesson = getMission(id);
  if (lesson?.open) return true;
  return !!lesson && lesson.lesson <= save.unlocked;
}

function beginRide() {
  moment.reset();
  replayHold = null;
}

function showReplaySample(sim, sample) {
  sim.s = sample.s;
  sim.prevS = sample.s;
  sim.x = sample.x;
  sim.prevX = sample.x;
  sim.v = sample.v;
  sim.brakeInput = sample.brake;
  applyHazardSnap(sim.hazards, sample.hazards);
  snapRenderPose(sim);
}

function finishReplay() {
  moment.cancel();
  if (session && replayHold) showReplaySample(session.sim, replayHold);
  replayHold = null;
  if (session && session.phase === "replay") session.phase = "result";
}

function startMission(id) {
  if (!canPlay(id)) return;
  beginRide();
  const seed = id === "infinite" ? (Date.now() % 90000) + 1 : getMission(id).seed;
  const mission = getMission(id, seed);
  session = createSession(mission, { seed });
  screen = "play";
  hint = id === "lesson1";
  lastHits = 0;
  lastHonks = 0;
  lastClears = 0;
  lastNear = 0;
  wasDown = false;
  acc = 0;
  audio.unlock();
  if (save.settings.music) audio.startRadio();
}

function applyAudio() {
  audio.setEffects(save.settings.sound);
  audio.setMusic(save.settings.music);
  audio.setVoice(save.settings.voice);
}

function settle() {
  if (!session || session.phase !== "result" || session.recorded) return;
  session.recorded = true;
  audio.stopRadio();
  if (session.mission.infinite) save = noteInfiniteDistance(save, session.sim.s);
  else if (session.result?.success) save = applyVictory(save, session.mission.id, session.result.stars);
  audio.sting();
  persist();
}

function toggle(which) {
  save = toggleSetting(save, which);
  applyAudio();
  const driving = screen === "play" && session?.phase === "drive";
  if (save.settings.music && driving) audio.startRadio();
  else audio.stopRadio();
  persist();
  if (save.settings.sound) audio.ui();
}

function activate(id) {
  if (!id) return;
  notice = null;
  if (id === "start") {
    audio.unlock();
    audio.honk();
    return startMission(startLesson(save));
  }
  if (id === "reload") return reloadStartArt();
  if (id === "garage" || id === "to-garage") {
    audio.stopRadio();
    screen = "garage";
    session = null;
    audio.ui();
    return;
  }
  if (id === "sound" || id === "music" || id === "voice" || id === "vibrate" || id === "motion" || id === "shake" || id === "large") {
    return toggle(id);
  }
  if (id.startsWith("mission-")) {
    const missionId = id.slice("mission-".length);
    if (!canPlay(missionId)) return;
    selected = missionId;
    audio.ui();
    return;
  }
  if (id === "go") return startMission(selected);
  if (id === "pause") {
    pauseSession(session, "button");
    audio.stopRadio();
    audio.ui();
    return;
  }
  if (id === "resume") {
    resumeSession(session);
    if (save.settings.music) audio.startRadio();
    audio.ui();
    return;
  }
  if (id === "retry" && session) {
    const mission = session.mission;
    const pointerId = session.pointerId;
    beginRide();
    restartSession(session);
    if (pointerId !== null && pointerId !== undefined) {
      try {
        canvas.releasePointerCapture(pointerId);
      } catch {
        /* the pointer already ended */
      }
    }
    hint = mission.id === "lesson1";
    lastHits = 0;
    lastHonks = 0;
    lastClears = 0;
    lastNear = 0;
    wasDown = false;
    acc = 0;
    last = performance.now();
    if (save.settings.music) audio.startRadio();
    audio.ui();
    return;
  }
  if (id === "moment" && session && moment.start()) {
    replayHold = {
      s: session.sim.s,
      x: session.sim.x,
      v: session.sim.v,
      brake: session.sim.brakeInput,
      hazards: hazardSnap(session.sim.hazards),
    };
    session.phase = "replay";
    audio.ui();
    return;
  }
  if (id === "next" && session) {
    const order = ["lesson1", "lesson2", "lesson3", "lesson4"];
    const idx = order.indexOf(session.mission.id);
    audio.ui();
    if (session.result?.success && idx >= 0 && idx < order.length - 1 && canPlay(order[idx + 1])) {
      return startMission(order[idx + 1]);
    }
    audio.stopRadio();
    screen = "garage";
    session = null;
  }
}

function tick(dt) {
  if (screen === "title") stepAttract(dt, !!save.settings.reducedMotion);
  if (screen !== "play" || !session) return;
  if (session.phase === "replay") {
    const sample = moment.step();
    if (!sample) {
      finishReplay();
      return;
    }
    showReplaySample(session.sim, sample);
    return;
  }
  if (session.phase !== "drive" && session.phase !== "countdown") audio.stopRadio();
  if (autopilot && debug && session.phase === "drive") {
    const policy = POLICIES[autopilot];
    if (policy) session.brakeHeld = !!policy(session.sim);
    const attention = session.sim.attention;
    if (attention === "phone" || attention === "drowsy" || attention === "asleep") session.tapQueued = true;
  }
  const before = session.phase;
  sessionStep(session, dt);
  if (!session) return;
  const sim = session.sim;
  const down = session.phase === "drive" && (session.brakeHeld || session.keysDown.has("Space"));
  if (down && !wasDown) {
    audio.pedal(true);
    pulse("tap", save.settings.vibration);
  }
  if (!down) hardPulsed = false;
  else if (!hardPulsed && sim.brakeInput > 0.8 && sim.v > 8) {
    hardPulsed = true;
    pulse("hard", save.settings.vibration);
  }
  if (!down && wasDown) {
    audio.pedal(false);
    hint = false;
  }
  wasDown = down;
  if (sim.bubble && (sim.bubble !== lastBubble || sim.bubbleT > lastBubbleT + 0.2)) audio.voice(sim.bubble);
  lastBubble = sim.bubble || "";
  lastBubbleT = sim.bubbleT || 0;
  if (sim.cargo + 1 < lastCargo) audio.cargo(sim.cargoType);
  lastCargo = sim.cargo ?? lastCargo;
    if (session.phase === "drive") {
    moment.push({
      s: sim.s,
      x: sim.x,
      v: sim.v,
      brake: sim.brakeInput,
      hazards: hazardSnap(sim.hazards),
    });
  }
  audio.brakeAmount(sim.brakeInput, sim.v);
  if (sim.stats.collisions > lastHits) {
    lastHits = sim.stats.collisions;
    audio.crash();
  }
  if (sim.stats.honks > lastHonks) {
    lastHonks = sim.stats.honks;
    audio.honk();
  }
  if ((sim.stats.playerHonks || 0) > lastPlayerHonks) {
    lastPlayerHonks = sim.stats.playerHonks;
    audio.honk();
  }
  if ((sim.stats.curbBumps || 0) > lastCurbs) {
    lastCurbs = sim.stats.curbBumps;
    audio.bump();
  }
  if ((sim.stats.squeals || 0) > lastSqueals) {
    lastSqueals = sim.stats.squeals;
    audio.squeal();
  }
  if ((sim.stats.thuds || 0) > lastThuds) {
    lastThuds = sim.stats.thuds;
    audio.thud();
  }
  if (sim.stats.clears > lastClears) {
    lastClears = sim.stats.clears;
    audio.pop();
  }
  if (sim.stats.nearMisses > lastNear) {
    lastNear = sim.stats.nearMisses;
    audio.near();
  }
  audio.duck(!!sim.bubble);
  if (session.phase === "result" && before !== "result") settle();
}

function frame(now) {
  const gesture = session?.gesture;
  if (gesture && gesture.id === "phone" && !gesture.swiped && performance.now() - gesture.t >= 600) {
    gesture.swiped = true;
    session.swipeQueued = true;
  }
  const frameStart = performance.now();
  const nextMetric = pixelMetric(readMetric());
  if (metricChanged(nextMetric)) {
    metric = nextMetric;
    syncOrient();
    fitCanvas();
  }
  // The orientation handlers pause at once. This only catches a live ride
  // that is still going behind the overlay, before it steps. It pauses
  // drive and countdown and nothing else (pauseLiveRide skips impact,
  // result and an existing pause), and it never resumes.
  if (document.body.classList.contains("is-portrait")) pauseLiveRide("rotate");
  applyBuffer();
  const drained = drainFrame(acc, (now - last) / 1000, timeScale);
  last = now;
  acc = drained.acc;
  for (let step = 0; step < drained.steps; step += 1) tick(1 / 60);
  const driving = screen === "play" && session?.phase === "drive";
  presentedAlpha = driving ? renderAlpha(acc, 1 / 60) : 1;
  const drawn = render(ctx, {
    screen,
    session,
    save,
    now,
    hint,
    debug: showDebug,
    notice,
    preview,
    missions: LESSONS,
    futureTrips: futureMissions(),
    selected,
    pose: null,
    alpha: presentedAlpha,
    replayReady: moment.ready(),
    pointer: uiPointer,
  });
  hotspots = drawn.spots;
  labels = drawn.labels;
  readout = drawn.readout || readout;
  lastFrameMs = performance.now() - frameStart;
  requestAnimationFrame(frame);
}

function eventPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return logicalPoint(event.clientX, event.clientY, rect);
}

function hit(point) {
  for (let i = hotspots.length - 1; i >= 0; i--) {
    if (pointInRect(point, hotspots[i])) return hotspots[i].id;
  }
  return null;
}

function trackPointer(event) {
  uiPointer.over = hit(eventPoint(event));
}

function finishPress(event, fire) {
  releasePointer(session, event.pointerId, fire);
  const pressed = uiPointer.pressed;
  uiPointer.pressed = null;
  if (pressed === "skip-impact") {
    if (fire) skipImpact();
    return;
  }
  if (!fire || !pressed) return;
  const released = hit(eventPoint(event));
  if (released === pressed || (pressed === "start" && released === null)) activate(pressed);
}

canvas.addEventListener("pointermove", (event) => {
  if (document.body.classList.contains("is-portrait")) return;
  trackPointer(event);
  const point = eventPoint(event);
  pointerMove(session, point, event.pointerId);
  if (session?.gesture?.id === "phone") event.preventDefault();
});

function skipImpact() {
  if (session?.phase !== "impact") return false;
  if ((session.impact?.ms || 0) < 500) return false;
  session.phase = "result";
  return true;
}

canvas.addEventListener("pointerdown", (event) => {
  if (document.body.classList.contains("is-portrait")) return;
  if (session?.phase === "impact") {
    uiPointer.pressed = "skip-impact";
    return;
  }
  if (session?.phase === "replay") {
    finishReplay();
    return;
  }
  audio.unlock();
  const point = eventPoint(event);
  let id = hit(point);
  if (!id && !session && screen === "title" && readPixelProgress().ready) id = "start";
  uiPointer.over = id;
  const action = pointerDown(session, id, event.pointerId, point);
  if (action === "brake" || action === "wake") {
    try {
      canvas.setPointerCapture?.(event.pointerId);
    } catch {
      /* A synthetic pointer has no capture target. The id is still tracked. */
    }
    return;
  }
  if (id && id !== "pedal" && id !== "anton") {
    uiPointer.pressed = id;
    try {
      canvas.setPointerCapture?.(event.pointerId);
    } catch {
      /* The click still resolves on pointerup. */
    }
  }
});

canvas.addEventListener("pointerup", (event) => {
  // A finger that went down in landscape must not finish the click behind
  // the "turn the phone" screen. The release still drops the pedal.
  finishPress(event, !document.body.classList.contains("is-portrait"));
});
canvas.addEventListener("pointercancel", (event) => finishPress(event, false));
canvas.addEventListener("lostpointercapture", (event) => finishPress(event, false));

window.addEventListener("keydown", (event) => {
  if (document.body.classList.contains("is-portrait")) return;
  if (session?.phase === "replay" && (event.code === "Escape" || event.code === "Space" || event.code === "Enter")) {
    event.preventDefault();
    finishReplay();
    return;
  }
  if (session?.phase === "impact") {
    if (event.code === "Escape") return;
    if ((event.code === "Enter" || event.code === "Space") && !event.repeat) {
      event.preventDefault();
      skipImpact();
    }
    return;
  }
  audio.unlock();
  if (event.code === "Space") event.preventDefault();
  const resultAction = resultKeyAction(session, save, event.code);
  if (resultAction && !event.repeat) {
    activate(resultAction);
    return;
  }
  if (event.repeat && event.code !== "Space") return;
  if (!session) {
    if (event.code === "Enter" || event.code === "Space") {
      const progress = readPixelProgress();
      const pixelTitle = screen === "title" && !classicArtForced({ save }) && !progress.gaveUp;
      if (pixelTitle && !progress.ready) return;
      activate(screen === "garage" ? "go" : "start");
    }
    return;
  }
  keyDown(session, event.code, { repeat: event.repeat });
  if (event.code === "KeyR" && (session.phase === "result" || session.phase === "pause")) activate("retry");
});

window.addEventListener("keyup", (event) => {
  if (session) keyUp(session, event.code);
});

window.addEventListener("blur", () => {
  if (session) onBlur(session);
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) pauseLiveRide("hidden");
});

// A phone call on iOS can send pagehide and skip visibilitychange.
// A second signal does not change the reason: pauseSession ignores
// anything that is already paused.
window.addEventListener("pagehide", () => {
  pauseLiveRide("hidden");
});

// Whole pixels only, so a fractional toolbar twitch does not refit every frame.
function pixelMetric(raw) {
  const out = {};
  for (const key of Object.keys(raw)) out[key] = Math.round(raw[key]);
  return out;
}

function wrapPadding(wrap) {
  if (!wrap) return { top: 0, right: 0, bottom: 0, left: 0 };
  const style = getComputedStyle(wrap);
  return {
    top: parseFloat(style.paddingTop) || 0,
    right: parseFloat(style.paddingRight) || 0,
    bottom: parseFloat(style.paddingBottom) || 0,
    left: parseFloat(style.paddingLeft) || 0,
  };
}

function readMetric() {
  const box = window.visualViewport;
  const wrap = document.getElementById("wrap");
  const pad = wrapPadding(wrap);
  return {
    innerWidth: window.innerWidth || 0,
    innerHeight: window.innerHeight || 0,
    visualWidth: box?.width || 0,
    visualHeight: box?.height || 0,
    visualLeft: box?.offsetLeft || 0,
    visualTop: box?.offsetTop || 0,
    wrapWidth: wrap?.clientWidth || 0,
    wrapHeight: wrap?.clientHeight || 0,
    padTop: pad.top,
    padRight: pad.right,
    padBottom: pad.bottom,
    padLeft: pad.left,
  };
}

function metricChanged(next) {
  if (!metric) return true;
  return Object.keys(next).some((key) => next[key] !== metric[key]);
}

function portraitNow(mediaMatches) {
  let matches = mediaMatches;
  if (typeof matches !== "boolean") {
    const query = window.matchMedia?.("(orientation: portrait)");
    matches = query && typeof query.matches === "boolean" ? query.matches : undefined;
  }
  // matchMedia wins. innerWidth/innerHeight are only the fallback: iOS can
  // report the new orientation up to ~0.5 s before it updates the size.
  return isPortraitOrientation(matches, window.innerWidth, window.innerHeight);
}

function releaseCapturedPointer(pointerId) {
  if (pointerId === null || pointerId === undefined) return;
  try {
    canvas.releasePointerCapture(pointerId);
  } catch {
    /* The pointer was not captured. clearControls still drops the pedal. */
  }
}

/**
 * Pause a ride that still accepts input, and drop the finger first.
 * Impact, result and an existing pause are left as they are, so a second
 * signal (pagehide after visibilitychange, or another turn) does not
 * change the reason or cut the crash scene.
 */
function pauseLiveRide(reason) {
  if (!session) return;
  if (session.phase !== "drive" && session.phase !== "countdown") return;
  const brakeId = session.pointerId;
  const wakeId = session.wakeId;
  uiPointer.over = null;
  uiPointer.pressed = null;
  releaseCapturedPointer(brakeId);
  releaseCapturedPointer(wakeId);
  // The radio is not touched here: like blur, Escape and hidden, the frame
  // loop stops it once the phase is no longer drive/countdown.
  pauseSession(session, reason);
}

function syncOrient(mediaMatches) {
  const portrait = portraitNow(mediaMatches);
  const becamePortrait = portrait && !document.body.classList.contains("is-portrait");
  document.body.classList.toggle("is-portrait", portrait);
  if (!becamePortrait) return;
  // A press that started on a button must not finish behind the overlay.
  uiPointer.over = null;
  uiPointer.pressed = null;
  pauseLiveRide("rotate");
}

function currentDisplayMode() {
  if (window.matchMedia?.("(display-mode: standalone)")?.matches) return "standalone";
  if (window.matchMedia?.("(display-mode: fullscreen)")?.matches) return "fullscreen";
  if (window.matchMedia?.("(display-mode: browser)")?.matches) return "browser";
  return "unknown";
}

function syncHomeHint() {
  const hint = document.getElementById("home-hint");
  if (!hint) return;
  let dismissed = false;
  try {
    dismissed = localStorage.getItem(HOME_HINT_KEY) === "1";
  } catch {
    dismissed = false;
  }
  const show = shouldShowHomeHint({
    ios: isIosDevice(navigator.userAgent, navigator.platform, navigator.maxTouchPoints),
    standalone: navigator.standalone,
    displayMode: currentDisplayMode(),
    dismissed,
  });
  hint.hidden = !show;
  const wrap = document.getElementById("wrap");
  if (!wrap) return;
  if (show) {
    const height = Math.max(0, Math.ceil(hint.getBoundingClientRect().height));
    wrap.style.paddingTop = `${height}px`;
  } else {
    wrap.style.paddingTop = "";
  }
}

let placement = null;
let painted = null;
let metric = null;
let bufferScale = 1;
let lastFrameMs = 0;
let refitTimers = [];

function applyBuffer() {
  const cssW = placement?.width || 1600;
  const cssH = placement?.height || 900;
  const low = !!save.settings.reducedMotion;
  // The drawing stays 1600×900. devicePixelRatio is not allowed to enlarge it,
  // and the scale we would grant a screen is capped at 2 (1 if motion is reduced).
  bufferScale = backingScale(cssW, cssH, window.devicePixelRatio, low);
  if (canvas.width !== 1600 || canvas.height !== 900) {
    canvas.width = 1600;
    canvas.height = 900;
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

function fitCanvas() {
  const wrap = document.getElementById("wrap");
  const measured = readMetric();
  const rect = wrap?.getBoundingClientRect();
  const area = freeArea({
    visual: { left: measured.visualLeft, top: measured.visualTop, width: measured.visualWidth, height: measured.visualHeight },
    inner: { width: measured.innerWidth, height: measured.innerHeight },
    wrap: rect ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : null,
    pad: { top: measured.padTop, right: measured.padRight, bottom: measured.padBottom, left: measured.padLeft },
  });
  if (!area) return;
  const originX = Math.round(area.left);
  const originY = Math.round(area.top);
  placement = stablePlacement(placement, area.width, area.height);
  const css = {
    left: originX + placement.left,
    top: originY + placement.top,
    width: placement.width,
    height: placement.height,
  };
  if (
    painted &&
    painted.left === css.left &&
    painted.top === css.top &&
    painted.width === css.width &&
    painted.height === css.height
  ) {
    return;
  }
  painted = css;
  canvas.style.position = "fixed";
  canvas.style.left = `${css.left}px`;
  canvas.style.top = `${css.top}px`;
  canvas.style.width = `${css.width}px`;
  canvas.style.height = `${css.height}px`;
  // The size is final here. A percentage cap would follow the fixed
  // containing block, which iOS can leave at its pre-turn size.
  canvas.style.maxWidth = "none";
  canvas.style.maxHeight = "none";
  applyBuffer();
}

function refitSoon() {
  syncOrient();
  syncHomeHint();
  fitCanvas();
}

function scheduleRefit() {
  for (const id of refitTimers) clearTimeout(id);
  refitTimers = [];
  requestAnimationFrame(refitSoon);
  for (const ms of [100, 300, 600, 1000]) {
    refitTimers.push(setTimeout(refitSoon, ms));
  }
}

function onOrientationSignal(event) {
  // Pause in the handler, not on the next frame. The size may still be old.
  const mediaMatches = typeof event?.matches === "boolean" ? event.matches : undefined;
  syncOrient(mediaMatches);
}

window.addEventListener("resize", (event) => {
  onOrientationSignal(event);
  refitSoon();
});
window.addEventListener("orientationchange", (event) => {
  onOrientationSignal(event);
  scheduleRefit();
});
window.screen?.orientation?.addEventListener("change", (event) => {
  onOrientationSignal(event);
  scheduleRefit();
});
window.matchMedia?.("(orientation: portrait)")?.addEventListener?.("change", (event) => {
  onOrientationSignal(event);
  scheduleRefit();
});
window.visualViewport?.addEventListener("resize", (event) => {
  onOrientationSignal(event);
  refitSoon();
});
syncOrient();
syncHomeHint();
fitCanvas();
document.getElementById("home-hint-dismiss")?.addEventListener("click", () => {
  try {
    localStorage.setItem(HOME_HINT_KEY, "1");
  } catch {
    /* Private mode can refuse the write. Hide the line for this visit anyway. */
  }
  syncHomeHint();
  fitCanvas();
});

const homeHintEl = document.getElementById("home-hint");
if (homeHintEl && typeof window.ResizeObserver === "function") {
  new window.ResizeObserver(() => {
    syncHomeHint();
    fitCanvas();
  }).observe(homeHintEl);
}
// iOS settles the safe-area insets after the turn, sometimes with no resize
// event left to come. The wrap's padding carries them, and a padding change
// resizes the wrap's content box.
const wrapEl = document.getElementById("wrap");
if (wrapEl && typeof window.ResizeObserver === "function") {
  new window.ResizeObserver(() => fitCanvas()).observe(wrapEl);
}
document.fonts?.ready?.then?.(() => {
  syncHomeHint();
  fitCanvas();
});

window.__anton = {
  cabinReady,
  frameBudget: () => lastFrameMs,
  bufferScale: () => bufferScale,
  getState() {
    return {
      screen,
      phase: session?.phase ?? null,
      sound: save.settings.sound !== false,
      countdown: session?.countdown ?? null,
      s: session?.sim.s ?? 0,
      x: session?.sim.x ?? 0,
      v: session?.sim.v ?? 0,
      bubble: session?.sim.bubbleT > 0 ? session.sim.bubble : null,
      lat: session?.sim.lat ? {
        mode: session.sim.lat.mode,
        gap: session.sim.lat.gap,
        cap: session.sim.lat.cruiseCap,
        targetX: session.sim.targetX,
        blocked: session.sim.lat.blocked === true,
        holeId: session.sim.lat.holeId,
      } : null,
      brake: session?.sim.brakeInput ?? 0,
      held: !!(session && (session.brakeHeld || session.keysDown.has("Space"))),
      patience: session?.sim.patience ?? null,
      body: session?.sim.body ?? null,
      cargo: session?.sim.cargo ?? null,
      success: session?.result?.success ?? null,
      stars: session?.result?.stars ?? null,
      fail: session?.sim.failReason ?? null,
      unlocked: save.unlocked,
      infinite: save.infinite,
      pauseReason: session?.pauseReason ?? null,
      collisions: session?.sim.stats.collisions ?? 0,
      missionId: session?.mission?.id ?? null,
      impact: session?.impact ? { kind: session.impact.kind, cause: session.impact.cause, ms: session.impact.ms } : null,
      cargoType: session?.sim.cargoType ?? null,
      hazard: hazardState(),
      stopGap: gapState(),
      pose: session ? expressionId(session.sim) : expressionId(preview),
      cabinReady: cabinReady(),
      attention: session?.sim.attention ?? null,
      pokes: session?.sim.stats.attentionPokes ?? 0,
      poke: session?.sim.poke ? { count: session.sim.poke.count } : null,
      drift: session?.sim.drift ? {
        active: session.sim.drift.active,
        dir: session.sim.drift.dir,
        vLat: session.sim.drift.vLat,
        x: session.sim.x,
        offroad: session.sim.drift.offroad,
      } : null,
      flinch: session?.sim.flinch ? { dir: session.sim.flinch.dir, amp: session.sim.flinch.amp, t: session.sim.flinch.t } : null,
      honk: session?.sim ? {
        cd: session.sim.honkCdT,
        playerHonks: session.sim.stats.playerHonks || 0,
        rudeHonks: session.sim.stats.rudeHonks || 0,
      } : null,
      react: session?.sim.react?.id ?? null,
      brakePointer: session?.pointerId ?? null,
      wakePointer: session?.wakeId ?? null,
      needleDeg: readout.needleDeg,
      pedalDeg: readout.pedalDeg,
      hubX: readout.hubX,
      hubY: readout.hubY,
      tipX: readout.tipX,
      tipY: readout.tipY,
      padX: readout.padX,
      padY: readout.padY,
      pressed: uiPointer.pressed,
      over: uiPointer.over,
    };
  },
  hotspots() {
    return hotspots.map((spot) => ({ id: spot.id, x: spot.x, y: spot.y, w: spot.w, h: spot.h }));
  },
  frameBox() {
    const rect = canvas.getBoundingClientRect();
    return { top: rect.top, left: rect.left, width: rect.width, height: rect.height };
  },
  labels() {
    return labels.map((item) => ({ ...item }));
  },
  setAutopilot(name) {
    if (!debug) return;
    autopilot = name;
  },
  setTimeScale(value) {
    if (!debug) return;
    timeScale = value;
  },
  getTimeScale() {
    return timeScale;
  },
  getPresented() {
    if (!debug || !session) return null;
    const pose = renderPose(session.sim, presentedAlpha);
    return {
      alpha: presentedAlpha,
      phase: session.phase,
      s: session.sim.s,
      prevS: session.sim.prevS,
      x: session.sim.x,
      prevX: session.sim.prevX,
      poseS: pose.s,
      poseX: pose.x,
    };
  },
  debugPlace(pose = {}) {
    if (!debug || !session) return;
    const sim = session.sim;
    if (Number.isFinite(pose.x)) {
      sim.x = pose.x;
      sim.prevX = pose.x;
    }
    if (Number.isFinite(pose.s)) {
      sim.s = pose.s;
      sim.prevS = pose.s;
    }
    if (Number.isFinite(pose.brake)) sim.brakeInput = pose.brake;
    if (Number.isFinite(pose.crash)) sim.crashT = pose.crash;
    sim.v = 0;
  },
  setPatience(value) {
    if (!debug || !session) return;
    session.sim.patience = Math.max(0, Math.min(100, Number(value) || 0));
  },
  setBrakeInput(value) {
    if (!debug || !session) return;
    session.sim.brakeInput = Math.max(0, Math.min(1, Number(value) || 0));
  },
  debugHurt(body, hits) {
    if (!debug || !session) return;
    session.sim.body = Math.max(0, Math.min(100, Number(body) || 0));
    session.sim.stats.collisions = Math.max(0, Number(hits) || 0);
  },
  debugArmDetour() {
    if (!debug || !session) return;
    const sim = session.sim;
    const hole = sim.hazards.find((h) => (
      h.type === "pothole" && !h.resolved && h.category !== "decor" && h.solid !== false
    ));
    if (!hole) return;
    const gap = 4;
    const hs = hole.pose?.s ?? hole.s;
    sim.s = (hs - hole.halfL) - CFG.carHalfFront - gap;
    sim.prevS = sim.s;
    sim.v = 0;
    sim.x = CFG.defaultX;
    sim.prevX = sim.x;
    sim.brakeInput = 0;
    sim.wasHeld = false;
    sim.holdTime = 0;
    sim.attention = "road";
    sim.done = false;
    sim.lat.mode = "lane";
    sim.lat.stopped = true;
    sim.lat.braked = true;
    sim.lat.release = 0;
    sim.lat.path = null;
    sim.lat.holeId = null;
    sim.lat.wantV = null;
    sim.lat.gap = detourGap(sim, hole);
    session.phase = "drive";
    session.impact = null;
    session.brakeHeld = false;
    session.keysDown.delete("Space");
  },
  debugAttention(value) {
    if (!debug || !session) return;
    session.sim.attention = value || "road";
    if (value === "asleep" || value === "drowsy") session.sim.sleepPlayed = true;
    if (value === "phone") session.sim.phonePlayed = true;
  },
  debugPoke() {
    if (!debug || !session || session.phase !== "drive") return;
    session.tapQueued = true;
  },
  debugDrift(dir) {
    if (!debug || !session) return;
    const sim = session.sim;
    sim.attention = "phone";
    sim.phonePlayed = true;
    sim.v = Math.max(sim.v, 10);
    sim.drift.dir = dir < 0 ? -1 : 1;
    sim.drift.t = 1;
    sim.drift.active = true;
    sim.drift.vLat = sim.drift.dir * 0.32;
  },
  debugFlinch() {
    if (!debug || !session) return;
    const sim = session.sim;
    sim.attention = "asleep";
    sim.flinch = { t: 0, dir: 1, amp: 0.6 };
    sim.flinchPrev = 0;
    sim.react = { id: "flinch-r", until: sim.t + 0.35 };
  },
  attractFreeze(on) {
    if (!debug) return;
    freezeAttract(!!on);
  },
  setLoadCaption(text) {
    if (!debug) return;
    forceLoadCaption(text);
  },
  pixelProgress() {
    return readPixelProgress();
  },
  warmStartPixels() {
    return warmStartPixels();
  },
  stepTitle(dt) {
    if (!debug) return null;
    return stepAttract(Number(dt) || 0, false);
  },
  holdStartExhaust() {
    if (!debug) return;
    holdStartExhaust();
  },
  startMoverBoxes() {
    return startMoverBoxes();
  },
  debugSpeed(value) {
    if (!debug || !session) return;
    session.sim.v = Math.max(0, Number(value) || 0);
  },
  debugSeek(metres) {
    if (!debug || !session) return;
    const s = Math.max(0, Number(metres) || 0);
    session.sim.s = s;
    session.sim.prevS = s;
  },
  debugPothole() {
    if (!debug || !session) return;
    const sim = session.sim;
    session.phase = "drive";
    session.impact = null;
    sim.done = false;
    sim.attention = "road";
    sim.lastHit = { id: "hole", type: "pothole", t: sim.t, x: sim.x, color: null };
    sim.crashT = 0.22;
    sim.bubble = "ОЙ!";
    sim.bubbleT = 1;
  },
  debugImpact(kind) {
    if (!debug || !session) return;
    const cause = kind === "ped" ? "pedestrian" : kind === "dog" ? "dog" : kind === "drift-phone" ? "drift-phone" : "stopped";
    const sim = session.sim;
    sim.lastHit = {
      id: "debug",
      type: cause,
      t: sim.t,
      x: sim.x,
      color: cause === "pedestrian" ? "pink" : null,
    };
    if (cause === "stopped" || cause === "cutin") {
      const s = sim.s + 4.2;
      sim.hazards.push({
        id: "debug",
        type: cause,
        s,
        x: sim.x,
        halfW: 0.95,
        halfL: 2.1,
        pose: { s, x: sim.x },
        prevPose: { s, x: sim.x },
        motion: "rest",
        family: "car",
        resolved: "hit",
      });
    }
    sim.done = true;
    sim.success = false;
    sim.failReason = "body";
    sim.failCause = cause;
    sim.body = 0;
    session.phase = "drive";
  },
  debugStart(id) {
    if (!debug) return;
    beginRide();
    const mission = getMission(id, id === "infinite" ? 7 : undefined);
    if (!mission) return;
    session = createSession(mission, { seed: mission.seed || 7 });
    screen = "play";
    hint = false;
    lastHits = 0;
    lastHonks = 0;
    lastClears = 0;
    lastNear = 0;
    wasDown = false;
    acc = 0;
  },
};

function hazardState() {
  if (!session) return null;
  const hazard = nextHazard(session.sim);
  if (!hazard) return null;
  return {
    id: hazard.id,
    type: hazard.type,
    dist: hazard.dist,
    trust: hazard.trust === true,
    cross: hazard.crossT,
  };
}

function gapState() {
  if (!session) return null;
  const ped = session.sim.hazards.find((hazard) => hazard.type === "pedestrian" && !hazard.resolved);
  if (!ped) return null;
  const gap = bumperFootGap(session.sim, ped);
  return { world: gap.world, screen: gap.screen };
}

function wireTelegram() {
  const agent = navigator.userAgent || "";
  const inside = !!(window.Telegram?.WebApp || window.TelegramWebviewProxy || /Telegram/i.test(agent));
  if (!inside) return;
  const apply = () => {
    const web = window.Telegram?.WebApp;
    if (!web) return;
    web.ready?.();
    web.expand?.();
    const box = web.safeAreaInset || {};
    const content = web.contentSafeAreaInset || {};
    const root = document.documentElement.style;
    for (const side of ["top", "right", "bottom", "left"]) {
      const px = Math.max(Number(box[side]) || 0, Number(content[side]) || 0);
      root.setProperty(`--tg-safe-area-inset-${side}`, `${px}px`);
      root.setProperty(`--tg-content-safe-area-inset-${side}`, `${Number(content[side]) || 0}px`);
    }
    window.dispatchEvent(new globalThis.Event("resize"));
  };
  if (!window.Telegram?.WebApp) {
    const script = document.createElement("script");
    script.src = "https://telegram.org/js/telegram-web-app.js";
    script.onload = apply;
    document.head.appendChild(script);
  } else apply();
  window.Telegram?.WebApp?.onEvent?.("safeAreaChanged", apply);
  window.Telegram?.WebApp?.onEvent?.("contentSafeAreaChanged", apply);
}

async function boot() {
  requestAnimationFrame(frame);
  wireTelegram();
  // Saved sound settings apply before ПОЕХАЛИ can be pressed, not after the classic fonts.
  applyAudio();
  // The pixel start screen must not wait behind the classic fonts. Same promise as below.
  const pixelLoad = whenPixelReady();
  try {
    const faces = [
      ["Balsamiq Sans", "BalsamiqSans-Bold.ttf", "700"],
      ["Balsamiq Sans", "BalsamiqSans-Regular.ttf", "400"],
      ["Rubik Mono One", "RubikMonoOne-Regular.ttf", "400"],
    ].map(([family, file, weight]) => new FontFace(family, `url(${new URL(`../assets/fonts/${file}`, import.meta.url)})`, { weight }));
    await Promise.all(faces.map((face) => face.load()));
    for (const face of faces) document.fonts.add(face);
  } catch (error) {
    console.warn("Font load failed, falling back to system faces.", error);
  }
  try {
    await pixelLoad;
  } catch {
    /* The classic renderer stays up if the pixel package fails. */
  }
  try {
    await whenCarsReady();
  } catch {
    /* A missing picture falls back to flat shapes. The ride still starts. */
  }
  try {
    await whenCabinReady();
  } catch {
    /* The cabin stays a flat panel until the approved stills load. */
  }
}

boot();
