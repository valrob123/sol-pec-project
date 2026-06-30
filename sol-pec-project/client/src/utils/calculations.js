/**
 * PEC 2017-compliant Schedule of Loads calculation engine.
 *
 * Methodology follows standard Philippine SOL estimating practice (aligned
 * with PEC 2017 Rule 4.30 motor-circuit provisions, modeled on PEC 2017 430.62/
 * 430.24 motor feeder/branch-circuit sizing):
 *
 *  - Each load is classified by Pole (1P/2P/3P) and, for non-3P loads, by
 *    Phase Leg (A/B/C) so the panel can be balanced manually like a real
 *    panel schedule, not auto-distributed.
 *  - Motor loads use tabulated Full-Load Amps (FLA) by horsepower per PEC
 *    2017 / PEC 2017 Table 430.248 (single-phase) and 430.250 (three-phase),
 *    rather than computing current from nameplate VA.
 *  - Branch overcurrent protection: 125% of full-load current for general
 *    loads, 250% of FLA for motor loads (PEC 2017 Rule 4.30.040 / NEC
 *    430.52), rounded up to the next standard breaker size.
 *  - Wire, equipment-grounding conductor, and conduit sizes are looked up
 *    directly from the resulting Ampere Trip (AT) rating — the same way a
 *    real panel schedule is built — rather than re-deriving from raw current.
 *  - Main feeder/CB sizing follows the "largest motor" provision: the
 *    largest motor's branch current is counted at 125% (feeder) / 250% (CB)
 *    while every other load is counted at its normal demand current, per
 *    PEC 2017 Rule 4.30 (analogous to PEC 2017 430.24/430.62).
 *  - For three-phase panels, single-phase loads tapped from the panel are
 *    assigned to specific legs (A/B/C) for load-balancing review, while
 *    three-phase (3P) loads contribute to a separate three-phase current
 *    bucket. The main feeder/CB combines the worst-loaded single-phase leg
 *    with the three-phase motor demand, per the same largest-motor logic.
 */

// ---------------------------------------------------------------------------
// Load type / demand factor classification
// ---------------------------------------------------------------------------

export const LOAD_TYPES = [
  { value: "lighting", label: "Lighting (General)", continuous: true },
  { value: "receptacle", label: "Receptacle (General Use)", continuous: false },
  { value: "appliance", label: "Appliance (Fixed/Fastened-in-Place)", continuous: false },
  { value: "aircon", label: "Aircon / Ventilation", continuous: false },
  { value: "motor", label: "Motor / Pump Load", continuous: false },
  { value: "fire_pump", label: "Fire Pump", continuous: true, usesLockedRotor: true },
  { value: "jockey_pump", label: "Jockey Pump (Pressure Maintenance)", continuous: true },
  { value: "equipment", label: "Equipment / Electronics", continuous: false },
  { value: "hvac", label: "HVAC / Continuous Equipment", continuous: true },
  { value: "continuous", label: "Other Continuous Load", continuous: true },
  { value: "noncontinuous", label: "Other Non-Continuous Load", continuous: false }
];

// ---------------------------------------------------------------------------
// Motor Full-Load Amps tables, by horsepower (PEC 2017 / PEC 2017 Table
// 430.248 for single-phase, 430.250 for three-phase, 230V base).
// ---------------------------------------------------------------------------

export const HP_OPTIONS = [
  0.5, 0.75, 1, 1.5, 2, 3, 5, 7.5, 10, 15, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150, 200, 250, 300,
  350, 400, 450, 500
];

// PEC 2017 Tables 430.248 (1-phase) and 430.250 (3-phase) below are tabulated at
// this reference voltage. Actual FLA at any other operating voltage is
// scaled by (REFERENCE / actual) — see computeLoadDemand.
export const MOTOR_FLA_REFERENCE_VOLTAGE = 230;

export const MOTOR_FLA_1P = {
  0.5: 4.9,
  0.75: 6.9,
  1: 8.0,
  1.5: 10.0,
  2: 12.0,
  3: 17.0,
  5: 28.0,
  7.5: 40.0,
  10: 50.0
};

// PEC 2017 Table 430.250 — Full-Load Current, Three-Phase AC Induction
// Motors (Squirrel Cage and Wound Rotor), in Amperes, by horsepower and
// actual operating voltage. Transcribed directly from the published table
// — using the exact value for the actual system voltage is more accurate
// than scaling a single 230V reference value, since real motor
// efficiency/power-factor varies slightly across voltage classes.
export const MOTOR_FLA_3P_TABLE = {
  0.5: { 115: 4.4, 200: 2.5, 208: 2.4, 230: 2.2, 400: 1.3, 460: 1.1, 575: 0.9 },
  0.75: { 115: 6.4, 200: 3.7, 208: 3.5, 230: 3.2, 400: 1.8, 460: 1.6, 575: 1.3 },
  1: { 115: 8.4, 200: 4.8, 208: 4.6, 230: 4.2, 400: 2.3, 460: 2.1, 575: 1.7 },
  1.5: { 115: 12.0, 200: 6.9, 208: 6.6, 230: 6.0, 400: 3.3, 460: 3.0, 575: 2.4 },
  2: { 115: 13.6, 200: 7.8, 208: 7.5, 230: 6.8, 400: 4.3, 460: 3.4, 575: 2.7 },
  3: { 115: 19.2, 200: 11.0, 208: 10.6, 230: 9.6, 400: 6.1, 460: 4.8, 575: 3.9 },
  5: { 115: 30.4, 200: 17.5, 208: 16.7, 230: 15.2, 400: 9.7, 460: 7.6, 575: 6.1 },
  7.5: { 115: 44.0, 200: 25.3, 208: 24.2, 230: 22, 400: 14, 460: 11, 575: 9 },
  10: { 115: 56.0, 200: 32.2, 208: 30.8, 230: 28, 400: 18, 460: 14, 575: 11 },
  15: { 115: 84.0, 200: 48.3, 208: 46.2, 230: 42, 400: 27, 460: 21, 575: 17 },
  20: { 115: 108.0, 200: 62.1, 208: 59.4, 230: 54, 400: 34, 460: 27, 575: 21 },
  25: { 200: 78.2, 208: 74.8, 230: 68, 400: 44, 460: 34, 575: 27 },
  30: { 200: 92, 208: 88, 230: 80, 400: 51, 460: 40, 575: 32 },
  40: { 200: 120, 208: 114, 230: 104, 400: 66, 460: 52, 575: 41 },
  50: { 200: 150, 208: 143, 230: 130, 400: 83, 460: 65, 575: 52 },
  60: { 200: 177, 208: 169, 230: 154, 400: 103, 460: 77, 575: 62 },
  75: { 200: 221, 208: 211, 230: 192, 400: 128, 460: 96, 575: 77 },
  100: { 200: 285, 208: 273, 230: 248, 400: 165, 460: 124, 575: 99 },
  125: { 200: 359, 208: 343, 230: 312, 400: 208, 460: 156, 575: 125 },
  150: { 200: 414, 208: 396, 230: 360, 400: 240, 460: 180, 575: 144 },
  200: { 200: 552, 208: 528, 230: 480, 400: 320, 460: 240, 575: 192 },
  250: { 230: 604, 400: 403, 460: 302, 575: 242 },
  300: { 230: 722, 400: 482, 460: 361, 575: 289 },
  350: { 230: 828, 400: 560, 460: 414, 575: 336 },
  400: { 230: 954, 400: 636, 460: 477, 575: 382 },
  450: { 230: 1030, 460: 515, 575: 412 },
  500: { 230: 1180, 400: 786, 460: 590, 575: 472 }
};

const MOTOR_FLA_3P_TABLE_VOLTAGES = [115, 200, 208, 230, 400, 460, 575];

/**
 * Returns the exact PEC 2017 Table 430.250 full-load current for a
 * 3-phase motor, matching the actual operating voltage to its proper
 * table column (480V systems use the standard 460V motor-rated column,
 * matching real-world practice — motors are nameplate-rated 460V to run
 * correctly on a nominal 480V system). Falls back to scaling the nearest
 * available column if the exact HP/voltage combination isn't tabulated.
 */
export function getMotorFLA3P(hp, voltage) {
  const row = MOTOR_FLA_3P_TABLE[hp];
  if (!row) return 0;

  // 480V (and anything close to it) maps to the standard 460V motor column.
  const lookupVoltage = voltage >= 465 ? 460 : voltage;
  if (row[lookupVoltage] !== undefined) return row[lookupVoltage];

  // No exact column for this voltage — scale from the closest available
  // column rather than guessing.
  const available = MOTOR_FLA_3P_TABLE_VOLTAGES.filter((v) => row[v] !== undefined);
  if (available.length === 0) return 0;
  const nearest = available.reduce((a, b) =>
    Math.abs(b - lookupVoltage) < Math.abs(a - lookupVoltage) ? b : a
  );
  return row[nearest] * (nearest / lookupVoltage);
}

// ---------------------------------------------------------------------------
// Locked-Rotor Current tables (PEC 2017 / PEC 2017 Table 430.251(A) for
// single-phase, 430.251(B) for three-phase, 230V base). These are NOT the
// same as running Full-Load Amps above — locked-rotor current is the much
// higher current drawn the instant a motor starts (rotor stalled). Per NEC
// 695.4(B)/695.6, a Fire Pump's overcurrent protective device must be
// selected/set so it does NOT open on this starting current — the OCPD must
// be sized to at least the locked-rotor current itself, not a multiple of
// the running FLA like an ordinary motor branch circuit.
//
// Locked-rotor current is computed directly from the motor's NEMA Code
// Letter (PEC 2017 Table 430.7(B)) using:
//   Three-phase:  I_LR = (kVA/hp × hp × 1000) / (√3 × V)
//   Single-phase: I_LR = (kVA/hp × hp × 1000) / V
// where kVA/hp is taken as the UPPER bound of the motor's code-letter
// range — the conservative (worst-case) value within that band, matching
// standard practice when the motor's exact kVA/hp isn't separately known.
// ---------------------------------------------------------------------------

export const CODE_LETTER_OPTIONS = ["A", "B", "C", "D", "E", "F", "G", "H", "J", "K", "L", "M", "N", "P", "R", "S", "T", "U", "V"];

export const CODE_LETTER_KVA_PER_HP = {
  A: 3.14,
  B: 3.54,
  C: 3.99,
  D: 4.49,
  E: 4.99,
  F: 5.59,
  G: 6.29,
  H: 7.09,
  J: 7.99,
  K: 8.99,
  L: 9.99,
  M: 11.19,
  N: 12.49,
  P: 13.99,
  R: 15.99,
  S: 17.99,
  T: 19.99,
  U: 22.39,
  V: 22.4 // "and up" — open-ended; use actual motor nameplate data if known
};

export const DEFAULT_CODE_LETTER = "G";

/**
 * Returns the locked-rotor current for a motor, computed directly from its
 * NEMA Code Letter (PEC 2017 Table 430.7(B)) per PEC 2017 695.4(B)/695.6:
 *   I_LR = (kVA/hp × hp × 1000) / (√3 × V)   — three-phase
 *   I_LR = (kVA/hp × hp × 1000) / V          — single-phase
 * `codeLetter` defaults to "G" (a commonly-cited typical value for general
 * purpose NEMA Design B motors) when not specified — this should be
 * replaced with the actual motor's nameplate code letter whenever known.
 */
