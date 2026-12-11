/**
 * Golden rides (plan R01). Runs a whole ride in node, without a browser,
 * and compares it with a saved sample. Test-only: this file is not deployed.
 *
 * A ride is the same as in the game: createSession, then sessionStep at 1/60 s
 * through the 3-2-1 countdown, the drive and the crash scene until "result".
 */
import { getMission } from "../../js/missions.js";
import { grade } from "../../js/physics.js";
import { autopilotInput } from "../../js/policies.js";
import { createSession, sessionStep } from "../../js/session.js";

export const GOLDEN_FORMAT = 1;
export const STEP_DT = 1 / 60;
/** One sample every 30 steps (0.5 s) and one at the finish. */
export const SAMPLE_EVERY = 30;

/** Column names of one sample, in order. Nested values are diffed by name too. */
export const FIELDS = [
  "step",
  "phase",
  "s",
  "x",
  "v",
  "brakeInput",
  "patience",
  "cargo",
  "body",
  "attention",
  "intent",
  "lat",
  "bubble",
  "hazards",
  "stats",
  "events",
];

function round(value, digits) {
  if (typeof value !== "number") return value ?? null;
  if (!Number.isFinite(value)) return null;
  const k = 10 ** digits;
  const out = Math.round(value * k) / k;
  return out === 0 ? 0 : out;
}

/** Stats are counters and seconds. Non-integers keep 4 digits; Infinity becomes null. */
function statValue(value) {
  if (typeof value !== "number") return value ?? null;
  if (!Number.isFinite(value)) return null;
  return Number.isInteger(value) ? value : round(value, 4);
}

/**
 * Builds the per-step input from a recorded trace (format: R03).
 * held: [[from, to], ...] half-open ranges of drive steps; events: [{ step, type }].
 * Steps count from the first step in the "drive" phase (0).
 */
function traceDriver(trace = {}) {
  const held = (trace.held || []).map(([from, to]) => [from, to]);
  const events = new Map();
  for (const e of trace.events || []) {
    if (!events.has(e.step)) events.set(e.step, []);
    events.get(e.step).push(e.type);
  }
  return (session, driveStep) => {
    session.brakeHeld = held.some(([from, to]) => driveStep >= from && driveStep < to);
    for (const type of events.get(driveStep) || []) {
      if (type === "tap") session.tapQueued = true;
      else if (type === "swipe") session.swipeQueued = true;
      else if (type === "honk") session.honkQueued = true;
      else throw new Error("unknown trace event: " + type);
    }
  };
}

/** Same as tick() in game.js with the debug autopilot on. */
function policyDriver(name) {
  return (session) => {
    const input = autopilotInput(name, session.sim);
    if (input.held !== null) session.brakeHeld = input.held;
    if (input.tap) session.tapQueued = true;
  };
}

function makeDriver(driver) {
  if (driver?.kind === "policy") return policyDriver(driver.name);
  if (driver?.kind === "trace") return traceDriver(driver.trace);
  throw new Error("unknown driver: " + JSON.stringify(driver));
}

function sample(session, step, tracker) {
  const sim = session.sim;
  const stats = {};
  for (const [key, raw] of Object.entries(sim.stats)) {
    const value = statValue(raw);
    if (!(key in tracker.stats) || tracker.stats[key] !== value) stats[key] = value;
    tracker.stats[key] = value;
  }
  // sim.events keeps the last 80 entries; 0.5 s never overflows it.
  const at = tracker.lastEvent ? sim.events.indexOf(tracker.lastEvent) : -1;
  const fresh = sim.events.slice(at + 1);
  if (sim.events.length) tracker.lastEvent = sim.events[sim.events.length - 1];
  return [
    step,
    session.phase,
    round(sim.s, 4),
    round(sim.x, 4),
    round(sim.v, 4),
    round(sim.brakeInput, 3),
    round(sim.patience, 3),
    round(sim.cargo, 3),
    round(sim.body, 3),
    sim.attention ?? null,
    sim.intent ?? null,
    sim.lat?.mode ?? null,
    sim.bubble ?? null,
    sim.hazards.map((h) => [h.id, h.committed ?? null, h.resolved ?? null, round(h.crossT, 3)]),
    stats,
    fresh.map((e) => [e.kind, e.id ?? null]),
  ];
}

function gradeRecord(sim) {
  const out = {};
  for (const [key, value] of Object.entries(grade(sim))) out[key] = typeof value === "number" ? round(value, 3) : value;
  return out;
}

/**
 * @param {{ missionId: string, seed?: number, driver: object, maxSteps?: number }} opts
 */
