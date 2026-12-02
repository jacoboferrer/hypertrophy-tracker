// Exercises the pure logic against the real training log.
//   npm run verify              cached sheet (offline, no network)
//   npm run verify -- --refresh re-fetch and rewrite the cache

import { PROGRAM, DAY_ORDER, nextDayAfter, BODY_PARAMS } from '../src/config.js';
import { canonical, metaFor } from '../src/exercises.js';
import { BLOCKS, RAMPS, mesocycleState, rotationSpec, setBonus, isDeloadSet, PROGRAM_START, TOTAL_PLANNED_SESSIONS } from '../src/mesocycles.js';
import { prescribe } from '../src/progression.js';
import { nextUp, sharedMuscles, restFor, clock } from '../src/rest.js';
import { toSessions, byExercise, volumePerRotation, smoothSeries, daysAgo } from '../src/analysis.js';
import { parseRows } from '../src/sheets.js';
import { addSet, addSets, pendingRecords, markSynced, clearAll, removeSet, saveNote, noteFor, addBodyweight, deletedIds } from '../src/store.js';
import { sheetValues } from './fixture.mjs';
import { TYPES as SYNC_TYPES } from '../src/sync.js';

let pass = 0, fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
};

// ── The real sheet, through the production parser ─────────────────────────
const { values, source } = await sheetValues();
const { sets: rows, bodyweight } = parseRows(values);

// Raw spellings, read straight from the sheet, purely to test the alias map.
const EXERCISE_COLUMNS = [24, 25, 26, 2, 3, 4, 5, 6, 7, 8];
const raw = [];
for (const r of values) {
  if (!/^\d{1,2}\/\d{1,2}\/\d{4}/.test(String(r[0] ?? ''))) continue;
  if (!(parseInt(String(r[9] ?? '').trim(), 10) >= 1)) continue;
  for (const c of EXERCISE_COLUMNS) if (r[c]?.trim()) { raw.push(r[c].trim()); break; }
}

console.log(`\n${rows.length} working sets from ${values.length} rows · ${source}\n`);

// ── 1. Alias collapsing ───────────────────────────────────────────────────
console.log('Exercise aliases');
const before = new Set(raw).size;
const after = new Set(rows.map((r) => r.exercise)).size;
check(`collapses ${before} logged spellings into ${after} canonical names`, after < before);
for (const [a, b] of [
  ['Barbell or Dumbbell Rows', 'Barbell Rows'],
  ['Tricep Pulldown', 'Tricep Pushdown'],
  ['Overhead Tricep Press', 'Overhead Tricep Extension'],
  ['Barbell or Dumbbell Curls', 'Dumbbell Curls'],
  ['Pull-ups or Lat Pulldown', 'Lat Pulldown'],
]) check(`"${a}" → "${b}"`, canonical(a) === b, canonical(a));

const history = byExercise(rows);
const sessions = toSessions(rows);
check('row history now merges into one series',
  (history['Barbell Rows'] || []).length === rows.filter((r) => r.exercise === 'Barbell Rows').length);

// ── 2. Mesocycle state machine ────────────────────────────────────────────
console.log('\nMesocycle state');
const byId = Object.fromEntries(BLOCKS.map((b) => [b.id, b]));
const at = (n) => mesocycleState(Array.from({ length: n }, () => '2026-10-01'));
check('0 sessions → M0, session 1', at(0).block.id === 'M0' && at(0).sessionNumber === 1);
check('6 sessions → M1, session 1', at(6).block.id === 'M1' && at(6).sessionNumber === 1);
check('M1 session 13 is the deload', at(6 + 12).spec.isDeload, JSON.stringify(at(18).spec));
check('M1 session 12 is not a deload', !at(6 + 11).spec.isDeload);
check('19 sessions → M2', at(19).block.id === 'M2');
check(`historic sets before ${PROGRAM_START} do not advance the plan`,
  mesocycleState(sessions.map((s) => s.date)).block.id === 'M0');
check('RIR tightens 3 → 2 → 1.5 → 0.5 across rotations',
  [0, 3, 6, 9].map((i) => rotationSpec(BLOCKS[1], i).rir).join(',') === '3,2,1.5,0.5');
check('deload prescribes RIR 5', rotationSpec(BLOCKS[1], 12).rir === 5);
check('M3 is a full accumulation block, not a lighter intensification one',
  !BLOCKS.find((b) => b.id === 'M3').repShift && !BLOCKS.find((b) => b.id === 'M3').setDelta);
check(`total planned sessions = ${TOTAL_PLANNED_SESSIONS}`, TOTAL_PLANNED_SESSIONS === 104);