export function getLockedRotorCurrent(hp, pole, voltage, codeLetter = DEFAULT_CODE_LETTER) {
  const kvaPerHp = CODE_LETTER_KVA_PER_HP[codeLetter] ?? CODE_LETTER_KVA_PER_HP[DEFAULT_CODE_LETTER];
  const v = Number(voltage) || 230;
  const value =
    pole === "3P"
      ? (kvaPerHp * hp * 1000) / (SQRT3 * v)
      : (kvaPerHp * hp * 1000) / v;
  return { value, codeLetter, kvaPerHp };
}


// ---------------------------------------------------------------------------
// Standard breaker sizes, KAIC ratings, and breaker types
// ---------------------------------------------------------------------------

export const STANDARD_BREAKER_SIZES = [
  15, 20, 30, 40, 50, 60, 70, 80, 100, 125, 150, 175, 200, 225, 250, 300, 350,
  400, 500, 600, 800, 1000, 1200, 1600, 2000, 2500, 3200, 4000, 5000
];

export const KAIC_OPTIONS = ["5", "10", "14", "18", "22", "25", "35", "42", "50", "65", "100"];

export const BREAKER_TYPES = ["MCB", "MCCB", "ACB", "ELCB", "RCCB", "RCBO"];

export const POLE_OPTIONS = [
  { value: "1P", label: "1-Pole (1Φ)" },
  { value: "2P", label: "2-Pole (1Φ, L-L)" },
  { value: "3P", label: "3-Pole (3Φ)" }
];

export const PHASE_LEGS = ["A", "B", "C"];

// ---------------------------------------------------------------------------
// Wire, equipment-grounding conductor, and conduit tables — keyed to the
// resulting Ampere Trip (AT) rating, exactly as used on a real panel
// schedule (PEC 2017 Table 3.10.1.16 / Table 4.30, simplified for estimating).
// ---------------------------------------------------------------------------

// PEC ampacity table, copper, transcribed directly from the published
// table for all three standard insulation temperature ratings. The
// correct column to use depends on the actual conductor insulation type
// installed — 60°C (TW, UF), 75°C (RHW, THHW, THW, THWN, XHHW, USE, ZW —
// the most common type for general power wiring), or 90°C (THHN,
// THWN-2, XHHW-2, etc.). Selecting the wrong rating for the wire and
// terminations actually being installed is a real safety hazard
// (insulation breakdown / fire risk from sustained overheating), so the
// rating is an explicit, deliberate choice rather than a fixed default.
export const WIRE_TABLE_BY_TEMP = {
  60: [
    { amp: 15, wire: "2.0 mm²" },
    { amp: 20, wire: "3.5 mm²" },
    { amp: 30, wire: "5.5 mm²" },
    { amp: 40, wire: "8.0 mm²" },
    { amp: 55, wire: "14 mm²" },
    { amp: 70, wire: "22 mm²" },
    { amp: 85, wire: "30 mm²" },
    { amp: 100, wire: "38 mm²" },
    { amp: 115, wire: "50 mm²" },
    { amp: 130, wire: "60 mm²" },
    { amp: 155, wire: "80 mm²" },
    { amp: 185, wire: "100 mm²" },
    { amp: 210, wire: "125 mm²" },
    { amp: 240, wire: "150 mm²" },
    { amp: 260, wire: "175 mm²" },
    { amp: 275, wire: "200 mm²" },
    { amp: 315, wire: "250 mm²" }
  ],
  75: [
    { amp: 20, wire: "2.0 mm²" },
    { amp: 25, wire: "3.5 mm²" },
    { amp: 35, wire: "5.5 mm²" },
    { amp: 50, wire: "8.0 mm²" },
    { amp: 65, wire: "14 mm²" },
    { amp: 85, wire: "22 mm²" },
    { amp: 100, wire: "30 mm²" },
    { amp: 115, wire: "38 mm²" },
    { amp: 140, wire: "50 mm²" },
    { amp: 155, wire: "60 mm²" },
    { amp: 190, wire: "80 mm²" },
    { amp: 220, wire: "100 mm²" },
    { amp: 255, wire: "125 mm²" },
    { amp: 285, wire: "150 mm²" },
    { amp: 305, wire: "175 mm²" },
    { amp: 325, wire: "200 mm²" },
    { amp: 375, wire: "250 mm²" }
  ],
  90: [
    { amp: 25, wire: "2.0 mm²" },
    { amp: 30, wire: "3.5 mm²" },
    { amp: 40, wire: "5.5 mm²" },
    { amp: 55, wire: "8.0 mm²" },
    { amp: 75, wire: "14 mm²" },
    { amp: 95, wire: "22 mm²" },
    { amp: 115, wire: "30 mm²" },
    { amp: 130, wire: "38 mm²" },
    { amp: 150, wire: "50 mm²" },
    { amp: 170, wire: "60 mm²" },
    { amp: 205, wire: "80 mm²" },
    { amp: 240, wire: "100 mm²" },
    { amp: 285, wire: "125 mm²" },
    { amp: 320, wire: "150 mm²" },
    { amp: 345, wire: "175 mm²" },
    { amp: 360, wire: "200 mm²" },
    { amp: 425, wire: "250 mm²" }
  ]
};

export const WIRE_TEMPERATURE_OPTIONS = [
  { value: 60, label: "60°C — Types TW, UF" },
  { value: 75, label: "75°C — Types RHW, THHW, THW, THWN, XHHW, USE, ZW" },
  { value: 90, label: "90°C — Types THHN, THWN-2, XHHW-2" }
];

export const DEFAULT_WIRE_TEMPERATURE = 75;

export const GROUND_TABLE = [
  { breakerMax: 15, ground: "2.0 mm²" },
  { breakerMax: 20, ground: "2.0 mm²" },
  { breakerMax: 30, ground: "3.5 mm²" },
  { breakerMax: 60, ground: "5.5 mm²" },
  { breakerMax: 100, ground: "8.0 mm²" },
  { breakerMax: 200, ground: "14 mm²" },
  { breakerMax: 400, ground: "22 mm²" },
  { breakerMax: 600, ground: "38 mm²" },
  { breakerMax: 800, ground: "60 mm²" },
  { breakerMax: 1200, ground: "80 mm²" },
  { breakerMax: 1600, ground: "100 mm²" },
  // Beyond 1600A, the previous table's catch-all (125mm² for literally any
  // larger OCPD) was genuinely undersized — a Fire Pump's locked-rotor
  // breaker sizing can reach several thousand amps. These additional
  // breakpoints are a conservative, reasoned extension of the established
  // progression rather than a letter-perfect table citation this far out —
  // verify against the actual PEC 2017 Table 2.50.1.22 for any OCPD this
  // large before relying on it for a real submittal.
  { breakerMax: 2000, ground: "125 mm²" },
  { breakerMax: 2500, ground: "150 mm²" },
  { breakerMax: 3000, ground: "185 mm²" },
  { breakerMax: 4000, ground: "240 mm²" },
  { breakerMax: 5000, ground: "300 mm²" },
  { breakerMax: 6000, ground: "400 mm²" },
  { breakerMax: 9999, ground: "400 mm² — verify manually, OCPD exceeds standard table range" }
];

export const CONDUIT_TABLE = [
  { atMax: 20, conduit: "15 mm Ø (1/2\")" },
  { atMax: 30, conduit: "20 mm Ø (3/4\")" },
  { atMax: 50, conduit: "25 mm Ø (1\")" },
  { atMax: 70, conduit: "32 mm Ø (1-1/4\")" },
  { atMax: 100, conduit: "40 mm Ø (1-1/2\")" },
  { atMax: 150, conduit: "50 mm Ø (2\")" },
  { atMax: 200, conduit: "65 mm Ø (2-1/2\")" },
  { atMax: 300, conduit: "80 mm Ø (3\")" },
  { atMax: 400, conduit: "100 mm Ø (4\")" },
  { atMax: 9999, conduit: "125 mm Ø (5\")" }
];

const MIN_WIRE = "3.5 mm²";
// The maximum practical ampacity for a single conductor set is the largest
// standard conductor's actual ampacity AT THE SELECTED TEMPERATURE RATING
// — not a fixed number. A 250mm² conductor is rated 315A at 60°C, 375A at
// 75°C, or 425A at 90°C, so the threshold for needing additional parallel
// sets must follow whichever rating is actually in use.
function getMaxSingleSetAmpacity(tempRating = DEFAULT_WIRE_TEMPERATURE) {
  const table = WIRE_TABLE_BY_TEMP[tempRating] || WIRE_TABLE_BY_TEMP[DEFAULT_WIRE_TEMPERATURE];
  return Math.max(...table.map((w) => w.amp));
}

export function getNextBreaker(current) {
  return STANDARD_BREAKER_SIZES.find((b) => b >= current) || STANDARD_BREAKER_SIZES[STANDARD_BREAKER_SIZES.length - 1];
}

export function getWire(at, tempRating = DEFAULT_WIRE_TEMPERATURE) {
  const table = WIRE_TABLE_BY_TEMP[tempRating] || WIRE_TABLE_BY_TEMP[DEFAULT_WIRE_TEMPERATURE];
  const selected = table.find((w) => w.amp >= at) || table[table.length - 1];
  const selectedIndex = table.findIndex((w) => w.wire === selected.wire);
  const minIndex = table.findIndex((w) => w.wire === MIN_WIRE);
  return selectedIndex < minIndex ? MIN_WIRE : selected.wire;
}

export function getGround(at) {
  const match = GROUND_TABLE.find((g) => at <= g.breakerMax) || GROUND_TABLE[GROUND_TABLE.length - 1];
  return match.ground;
}

/**
 * Returns the recommended conduit trade size, bumped up for higher
 * conductor counts to account for conduit fill requirements (PEC 2017
 * Table 3.10.1.16-style): more conductors bundled in the same conduit need
 * proportionally more free cross-sectional area for the same wire gauge,
 * so a circuit with more current-carrying conductors + ground needs a
 * larger conduit than the same AT/wire size would suggest on its own.
 *
 * `conductorCount` = number of current-carrying conductors + 1 ground
 * (e.g. a 1P/2P branch circuit is typically 2 wires + 1 ground = 3; a 3P
 * branch circuit is 4 wires + 1 ground = 5).
 */
export function getConduit(at, conductorCount = 3) {
  const baseIndex = CONDUIT_TABLE.findIndex((c) => at <= c.atMax);
  const safeBaseIndex = baseIndex === -1 ? CONDUIT_TABLE.length - 1 : baseIndex;

  let bump = 0;
  if (conductorCount >= 7) bump = 3;
  else if (conductorCount >= 5) bump = 2;
  else if (conductorCount >= 3) bump = 1;

  const finalIndex = Math.min(safeBaseIndex + bump, CONDUIT_TABLE.length - 1);
  return CONDUIT_TABLE[finalIndex].conduit;
}

/**
 * Returns the number of current-carrying line conductors for a branch
 * circuit, by Pole: 1P/2P circuits run 2 wires (hot+neutral, or hot+hot for
 * a Line-to-Line tap); a 3P circuit runs 4 wires (3 phase conductors + 1
 * neutral), matching the 3-phase, 4-wire convention used throughout this
 * app. Ground is tracked separately and not included in this count.
 */

/**
 * Returns the single highest motor FLA across BOTH this panel's own
 * single-phase (1P/2P) motor loads AND every sub-panel feeder on this
 * panel. 3-Phase (3P) motors are intentionally excluded as candidates —
 * they're counted at their normal current in the Total 3-Phase Current
 * term instead, with no extra motor-starting margin applied to them. A
 * motor sitting inside a Sub-Panel still needs to be accounted for here,
 * since the Main CB protects that downstream motor too, even though it's
 * not wired to the Main Panel directly.
 */
