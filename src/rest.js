// ─── REST ────────────────────────────────────────────────────────────────────
//
// How long to rest, and what comes after it. The log's own timestamps put the
// median gap between sets at four minutes for compounds and nearly as long for
// isolation work — about double what hypertrophy needs, in sessions that were
// dropping leg curls for lack of time.
//
// Between sets of one exercise: 2½ min for compounds, 1½ for isolation, 1 for
// accessories. Between exercises: a full rest only when the next one reuses a
// muscle the last one worked; otherwise just the time it takes to set up.
//

import { metaFor, MUSCLES } from './exercises.js';

export const REST_SECONDS = { Compound: 150, Isolation: 90, Accessory: 60 };

// Credit at which a muscle counts as worked: a direct target or meaningful
// secondary work. A squat's incidental 0.25 on hamstrings does not tire them
// enough to delay a leg curl.
const SHARED = 0.5;

export function restFor(exercise) {
  return REST_SECONDS[exercise.type] ?? REST_SECONDS.Isolation;
}

/** Display names of the muscles both exercises work meaningfully. */
export function sharedMuscles(a, b) {
  const ma = metaFor(a).muscles;
  const mb = metaFor(b).muscles;
  return Object.keys(ma)
    .filter((m) => ma[m] >= SHARED && (mb[m] || 0) >= SHARED)
    .map((m) => MUSCLES[m] || m);
}

/** 150 → "2:30". */
export function clock(seconds) {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * What comes next, counted from the last set saved today. `exercises` is the
 * day's plan with each `sets` replaced by what today's prescription asks for.
 *
 * Returns null when there is nothing to time: no set saved in the app yet
 * (form rows carry no timestamp), or the session is finished. Otherwise
 * `seconds` is the rest owed — zero for a change of machine.
 */
export function nextUp(exercises, loggedToday) {
  const timed = loggedToday.filter((s) => s.loggedAt);
  if (!timed.length) return null;

  const last = timed.reduce((a, s) => (s.loggedAt > a.loggedAt ? s : a));
  const done = (name) => loggedToday.filter((s) => s.exercise === name).length;
  const current = exercises.find((e) => e.name === last.exercise);

  if (current && done(current.name) < current.sets) {
    return { exercise: current, set: done(current.name) + 1, between: false,
      shared: [], seconds: restFor(current), since: last.loggedAt };
  }

  // First untouched exercise in plan order, so one skipped earlier is still
  // offered before the optional lifts at the end.
  const next = exercises.find((e) => done(e.name) === 0);
  if (!next) return null;

  const shared = current ? sharedMuscles(current.name, next.name) : [];
  return { exercise: next, set: 1, between: true, shared,
    seconds: shared.length ? Math.max(restFor(current), restFor(next)) : 0,
    since: last.loggedAt };
}