// ── 2b. Six-rotation blocks from M4 ───────────────────────────────────────
console.log('\nBlock lengths');
const ids = BLOCKS.map((b) => b.id);
const rampOf = (id) => [0, 1, 2, 3, 4, 5].slice(0, byId[id].rotations).map((r) => rotationSpec(byId[id], r * 3));
check('the exam hold after M3 is gone — M4 follows it directly',
  !byId.H1 && ids.indexOf('M4') === ids.indexOf('M3') + 1, ids.join(' '));
check('M1–M3 and M6 run four rotations, 13 sessions',
  ['M1', 'M2', 'M3', 'M6'].every((id) => byId[id].rotations === 4 && byId[id].sessions === 13));
check('M4 and M5 run six rotations, 19 sessions',
  ['M4', 'M5'].every((id) => byId[id].rotations === 6 && byId[id].sessions === 19));
check('every ramp block has a ramp of its own length',
  BLOCKS.filter((b) => b.kind === 'ramp').every((b) => RAMPS[b.rotations]?.rir.length === b.rotations
    && RAMPS[b.rotations].step.length === b.rotations));
check('six rotations: RIR 3 → 2 → 2 → 1 → 1 → 0.5',
  rampOf('M4').map((s) => s.rir).join(',') === '3,2,2,1,1,0.5', rampOf('M4').map((s) => s.rir).join(','));
check('either length, only the last rotation runs below RIR 1',
  ['M3', 'M4'].every((id) => rampOf(id).filter((s) => s.rir < 1).length === 1
    && rampOf(id).at(-1).rir < 1));
check('six rotations add a set at every RIR step: 0 1 1 2 2 3',
  rampOf('M4').map((s) => s.step).join(' ') === '0 1 1 2 2 3', rampOf('M4').map((s) => s.step).join(' '));

// Four-rotation blocks must prescribe exactly what they did before: a set on
// lift 1 from rotation 2, on lift 3 from rotation 3, on lift 4 at the peak.
const oldBonus = (block, r, i) => (r >= 1 && i === 0 ? 1 : 0) + (r >= 2 && i === 2 ? 1 : 0)
  + (block.extraAccessorySet && r >= 3 && i === 3 ? 1 : 0);
check('four-rotation blocks keep their old set ramp',
  ['M1', 'M2', 'M3'].every((id) => [0, 1, 2, 3].every((r) => [0, 1, 2, 3, 4].every((i) =>
    setBonus(byId[id], rotationSpec(byId[id], r * 3), i) === oldBonus(byId[id], r, i)))));
check('M4 is the peak block: lift 4 earns its set in the last rotation only',
  setBonus(byId.M4, rotationSpec(byId.M4, 15), 3) === 1 && setBonus(byId.M4, rotationSpec(byId.M4, 12), 3) === 0);
check('M5 runs standard volume', [0, 3, 6, 9, 12, 15].every((s) => setBonus(byId.M5, rotationSpec(byId.M5, s), 3) === 0));
check('M4 session 19 is the deload, session 18 is not',
  rotationSpec(byId.M4, 18).isDeload && !rotationSpec(byId.M4, 17).isDeload);

const now = at(6 + 13 + 13 + 3);     // the log as of 2 Dec: M0, M1, M2, three of M3
check('today’s position is untouched: M3, session 4, rotation 2',
  now.block.id === 'M3' && now.sessionNumber === 4 && now.spec.label === 'Rotation 2' && now.spec.rir === 2,
  `${now.block.id} s${now.sessionNumber} ${now.spec.label} RIR ${now.spec.rir}`);
check('M3’s deload is followed by M4, session 1',
  at(6 + 13 * 3 - 1).spec.isDeload && at(6 + 13 * 3).block.id === 'M4' && at(6 + 13 * 3).sessionNumber === 1);
check('then M5 after 19 more', at(6 + 13 * 3 + 19).block.id === 'M5');

// The deload stamp is the block's rotation count, so a six-rotation block's
// rotation 5 (stamped 4) stays a working session.
check('a six-rotation deload is stamped 6, a four-rotation one 4',
  rotationSpec(byId.M4, 18).rotation === 6 && rotationSpec(byId.M3, 12).rotation === 4);
check('stamps are read against their own block',
  isDeloadSet({ block: 'M2', rotation: 4 }) && !isDeloadSet({ block: 'M4', rotation: 4 })
    && isDeloadSet({ block: 'M4', rotation: 6 }) && !isDeloadSet({ block: 'M0', rotation: null })
    && !isDeloadSet({ exercise: 'Barbell Back Squat' }));

// ── 3. Rotation order ─────────────────────────────────────────────────────
console.log('\nRotation');
check('A → B → C → A', DAY_ORDER.map(nextDayAfter).join('') === 'BCA');
let letter = 'A';
const seq = [letter];
for (let i = 0; i < 8; i++) seq.push(letter = nextDayAfter(letter));
check('never repeats a letter twice running', !/(.)\1/.test(seq.join('')), seq.join(''));