function getHighestMotorFLA(loads) {
  const ownMotorFLAs = loads.filter((l) => l.isMotor && l.pole !== "3P").map((l) => l.fla);
  const subPanelMotorFLAs = loads
    .filter((l) => l.isSubPanelFeeder && l.precomputed && l.precomputed.highestMotorFLA)
    .map((l) => l.precomputed.highestMotorFLA);
  const allFLAs = [...ownMotorFLAs, ...subPanelMotorFLAs];
  return allFLAs.length > 0 ? Math.max(...allFLAs) : 0;
}

export function getWireCount(pole) {
  return pole === "3P" ? 4 : 2;
}

/**
 * Formats a wire size with its conductor-count prefix, e.g. "2 - 3.5 mm²"
 * for a single-phase circuit or "4 - 3.5 mm²" for a 3-phase circuit —
 * matching standard PEC panel-schedule wire callout convention.
 */
export function formatWireLabel(wireSize, pole, sets = 1) {
  return `${getWireCount(pole) * sets} - ${wireSize}`;
}

/**
 * Returns the wire size AND number of parallel conductor sets needed for a
 * given sizing current — once the current reaches 400A or more, a single
 * conductor becomes impractical (termination lug size, bending radius), so
 * standard practice splits it into multiple parallel sets, each kept under
 * the maximum practical single-set ampacity. Same rule already used for
 * the Main Feeder, exposed here for reuse by any other circuit (e.g. a
 * Fire Pump's feeder) that can also reach that current range.
 */
export function getWireWithSets(sizingCurrent, tempRating = DEFAULT_WIRE_TEMPERATURE) {
  const maxSingleSetAmpacity = getMaxSingleSetAmpacity(tempRating);
  // Parallel sets are needed once the current genuinely exceeds what a
  // single largest available conductor can carry AT THE SELECTED
  // TEMPERATURE RATING — not a fixed 400A, which would incorrectly skip
  // sets at 60°C (max single conductor = 315A) for any current between
  // 315A and 400A, silently falling back to an under-rated conductor.
  if (sizingCurrent > maxSingleSetAmpacity) {
    const sets = Math.ceil(sizingCurrent / maxSingleSetAmpacity);
    const currentPerSet = sizingCurrent / sets;
    return { wireSize: getWire(Math.ceil(currentPerSet), tempRating), sets };
  }
  return { wireSize: getWire(sizingCurrent, tempRating), sets: 1 };
}

/**
 * Returns the field changes to apply when a load's Pole is changed (used by
 * both the load-entry form and inline table editing, so the two never
 * diverge). A 3-Pole load always reports "3P" as its phase leg (it draws on
 * all three legs); switching away from 3P resets phase leg back to "A".
 * If the load's current Circuit Voltage selection implies a different pole
 * than the one just chosen, the voltage selection is cleared back to the
 * panel default rather than left in a contradictory state.
 */
export function getPoleChangeUpdates(load, newPole) {
  const updates = { pole: newPole };
  if (newPole === "3P") {
    updates.phaseLeg = "3P";
  } else if (load.pole === "3P") {
    updates.phaseLeg = "A";
  }
  return updates;
}

// Standard molded-case breaker frame (AF) sizes. The frame is the physical
// case rating a breaker is built in — always >= its trip setting (AT) — and
// is a distinct field from AT on a real panel schedule. Small branch
// breakers wired as plain MCBs (no separate frame rating, typically up to
// 63A) report AF as "N/A"; MCCB/ACB/ELCB/RCCB/RCBO types get a looked-up
// standard frame size.
export const AMP_FRAME_TABLE = [100, 225, 400, 600, 800, 1200, 1600, 2000, 2500, 3200, 4000, 5000];

export function getAmpFrame(at, breakerType) {
  return AMP_FRAME_TABLE.find((f) => f >= at) || AMP_FRAME_TABLE[AMP_FRAME_TABLE.length - 1];
}

// ---------------------------------------------------------------------------
// System voltage configuration
// ---------------------------------------------------------------------------

// Standard utilization voltages per PEC 2017 / Philippine utility distribution
// practice. Each option carries a distinct string `key` (since 230V Line-to-
// Neutral and 230V Line-to-Line share the same numeric `value`) so a
// <select> bound to `key` never collapses two electrically different
// selections into the same displayed option — the same issue fixed earlier
// for the per-circuit voltage selector. Selecting a system voltage also
// auto-sets the panel's Phase Configuration via `impliedPhase`, since the
// two can never legitimately disagree (a 230V Line-to-Neutral panel is
// always single-phase; a 400V/480V Line-to-Line panel is always 3-phase).
// Single, simplified system voltage selection — exactly the three voltage
// systems used throughout this app. Each one directly implies its phase
// configuration, so there is no separate "Phase Configuration" control:
// picking the voltage IS picking the phase.
export const SYSTEM_VOLTAGE_OPTIONS = [
  { value: 230, phase: 1, label: "230 V — Single-Phase" },
  { value: 400, phase: 3, label: "400 V — Three-Phase" },
  { value: 480, phase: 3, label: "480 V — Three-Phase" }
];

export const DEFAULT_SYSTEM_VOLTAGE = 230;

// Standard nominal Line-to-Line / Line-to-Neutral voltage pairs (IEC 60038 /
// PEC 2017). These are fixed nominal pairs, not a raw √3 division, since
// utilization voltages are standardized values rather than purely derived
// numbers (400V/230V ≈ √3, by design, but 230 is the defined nominal value,
// not 400 ÷ 1.7320508...). Used as the preferred lookup; computePanelSummary
// falls back to lineVoltage ÷ √3 for any non-standard line voltage.
export const THREE_PHASE_VOLTAGE_PRESETS = {
  "400/230": { line: 400, phaseVoltage: 230 },
  "480/277": { line: 480, phaseVoltage: 277 }
};

export const PHASE_OPTIONS = [
  { value: 1, label: "Single-Phase" },
  { value: 3, label: "Three-Phase" }
];

export const POWER_FACTOR_PRESETS = [1.0, 0.95, 0.9, 0.85, 0.8];

// Power factor used for sizing the demand current of non-motor three-phase
// loads (motors use tabulated FLA directly and do not need this factor).
const THREE_PHASE_PF = 0.85;
const SQRT3 = Math.sqrt(3);

// ---------------------------------------------------------------------------
// Quick-add presets
// ---------------------------------------------------------------------------

export const LOAD_CATEGORIES = [
  { id: "all", label: "All Loads" },
  { id: "lighting", label: "Lighting" },
  { id: "receptacle", label: "Receptacles" },
  { id: "aircon", label: "Air Conditioning" },
  { id: "motor", label: "Motors" },
  { id: "appliance", label: "Appliances" },
  { id: "equipment", label: "Equipment" }
];

