import React, { useState, useMemo } from "react";
import LoadLibrary from "./LoadLibrary.jsx";
import {
  LOAD_TYPES,
  POLE_OPTIONS,
  PHASE_LEGS,
  HP_OPTIONS,
  KAIC_OPTIONS,
  BREAKER_TYPES,
  CODE_LETTER_OPTIONS,
  getLockedRotorCurrent,
  getNextBreaker,
  getWire,
  getGround,
  getConduit,
  getWireCount,
  getWireWithSets,
  formatWireLabel,
  getMotorFLA3P,
  MOTOR_FLA_1P,
  MOTOR_FLA_REFERENCE_VOLTAGE,
  DEFAULT_CODE_LETTER
} from "../utils/calculations.js";

const blankDraft = {
  description: "",
  location: "",
  type: "lighting",
  isMotor: false,
  hp: 0.5,
  quantity: 1,
  unitVA: "",
  pole: "1P",
  phaseLeg: "A",
  breakerType: "MCB",
  kaic: "10",
  remarks: ""
};

export default function LoadForm({
  voltage,
  phase,
  phaseVoltage,
  wireTemperature,
  existingLoads,
  onAddLoad,
  onDraftChange
}) {
  const [draft, setDraft] = useState(blankDraft);
  const [errors, setErrors] = useState({});
  const [showMore, setShowMore] = useState(false);
  const [showLibrary, setShowLibrary] = useState(false);

  const firePumpPreview = useMemo(() => {
    const isFirePump = draft.type === "fire_pump";
    const isJockeyPump = draft.type === "jockey_pump";
    if ((!isFirePump && !isJockeyPump) || !draft.isMotor || !draft.hp) return null;

    const pole = draft.pole || "3P";
    const is3P = pole === "3P";
    // Matches the real engine exactly: 3-phase loads use the panel's line
    // (L-L) voltage; 1P/2P loads use the panel's phase (L-N) voltage —
    // NOT the full line voltage, which would incorrectly scale down a
    // single-phase motor's FLA on a 400V/480V 3-phase panel.
    const operatingVoltage = is3P ? voltage : phaseVoltage;
    const hp = Number(draft.hp);
    const qty = Number(draft.quantity) || 1;
    const fmt = (n, d = 2) => Number(n).toFixed(d);

    const getRunningFLA = (hpVal, poleVal, qtyVal) => {
      const threePhase = poleVal === "3P";
      const v = threePhase ? voltage : phaseVoltage;
      return threePhase
        ? getMotorFLA3P(hpVal, v) * qtyVal
        : (MOTOR_FLA_1P[hpVal] || 0) * (MOTOR_FLA_REFERENCE_VOLTAGE / v) * qtyVal;
    };

    const runningFLA = getRunningFLA(hp, pole, qty);
    const steps = [];

    let breakerSize;

    if (isFirePump) {
      const codeLetter = draft.codeLetter || DEFAULT_CODE_LETTER;
      const lockedRotor = getLockedRotorCurrent(hp, pole, operatingVoltage, codeLetter);
      breakerSize = getNextBreaker(lockedRotor.value);

      // ATS (Fire Pump) to Controller: conductors, ground, and conduit are
      // all sized from the same basis — 125% of running FLA — independent
      // of the OCPD's locked-rotor rating. Once that current reaches the
      // max single-conductor ampacity, it splits into multiple sets.
      const atsSizingCurrent = runningFLA * 1.25;
      const atsWireResult = getWireWithSets(atsSizingCurrent, wireTemperature);
      const atsWireSize = atsWireResult.wireSize;
      const atsSets = atsWireResult.sets;
      const atsGroundSize = getGround(atsSizingCurrent);
      const atsConduitSize = getConduit(atsSizingCurrent, getWireCount(pole) * atsSets + 1);

      // Transformer (load side) to ATS Fire Pump: standard PEC convention —
      // wire, ground, and conduit are all sized directly from the
      // calculated OCPD (breaker) rating, same as an ordinary feeder.
      const feederWireResult = getWireWithSets(breakerSize, wireTemperature);
      const feederWireSize = feederWireResult.wireSize;
      const feederSets = feederWireResult.sets;
      const feederGroundSize = getGround(breakerSize);
      const feederConduitSize = getConduit(breakerSize, getWireCount(pole) * feederSets + 1);

      steps.push(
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
        },
        { section: "Transformer (Load Side) to ATS Fire Pump" },
        {
          label: "Wire",
          formula:
            feederSets > 1
              ? `Wire = ${feederSets} Sets × NextStandardWire(AT ÷ ${feederSets})`
              : "Wire = NextStandardWire(AT)",
          substitution:
            feederSets > 1
              ? `= ${feederSets} Sets × NextStandardWire(${breakerSize} ÷ ${feederSets})`
              : `= NextStandardWire(${breakerSize})`,
          result: formatWireLabel(feederWireSize, pole, feederSets)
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
          substitution: `= NextStandardConduit(${breakerSize}, ${getWireCount(pole) * feederSets + 1})`,
          result: feederConduitSize
        },
        { section: "ATS Fire Pump to Controller" },
        {
          label: "Wire",
          formula:
            atsSets > 1
              ? `Wire = ${atsSets} Sets × NextStandardWire(1.25 × FLA ÷ ${atsSets})`
              : "Wire = NextStandardWire(1.25 × FLA)",
          substitution:
            atsSets > 1
              ? `= ${atsSets} Sets × NextStandardWire(${fmt(atsSizingCurrent)} ÷ ${atsSets})`
              : `= NextStandardWire(1.25 × ${fmt(runningFLA)})`,
          result: formatWireLabel(atsWireSize, pole, atsSets)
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
          substitution: `= NextStandardConduit(1.25 × ${fmt(runningFLA)}, ${getWireCount(pole) * atsSets + 1})`,
          result: atsConduitSize
        }
      );
    } else {
      // Jockey Pump — a normal motor branch circuit (PEC 695.5(B) exempts
      // pressure-maintenance pumps from the Fire Pump's locked-rotor
      // OCPD rule), so it follows the standard 250%-of-FLA motor formula.
      const breakerSizingCurrent = runningFLA * 2.5;
      breakerSize = getNextBreaker(breakerSizingCurrent);
      const wireResult = getWireWithSets(breakerSize, wireTemperature);
      const groundSize = getGround(breakerSize);
      const conduitSize = getConduit(breakerSize, getWireCount(pole) * wireResult.sets + 1);

      steps.push(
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
      );
    }

    return { operatingVoltage, isThreePhase: is3P, isFirePump, steps };
  }, [
    draft.type,
    draft.isMotor,
    draft.hp,
    draft.pole,
    draft.codeLetter,
    draft.quantity,
    voltage,
    wireTemperature,
    existingLoads
  ]);

  function updateDraft(field, value) {
    setDraft((prev) => {
      const next = { ...prev, [field]: value };
      if (onDraftChange) onDraftChange(next);
      return next;
    });
  }

  function handlePoleChange(value, baseDraft) {
    // A 3-Pole (3Φ) load doesn't sit on a single leg — it draws from all
    // three. Switching to/from 3P clears or restores the phase-leg field
    // to match, exactly like a real panel schedule entry.
    if (value === "3P") {
      return { ...baseDraft, pole: value, phaseLeg: "3P" };
    }
    if (baseDraft.pole === "3P" && value !== "3P") {
      return { ...baseDraft, pole: value, phaseLeg: "A" };
    }
    return { ...baseDraft, pole: value };
  }

  function validateDraft(candidate) {
    const next = {};
    if (!candidate.description.trim()) next.description = "Description is required.";
    if (!candidate.quantity || Number(candidate.quantity) <= 0)
      next.quantity = "Quantity must be greater than 0.";
    if (!candidate.isMotor && (!candidate.unitVA || Number(candidate.unitVA) <= 0))
      next.unitVA = "Unit load (VA) must be greater than 0 for non-motor loads.";
    if (candidate.isMotor && !candidate.hp) next.hp = "Select a horsepower rating.";
    return next;
  }

  function submitLoad(candidate) {
    const validationErrors = validateDraft(candidate);
    setErrors(validationErrors);
    if (Object.keys(validationErrors).length > 0) return false;

    onAddLoad({
      description: candidate.description.trim(),
      location: candidate.location.trim(),
      type: candidate.type,
      isMotor: !!candidate.isMotor,
      hp: candidate.isMotor ? Number(candidate.hp) : null,
      quantity: Number(candidate.quantity),
      unitVA: candidate.isMotor ? 0 : Number(candidate.unitVA),
      pole: candidate.pole,
      phaseLeg: candidate.pole === "3P" ? "3P" : candidate.phaseLeg,
      breakerType: candidate.breakerType,
      kaic: candidate.kaic,
      codeLetter: candidate.codeLetter,
      remarks: candidate.remarks.trim()
    });
    return true;
  }

  function handleSubmit(e) {
    e.preventDefault();
    const succeeded = submitLoad(draft);
    if (succeeded) {
      const reset = { ...blankDraft, type: draft.type, location: draft.location, pole: draft.pole };
      setDraft(reset);
      if (onDraftChange) onDraftChange(null);
    }
  }

  function handleQuickAdd(preset) {
    // Pole is never inferred from the panel's phase configuration — an ACU,
    // pump, or any other motor preset stays whatever pole the preset
    // explicitly declares (or 2P by default, matching common PH practice
    // for single circuits run at 230V Line-to-Line). The user can change
    // 1P/2P/3P afterward directly in the Schedule of Loads table.
    const candidate = {
      ...blankDraft,
      description: preset.label,
      type: preset.type,
      quantity: preset.quantity,
      unitVA: preset.unitVA || "",
      isMotor: !!preset.isMotor,
      hp: preset.hp || 0.5,
      pole: preset.pole || "2P",
      phaseLeg: preset.pole === "3P" ? "3P" : "A"
    };
    submitLoad(candidate);
  }

  return (
    <section className="card">
      <div className="card__title-row">
        <h2 className="card__title">Add Load</h2>
        <button type="button" className="btn-secondary" onClick={() => setShowLibrary(true)}>
          📋 Browse Load Library
        </button>
      </div>
      <p className="helper-text" style={{ marginTop: "-0.5rem", marginBottom: "0.85rem" }}>
        Browse the Load Schedule Library for common presets, or fill in the form below for a
        custom circuit. Motor-type loads (pumps, aircon) size automatically from PEC 2017 motor
        FLA tables. Edit any detail afterward in the table.
      </p>

      {showLibrary && (
        <LoadLibrary
          onClose={() => setShowLibrary(false)}
          onAdd={(item) => {
            handleQuickAdd(item);
          }}
        />
      )}

      <div className="card__title-row">
        <h2 className="card__title">Add Custom Load Item</h2>
        <button type="button" className="btn-link" onClick={() => setShowMore((prev) => !prev)}>
          {showMore ? "Hide breaker type & remarks" : "Show breaker type & remarks"}
        </button>
      </div>

      <form onSubmit={handleSubmit}>
        <div className="grid grid--5 load-form">
          <div className="field field--span2">
            <label htmlFor="description">Description</label>
            <input
              id="description"
              type="text"
              value={draft.description}
              onChange={(e) => updateDraft("description", e.target.value)}
              placeholder="e.g. LED Downlight, Outlet, Pump"
            />
            {errors.description && <span className="field__error">{errors.description}</span>}
          </div>

          <div className="field">
            <label htmlFor="type">Load Type</label>
            <select id="type" value={draft.type} onChange={(e) => updateDraft("type", e.target.value)}>
              {LOAD_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="quantity">Quantity</label>
            <input
              id="quantity"
              type="number"
              min="1"
              step="1"
              value={draft.quantity}
              onChange={(e) => updateDraft("quantity", e.target.value)}
            />
            {errors.quantity && <span className="field__error">{errors.quantity}</span>}
          </div>

          <div className="field field--checkbox">
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={draft.isMotor}
                onChange={(e) => updateDraft("isMotor", e.target.checked)}
              />
              Motor Load
            </label>
          </div>
        </div>

        <div className="grid grid--5 load-form" style={{ marginTop: "1rem" }}>
          {draft.isMotor ? (
            <div className="field">
              <label htmlFor="hp">Horsepower (HP)</label>
              <select id="hp" value={draft.hp} onChange={(e) => updateDraft("hp", e.target.value)}>
                {HP_OPTIONS.map((hp) => (
                  <option key={hp} value={hp}>
                    {hp} HP
                  </option>
                ))}
              </select>
              {errors.hp && <span className="field__error">{errors.hp}</span>}
            </div>
          ) : (
            <div className="field">
              <label htmlFor="unitVA">Unit Load (VA)</label>
              <input
                id="unitVA"
                type="number"
                min="0"
                step="1"
                value={draft.unitVA}
                onChange={(e) => updateDraft("unitVA", e.target.value)}
                placeholder="e.g. 100"
              />
              {errors.unitVA && <span className="field__error">{errors.unitVA}</span>}
            </div>
          )}

          {draft.type === "fire_pump" && draft.isMotor && (
            <div className="field">
              <label htmlFor="codeLetterMain">Motor Code Letter (PEC 2017 430.7(B))</label>
              <select
                id="codeLetterMain"
                value={draft.codeLetter || "G"}
                onChange={(e) => updateDraft("codeLetter", e.target.value)}
              >
                {CODE_LETTER_OPTIONS.map((letter) => (
                  <option key={letter} value={letter}>
                    {letter}
                  </option>
                ))}
              </select>
              <span className="field__hint">Use motor nameplate letter if known — default "G".</span>
            </div>
          )}

          {firePumpPreview && (
            <div className="fire-pump-preview">
              <div className="fire-pump-preview__title">
                Live Calculation Preview — {firePumpPreview.isFirePump ? "Fire Pump" : "Jockey Pump"} (
                {firePumpPreview.operatingVoltage}V
                {firePumpPreview.isThreePhase ? ", 3Φ" : ""}, {wireTemperature}°C wire)
              </div>
              {firePumpPreview.steps.map((step, idx) =>
                step.section ? (
                  <div className="fire-pump-preview__section" key={idx}>
                    {step.section}
                  </div>
                ) : (
                  <div className="calc-step" key={idx}>
                    <div className="calc-step__label">{step.label}</div>
                    <div className="calc-step__formula">{step.formula}</div>
                    <div className="calc-step__sub">{step.substitution}</div>
                    <div className="calc-step__result">{step.result}</div>
                  </div>
                )
              )}
            </div>
          )}

          <div className="field">
            <label htmlFor="pole">Pole</label>
            <select
              id="pole"
              value={draft.pole}
              onChange={(e) =>
                setDraft((prev) => {
                  const next = handlePoleChange(e.target.value, prev);
                  if (onDraftChange) onDraftChange(next);
                  return next;
                })
              }
            >
              {POLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {draft.pole !== "3P" && (
            <div className="field">
              <label htmlFor="phaseLeg">Phase Leg</label>
              <select
                id="phaseLeg"
                value={draft.phaseLeg}
                onChange={(e) => updateDraft("phaseLeg", e.target.value)}
              >
                {PHASE_LEGS.map((leg) => (
                  <option key={leg} value={leg}>
                    Phase {leg}
                  </option>
                ))}
              </select>
            </div>
          )}

          {showMore && (
            <>
              <div className="field">
                <label htmlFor="breakerType">Breaker Type</label>
                <select
                  id="breakerType"
                  value={draft.breakerType}
                  onChange={(e) => updateDraft("breakerType", e.target.value)}
                >
                  {BREAKER_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="kaic">KAIC Rating</label>
                <select id="kaic" value={draft.kaic} onChange={(e) => updateDraft("kaic", e.target.value)}>
                  {KAIC_OPTIONS.map((k) => (
                    <option key={k} value={k}>
                      {k} kA
                    </option>
                  ))}
                </select>
              </div>

              <div className="field field--span2">
                <label htmlFor="remarks">Remarks</label>
                <input
                  id="remarks"
                  type="text"
                  value={draft.remarks}
                  onChange={(e) => updateDraft("remarks", e.target.value)}
                  placeholder="e.g. Dedicated circuit, GFCI required"
                />
              </div>
            </>
          )}

          <div className="field field--button">
            <button type="submit" className="btn btn--primary">
              + Add Load
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