// ── 4. Prescriptions are loadable ─────────────────────────────────────────
console.log('\nPrescriptions');
const problems = [];
for (const [id, block] of BLOCKS.map((b, i) => [b.id, b])) {
  for (let s = 0; s < block.sessions; s++) {
    const spec = rotationSpec(block, s);
    for (const day of DAY_ORDER) {
      PROGRAM[day].exercises.forEach((exercise, i) => {
        const p = prescribe({ exercise, exerciseIndex: i, history, block, spec });
        if (p.untracked || p.weight == null) return;
        const inc = metaFor(exercise.name).increment;
        const steps = p.weight / inc;
        if (Math.abs(steps - Math.round(steps)) > 1e-9) {
          problems.push(`${id}/s${s + 1} ${exercise.name}: ${p.weight}kg not a multiple of ${inc}`);
        }
        if (p.sets < 1) problems.push(`${id}/s${s + 1} ${exercise.name}: ${p.sets} sets`);
        if (p.lo < 1 || p.hi < p.lo) problems.push(`${id}/s${s + 1} ${exercise.name}: reps ${p.lo}-${p.hi}`);
      });
    }
  }
}
check(`every prescribed load lands on a real increment across all ${TOTAL_PLANNED_SESSIONS} sessions`,
  problems.length === 0, problems.slice(0, 4).join(' | '));

// The specific bug: averaging 57.5/57.5/55 used to propose 56.7 kg.
const benchHistory = { 'Barbell Flat Bench Press': [
  { date: '2026-05-25', exercise: 'Barbell Flat Bench Press', set: 1, reps: 6, weight: 57.5 },
  { date: '2026-05-25', exercise: 'Barbell Flat Bench Press', set: 2, reps: 6, weight: 57.5 },
  { date: '2026-05-25', exercise: 'Barbell Flat Bench Press', set: 3, reps: 5, weight: 55 },
] };
const benchEx = PROGRAM.A.exercises[1];
const midBlock = rotationSpec(byId.M2, 4);   // rotation 2 — past the block restart
const held = prescribe({ exercise: benchEx, exerciseIndex: 1, history: benchHistory,
  block: byId.M2, spec: midBlock });
check('top set beats the average (57.5, not 56.7)', held.weight === 57.5, `${held.weight}`);
check('a short set blocks the increase', held.status === 'hold', held.status);

const allCleared = { 'Barbell Flat Bench Press': [
  { date: '2026-05-25', exercise: 'Barbell Flat Bench Press', set: 1, reps: 8, weight: 55 },
  { date: '2026-05-25', exercise: 'Barbell Flat Bench Press', set: 2, reps: 8, weight: 55 },
  { date: '2026-05-25', exercise: 'Barbell Flat Bench Press', set: 3, reps: 8, weight: 55 },
] };
const up = prescribe({ exercise: benchEx, exerciseIndex: 1, history: allCleared,
  block: byId.M2, spec: midBlock });
check('all sets at the top of the range adds one increment', up.status === 'increase' && up.weight === 57.5, `${up.status} ${up.weight}`);

const restart = prescribe({ exercise: benchEx, exerciseIndex: 1, history: allCleared,
  block: byId.M1, spec: rotationSpec(byId.M1, 0) });
check('M1 opens the bench at its restart load of 45 kg', restart.weight === 45, `${restart.weight}`);

const deload = prescribe({ exercise: benchEx, exerciseIndex: 1, history: allCleared,
  block: byId.M1, spec: rotationSpec(byId.M1, 12) });
check('deload drops to 60% and halves the sets', deload.weight === 32.5 && deload.sets <= 2, `${deload.weight}kg × ${deload.sets}`);

// ── 4b. Extra sets are bonus volume, never a penalty ──────────────────────
console.log('\nExtra sets');
const squatEx = PROGRAM.A.exercises[0];
const squatHist = (reps) => ({ 'Barbell Back Squat': reps.map((r, i) => ({
  date: '2026-09-04', exercise: 'Barbell Back Squat', set: i + 1, reps: r, weight: 55 })) });
const judge = (reps) => prescribe({ exercise: squatEx, exerciseIndex: 0,
  history: squatHist(reps), block: byId.M2, spec: rotationSpec(byId.M2, 4) });

const clean = judge([8, 8, 8]);
const withExtra = judge([8, 8, 8, 5]);
const withTwoExtras = judge([8, 8, 8, 6, 5]);
const shortPrescribed = judge([8, 6, 8]);

check('three prescribed sets at the top earn the increase', clean.status === 'increase');
check('a hard fourth set does not cancel it',
  withExtra.status === 'increase' && withExtra.weight === clean.weight,
  `${withExtra.status} ${withExtra.weight}`);