// A broad library of typical Philippine residential/commercial/industrial
// loads, organized by category, for the searchable "Load Schedule Library"
// browser. Each entry maps directly to a load that can be added to the
// Schedule of Loads with one click — same shape as QUICK_LOAD_PRESETS,
// just a much larger, browsable catalog.
export const LOAD_LIBRARY = [
  // ---- Lighting ----
  { label: "LED Downlight", category: "lighting", type: "lighting", unitVA: 7, quantity: 10, isMotor: false },
  { label: "LED Downlight", category: "lighting", type: "lighting", unitVA: 12, quantity: 10, isMotor: false },
  { label: "LED Bulb", category: "lighting", type: "lighting", unitVA: 9, quantity: 10, isMotor: false },
  { label: "LED Bulb", category: "lighting", type: "lighting", unitVA: 12, quantity: 10, isMotor: false },
  { label: "LED Panel Light", category: "lighting", type: "lighting", unitVA: 40, quantity: 8, isMotor: false },
  { label: "LED Panel Light", category: "lighting", type: "lighting", unitVA: 60, quantity: 8, isMotor: false },
  { label: "LED Tube T8", category: "lighting", type: "lighting", unitVA: 18, quantity: 8, isMotor: false },
  { label: "LED Strip Light", category: "lighting", type: "lighting", unitVA: 24, quantity: 6, isMotor: false },
  { label: "T8 Fluorescent Fixture (2x18W)", category: "lighting", type: "lighting", unitVA: 40, quantity: 8, isMotor: false },
  { label: "T8 Fluorescent Fixture (2x36W)", category: "lighting", type: "lighting", unitVA: 80, quantity: 6, isMotor: false },
  { label: "LED Highbay", category: "lighting", type: "lighting", unitVA: 100, quantity: 4, isMotor: false },
  { label: "LED Highbay", category: "lighting", type: "lighting", unitVA: 150, quantity: 4, isMotor: false },
  { label: "LED Highbay", category: "lighting", type: "lighting", unitVA: 200, quantity: 4, isMotor: false },
  { label: "LED Flood Light", category: "lighting", type: "lighting", unitVA: 50, quantity: 4, isMotor: false },
  { label: "LED Flood Light", category: "lighting", type: "lighting", unitVA: 100, quantity: 4, isMotor: false },
  { label: "LED Flood Light", category: "lighting", type: "lighting", unitVA: 150, quantity: 2, isMotor: false },
  { label: "LED Street Light", category: "lighting", type: "lighting", unitVA: 60, quantity: 2, isMotor: false },
  { label: "LED Street Light", category: "lighting", type: "lighting", unitVA: 100, quantity: 2, isMotor: false },
  { label: "Exit / Emergency Light", category: "lighting", type: "lighting", unitVA: 20, quantity: 4, isMotor: false },
  { label: "Wall Sconce", category: "lighting", type: "lighting", unitVA: 12, quantity: 6, isMotor: false },
  { label: "Pendant / Chandelier Light", category: "lighting", type: "lighting", unitVA: 150, quantity: 2, isMotor: false },
  { label: "Garden / Landscape Light", category: "lighting", type: "lighting", unitVA: 15, quantity: 8, isMotor: false },

  // ---- Receptacles ----
  { label: "Convenience Outlet (Duplex)", category: "receptacle", type: "receptacle", unitVA: 180, quantity: 6, isMotor: false },
  { label: "Computer Workstation Outlet", category: "receptacle", type: "receptacle", unitVA: 300, quantity: 4, isMotor: false },
  { label: "USB Charging Outlet", category: "receptacle", type: "receptacle", unitVA: 100, quantity: 4, isMotor: false },
  { label: "Floor Outlet", category: "receptacle", type: "receptacle", unitVA: 180, quantity: 4, isMotor: false },
  { label: "Special Purpose Outlet", category: "receptacle", type: "receptacle", unitVA: 300, quantity: 2, isMotor: false },
  { label: "Range Outlet (4-Wire)", category: "receptacle", type: "receptacle", unitVA: 1500, quantity: 1, isMotor: false },
  { label: "Welding Receptacle", category: "receptacle", type: "receptacle", unitVA: 3000, quantity: 1, isMotor: false },
  { label: "GFCI Outlet (Wet Area)", category: "receptacle", type: "receptacle", unitVA: 180, quantity: 4, isMotor: false },

  // ---- Air Conditioning / Ventilation ----
  { label: "Window-Type ACU", category: "aircon", type: "aircon", isMotor: true, hp: 0.75, quantity: 1 },
  { label: "Window-Type ACU", category: "aircon", type: "aircon", isMotor: true, hp: 1.0, quantity: 1 },
  { label: "Split-Type ACU", category: "aircon", type: "aircon", isMotor: true, hp: 1.0, quantity: 1 },
  { label: "Split-Type ACU", category: "aircon", type: "aircon", isMotor: true, hp: 1.5, quantity: 1 },
  { label: "Split-Type ACU", category: "aircon", type: "aircon", isMotor: true, hp: 2.0, quantity: 1 },
  { label: "Split-Type ACU", category: "aircon", type: "aircon", isMotor: true, hp: 2.5, quantity: 1 },
  { label: "Cassette-Type ACU", category: "aircon", type: "aircon", isMotor: true, hp: 3.0, quantity: 1, pole: "3P" },
  { label: "Cassette-Type ACU", category: "aircon", type: "aircon", isMotor: true, hp: 5.0, quantity: 1, pole: "3P" },
  { label: "Package / Floor-Mounted ACU", category: "aircon", type: "aircon", isMotor: true, hp: 7.5, quantity: 1, pole: "3P" },
  { label: "Package / Floor-Mounted ACU", category: "aircon", type: "aircon", isMotor: true, hp: 10.0, quantity: 1, pole: "3P" },
  { label: "VRF / VRV Outdoor Unit", category: "aircon", type: "aircon", isMotor: true, hp: 10.0, quantity: 1, pole: "3P" },
  { label: "Exhaust Fan", category: "aircon", type: "aircon", isMotor: true, hp: 0.25, quantity: 2 },
  { label: "Exhaust Fan", category: "aircon", type: "aircon", isMotor: true, hp: 0.5, quantity: 2 },
  { label: "Ventilating / Blower Fan", category: "aircon", type: "aircon", isMotor: true, hp: 0.5, quantity: 1 },
  { label: "Ceiling Fan", category: "aircon", type: "aircon", unitVA: 75, quantity: 1, isMotor: false },

  // ---- Motors / Pumps ----
  { label: "Deep Well Pump", category: "motor", type: "motor", isMotor: true, hp: 1.0, quantity: 1 },
  { label: "Deep Well Pump", category: "motor", type: "motor", isMotor: true, hp: 2.0, quantity: 1 },
  { label: "Booster Pump", category: "motor", type: "motor", isMotor: true, hp: 1.0, quantity: 1 },
  { label: "Booster Pump", category: "motor", type: "motor", isMotor: true, hp: 1.5, quantity: 1 },
  { label: "Sump Pump", category: "motor", type: "motor", isMotor: true, hp: 1.0, quantity: 1 },
  { label: "Submersible Pump", category: "motor", type: "motor", isMotor: true, hp: 2.0, quantity: 1 },
  { label: "Centrifugal Pump", category: "motor", type: "motor", isMotor: true, hp: 3.0, quantity: 1, pole: "3P" },
  { label: "Centrifugal Pump", category: "motor", type: "motor", isMotor: true, hp: 5.0, quantity: 1, pole: "3P" },
  { label: "Sewage / Effluent Pump", category: "motor", type: "motor", isMotor: true, hp: 2.0, quantity: 1 },
  { label: "Elevator Motor", category: "motor", type: "motor", isMotor: true, hp: 10.0, quantity: 1, pole: "3P" },
  { label: "Escalator Motor", category: "motor", type: "motor", isMotor: true, hp: 7.5, quantity: 1, pole: "3P" },
  { label: "Air Compressor Motor", category: "motor", type: "motor", isMotor: true, hp: 5.0, quantity: 1, pole: "3P" },
  { label: "Conveyor Motor", category: "motor", type: "motor", isMotor: true, hp: 2.0, quantity: 1 },
  { label: "Roll-Up / Overhead Door Motor", category: "motor", type: "motor", isMotor: true, hp: 1.0, quantity: 1 },
  { label: "3-Phase General Motor", category: "motor", type: "motor", isMotor: true, hp: 5.0, quantity: 1, pole: "3P" },
  { label: "3-Phase General Motor", category: "motor", type: "motor", isMotor: true, hp: 10.0, quantity: 1, pole: "3P" },
  { label: "Fire Pump", category: "motor", type: "fire_pump", isMotor: true, hp: 25, quantity: 1, pole: "3P" },
  { label: "Fire Pump", category: "motor", type: "fire_pump", isMotor: true, hp: 50, quantity: 1, pole: "3P" },
  { label: "Jockey Pump", category: "motor", type: "jockey_pump", isMotor: true, hp: 2, quantity: 1, pole: "3P" },

  // ---- Appliances ----
  { label: "Electric Storage Water Heater", category: "appliance", type: "appliance", unitVA: 1500, quantity: 1, isMotor: false },
  { label: "Instant / Tankless Water Heater", category: "appliance", type: "appliance", unitVA: 4500, quantity: 1, isMotor: false },
  { label: "Refrigerator", category: "appliance", type: "appliance", unitVA: 300, quantity: 1, isMotor: false },
  { label: "Chest / Upright Freezer", category: "appliance", type: "appliance", unitVA: 400, quantity: 1, isMotor: false },
  { label: "Washing Machine", category: "appliance", type: "appliance", unitVA: 750, quantity: 1, isMotor: false },
  { label: "Clothes Dryer", category: "appliance", type: "appliance", unitVA: 5000, quantity: 1, isMotor: false },
  { label: "Microwave Oven", category: "appliance", type: "appliance", unitVA: 1200, quantity: 1, isMotor: false },
  { label: "Electric Range / Oven", category: "appliance", type: "appliance", unitVA: 8000, quantity: 1, isMotor: false },
  { label: "Induction Cooktop", category: "appliance", type: "appliance", unitVA: 2000, quantity: 1, isMotor: false },
  { label: "Rice Cooker", category: "appliance", type: "appliance", unitVA: 700, quantity: 1, isMotor: false },
  { label: "Electric Iron", category: "appliance", type: "appliance", unitVA: 1000, quantity: 1, isMotor: false },
  { label: "Coffee Maker", category: "appliance", type: "appliance", unitVA: 1000, quantity: 1, isMotor: false },
  { label: "Electric Dishwasher", category: "appliance", type: "appliance", unitVA: 1500, quantity: 1, isMotor: false },
  { label: "Water Dispenser (Hot/Cold)", category: "appliance", type: "appliance", unitVA: 500, quantity: 1, isMotor: false },

  // ---- Equipment / Electronics ----
  { label: "Desktop Computer / PC", category: "equipment", type: "equipment", unitVA: 300, quantity: 4, isMotor: false },
  { label: "Laptop Charging Station", category: "equipment", type: "equipment", unitVA: 100, quantity: 4, isMotor: false },
  { label: "Printer / Multi-Function Unit", category: "equipment", type: "equipment", unitVA: 500, quantity: 1, isMotor: false },
  { label: "Photocopier", category: "equipment", type: "equipment", unitVA: 1500, quantity: 1, isMotor: false },
  { label: "Server Rack", category: "equipment", type: "equipment", unitVA: 2000, quantity: 1, isMotor: false },
  { label: "CCTV System", category: "equipment", type: "equipment", unitVA: 500, quantity: 1, isMotor: false },
  { label: "Vending Machine", category: "equipment", type: "equipment", unitVA: 1000, quantity: 1, isMotor: false },
  { label: "Projector", category: "equipment", type: "equipment", unitVA: 400, quantity: 1, isMotor: false },
  { label: "TV / Monitor", category: "equipment", type: "equipment", unitVA: 200, quantity: 2, isMotor: false },
  { label: "UPS System", category: "equipment", type: "equipment", unitVA: 1000, quantity: 1, isMotor: false },
  { label: "X-Ray Machine", category: "equipment", type: "equipment", unitVA: 5000, quantity: 1, isMotor: false },
  { label: "Autoclave / Sterilizer", category: "equipment", type: "equipment", unitVA: 3000, quantity: 1, isMotor: false },
  { label: "Laboratory Centrifuge", category: "equipment", type: "equipment", unitVA: 750, quantity: 1, isMotor: false },
  { label: "Refrigerated Display Case", category: "equipment", type: "equipment", unitVA: 1200, quantity: 1, isMotor: false }
];

// Common Philippine electrical load presets, used by the "Quick Add" buttons
// so a typical Schedule of Loads can be built in seconds. Motor-type presets
// carry isMotor + hp so the engine sizes them from the FLA table, exactly
// like a real panel schedule, instead of from a nameplate VA guess.
export const QUICK_LOAD_PRESETS = [
  { label: "LED Downlight", type: "lighting", unitVA: 15, quantity: 10, isMotor: false },
  { label: "Fluorescent Fixture (2x18W)", type: "lighting", unitVA: 40, quantity: 8, isMotor: false },
  { label: "Exit/Emergency Light", type: "lighting", unitVA: 20, quantity: 4, isMotor: false },
  { label: "Convenience Outlet (Duplex)", type: "receptacle", unitVA: 180, quantity: 6, isMotor: false },
  { label: "Computer Workstation Outlet", type: "receptacle", unitVA: 300, quantity: 4, isMotor: false },
  { label: "Split-Type ACU — 1.0 HP", type: "aircon", isMotor: true, hp: 1.0, quantity: 1 },
  { label: "Split-Type ACU — 1.5 HP", type: "aircon", isMotor: true, hp: 1.5, quantity: 1 },
  { label: "Split-Type ACU — 2.0 HP", type: "aircon", isMotor: true, hp: 2.0, quantity: 1 },
  { label: "Exhaust Fan — 0.5 HP", type: "aircon", isMotor: true, hp: 0.5, quantity: 2 },
  { label: "Electric Water Heater", type: "appliance", unitVA: 1500, quantity: 1, isMotor: false },
  { label: "Refrigerator", type: "appliance", unitVA: 300, quantity: 1, isMotor: false },
  { label: "Deep Well Pump — 1.0 HP", type: "motor", isMotor: true, hp: 1.0, quantity: 1 },
  { label: "Booster Pump — 1.0 HP", type: "motor", isMotor: true, hp: 1.0, quantity: 1 },
  { label: "3-Phase Motor — 5 HP", type: "motor", isMotor: true, hp: 5, quantity: 1, pole: "3P" },
  { label: "Fire Pump — 25 HP, 3P", type: "fire_pump", isMotor: true, hp: 25, quantity: 1, pole: "3P" },
  { label: "Fire Pump — 50 HP, 3P", type: "fire_pump", isMotor: true, hp: 50, quantity: 1, pole: "3P" },
  { label: "Jockey Pump — 2 HP, 3P", type: "jockey_pump", isMotor: true, hp: 2, quantity: 1, pole: "3P" }
];

// ---------------------------------------------------------------------------
// Demand factor classification (PEC 2017 Rule 2.20-series, simplified)
// ---------------------------------------------------------------------------

function computeDemandFactor(load, connectedVA) {
  if (load.isMotor) return 1.0; // motors counted at 100% of FLA-derived VA

  switch (load.type) {
    case "lighting":
      if (connectedVA <= 3000) return 1.0;
      if (connectedVA <= 120000) return 0.35;
      return 0.25;
    case "receptacle":
      if (connectedVA <= 10000) return 1.0;
      return (10000 + (connectedVA - 10000) * 0.5) / connectedVA;
    case "appliance":
      return Number(load.quantity || 1) >= 4 ? 0.75 : 1.0;
    default:
      return 1.0;
  }
}

// ---------------------------------------------------------------------------
// Per-load computation
// ---------------------------------------------------------------------------

/**
 * Computes everything needed for one row of the Schedule of Loads: connected
 * VA, demand VA, FLA (for motors), branch current, individual breaker (AT),
 * wire/ground/conduit sizing, and per-phase-leg current contribution.
 */
