// ─── MESOCYCLES ──────────────────────────────────────────────────────────────
//
// A block is a run of A–B–C rotations plus one deload session, not a number of
// weeks: four rotations (13 sessions) or six (19). Every week-based block
// written for this log died the first time life took a fortnight: a lost
// fortnight in February, a lost month in April, two months lost to summer. A
// session-counted block cannot be missed, only delayed.
//
// Blocks therefore advance on logged sessions. The dates below are indicative
// only; the strip slides right whenever a week goes missing.
//
// Six rotations from M4 on. Through M1 and M2 the last working rotation was the
// best of the block on nearly every lift, so the deload was arriving before any
// fatigue did, and four rotations were too few to climb back past a restart.
// The exam hold that used to follow M3 is gone: there are no classes from
// 16 Dec to 1 Feb, so M4 runs straight through the break instead.
//

export const PROGRAM_START = '2026-08-17';

/** A ramp block of `rotations` A–B–C rotations, plus its deload session. */
const ramp = (rotations) => ({ kind: 'ramp', rotations, sessions: rotations * 3 + 1 });

export const BLOCKS = [
  {
    id: 'M0', name: 'Re-entry', kind: 'entry', sessions: 6,
    window: '17 Aug – 6 Sep',
    note: 'Two sets per exercise, RIR 4, about 65% of your last working loads. You have not lifted since 1 June — this block exists to make M1 possible, not to build anything.',
    setCap: 2, rir: 4, loadPct: 0.65,
  },
  {
    id: 'M1', name: 'Accumulation I', ...ramp(4),
    window: '7 Sep – 11 Oct',
    note: 'Full ramp, and the block that breaks the plateaus: compounds open at their restart loads and climb one increment per rotation. The term is fresh — this is the easiest block of the year to actually run.',
    useRestart: true,
  },
  {
    id: 'M2', name: 'Accumulation II', ...ramp(4),
    window: '12 Oct – 15 Nov',
    note: 'The first peak-volume block — the last rotation carries an extra accessory set. Compounds restart one increment below M1’s finish.',
    extraAccessorySet: true,
  },
  {
    id: 'M3', name: 'Accumulation III', ...ramp(4),
    window: '27 Nov – 27 Dec',
    note: 'Standard volume rather than M2’s peak, over the usual four rotations. This slot was an intensification block only to fit the busiest weeks of term, and this term is light. Its deload falls around Christmas, when the calendar would interrupt anyway; the heavy work waits for M6, where it feeds the test.',
  },
  {
    id: 'M4', name: 'Accumulation IV', ...ramp(6),
    window: '28 Dec – 7 Feb',
    note: 'The break block: no classes from 16 Dec to 1 Feb, so peak volume over six rotations. The two extra rotations sit in the middle, at RIR 2 and 1, never at the end. Do the “if time” finishers every session. Two weeks in, if sleep is good, nothing aches and you keep hitting the rep targets, add a fourth session a week — the block then ends sooner on the calendar, after the same amount of work.',
    extraAccessorySet: true,
  },
  {
    id: 'M5', name: 'Accumulation V', ...ramp(6),
    window: '8 Feb – 28 Mar',
    note: 'Six rotations at standard volume with classes back: M4’s ramp without the extra accessory set. The last volume block before the year’s heaviest work.',
  },
  {
    id: 'M6', name: 'Intensification + test', ...ramp(4),
    window: '29 Mar – 9 May',
    note: 'Accumulate, then intensify, then test — the order that makes a test mean something. Four rotations, not six: heavy work tires you faster. Ends with a genuine top set on bench, squat and row against a year of data. Any slack before May is for Easter and illness.',
    repShift: -2, setDelta: -1, test: true,
  },
  {
    id: 'H2', name: 'Hold — exams', kind: 'hold', sessions: 8,
    window: '10 May – 30 Jun',
    note: 'Two sessions a week, two sets each, RIR 3, load held — about a third of normal volume retains essentially all of your strength. Then re-plan in July from a year of clean data rather than five months of Day A.',
    setCap: 2, rir: 3, loadPct: 1,
  },
];

export const TOTAL_PLANNED_SESSIONS = BLOCKS.reduce((s, b) => s + b.sessions, 0);