check('nor do two extras', withTwoExtras.status === 'increase');
check('extras are counted and reported', withTwoExtras.lastSummary.extras === 2, `${withTwoExtras.lastSummary.extras}`);
check('a short PRESCRIBED set still blocks it', shortPrescribed.status === 'hold', shortPrescribed.status);
check('extras still count as logged volume', withTwoExtras.lastSummary.sets === 5, `${withTwoExtras.lastSummary.sets}`);

// ── 4c. The rep ladder ────────────────────────────────────────────────────
console.log('\nRep ladder');
const ladderSpec = rotationSpec(byId.M2, 4);
const sq = PROGRAM.A.exercises[0];                 // 3 × 6-8, 2.5 kg steps
const ladderHist = (sessions) => ({ 'Barbell Back Squat': sessions.flatMap(([date, sets]) =>
  sets.map(([w, r], i) => ({ date, exercise: 'Barbell Back Squat', set: i + 1, reps: r, weight: w }))) });
const ladder = (sessions) => prescribe({ exercise: sq, exerciseIndex: 0,
  history: ladderHist(sessions), block: byId.M2, spec: ladderSpec });

const floor6 = ladder([['2026-10-02', [[50, 6], [50, 6], [50, 6]]]]);
check('a full session at the floor asks for floor + 1', floor6.targetReps === 7 && floor6.status === 'hold',
  `${floor6.status} × ${floor6.targetReps}`);

const floor7 = ladder([['2026-10-02', [[50, 6], [50, 6], [50, 6]]], ['2026-10-05', [[50, 7], [50, 7], [50, 7]]]]);
check('and climbs again the next session', floor7.targetReps === 8, `${floor7.targetReps}`);

const topped = ladder([['2026-10-05', [[50, 8], [50, 8], [50, 8]]]]);
check('clearing the top adds load and restarts at the bottom',
  topped.status === 'increase' && topped.weight === 52.5 && topped.targetReps === 6,
  `${topped.status} ${topped.weight} × ${topped.targetReps}`);

check('the ladder never exceeds the rep range', ladder([['2026-10-05', [[50, 7], [50, 7], [50, 7]]]]).targetReps === 8);

// The caveat: a load increase must not inherit a target nobody earned.
const cutShort = ladder([['2026-10-02', [[50, 8], [50, 8], [50, 8]]], ['2026-10-05', [[52.5, 6], [52.5, 6]]]]);
check('a session cut short does NOT advance the target',
  cutShort.status === 'hold' && cutShort.weight === 52.5 && cutShort.targetReps === 6,
  `${cutShort.status} ${cutShort.weight} × ${cutShort.targetReps}`);
check('and says what is needed to move it', /full sets at this load/.test(cutShort.message), cutShort.message);

const thenFull = ladder([['2026-10-02', [[50, 8], [50, 8], [50, 8]]],
  ['2026-10-05', [[52.5, 6], [52.5, 6]]], ['2026-10-08', [[52.5, 6], [52.5, 6], [52.5, 6]]]]);
check('a full session at the new load then starts the ladder', thenFull.targetReps === 7, `${thenFull.targetReps}`);

// The other caveat: a heavier bonus set must not become the working load.
const bonusHeavier = ladder([['2026-10-05', [[50, 8], [50, 8], [50, 8], [52.5, 5]]]]);
check('a heavier extra set does not become the working load',
  bonusHeavier.status === 'increase' && bonusHeavier.weight === 52.5 && bonusHeavier.lastSummary.weight === 50,
  `judged ${bonusHeavier.lastSummary.weight} kg → ${bonusHeavier.weight} kg`);

const dropped = ladder([['2026-10-02', [[50, 7], [50, 7], [50, 7]]], ['2026-10-05', [[50, 8], [50, 8], [45, 8]]]]);
check('dropping the weight mid-session does not count as completing it',
  dropped.targetReps === 8 && dropped.weight === 50, `${dropped.weight} × ${dropped.targetReps}`);

check('the floor trajectory is reported', floor7.lastSummary.floors.join('→') === '6→7', floor7.lastSummary.floors.join('→'));
check('every branch carries a rep target', [floor6, topped, cutShort, dropped,
  prescribe({ exercise: sq, exerciseIndex: 0, history: {}, block: byId.M1, spec: rotationSpec(byId.M1, 0) }),
  prescribe({ exercise: sq, exerciseIndex: 0, history: ladderHist([['2026-10-05', [[50, 8], [50, 8], [50, 8]]]]),
    block: byId.M1, spec: rotationSpec(byId.M1, 12) }),
].every((p) => Number.isFinite(p.targetReps)));