export function computeLoadDemand(load, panel) {
  const qty = Number(load.quantity) || 1;
  const pole = load.pole || (panel.phase === 3 ? "1P" : "1P");
  const is3PLoad = pole === "3P";
  const wireTemperature = panel.wireTemperature || DEFAULT_WIRE_TEMPERATURE;

  // Operating voltage always follows the panel's chosen system voltage —
  // there is no per-circuit voltage override. 3P loads use the panel's
  // line (L-L) voltage; 1P/2P loads use the panel's phase (L-N) voltage.
  const operatingVoltage = is3PLoad ? panel.lineVoltage : panel.phaseVoltage;

  // 3-phase motors use the exact PEC 2017 Table 430.250 value for the
  // actual operating voltage (no scaling needed — the real table has a
  // column for every standard voltage). Single-phase motors (Table
  // 430.248) are still scaled from the 230V reference, since only a
  // single-voltage table was available for that case.
  const fla = load.isMotor
    ? is3PLoad
      ? getMotorFLA3P(load.hp, operatingVoltage) * qty
      : ((MOTOR_FLA_1P[load.hp] || 0) * (MOTOR_FLA_REFERENCE_VOLTAGE / operatingVoltage)) * qty
    : 0;

  const connectedVA = load.isMotor
    ? (is3PLoad ? SQRT3 : 1) * operatingVoltage * fla
    : Number(load.unitVA || 0) * qty;

  const demandFactor = computeDemandFactor(load, connectedVA);
  const demandVA = connectedVA * demandFactor;

  const current = load.precomputed
    ? load.precomputed.current
    : load.isMotor
    ? fla
    : is3PLoad
    ? demandVA / (SQRT3 * panel.lineVoltage * THREE_PHASE_PF)
    : demandVA / operatingVoltage;

  // Per-phase-leg current contribution, for three-phase load-balancing
  // review. A sub-panel feeder's precomputed breakdown (if present) takes
  // priority — it carries the sub-panel's REAL current mix across legs
  // instead of forcing the whole feeder into one bucket just because its
  // breaker happens to be 3-pole.
  let currentA = 0;
  let currentB = 0;
  let currentC = 0;
  let current3P = 0;
  if (load.precomputed && load.precomputed.currentByLeg) {
    currentA = load.precomputed.currentByLeg.A || 0;
    currentB = load.precomputed.currentByLeg.B || 0;
    currentC = load.precomputed.currentByLeg.C || 0;
    current3P = load.precomputed.currentByLeg.threePhase || 0;
  } else if (is3PLoad) {
    current3P = current;
  } else {
    const leg = load.phaseLeg || "A";
    if (leg === "A") currentA = current;
    else if (leg === "B") currentB = current;
    else currentC = current;
  }

  let breakerSize;
  let wireSize;
  let groundSize;
  let conduitSize;
  let lockedRotorCurrent = null;
  let lockedRotorCodeLetter = null;
  let wireSets = 1;
  if (load.precomputed) {
    // A sub-panel feeder reuses the sub-panel's own already-computed Main
    // CB / Main Feeder sizing directly — it must NOT be re-derived from the
    // generic 125%/200% branch-circuit formula, since the sub-panel has
    // already accounted for its own demand factors and motor margins.
    breakerSize = load.precomputed.breakerSize;
    wireSize = load.precomputed.wireSize;
    groundSize = load.precomputed.groundSize;
    conduitSize = load.precomputed.conduitSize;
  } else {
    const loadTypeConfig = LOAD_TYPES.find((t) => t.value === load.type);
    const usesLockedRotor = !!(loadTypeConfig && loadTypeConfig.usesLockedRotor && load.isMotor);

    if (usesLockedRotor) {
      // Fire Pump — ATS (Fire Pump) to Controller segment: the OCPD is
      // sized to the locked-rotor current (so it never trips on starting),
      // but the conductors, ground, AND conduit for this segment are all
      // sized from the same basis — 125% of the motor's running full-load
      // current — independent of the OCPD's locked-rotor rating.
      const codeLetter = load.codeLetter || DEFAULT_CODE_LETTER;
      const lockedRotor = getLockedRotorCurrent(load.hp, pole, operatingVoltage, codeLetter);
      lockedRotorCurrent = lockedRotor.value;
      lockedRotorCodeLetter = lockedRotor.codeLetter;
      breakerSize = getNextBreaker(lockedRotorCurrent);
      const sizingCurrent = current * 1.25;
      const wireResult = getWireWithSets(sizingCurrent, wireTemperature);
      wireSize = wireResult.wireSize;
      wireSets = wireResult.sets;
      groundSize = getGround(sizingCurrent);
      conduitSize = getConduit(sizingCurrent, getWireCount(pole) * wireSets + 1);
    } else {
      const breakerSizingCurrent = load.isMotor ? current * 2.5 : current * 1.25;
      breakerSize = getNextBreaker(breakerSizingCurrent);
      wireSize = getWire(breakerSize, wireTemperature);
      groundSize = getGround(breakerSize);
      conduitSize = getConduit(breakerSize, getWireCount(pole) + 1);
    }
  }
  const breakerType = load.breakerType || "MCB";
  const ampFrame = getAmpFrame(breakerSize, breakerType);
  const kaic = load.kaic || "10";

  const voltageRef = is3PLoad ? "LL" : "LN";
  const voltageLabel = `${operatingVoltage}V ${voltageRef === "LN" ? "L-N" : "L-L"}`;

  return {
    connectedVA,
    demandFactor,
    demandVA,
    loadVoltage: operatingVoltage,
    voltageRef,
    voltageLabel,
    pole,
    fla,
    current,
    currentA,
    currentB,
    currentC,
    current3P,
    breakerSize,
    ampFrame,
    breakerType,
    kaic,
    wireSize,
    groundSize,
    conduitSize,
    lockedRotorCurrent,
    lockedRotorCodeLetter,
    wireSets
  };
}

// ---------------------------------------------------------------------------
// Panel-level summary, including Main CB / Main Feeder sizing
// ---------------------------------------------------------------------------

export function computePanelSummary(loads, panelConfig = {}) {
  const { phase = 1 } = panelConfig;

  const lineVoltage =
    phase === 3
      ? Number(panelConfig.lineVoltage) || 400
      : Number(panelConfig.voltage) || 230;
  const phaseVoltage =
    phase === 3
      ? Number(panelConfig.phaseVoltage) || lineVoltage / SQRT3
      : Number(panelConfig.voltage) || 230;

  const panel = { phase, lineVoltage, phaseVoltage, wireTemperature: panelConfig.wireTemperature };

  const enrichedLoads = loads.map((load, idx) => {
    const result = computeLoadDemand(load, panel);
    const autoRemark =
      result.lockedRotorCurrent != null && !load.remarks
        ? `OCPD sized to Locked Rotor Current (${result.lockedRotorCurrent.toFixed(
            1
          )}A, Code Letter ${result.lockedRotorCodeLetter}, PEC 2017 430.7(B)) per PEC 2017 695.4/695.6 — must not trip on starting`
        : load.remarks;
    return {
      ...load,
      ...result,
      remarks: autoRemark,
      // Defensive normalization: a 3-Pole load always reports "3P" as its
      // phase leg for display purposes, regardless of what was set upstream.
      phaseLeg: result.pole === "3P" ? "3P" : load.phaseLeg || "A",
      circuitNo: idx + 1
    };
  });

  // Fire Pump loads are tapped directly from the service conductors, AHEAD
  // of (parallel to) the Main CB — per PEC 2017 695.3, a fire pump must keep
  // running even if the building's main disconnect is opened. They're
  // therefore excluded from every aggregate calculation below (Main CB
  // sizing, totals, phase balance) even though they still appear in the
  // displayed Schedule of Loads for documentation.
  const mainPanelLoads = enrichedLoads.filter((l) => l.type !== "fire_pump");

  const totalConnectedVA = mainPanelLoads.reduce((s, l) => s + l.connectedVA, 0);
  const totalDemandVA = mainPanelLoads.reduce((s, l) => s + l.demandVA, 0);
  const totalQty = enrichedLoads.reduce((s, l) => s + (Number(l.quantity) || 0), 0);

  // Per-leg connected VA for three-phase balancing review. A sub-panel
  // feeder carries its sub-panel's REAL per-leg VA breakdown (precomputed
  // below); a genuine 3P load (e.g. a 3-phase motor) is physically balanced
  // across all three phases by nature, so it still splits evenly.
  const phaseLoadVA = { A: 0, B: 0, C: 0 };
  mainPanelLoads.forEach((load) => {
    if (load.precomputed && load.precomputed.vaByLeg) {
      phaseLoadVA.A += load.precomputed.vaByLeg.A || 0;
      phaseLoadVA.B += load.precomputed.vaByLeg.B || 0;
      phaseLoadVA.C += load.precomputed.vaByLeg.C || 0;
    } else if (load.pole === "3P") {
      phaseLoadVA.A += load.demandVA / 3;
      phaseLoadVA.B += load.demandVA / 3;
      phaseLoadVA.C += load.demandVA / 3;
    } else {
      const leg = load.phaseLeg || "A";
      phaseLoadVA[leg] += load.demandVA;
    }
  });

  const motorLoads = mainPanelLoads.filter((l) => l.isMotor);

  let mainWireCurrent;
  let mainCBCurrent;
  let totalDemandCurrent;

  // Sub-panel count demand factor: when the Main Panel aggregates many
  // Sub-Panel feeders, not all of them run at full demand simultaneously.
  // This factor is applied to the base (non-motor-margin) portion of the
  // formula only — the largest motor's own starting-current margin still
  // needs to be carried at full value regardless of how many panels share
  // the bus.
  const subPanelCount = mainPanelLoads.filter((l) => l.isSubPanelFeeder).length;
  let panelCountDemandFactor = 1.0;
  if (subPanelCount > 10) panelCountDemandFactor = 0.65;
  else if (subPanelCount > 5) panelCountDemandFactor = 0.7;

  if (phase === 3) {
    // The single largest motor on the panel gets its own dedicated margin
    // term below (200% for the breaker / 25% for the feeder, per PEC 2017
    // Rule 4.30). To avoid double-counting that same motor's current, it
    // is excluded from the per-leg and 3-phase current sums — every OTHER
    // load (including every other motor, at its normal 100% current) is
    // summed normally.
    const highestMotorFLA = getHighestMotorFLA(mainPanelLoads);
    const largestMotorLoad = motorLoads.find((l) => l.fla === highestMotorFLA && l.pole !== "3P") || null;

    // Per-leg current from single-phase (1P/2P) loads only — 3-phase loads
    // are tracked separately below as their own additive term, since their
    // current already flows as a balanced 3-phase line current rather than
    // sitting on one leg. A sub-panel feeder with a real per-leg breakdown
    // (currentByLeg) contributes its actual mix to both buckets, instead of
    // being lumped entirely into the 3-phase bucket just because its own
    // breaker happens to be 3-pole — otherwise a heavily imbalanced
    // sub-panel could under-count the true worst-case leg on the main panel.
    const perLegCurrent = { A: 0, B: 0, C: 0 };
    let threePhaseCurrent = 0;
    mainPanelLoads.forEach((load) => {
      if (load === largestMotorLoad) return; // counted separately below
      if (load.precomputed && load.precomputed.currentByLeg) {
        perLegCurrent.A += load.precomputed.currentByLeg.A || 0;
        perLegCurrent.B += load.precomputed.currentByLeg.B || 0;
        perLegCurrent.C += load.precomputed.currentByLeg.C || 0;
        threePhaseCurrent += load.precomputed.currentByLeg.threePhase || 0;
      } else if (load.pole === "3P") {
        threePhaseCurrent += load.current;
      } else {
        const leg = load.phaseLeg || "A";
        perLegCurrent[leg] += load.current;
      }
    });
    const highestPerPhaseCurrent = Math.max(perLegCurrent.A, perLegCurrent.B, perLegCurrent.C);
    const baseTerm = (highestPerPhaseCurrent + threePhaseCurrent) * panelCountDemandFactor;

    // Main CB: I = (Highest Per-Phase Current + 3-Phase Current + 200% ×
    // Highest Motor Load FLA) × 80%
    mainCBCurrent = (baseTerm + 2.0 * highestMotorFLA) * 0.8;
    // Main Feeder Wire: I = (Highest Per-Phase Current + 3-Phase Current +
    // 25% × Highest Motor Load FLA) × 80%
    mainWireCurrent = (baseTerm + 0.25 * highestMotorFLA) * 0.8;

    totalDemandCurrent = totalDemandVA / (SQRT3 * lineVoltage);
  } else {
    const totalLoadCurrents = totalDemandVA / lineVoltage;
    const largestMotorFLA = getHighestMotorFLA(mainPanelLoads);
    const baseTerm = totalLoadCurrents * panelCountDemandFactor;

    // Main Feeder Wire: I = (Total Load Currents + 25% × Largest Motor
    // FLA) × 80%
    mainWireCurrent = (baseTerm + 0.25 * largestMotorFLA) * 0.8;
    // Main CB: I = (Total Load Currents + 200% × Largest Motor FLA) × 80%
    mainCBCurrent = (baseTerm + 2.0 * largestMotorFLA) * 0.8;

    totalDemandCurrent = totalLoadCurrents;
  }

  const mainCBRecommended = getNextBreaker(mainCBCurrent);
  const wireTemperature = panelConfig.wireTemperature || DEFAULT_WIRE_TEMPERATURE;
  const needsParallelSets = mainWireCurrent > getMaxSingleSetAmpacity(wireTemperature);

  let feederWireSize;
  let feederSets = 1;
  if (needsParallelSets) {
    feederSets = Math.ceil(mainWireCurrent / getMaxSingleSetAmpacity(wireTemperature));
    const currentPerSet = mainWireCurrent / feederSets;
    feederWireSize = getWire(Math.ceil(currentPerSet), wireTemperature);
  } else {
    feederWireSize = getWire(mainCBRecommended, wireTemperature);
  }
  const feederGround = getGround(mainCBRecommended);
  const feederLineCount = getWireCount(phase === 3 ? "3P" : "1P") * feederSets;
  const feederConduit = getConduit(mainCBRecommended, feederLineCount + 1);

  // Aggregate per-leg current across every load — this is what lets a
  // sub-panel feeder show its REAL current breakdown (some legs from its
  // single-phase loads, some from its 3-phase loads) instead of being
  // forced into a single bucket just because the feeder breaker is 3-pole.
  const currentByLeg = mainPanelLoads.reduce(
    (acc, l) => ({
      A: acc.A + (l.currentA || 0),
      B: acc.B + (l.currentB || 0),
      C: acc.C + (l.currentC || 0),
      threePhase: acc.threePhase + (l.current3P || 0)
    }),
    { A: 0, B: 0, C: 0, threePhase: 0 }
  );

  return {
    loads: enrichedLoads,
    totalQty,
    totalConnectedVA,
    totalDemandVA,
    totalDemandCurrent,
    currentByLeg,
    highestMotorFLA: getHighestMotorFLA(mainPanelLoads),
    wireTemperature: panelConfig.wireTemperature || DEFAULT_WIRE_TEMPERATURE,
    mainWireCurrent,
    mainCBCurrent,
    mainCBRecommended,
    feederConductor: { size: feederWireSize, sets: feederSets },
    feederGround,
    feederConduit,
    phaseLoadVA,
    voltage: phase === 3 ? lineVoltage : lineVoltage,
    lineVoltage,
    phaseVoltage,
    phase
  };
}