// The ramp across a block, one entry per rotation. RIR tightens as the block
// goes on, and `step` counts the extra sets added so far (see setBonus): each
// step down in RIR brings one more set. Six rotations stretch the middle, not
// the end — the two extra rotations repeat RIR 2 and RIR 1, and only the last
// runs at 0.5, because weeks near failure buy fatigue rather than growth.
// Nothing in the old log ever prescribed an easy week — 95 of 268 sets were
// logged at RIR 0.
export const RAMPS = {
  4: { rir: [3, 2, 1.5, 0.5], step: [0, 1, 2, 3] },
  6: { rir: [3, 2, 2, 1, 1, 0.5], step: [0, 1, 1, 2, 2, 3] },
};
const DELOAD_RIR = 5;

// Deload sets are stamped with their block's rotation count, one past its last
// working rotation: 4 in a four-rotation block, 6 in a six. A fixed stamp of 4
// would mark rotation 5 of a six-rotation block as a deload and drop it from
// progression. The stamp is read back against the block's definition, so never
// change the rotation count of a block that already has sets logged in it.
const BLOCK_BY_ID = Object.fromEntries(BLOCKS.map((b) => [b.id, b]));
const LEGACY_ROTATIONS = 4;   // every block before M4, and any set without a block

/** True for a set logged in a deload session, which progression must skip. */
export function isDeloadSet(set) {
  if (set.rotation == null) return false;
  return set.rotation === (BLOCK_BY_ID[set.block]?.rotations ?? LEGACY_ROTATIONS);
}

/**
 * Where a session sits inside its block.
 * Rotation r covers sessions 3r + 1 to 3r + 3; the block's last session is the deload.
 */
export function rotationSpec(block, sessionInBlock) {
  if (block.kind !== 'ramp') {
    return {
      rotation: null,
      step: null,
      label: block.kind === 'entry' ? 'Re-entry' : 'Maintenance',
      rir: block.rir,
      loadPct: block.loadPct ?? 1,
      isDeload: false,
      setCap: block.setCap,
    };
  }
  const n = block.rotations;
  if (sessionInBlock >= block.sessions - 1) {
    return { rotation: n, step: null, label: 'Deload', rir: DELOAD_RIR, loadPct: 0.6, isDeload: true, halveSets: true };
  }
  const rotation = Math.min(Math.floor(sessionInBlock / 3), n - 1);
  return {
    rotation,
    step: RAMPS[n].step[rotation],
    label: `Rotation ${rotation + 1}`,
    rir: RAMPS[n].rir[rotation],
    loadPct: 1,
    isDeload: false,
  };
}

/**
 * Extra sets earned by position in the block, one per step of the ramp:
 * step 1 adds a set to the first lift, step 2 one to the third, and in a
 * peak-volume block step 3 adds one to the fourth.
 */
export function setBonus(block, spec, exerciseIndex) {
  if (block.kind !== 'ramp' || spec.isDeload || spec.step == null) return 0;
  let bonus = 0;
  if (spec.step >= 1 && exerciseIndex === 0) bonus += 1;
  if (spec.step >= 2 && exerciseIndex === 2) bonus += 1;
  if (block.extraAccessorySet && spec.step >= 3 && exerciseIndex === 3) bonus += 1;
  return bonus;
}

/**
 * Current position in the plan, derived purely from logged sessions on or
 * after PROGRAM_START. No manual state to keep in sync, and a missed week
 * delays the block rather than invalidating it.
 */
export function mesocycleState(sessionDates) {
  const done = sessionDates.filter((d) => d >= PROGRAM_START).length;

  let remaining = done;
  for (let i = 0; i < BLOCKS.length; i++) {
    const block = BLOCKS[i];
    if (remaining < block.sessions) {
      const spec = rotationSpec(block, remaining);
      return {
        block,
        blockIndex: i,
        sessionInBlock: remaining,
        sessionNumber: remaining + 1,
        sessionsLeftInBlock: block.sessions - remaining,
        spec,
        totalDone: done,
        nextBlock: BLOCKS[i + 1] || null,
        finished: false,
      };
    }
    remaining -= block.sessions;
  }

  const last = BLOCKS[BLOCKS.length - 1];
  return {
    block: last,
    blockIndex: BLOCKS.length - 1,
    sessionInBlock: last.sessions,
    sessionNumber: last.sessions,
    sessionsLeftInBlock: 0,
    spec: rotationSpec(last, last.sessions - 1),
    totalDone: done,
    nextBlock: null,
    finished: true,
  };
}

/** Cumulative session index at which each block starts — for the year strip. */
export function blockOffsets() {
  let acc = 0;
  return BLOCKS.map((b) => {
    const start = acc;
    acc += b.sessions;
    return { id: b.id, start, end: acc };
  });
}