// ── 4d. The deload is invisible to progression ──────────────────────────
console.log('\nAfter the deload');
const deloadHist = (rotation) => ({ 'Barbell Back Squat': [
  ...[1, 2, 3].map((set) => ({ date: '2026-10-05', exercise: 'Barbell Back Squat', set, reps: 7, weight: 60, rotation: 3 })),
  ...[1, 2].map((set) => ({ date: '2026-10-08', exercise: 'Barbell Back Squat', set, reps: 6, weight: 35, rotation })),
] });
const m2Open = prescribe({ exercise: sq, exerciseIndex: 0, history: deloadHist(4), block: byId.M2, spec: rotationSpec(byId.M2, 0) });
check('next block reopens at the pre-deload load, not the deload’s',
  m2Open.weight === 60 && m2Open.targetReps === 6 && m2Open.lastSummary.date === '2026-10-05',
  `${m2Open.weight} kg × ${m2Open.targetReps} from ${m2Open.lastSummary.date}`);
const holdOpen = prescribe({ exercise: sq, exerciseIndex: 0, history: deloadHist(4), block: byId.H2, spec: rotationSpec(byId.H2, 0) });
check('a hold block after a deload holds the working load', holdOpen.weight === 60, `${holdOpen.weight} kg`);
const midDeload = prescribe({ exercise: sq, exerciseIndex: 0, history: deloadHist(4), block: byId.M1, spec: rotationSpec(byId.M1, 12) });
check('logging deload sets does not compound the 60%', midDeload.weight === 35, `${midDeload.weight} kg`);
const notDeload = prescribe({ exercise: sq, exerciseIndex: 0, history: deloadHist(0), block: byId.M2, spec: rotationSpec(byId.M2, 4) });
check('an ordinary session is still read as the last one', notDeload.lastSummary.date === '2026-10-08');

const logged = (name, date, sets, extra = {}) => sets.map(([w, r], i) =>
  ({ date, exercise: name, set: i + 1, reps: r, weight: w, ...extra }));
const m4Hist = { 'Barbell Back Squat': [
  ...logged('Barbell Back Squat', '2027-01-25', [[60, 8], [60, 8], [60, 8]], { block: 'M4', rotation: 3 }),
  ...logged('Barbell Back Squat', '2027-01-29', [[62.5, 7], [62.5, 7], [62.5, 7]], { block: 'M4', rotation: 4 }),
  ...logged('Barbell Back Squat', '2027-02-08', [[37.5, 6], [37.5, 6]], { block: 'M4', rotation: 6 }),
] };
const m5Open = prescribe({ exercise: sq, exerciseIndex: 0, history: m4Hist, block: byId.M5, spec: rotationSpec(byId.M5, 0) });
check('rotation 5 of a six-rotation block counts as work; its deload does not',
  m5Open.lastSummary.date === '2027-01-29' && m5Open.weight === 62.5,
  `${m5Open.weight} kg from ${m5Open.lastSummary.date}`);

// ── 4d'. Block restart ────────────────────────────────────────────────────
console.log('\nBlock restart');
const opening = (exercise, index, sets, block = byId.M4) => prescribe({ exercise, exerciseIndex: index,
  history: { [exercise.name]: sets }, block, spec: rotationSpec(block, 0) });

const laterals = PROGRAM.A.exercises[3];                // 3 × 12–18, 2 kg steps
const latOpen = opening(laterals, 3, logged(laterals.name, '2026-12-21', [[8, 15], [8, 15], [8, 15]]));
check('a block reopens at the load it finished on, two reps under the floor',
  latOpen.status === 'restart' && latOpen.weight === 8 && latOpen.targetReps === 13,
  `${latOpen.weight} kg × ${latOpen.targetReps}`);
check('and says the load was completed', /the 8 kg you last completed, 13 reps/.test(latOpen.message), latOpen.message);

const curls = PROGRAM.B.exercises[5];                   // 2 × 10–15
const curlOpen = opening(curls, 5, logged(curls.name, '2026-12-21', [[10, 15], [10, 15]]));
check('curls that finished at 10 kg reopen at 10 kg, not 8',
  curlOpen.weight === 10 && curlOpen.targetReps === 13, `${curlOpen.weight} kg × ${curlOpen.targetReps}`);

const sqOpen = opening(sq, 0, logged(sq.name, '2026-12-21', [[50, 7], [50, 7], [50, 7]]));
check('never below the bottom of the range',
  sqOpen.weight === 50 && sqOpen.targetReps === 6, `${sqOpen.weight} kg × ${sqOpen.targetReps}`);

const cutOpen = opening(sq, 0, [
  ...logged(sq.name, '2026-12-18', [[50, 8], [50, 8], [50, 8]]),
  ...logged(sq.name, '2026-12-21', [[52.5, 6], [52.5, 5]]),
]);
check('a final session cut short at a new load reopens from the last completed one',
  cutOpen.weight === 50 && cutOpen.targetReps === 6, `${cutOpen.weight} kg × ${cutOpen.targetReps}`);