/**
 * Builds the synthetic "feeder" load that represents a Sub-Panel's total
 * demand as a single circuit on its parent (Main) panel — exactly how a
 * real panel schedule shows a sub-panel: one breaker on the main panel,
 * sized to the sub-panel's own Main CB rating.
 *
 * Critically, this does NOT re-run the generic 125%/200% branch-sizing
 * formula on the sub-panel's current — the sub-panel has already computed
 * its own Main CB (including its own motor margins and demand factors), so
 * the feeder breaker on the main panel simply IS that same rating. The
 * wire/ground/conduit are likewise the sub-panel's own already-computed
 * Main Feeder conductor sizing, since that conductor run between the main
 * panel and the sub-panel is one and the same physical feeder.
 */
export function buildSubPanelFeederLoad(subPanelSummary, subPanel) {
  return {
    id: `subpanel-feeder-${subPanel.id}`,
    description: subPanel.name,
    type: "subpanel",
    isSubPanelFeeder: true,
    subPanelId: subPanel.id,
    isMotor: false,
    hp: null,
    quantity: 1,
    unitVA: subPanelSummary.totalConnectedVA,
    pole: subPanelSummary.phase === 3 ? "3P" : "2P",
    phaseLeg: subPanel.feederPhaseLeg || "A",
    breakerType: subPanel.mainBreakerType || "MCCB",
    kaic: subPanel.mainKAIC || "10",
    remarks: `Sub-panel total demand: ${subPanelSummary.totalDemandVA.toFixed(0)} VA`,
    // Precomputed values — computeLoadDemand uses these directly instead of
    // re-deriving them from a generic branch-circuit formula. currentByLeg
    // carries the sub-panel's REAL per-phase current mix (some from its
    // single-phase loads on specific legs, some from its genuinely 3-phase
    // loads), so the feeder's AN/BN/CN/3-PH columns reflect actual current
    // distribution instead of being lumped into one 3-PH value just because
    // the feeder breaker itself is 3-pole.
    precomputed: {
      current: subPanelSummary.totalDemandCurrent,
      currentByLeg: subPanelSummary.currentByLeg,
      vaByLeg: subPanelSummary.phaseLoadVA,
      breakerSize: subPanelSummary.mainCBRecommended,
      wireSize: subPanelSummary.feederConductor.size,
      groundSize: subPanelSummary.feederGround,
      conduitSize: subPanelSummary.feederConduit,
      highestMotorFLA: subPanelSummary.highestMotorFLA
    }
  };
}

/**
 * Generates a default blank load row.
 */
export function createBlankLoad(id) {
  return {
    id,
    description: "",
    location: "",
    type: "lighting",
    isMotor: false,
    hp: 0.5,
    quantity: 1,
    unitVA: 0,
    pole: "1P",
    phaseLeg: "A",
    breakerType: "MCB",
    kaic: "10",
    codeLetter: DEFAULT_CODE_LETTER,
    remarks: ""
  };
}

// ---------------------------------------------------------------------------
// Formula / substitution step builders — used by both the live on-screen
// calculation sheet and the AutoCAD DXF export, so the displayed math is
// always identical to what the engine actually computed.
// ---------------------------------------------------------------------------

const fmt = (n, d = 2) => {
  if (n === null || n === undefined || Number.isNaN(n)) return "0";
  return Number(n).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
};

/**
 * Builds the per-load calculation steps: Connected VA -> (FLA or Current) ->
 * Branch AT, each shown as {label, formula, substitution, result}.
 */
export function buildLoadCalculationSteps(load, panel) {
  if (!load || !load.description) return [];

  const qty = Number(load.quantity) || 1;
  const pole = load.pole || "1P";
  const is3P = pole === "3P";
  const operatingVoltage = is3P
    ? panel.lineVoltage
    : Number(load.voltage) || panel.phaseVoltage || panel.lineVoltage;

  const steps = [];

  if (load.isMotor) {
    const hp = Number(load.hp) || 0;
    const flaTable = is3P ? "PEC 2017 430.250 (3Φ)" : "PEC 2017 430.248 (1Φ)";
    const flaPerUnit = is3P
      ? getMotorFLA3P(hp, operatingVoltage)
      : (MOTOR_FLA_1P[hp] || 0) * (MOTOR_FLA_REFERENCE_VOLTAGE / operatingVoltage);
    steps.push({
      label: "Full-Load Amps (FLA)",
      formula: `FLA = Table[${hp} HP, ${flaTable}] × Qty`,
      substitution: `= ${fmt(flaPerUnit, 1)} A × ${qty}`,
      result: `${fmt((flaPerUnit || 0) * qty, 2)} A`
    });

    const connectedVA = (is3P ? SQRT3 : 1) * operatingVoltage * (flaPerUnit || 0) * qty;
    steps.push({
      label: "Connected VA (Motor)",
      formula: is3P ? "VA = √3 × V(L-L) × FLA" : "VA = V × FLA",
      substitution: is3P
        ? `= 1.732 × ${operatingVoltage} × ${fmt((flaPerUnit || 0) * qty, 2)}`
        : `= ${operatingVoltage} × ${fmt((flaPerUnit || 0) * qty, 2)}`,
      result: `${fmt(connectedVA, 1)} VA`
    });

    const fla = (flaPerUnit || 0) * qty;
    steps.push({
      label: "Branch Breaker (AT)",
      formula: "AT = NextStandard(FLA × 2.50)",
      substitution: `= NextStandard(${fmt(fla, 2)} × 2.50) = NextStandard(${fmt(fla * 2.5, 2)})`,
      result: `${getNextBreaker(fla * 2.5)} AT`
    });
  } else {
    const unitVA = Number(load.unitVA) || 0;
    const connectedVA = unitVA * qty;
    steps.push({
      label: "Connected VA",
      formula: "VA = Unit VA × Qty",
      substitution: `= ${unitVA} × ${qty}`,
      result: `${fmt(connectedVA, 1)} VA`
    });

    const demandFactor = computeDemandFactor(load, connectedVA);
    const demandVA = connectedVA * demandFactor;
    if (demandFactor !== 1) {
      steps.push({
        label: "Demand VA",
        formula: "Demand VA = Connected VA × DF",
        substitution: `= ${fmt(connectedVA, 1)} × ${fmt(demandFactor * 100, 0)}%`,
        result: `${fmt(demandVA, 1)} VA`
      });
    }

    const current = is3P
      ? demandVA / (SQRT3 * panel.lineVoltage * THREE_PHASE_PF)
      : demandVA / operatingVoltage;
    steps.push({
      label: "Branch Current",
      formula: is3P ? "I = Demand VA ÷ (√3 × V(L-L) × PF)" : "I = Demand VA ÷ V",
      substitution: is3P
        ? `= ${fmt(demandVA, 1)} ÷ (1.732 × ${panel.lineVoltage} × 0.85)`
        : `= ${fmt(demandVA, 1)} ÷ ${operatingVoltage}`,
      result: `${fmt(current, 2)} A`
    });

    steps.push({
      label: "Branch Breaker (AT)",
      formula: "AT = NextStandard(I × 1.25)",
      substitution: `= NextStandard(${fmt(current, 2)} × 1.25) = NextStandard(${fmt(current * 1.25, 2)})`,
      result: `${getNextBreaker(current * 1.25)} AT`
    });
  }

  return steps;
}

/**
 * Builds the Main CB / Main Feeder calculation steps for the whole panel,
 * shown with full formula + numeric substitution, matching standard PEC
 * 2017 / PEC 2017 430.62-style engineering calculation sheet presentation.
 */