export function runRide({ missionId, seed, driver, maxSteps = 36000 }) {
  const lookup = getMission(missionId, seed ?? 1);
  if (!lookup) throw new Error("unknown mission: " + missionId);
  // Lessons carry their own seed, as in startMission() in game.js.
  const rideSeed = seed ?? lookup.seed ?? 1;
  const mission = seed === undefined ? lookup : getMission(missionId, rideSeed);
  const session = createSession(mission, { seed: rideSeed });
  const drive = makeDriver(driver);
  const tracker = { stats: {}, lastEvent: null };
  const samples = [];
  let step = 0;
  let driveStep = 0;
  while (session.phase !== "result" && step < maxSteps) {
    if (session.phase === "drive") {
      drive(session, driveStep);
      driveStep += 1;
    }
    sessionStep(session, STEP_DT);
    step += 1;
    if (step % SAMPLE_EVERY === 0 && session.phase !== "result") samples.push(sample(session, step, tracker));
  }
  samples.push(sample(session, step, tracker));
  return {
    format: GOLDEN_FORMAT,
    missionId,
    seed: rideSeed,
    driver,
    steps: step,
    fields: FIELDS.slice(),
    samples,
    result: { finished: session.phase === "result", grade: gradeRecord(session.sim) },
  };
}

/** JSON with one sample per line, so a PR diff reads by time. */
export function formatRide(ride) {
  const head = { ...ride };
  delete head.samples;
  delete head.result;
  const lines = Object.entries(head).map(([key, value]) => "  " + JSON.stringify(key) + ": " + JSON.stringify(value) + ",");
  const rows = ride.samples.map((row, i) => "    " + JSON.stringify(row) + (i < ride.samples.length - 1 ? "," : ""));
  return ["{", ...lines, '  "samples": [', ...rows, "  ],", '  "result": ' + JSON.stringify(ride.result), "}", ""].join("\n");
}

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function diffHazards(expected, actual) {
  const names = ["committed", "resolved", "crossT"];
  const n = Math.max(expected.length, actual.length);
  for (let i = 0; i < n; i++) {
    const e = expected[i];
    const a = actual[i];
    if (!e || !a || e[0] !== a[0]) return { field: "hazards[" + i + "]", expected: e ?? null, actual: a ?? null };
    for (let k = 1; k < e.length; k++) {
      if (!same(e[k], a[k])) return { field: "hazards." + e[0] + "." + names[k - 1], expected: e[k], actual: a[k] };
    }
  }
  return null;
}

function diffObject(prefix, expected, actual) {
  const keys = new Set([...Object.keys(expected || {}), ...Object.keys(actual || {})]);
  for (const key of keys) {
    const e = expected?.[key];
    const a = actual?.[key];
    if (!same(e, a)) return { field: prefix + "." + key, expected: e === undefined ? "(absent)" : e, actual: a === undefined ? "(absent)" : a };
  }
  return null;
}

function diffSample(fields, e, a) {
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    if (same(e[i], a[i])) continue;
    if (field === "hazards") return diffHazards(e[i] || [], a[i] || []);
    if (field === "stats") return diffObject("stats", e[i], a[i]);
    return { field, expected: e[i] ?? null, actual: a[i] ?? null };
  }
  return null;
}

/**
 * First difference between two rides, or null.
 * step counts every sessionStep from the start (countdown included); t = step / 60 s.
 */
export function compareRide(expected, actual) {
  const at = (step, d) => (d ? { step, t: round(step * STEP_DT, 3), ...d } : null);
  for (const key of ["format", "missionId", "seed"]) {
    if (expected[key] !== actual[key]) return at(0, { field: key, expected: expected[key], actual: actual[key] });
  }
  if (!same(expected.driver, actual.driver)) return at(0, { field: "driver", expected: expected.driver, actual: actual.driver });
  if (!same(expected.fields, actual.fields)) return at(0, { field: "fields", expected: expected.fields, actual: actual.fields });
  const fields = expected.fields;
  const n = Math.min(expected.samples.length, actual.samples.length);
  for (let i = 0; i < n; i++) {
    const e = expected.samples[i];
    const a = actual.samples[i];
    const d = diffSample(fields, e, a);
    if (d) return at(e[0], d);
  }
  if (expected.samples.length !== actual.samples.length || expected.steps !== actual.steps) {
    const last = Math.min(expected.steps, actual.steps);
    return at(last, { field: "steps", expected: expected.steps, actual: actual.steps });
  }
  if (!same(expected.result, actual.result)) {
    const d = expected.result?.finished !== actual.result?.finished
      ? { field: "result.finished", expected: expected.result?.finished, actual: actual.result?.finished }
      : diffObject("result.grade", expected.result?.grade, actual.result?.grade);
    return at(expected.steps, d);
  }
  return null;
}