const neverDone = opening(sq, 0, logged(sq.name, '2026-12-21', [[52.5, 6], [52.5, 5]]));
check('with nothing completed, the last load used, at the bottom of the range — and it says “used”',
  neverDone.weight === 52.5 && neverDone.targetReps === 6 && /the 52\.5 kg you last used, 6 reps/.test(neverDone.message),
  `${neverDone.weight} kg × ${neverDone.targetReps}: ${neverDone.message}`);

// Face pulls as logged: a lighter first set means no session ever counted as complete.
const facePulls = PROGRAM.C.exercises[3];               // 3 × 15–20, 2.5 kg steps
const fpOpen = opening(facePulls, 3, logged(facePulls.name, '2026-11-03', [[18, 12], [23, 12], [23, 12]]));
check('face pulls with a lighter first set reopen at 22.5 kg, “last used”, not “completed”',
  fpOpen.weight === 22.5 && fpOpen.targetReps === 15 && /you last used/.test(fpOpen.message),
  `${fpOpen.weight} kg × ${fpOpen.targetReps}: ${fpOpen.message}`);

const ohtEx = PROGRAM.C.exercises[6];                   // 2 kg dumbbell steps
const ohtOpen = opening(ohtEx, 6, logged(ohtEx.name, '2026-12-21', [[15, 12], [15, 12]]));
check('an off-step load rounds down at the restart, never up (15 → 14, not 16)',
  ohtOpen.weight === 14, `${ohtOpen.weight} kg`);

const benchOpen = opening(benchEx, 1, logged(benchEx.name, '2027-03-20', [[50, 8], [50, 8], [50, 8]]), byId.M6);
check('M6 reopens at the same load, inside its heavier rep range',
  benchOpen.weight === 50 && benchOpen.repRange === '4–6' && benchOpen.targetReps === 6 && benchOpen.sets === 2,
  `${benchOpen.weight} kg × ${benchOpen.targetReps} (${benchOpen.repRange}), ${benchOpen.sets} sets`);

// ── 4e. Rest between sets and exercises ───────────────────────────────────
console.log('\nRest');
const dayC = PROGRAM.C.exercises.map((e) => ({ ...e }));
const setAt = (exercise, set, loggedAt) => ({ exercise, set, reps: 10, weight: 10, loggedAt });
const t0 = '2026-12-02T08:00:00.000Z';
check('compounds rest 2:30, isolation 1:30, accessories 1:00',
  [restFor({ type: 'Compound' }), restFor({ type: 'Isolation' }), restFor({ type: 'Accessory' })].map(clock).join(' ') === '2:30 1:30 1:00');
const midPress = nextUp(dayC, [setAt('Leg Press', 1, '2026-12-02T07:50:00.000Z'), setAt('Dumbbell Shoulder Press', 1, t0)]);
check('mid-exercise, the next set of the same lift waits a full rest',
  midPress.exercise.name === 'Dumbbell Shoulder Press' && midPress.set === 2 && midPress.seconds === 150 && midPress.since === t0,
  JSON.stringify(midPress));
const pressDone = [1, 2, 3].map((n) => setAt('Dumbbell Shoulder Press', n, `2026-12-02T08:0${n}:00.000Z`));
const legsThenPress = nextUp(dayC, [setAt('Leg Press', 1, '2026-12-02T07:50:00.000Z'), setAt('Leg Press', 2, '2026-12-02T07:52:00.000Z'),
  setAt('Leg Press', 3, '2026-12-02T07:54:00.000Z')]);
check('leg press to shoulder press shares nothing — change over, no countdown',
  legsThenPress.exercise.name === 'Dumbbell Shoulder Press' && legsThenPress.between && legsThenPress.seconds === 0,
  JSON.stringify(legsThenPress));
check('shoulder press and overhead extension share triceps',
  sharedMuscles('Dumbbell Shoulder Press', 'Overhead Tricep Extension').join() === 'Triceps');
check('cable row and face pulls share rear delts', sharedMuscles('Cable Row', 'Face Pulls').join() === 'Rear delts');
check('incidental credit is not sharing — squat does not delay a leg curl', sharedMuscles('Barbell Back Squat', 'Leg Curl').length === 0);
const throughRow = ['Leg Press', 'Dumbbell Shoulder Press', 'Cable Row'].flatMap((name, k) =>
  [1, 2, 3].map((n) => setAt(name, n, `2026-12-02T08:${k}${n}:00.000Z`)));
const toFacePulls = nextUp(dayC, throughRow);
check('after the last row set, face pulls wait the longer of the two rests',
  toFacePulls.exercise.name === 'Face Pulls' && toFacePulls.shared.join() === 'Rear delts' && toFacePulls.seconds === 150,
  JSON.stringify(toFacePulls));