export function buildMainCalculationSteps(summary, panel) {
  const steps = [];
  // Fire Pump loads are tapped ahead of the Main CB (PEC 2017 695.3) and are
  // excluded from the engine's aggregate calculations — exclude them here
  // too, so the displayed step-by-step math always matches the real
  // mainCBCurrent/mainWireCurrent results.
  const mainPanelLoads = summary.loads.filter((l) => l.type !== "fire_pump");

  if (panel.phase === 3) {
    const motorLoads = mainPanelLoads.filter((l) => l.isMotor);
    const subPanelFeeders = mainPanelLoads.filter(
      (l) => l.isSubPanelFeeder && l.precomputed && l.precomputed.highestMotorFLA
    );
    const highestMotorFLA = getHighestMotorFLA(mainPanelLoads);
    const largestMotorLoad = motorLoads.find((l) => l.fla === highestMotorFLA && l.pole !== "3P") || null;
    const motorFLACandidates = [
      ...motorLoads.filter((l) => l.pole !== "3P").map((l) => ({ label: l.description, fla: l.fla })),
      ...subPanelFeeders.map((l) => ({ label: l.description, fla: l.precomputed.highestMotorFLA }))
    ];

    const perLegCurrent = { A: 0, B: 0, C: 0 };
    let threePhaseCurrent = 0;
    const threePhaseLoads = [];
    mainPanelLoads.forEach((load) => {
      if (load === largestMotorLoad) return; // counted separately below
      if (load.precomputed && load.precomputed.currentByLeg) {
        perLegCurrent.A += load.precomputed.currentByLeg.A || 0;
        perLegCurrent.B += load.precomputed.currentByLeg.B || 0;
        perLegCurrent.C += load.precomputed.currentByLeg.C || 0;
        threePhaseCurrent += load.precomputed.currentByLeg.threePhase || 0;
        threePhaseLoads.push(load);
      } else if (load.pole === "3P") {
        threePhaseCurrent += load.current;
        threePhaseLoads.push(load);
      } else {
        const leg = load.phaseLeg || "A";
        perLegCurrent[leg] += load.current;
      }
    });
    const highest = Math.max(perLegCurrent.A, perLegCurrent.B, perLegCurrent.C);
    const highestLeg = Object.keys(perLegCurrent).find((k) => perLegCurrent[k] === highest) || "A";

    const subPanelCount = mainPanelLoads.filter((l) => l.isSubPanelFeeder).length;
    let panelCountDemandFactor = 1.0;
    if (subPanelCount > 10) panelCountDemandFactor = 0.65;
    else if (subPanelCount > 5) panelCountDemandFactor = 0.7;
    const baseTerm = (highest + threePhaseCurrent) * panelCountDemandFactor;

    steps.push({
      label: `Highest Per-Phase Current (Leg ${highestLeg})`,
      formula: "H = max(ΣI per leg, 1P/2P loads, excl. largest motor)",
      substitution: `= max(A: ${fmt(perLegCurrent.A)}, B: ${fmt(perLegCurrent.B)}, C: ${fmt(perLegCurrent.C)})`,
      result: `${fmt(highest)} A`
    });
    steps.push({
      label: "Highest Motor Load (FLA)",
      formula: "L = max(FLA, all motors incl. sub-panels)",
      substitution:
        motorFLACandidates.length > 0
          ? `= max(${motorFLACandidates.map((c) => fmt(c.fla, 1)).join(", ")})`
          : "= 0 (no motors on this panel)",
      result: `${fmt(highestMotorFLA)} A`
    });
    steps.push({
      label: "Total 3-Phase Current",
      formula: "I_3Φ = Σ I, 3-Pole loads (excl. largest motor)",
      substitution:
        threePhaseLoads.length > 0
          ? `= ${threePhaseLoads.map((l) => fmt(l.current3P, 2)).join(" + ")}`
          : "= 0 (no other 3-Pole loads besides the largest motor, counted above)",
      result: `${fmt(threePhaseCurrent)} A`
    });
    if (panelCountDemandFactor < 1.0) {
      steps.push({
        label: `Panel-Count Demand Factor (${subPanelCount} sub-panels)`,
        formula: subPanelCount > 10 ? "DF = 65% (>10 panels)" : "DF = 70% (>5 panels)",
        substitution: `= (${fmt(highest)} + ${fmt(threePhaseCurrent)}) × ${panelCountDemandFactor}`,
        result: `${fmt(baseTerm)} A`
      });
    }
    steps.push({
      label: "Main Feeder Current",
      formula: "I_wire = (H + I_3Φ + 25% × L) × 80%",
      substitution: `= (${fmt(highest)} + ${fmt(threePhaseCurrent)}${
        panelCountDemandFactor < 1.0 ? ` × ${panelCountDemandFactor}` : ""
      } + 0.25 × ${fmt(highestMotorFLA)}) × 0.8`,
      result: `${fmt(summary.mainWireCurrent)} A`
    });
    steps.push({
      label: "Main CB Current",
      formula: "I_cb = (H + I_3Φ + 200% × L) × 80%",
      substitution: `= (${fmt(highest)} + ${fmt(threePhaseCurrent)}${
        panelCountDemandFactor < 1.0 ? ` × ${panelCountDemandFactor}` : ""
      } + 2.00 × ${fmt(highestMotorFLA)}) × 0.8`,
      result: `${fmt(summary.mainCBCurrent)} A`
    });
  } else {
    const motorLoads = mainPanelLoads.filter((l) => l.isMotor);
    const subPanelFeeders = mainPanelLoads.filter(
      (l) => l.isSubPanelFeeder && l.precomputed && l.precomputed.highestMotorFLA
    );
    const largestMotorFLA = getHighestMotorFLA(mainPanelLoads);
    const totalLoadCurrents = summary.totalDemandVA / panel.lineVoltage;
    const motorFLACandidates = [
      ...motorLoads.filter((l) => l.pole !== "3P").map((l) => ({ label: l.description, fla: l.fla })),
      ...subPanelFeeders.map((l) => ({ label: l.description, fla: l.precomputed.highestMotorFLA }))
    ];

    const subPanelCount = mainPanelLoads.filter((l) => l.isSubPanelFeeder).length;
    let panelCountDemandFactor = 1.0;
    if (subPanelCount > 10) panelCountDemandFactor = 0.65;
    else if (subPanelCount > 5) panelCountDemandFactor = 0.7;
    const baseTerm = totalLoadCurrents * panelCountDemandFactor;

    steps.push({
      label: "Total Load Currents",
      formula: "ΣI = Total Demand VA ÷ V",
      substitution: `= ${fmt(summary.totalDemandVA, 1)} ÷ ${panel.lineVoltage}`,
      result: `${fmt(totalLoadCurrents)} A`
    });
    steps.push({
      label: "Largest Motor FLA",
      formula: "L = max(FLA, all motors incl. sub-panels)",
      substitution:
        motorFLACandidates.length > 0
          ? `= max(${motorFLACandidates.map((c) => fmt(c.fla, 1)).join(", ")})`
          : "= 0 (no motors on this panel)",
      result: `${fmt(largestMotorFLA)} A`
    });
    if (panelCountDemandFactor < 1.0) {
      steps.push({
        label: `Panel-Count Demand Factor (${subPanelCount} sub-panels)`,
        formula: subPanelCount > 10 ? "DF = 65% (>10 panels)" : "DF = 70% (>5 panels)",
        substitution: `= ${fmt(totalLoadCurrents)} × ${panelCountDemandFactor}`,
        result: `${fmt(baseTerm)} A`
      });
    }
    steps.push({
      label: "Main Feeder Current",
      formula: "I_wire = (ΣI + 25% × L) × 80%",
      substitution: `= (${fmt(totalLoadCurrents)}${
        panelCountDemandFactor < 1.0 ? ` × ${panelCountDemandFactor}` : ""
      } + 0.25 × ${fmt(largestMotorFLA)}) × 0.8`,
      result: `${fmt(summary.mainWireCurrent)} A`
    });
    steps.push({
      label: "Main CB Current",
      formula: "I_cb = (ΣI + 200% × L) × 80%",
      substitution: `= (${fmt(totalLoadCurrents)}${
        panelCountDemandFactor < 1.0 ? ` × ${panelCountDemandFactor}` : ""
      } + 2.00 × ${fmt(largestMotorFLA)}) × 0.8`,
      result: `${fmt(summary.mainCBCurrent)} A`
    });
  }

  steps.push({
    label: "Recommended Main CB",
    formula: "AT = NextStandard(I_cb)",
    substitution: `= NextStandard(${fmt(summary.mainCBCurrent)})`,
    result: `${summary.mainCBRecommended} AT`
  });

  return steps;
}

/**
 * Builds the same Fire Pump / Jockey Pump calculation breakdown shown in
 * the live preview (LoadForm.jsx) — Running FLA, Locked-Rotor Current,
 * OCPD, the Transformer-to-ATS and ATS-to-Controller wire/ground/conduit
 * segments, and the combined Main Controller/ATS breaker when a companion
 * pump exists — so the exact same math the user previewed before adding
 * the load is also what ends up in the DXF/Excel export, not just the
 * Schedule of Loads table row. Returns an array of {title, steps} blocks.
 */
export function buildPumpCalculationBlocks(load, allLoads, panel) {
  if (!load.isMotor || (load.type !== "fire_pump" && load.type !== "jockey_pump")) return [];

  const isFirePump = load.type === "fire_pump";
  const pole = load.pole || "3P";
  const is3P = pole === "3P";
  const lineVoltage = panel.lineVoltage;
  const phaseVoltage = panel.phaseVoltage;
  const operatingVoltage = is3P ? lineVoltage : phaseVoltage;
  const wireTemperature = panel.wireTemperature || DEFAULT_WIRE_TEMPERATURE;
  const hp = Number(load.hp);
  const qty = Number(load.quantity) || 1;
  const fmt = (n, d = 2) => Number(n).toFixed(d);

  const getRunningFLA = (hpVal, poleVal, qtyVal) => {
    const threePhase = poleVal === "3P";
    const v = threePhase ? lineVoltage : phaseVoltage;
    return threePhase
      ? getMotorFLA3P(hpVal, v) * qtyVal
      : (MOTOR_FLA_1P[hpVal] || 0) * (MOTOR_FLA_REFERENCE_VOLTAGE / v) * qtyVal;
  };

  const runningFLA = getRunningFLA(hp, pole, qty);
  const blocks = [];
  let breakerSize;

  if (isFirePump) {
    const codeLetter = load.codeLetter || DEFAULT_CODE_LETTER;
    const lockedRotor = getLockedRotorCurrent(hp, pole, operatingVoltage, codeLetter);
    breakerSize = getNextBreaker(lockedRotor.value);

    const atsSizingCurrent = runningFLA * 1.25;
    const atsWireResult = getWireWithSets(atsSizingCurrent, wireTemperature);
    const atsGroundSize = getGround(atsSizingCurrent);
    const atsConduitSize = getConduit(atsSizingCurrent, getWireCount(pole) * atsWireResult.sets + 1);

    const feederWireResult = getWireWithSets(breakerSize, wireTemperature);
    const feederGroundSize = getGround(breakerSize);
    const feederConduitSize = getConduit(breakerSize, getWireCount(pole) * feederWireResult.sets + 1);

    blocks.push({
      title: "Fire Pump — Running FLA / Locked-Rotor Current / OCPD",
      steps: [
        {
          label: "Running FLA",
          formula: is3P
            ? `FLA = Table[${hp} HP, ${operatingVoltage}V] × Qty`
            : `FLA = Table(${hp}HP, ${pole}) × (${MOTOR_FLA_REFERENCE_VOLTAGE}V / V) × Qty`,
          substitution: is3P
            ? `= ${getMotorFLA3P(hp, operatingVoltage)} × ${qty}`
            : `= ${MOTOR_FLA_1P[hp] || 0} × (${MOTOR_FLA_REFERENCE_VOLTAGE} / ${operatingVoltage}) × ${qty}`,
          result: `${fmt(runningFLA)} A`
        },
        {
          label: `Locked-Rotor Current — Code ${codeLetter}`,
          formula: is3P ? "I_LR = (kVA/hp × hp × 1000) / (√3 × V)" : "I_LR = (kVA/hp × hp × 1000) / V",
          substitution: is3P
            ? `= (${lockedRotor.kvaPerHp} × ${hp} × 1000) / (1.732 × ${operatingVoltage})`
            : `= (${lockedRotor.kvaPerHp} × ${hp} × 1000) / ${operatingVoltage}`,
          result: `${fmt(lockedRotor.value)} A`
        },
        {
          label: "OCPD (Breaker)",
          formula: "AT = NextStandard(I_LR)",
          substitution: `= NextStandard(${fmt(lockedRotor.value)})`,
          result: `${breakerSize} AT`
        }
      ]
    });

    blocks.push({
      title: "Transformer (Load Side) to ATS Fire Pump",
      steps: [
        {
          label: "Wire",
          formula:
            feederWireResult.sets > 1
              ? `Wire = ${feederWireResult.sets} Sets × NextStandardWire(AT ÷ ${feederWireResult.sets})`
              : "Wire = NextStandardWire(AT)",
          substitution:
            feederWireResult.sets > 1
              ? `= ${feederWireResult.sets} Sets × NextStandardWire(${breakerSize} ÷ ${feederWireResult.sets})`
              : `= NextStandardWire(${breakerSize})`,
          result: formatWireLabel(feederWireResult.wireSize, pole, feederWireResult.sets)
        },
        {
          label: "Ground",
          formula: "Ground = NextStandardGround(AT)",
          substitution: `= NextStandardGround(${breakerSize})`,
          result: feederGroundSize
        },
        {
          label: "Conduit",
          formula: "Conduit = NextStandardConduit(AT, conductor count)",
          substitution: `= NextStandardConduit(${breakerSize}, ${getWireCount(pole) * feederWireResult.sets + 1})`,
          result: feederConduitSize
        }
      ]
    });

    blocks.push({
      title: "ATS Fire Pump to Controller",
      steps: [
        {
          label: "Wire",
          formula:
            atsWireResult.sets > 1
              ? `Wire = ${atsWireResult.sets} Sets × NextStandardWire(1.25 × FLA ÷ ${atsWireResult.sets})`
              : "Wire = NextStandardWire(1.25 × FLA)",
          substitution:
            atsWireResult.sets > 1
              ? `= ${atsWireResult.sets} Sets × NextStandardWire(${fmt(atsSizingCurrent)} ÷ ${atsWireResult.sets})`
              : `= NextStandardWire(1.25 × ${fmt(runningFLA)})`,
          result: formatWireLabel(atsWireResult.wireSize, pole, atsWireResult.sets)
        },
        {
          label: "Ground",
          formula: "Ground = NextStandardGround(1.25 × FLA)",
          substitution: `= NextStandardGround(1.25 × ${fmt(runningFLA)})`,
          result: atsGroundSize
        },
        {
          label: "Conduit",
          formula: "Conduit = NextStandardConduit(1.25 × FLA, conductor count)",
          substitution: `= NextStandardConduit(1.25 × ${fmt(runningFLA)}, ${getWireCount(pole) * atsWireResult.sets + 1})`,
          result: atsConduitSize
        }
      ]
    });
  } else {
    const breakerSizingCurrent = runningFLA * 2.5;
    breakerSize = getNextBreaker(breakerSizingCurrent);
    const wireResult = getWireWithSets(breakerSize, wireTemperature);
    const groundSize = getGround(breakerSize);
    const conduitSize = getConduit(breakerSize, getWireCount(pole) * wireResult.sets + 1);

    blocks.push({
      title: "Jockey Pump — Running FLA / Breaker / Wire / Ground / Conduit",
      steps: [
        {
          label: "Running FLA",
          formula: is3P
            ? `FLA = Table[${hp} HP, ${operatingVoltage}V] × Qty`
            : `FLA = Table(${hp}HP, ${pole}) × (${MOTOR_FLA_REFERENCE_VOLTAGE}V / V) × Qty`,
          substitution: is3P
            ? `= ${getMotorFLA3P(hp, operatingVoltage)} × ${qty}`
            : `= ${MOTOR_FLA_1P[hp] || 0} × (${MOTOR_FLA_REFERENCE_VOLTAGE} / ${operatingVoltage}) × ${qty}`,
          result: `${fmt(runningFLA)} A`
        },
        {
          label: "Breaker",
          formula: "AT = NextStandard(2.5 × FLA)",
          substitution: `= NextStandard(2.5 × ${fmt(runningFLA)})`,
          result: `${breakerSize} AT`
        },
        {
          label: "Wire",
          formula:
            wireResult.sets > 1
              ? `Wire = ${wireResult.sets} Sets × NextStandardWire(AT ÷ ${wireResult.sets})`
              : "Wire = NextStandardWire(AT)",
          substitution: `= NextStandardWire(${breakerSize})`,
          result: formatWireLabel(wireResult.wireSize, pole, wireResult.sets)
        },
        {
          label: "Ground",
          formula: "Ground = NextStandardGround(AT)",
          substitution: `= NextStandardGround(${breakerSize})`,
          result: groundSize
        },
        {
          label: "Conduit",
          formula: "Conduit = NextStandardConduit(AT, conductor count)",
          substitution: `= NextStandardConduit(${breakerSize}, ${getWireCount(pole) * wireResult.sets + 1})`,
          result: conduitSize
        }
      ]
    });
  }

  return blocks;
}

/**
 * Builds the export-ready calculation sheet: just the panel-level Main CB /
 * Main Feeder derivation (Formula + Numeric Substitution + Result) — the
 * per-circuit breakdown is intentionally omitted here since the load table
 * itself already shows each circuit's FLA/Current/AT, and the Grand Total
 * row carries the panel-level values forward from the table into the same
 * column layout.
 */
export function buildExportCalculationSheet(summary, panel) {
  const pumpSheets = (summary.loads || [])
    .filter((l) => l.type === "fire_pump" || l.type === "jockey_pump")
    .map((l) => ({
      loadDescription: l.description,
      circuitNo: l.circuitNo,
      blocks: buildPumpCalculationBlocks(l, summary.loads, panel)
    }))
    .filter((sheet) => sheet.blocks.length > 0);

  return { mainSteps: buildMainCalculationSteps(summary, panel), pumpSheets };
}

/**
 * Builds the complete Fire Pump power system topology data — the dual
 * power sources (Normal/Transformer + Genset/Emergency), the ATS, the
 * Controller, and each pump's own branch off the Controller — for the
 * dedicated Fire Pump SLD. Standard NFPA 20 / PEC 2017 695.3 fire pump
 * arrangement: two independent sources feed a single ATS, the ATS feeds
 * the Controller at the combined rating, and the Controller branches out
 * to the Fire Pump and (if present) the Jockey Pump individually.
 * Returns null if no Fire Pump load exists on this panel.
 */
export function buildFirePumpSystemPayload(loads, panel) {
  const firePumpLoad = (loads || []).find((l) => l.type === "fire_pump" && l.isMotor && l.hp);
  if (!firePumpLoad) return null;

  const jockeyPumpLoad = (loads || []).find((l) => l.type === "jockey_pump" && l.isMotor && l.hp);
  const wireTemperature = panel.wireTemperature || DEFAULT_WIRE_TEMPERATURE;
  const pole = firePumpLoad.pole || "3P";

  // The ATS feeds BOTH the Fire Pump Controller and the Jockey Pump
  // Controller from the same bus, so it must be rated to carry their
  // combined capacity — not the Fire Pump's breaker alone. The Fire
  // Pump's locked-rotor-based breaker already represents its worst-case
  // starting surge; the Jockey Pump's own breaker is added on top of
  // that, then rounded up to the next standard size.
  const atsBreaker = jockeyPumpLoad
    ? getNextBreaker(firePumpLoad.breakerSize + jockeyPumpLoad.breakerSize)
    : firePumpLoad.breakerSize;

  // Normal (Transformer) and Genset (Emergency) to ATS: both independent
  // sources are sized identically — each must be able to carry the full
  // combined load on its own, since only one is ever active at a time.
  const sourceWireResult = getWireWithSets(atsBreaker, wireTemperature);
  const source = {
    breakerSize: atsBreaker,
    wireSize: sourceWireResult.wireSize,
    sets: sourceWireResult.sets,
    groundSize: getGround(atsBreaker),
    conduitSize: getConduit(atsBreaker, getWireCount(pole) * sourceWireResult.sets + 1)
  };

  // The ATS branches IMMEDIATELY into two separate, independently-rated
  // controllers — the Fire Pump Controller and the Jockey Pump Controller
  // — each sized to its own pump's own breaker, not a shared/combined
  // rating. Each controller feeds only its own pump directly below it.
  const controllerFor = (load) => ({
    description: load.description,
    pole: load.pole || "3P",
    breakerSize: load.breakerSize,
    wireSize: load.wireSize,
    groundSize: load.groundSize,
    conduitSize: load.conduitSize,
    sets: load.wireSets || 1
  });

  return {
    normalSource: { label: "NORMAL (TRANSFORMER)", ...source },
    gensetSource: { label: "GENSET (EMERGENCY)", ...source },
    firePumpController: controllerFor(firePumpLoad),
    jockeyPumpController: jockeyPumpLoad ? controllerFor(jockeyPumpLoad) : null
  };
}

/**
 * Builds the complete export payload for one panel — everything the DXF
 * generator and Excel exporter need (totals, Main CB/Feeder sizing, the
 * calculation sheet). Used for both single-panel and multi-panel exports,
 * so every panel in a project is represented identically regardless of how
 * many panels are being exported together.
 */
export function buildPanelExportPayload(projectName, panelMeta, summary) {
  const panelContext = {
    phase: summary.phase,
    lineVoltage: summary.lineVoltage,
    phaseVoltage: summary.phaseVoltage,
    wireTemperature: summary.wireTemperature
  };
  const calculationSheet = buildExportCalculationSheet(summary, panelContext);
  const firePumpSystem = buildFirePumpSystemPayload(summary.loads, panelContext);

  return {
    projectName,
    panelName: panelMeta.name,
    isMain: !!panelMeta.isMain,
    voltage: summary.voltage,
    phase: summary.phase,
    loads: summary.loads,
    totalQty: summary.totalQty,
    totalConnectedVA: summary.totalConnectedVA,
    totalDemandVA: summary.totalDemandVA,
    totalDemandCurrent: summary.totalDemandCurrent,
    mainCBCurrent: summary.mainCBCurrent,
    mainCBRecommended: summary.mainCBRecommended,
    mainKAIC: panelMeta.mainKAIC,
    mainBreakerType: panelMeta.mainBreakerType,
    feederConductor: summary.feederConductor,
    feederGround: summary.feederGround,
    feederConduit: summary.feederConduit,
    phaseLoadVA: summary.phaseLoadVA,
    currentByLeg: summary.currentByLeg,
    calculationSheet,
    firePumpSystem
  };
}