check('a skipped exercise is offered before the optional ones',
  nextUp(dayC, pressDone).exercise.name === 'Leg Press');
check('nothing to time before the first app-logged set', nextUp(dayC, [{ exercise: 'Leg Press', set: 1 }]) === null);
const allDone = dayC.flatMap((e) => Array.from({ length: e.sets }, (_, i) => setAt(e.name, i + 1, `2026-12-02T09:${String(i).padStart(2, '0')}:00.000Z`)));
check('nothing to time once every exercise is done', nextUp(dayC, allDone) === null);

// ── 5. Volume attribution ─────────────────────────────────────────────────
console.log('\nVolume');
const spring = sessions.filter((s) => s.date >= '2026-04-20');
const vol = volumePerRotation(spring.flatMap((s) => s.sets), spring.length);
// The finding was zero DIRECT hamstring work. Squats still credit 0.25 each,
// so the attributed total is small but non-zero — which is the honest picture.
const directHams = spring.flatMap((s) => s.sets)
  .filter((r) => (metaFor(r.exercise).muscles.hams || 0) >= 1).length;
check('no direct hamstring work at all in Apr–Jun', directHams === 0, `${directHams} sets`);
check('attributed hamstring volume stays negligible', vol.hams < 2, `${vol.hams}`);
check('triceps out-earned back in the old rotation', vol.triceps > vol.back, `${vol.triceps.toFixed(1)} vs ${vol.back.toFixed(1)}`);
console.log('    ' + Object.entries(vol).filter(([, v]) => v > 0)
  .map(([m, v]) => `${m} ${v.toFixed(1)}`).join(' · '));

// New rotation, projected at peak (rotation 4 of an accumulation block).
const projected = {};
for (const day of DAY_ORDER) {
  const spec = rotationSpec(BLOCKS[2], 9);
  PROGRAM[day].exercises.forEach((exercise, i) => {
    if (exercise.optional) return;
    const p = prescribe({ exercise, exerciseIndex: i, history, block: BLOCKS[2], spec });
    for (const [m, w] of Object.entries(metaFor(exercise.name).muscles)) {
      projected[m] = (projected[m] || 0) + p.sets * w;
    }
  });
}
console.log('    projected: ' + Object.entries(projected).sort((a, b) => b[1] - a[1])
  .map(([m, v]) => `${m} ${v.toFixed(1)}`).join(' · '));
check('new rotation gives hamstrings real volume', projected.hams >= 5, `${projected.hams}`);
check('new rotation puts back ahead of triceps', projected.back > projected.triceps,
  `${projected.back.toFixed(1)} vs ${projected.triceps.toFixed(1)}`);
check('neck is now trained', (projected.neck || 0) > 0);

// ── 6. Sync queue ─────────────────────────────────────────────────────────
console.log('\nSync queue');
clearAll();
addSets([
  { date: '2026-09-07', day: 'A', exercise: 'Barbell Back Squat', set: 1, reps: 8, weight: 50 },
  { date: '2026-09-07', day: 'A', exercise: 'Barbell Back Squat', set: 2, reps: 8, weight: 50 },
]);
let queued = pendingRecords('sets');
check('newly logged sets queue for the Sheet', queued.length === 2, `${queued.length}`);
check('each carries a unique id', new Set(queued.map((r) => r.id)).size === 2);
check('each carries a loggedAt timestamp', queued.every((r) => r.loggedAt));

markSynced('sets', [queued[0].id]);
queued = pendingRecords('sets');
check('confirmed ids leave the queue', queued.length === 1, `${queued.length}`);
check('the unconfirmed one stays', queued[0].reps === 8 && queued[0].set === 2);

markSynced('sets', [queued[0].id]);
check('queue empties once all are confirmed', pendingRecords('sets').length === 0);

addSet({ date: '2026-09-07', day: 'A', exercise: 'Lateral Raises', set: 1, reps: 12, weight: 10 });
const undoTarget = pendingRecords('sets')[0];
removeSet(undoTarget.id);
check('an undone set never reaches the Sheet', pendingRecords('sets').length === 0);
clearAll();

// ── 7. Session notes ──────────────────────────────────────────────────────
console.log('\nSession notes');
clearAll();
saveNote({ date: '2026-08-17', day: 'A', block: 'M0', note: '  left shoulder tweaky  ' });
check('a note is stored trimmed', noteFor('2026-08-17') === 'left shoulder tweaky');
check('and queues for the Sheet', pendingRecords('notes').length === 1);
saveNote({ date: '2026-08-17', day: 'A', block: 'M0', note: 'revised' });
check('re-saving replaces the unsynced draft', pendingRecords('notes').length === 1 && noteFor('2026-08-17') === 'revised');
saveNote({ date: '2026-08-17', day: 'A', block: 'M0', note: '' });
check('clearing removes it', noteFor('2026-08-17') === '' && pendingRecords('notes').length === 0);
check('notes are a synced record type', SYNC_TYPES.includes('notes'));
clearAll();

// ── 7a. Undoing a set that already reached the Sheet ──────────────────────
console.log('\nUndo');
clearAll();
addSet({ date: '2026-08-19', day: 'C', exercise: 'Leg Press', set: 1, reps: 12, weight: 60 });
let pendingSet = pendingRecords('sets')[0];
removeSet(pendingSet.id);
check('an unsynced set just disappears', pendingRecords('sets').length === 0);
check('with nothing queued for the Sheet', pendingRecords('deletions').length === 0);

addSet({ date: '2026-08-19', day: 'C', exercise: 'Leg Press', set: 1, reps: 12, weight: 60 });
pendingSet = pendingRecords('sets')[0];
markSynced('sets', [pendingSet.id]);          // the Sheet has it now
removeSet(pendingSet.id);
const queuedDeletions = pendingRecords('deletions');
check('undoing a synced set queues a deletion', queuedDeletions.length === 1, `${queuedDeletions.length}`);
check('the deletion names the tab and the row',
  queuedDeletions[0].recordType === 'sets' && queuedDeletions[0].targetId === pendingSet.id);
check('and the id is hidden from the merge', deletedIds().has(pendingSet.id));
check('deletions are a synced record type', SYNC_TYPES.includes('deletions'));
clearAll();

// ── 7b. Weight and waist share a record ───────────────────────────────────
console.log('\nBody measurements');
clearAll();
addBodyweight({ date: '2026-08-17', value: 65.2 });
addBodyweight({ date: '2026-08-17', waist: 80.5 });
const bw = pendingRecords('bodyweight');
check('one row per date, not two', bw.length === 1, `${bw.length}`);
check('adding waist keeps the weight', bw[0].value === 65.2 && bw[0].waist === 80.5,
  `${bw[0].value} / ${bw[0].waist}`);
const wSeries = smoothSeries([{ date: '2026-08-17', value: 65.2, waist: 80.5 }, { date: '2026-08-24', value: 65.4 }], 7, 'waist');
check('the waist series skips entries without one', wSeries.length === 1, `${wSeries.length}`);
check('the gain target is a corridor, not a line',
  Array.isArray(BODY_PARAMS.weeklyGainBand) && BODY_PARAMS.weeklyGainBand.length === 2);
check('calories are maintenance-to-small-surplus', BODY_PARAMS.calorieTarget === 2450, `${BODY_PARAMS.calorieTarget}`);
clearAll();

// ── 8. Re-entry discount only after real time off ─────────────────────────
console.log('\nRe-entry discount');
const m0 = BLOCKS[0];
const entrySpec = rotationSpec(m0, 0);
const squat = PROGRAM.A.exercises[0];
const iso = (n) => daysAgo(n);

const stale = { 'Barbell Back Squat': [1, 2, 3].map((n) => ({ date: iso(80), exercise: 'Barbell Back Squat', set: n, reps: 8, weight: 50 })) };
const fresh = { 'Barbell Back Squat': [1, 2, 3].map((n) => ({ date: iso(4), exercise: 'Barbell Back Squat', set: n, reps: 8, weight: 50 })) };

const afterLayoff = prescribe({ exercise: squat, exerciseIndex: 0, history: stale, block: m0, spec: entrySpec });
const afterTraining = prescribe({ exercise: squat, exerciseIndex: 0, history: fresh, block: m0, spec: entrySpec });

check('80 days off → discounted to ~65%', afterLayoff.status === 'reentry' && afterLayoff.weight === 32.5, `${afterLayoff.weight} kg`);
check('4 days off → no discount, normal progression instead',
  afterTraining.status !== 'reentry' && afterTraining.weight >= 50,
  `${afterTraining.status} ${afterTraining.weight} kg`);
check('either way the load is loadable', [afterLayoff, afterTraining].every((p) => (p.weight * 10) % 25 === 0));

// ── 9. Start date ─────────────────────────────────────────────────────────
console.log('\nCalendar');
check('program starts Monday 17 August 2026', PROGRAM_START === '2026-08-17');
check('17 Aug 2026 is a Monday', new Date(`${PROGRAM_START}T00:00:00`).getDay() === 1);
check('blocks total 104 sessions', TOTAL_PLANNED_SESSIONS === 104, `${TOTAL_PLANNED_SESSIONS}`);
check('August sessions do not consume the block', mesocycleState(['2026-08-10']).totalDone === 0);
check('sessions from the 17th do', mesocycleState(['2026-08-17', '2026-08-19']).totalDone === 2);

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
