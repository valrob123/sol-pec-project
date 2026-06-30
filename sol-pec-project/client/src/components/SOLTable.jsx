import React, { useState } from "react";
import {
  formatWireLabel,
  getPoleChangeUpdates,
  HP_OPTIONS,
  BREAKER_TYPES,
  KAIC_OPTIONS
} from "../utils/calculations.js";

const PHASE_LEGS = ["A", "B", "C"];
const POLE_VALUES = ["1P", "2P", "3P"];

export default function SOLTable({ loads, phase, currentByLeg, onRemoveLoad, onUpdateLoad, onViewSubPanel }) {
  const [showAllColumns, setShowAllColumns] = useState(true);
  const isThreePhase = phase === 3;

  function handlePoleChange(load, newPole) {
    onUpdateLoad(load.id, getPoleChangeUpdates(load, newPole));
  }

  if (!loads.length) {
    return (
      <section className="card">
        <h2 className="card__title">Schedule of Loads</h2>
        <p className="empty-state">No load items yet. Add a load item above to begin.</p>
      </section>
    );
  }

  return (
    <section className="card">
      <div className="card__title-row">
        <h2 className="card__title">Schedule of Loads</h2>
        <button type="button" className="btn-link" onClick={() => setShowAllColumns((p) => !p)}>
          {showAllColumns ? "Show compact view" : "Show full circuit detail"}
        </button>
      </div>

      <p className="helper-text" style={{ marginBottom: "0.85rem" }}>
        Every field below is editable in place — click into a cell to change it, no need to
        remove and re-add a circuit.
        {isThreePhase &&
          " For 3-phase panels, use the Phase column to assign or reassign which leg (A/B/C) each circuit sits on; 3-Pole (3Φ) loads draw on all three legs and can't be pinned to a single one."}
      </p>

      <div className="table-wrapper">
        <table className="sol-table">
          <thead>
            <tr>
              <th rowSpan={2}>Ckt #</th>
              <th rowSpan={2}>Description</th>
              <th rowSpan={2}>Qty</th>
              <th rowSpan={2}>HP</th>
              <th rowSpan={2}>VA</th>
              {showAllColumns && (
                <>
                  <th rowSpan={2}>Voltage</th>
                  {isThreePhase && <th rowSpan={2}>Phase</th>}
                  {isThreePhase ? (
                    <th colSpan={4} className="sol-table__group-header">
                      AMPERE
                    </th>
                  ) : (
                    <th rowSpan={2}>AMP</th>
                  )}
                  <th colSpan={4} className="sol-table__group-header">
                    OCPD
                  </th>
                  <th rowSpan={2}>Wire</th>
                  <th rowSpan={2}>Ground</th>
                  <th rowSpan={2}>Conduit</th>
                  <th rowSpan={2}>Remarks</th>
                </>
              )}
              <th rowSpan={2} aria-label="Actions"></th>
            </tr>
            {showAllColumns && (
              <tr>
                {isThreePhase && (
                  <>
                    <th>AN</th>
                    <th>BN</th>
                    <th>CN</th>
                    <th>3-PH</th>
                  </>
                )}
                <th>AT</th>
                <th>KAIC</th>
                <th>Type</th>
                <th>Pole</th>
              </tr>
            )}
          </thead>
          <tbody>
            {loads.map((load) => (
              <tr key={load.id} className={load.isSubPanelFeeder ? "sol-table__row--feeder" : ""}>
                <td>{load.circuitNo}</td>
                <td>
                  {load.isSubPanelFeeder ? (
                    <span className="feeder-badge" title={load.remarks}>
                      ⏚ {load.description}
                    </span>
                  ) : (
                    <input
                      type="text"
                      className="cell-input cell-input--wide"
                      value={load.description}
                      onChange={(e) => onUpdateLoad(load.id, { description: e.target.value })}
                      aria-label="Description"
                    />
                  )}
                </td>
                <td>
                  {load.isSubPanelFeeder ? (
                    "—"
                  ) : (
                    <input
                      type="number"
                      min="1"
                      step="1"
                      className="cell-input cell-input--narrow"
                      value={load.quantity}
                      onChange={(e) => onUpdateLoad(load.id, { quantity: Number(e.target.value) || 1 })}
                      aria-label="Quantity"
                    />
                  )}
                </td>
                <td>
                  {load.isSubPanelFeeder ? (
                    "—"
                  ) : load.isMotor ? (
                    <select
                      className="cell-select"
                      value={load.hp}
                      onChange={(e) => onUpdateLoad(load.id, { hp: Number(e.target.value) })}
                      aria-label="Horsepower"
                    >
                      {HP_OPTIONS.map((hp) => (
                        <option key={hp} value={hp}>
                          {hp} HP
                        </option>
                      ))}
                    </select>
                  ) : (
                    "—"
                  )}
                </td>
                <td>
                  {load.isSubPanelFeeder || load.isMotor ? (
                    Number(load.connectedVA).toLocaleString(undefined, { maximumFractionDigits: 1 })
                  ) : (
                    <input
                      type="number"
                      min="0"
                      step="1"
                      className="cell-input cell-input--narrow"
                      value={load.unitVA}
                      onChange={(e) => onUpdateLoad(load.id, { unitVA: Number(e.target.value) || 0 })}
                      aria-label="Unit VA (multiplied by Qty to get Connected VA)"
                      title="Unit VA — multiplied by Qty to get Connected VA"
                    />
                  )}
                </td>
                {showAllColumns && (
                  <>
                    <td>{load.voltageLabel}</td>
                    {isThreePhase && (
                      <td>
                        {load.pole === "3P" ? (
                          <span className="phase-chip phase-chip--3P">3Φ</span>
                        ) : (
                          <select
                            className="cell-select"
                            value={load.phaseLeg || "A"}
                            onChange={(e) => onUpdateLoad(load.id, { phaseLeg: e.target.value })}
                            aria-label={`Phase leg for ${load.description}`}
                          >
                            {PHASE_LEGS.map((leg) => (
                              <option key={leg} value={leg}>
                                {leg}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                    )}
                    {isThreePhase ? (
                      <>
                        <td>{load.currentA > 0 ? load.currentA.toFixed(2) : "—"}</td>
                        <td>{load.currentB > 0 ? load.currentB.toFixed(2) : "—"}</td>
                        <td>{load.currentC > 0 ? load.currentC.toFixed(2) : "—"}</td>
                        <td>{load.current3P > 0 ? load.current3P.toFixed(2) : "—"}</td>
                      </>
                    ) : (
                      <td>{load.current.toFixed(2)}</td>
                    )}
                    <td>{load.breakerSize} AT</td>
                    <td>
                      {load.isSubPanelFeeder ? (
                        `${load.kaic} kA`
                      ) : (
                        <select
                          className="cell-select"
                          value={load.kaic}
                          onChange={(e) => onUpdateLoad(load.id, { kaic: e.target.value })}
                          aria-label="KAIC rating"
                        >
                          {KAIC_OPTIONS.map((k) => (
                            <option key={k} value={k}>
                              {k} kA
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td>
                      {load.isSubPanelFeeder ? (
                        load.breakerType
                      ) : (
                        <select
                          className="cell-select"
                          value={load.breakerType}
                          onChange={(e) => onUpdateLoad(load.id, { breakerType: e.target.value })}
                          aria-label="Breaker type"
                        >
                          {BREAKER_TYPES.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td>
                      {load.isSubPanelFeeder ? (
                        load.pole
                      ) : (
                        <select
                          className="cell-select"
                          value={load.pole}
                          onChange={(e) => handlePoleChange(load, e.target.value)}
                          aria-label={`Pole for ${load.description}`}
                        >
                          {POLE_VALUES.map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td>{formatWireLabel(load.wireSize, load.pole, load.wireSets || 1)}</td>
                    <td>{load.groundSize}</td>
                    <td>{load.conduitSize}</td>
                    <td>
                      {load.isSubPanelFeeder ? (
                        load.remarks || "—"
                      ) : (
                        <input
                          type="text"
                          className="cell-input cell-input--wide"
                          value={load.remarks || ""}
                          onChange={(e) => onUpdateLoad(load.id, { remarks: e.target.value })}
                          placeholder="—"
                          aria-label="Remarks"
                        />
                      )}
                    </td>
                  </>
                )}
                <td>
                  {load.isSubPanelFeeder ? (
                    <button
                      type="button"
                      className="btn btn--secondary btn--small"
                      onClick={() => onViewSubPanel(load.subPanelId)}
                    >
                      View Panel
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn--danger btn--small"
                      onClick={() => onRemoveLoad(load.id)}
                      aria-label={`Remove ${load.description}`}
                    >
                      Remove
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {isThreePhase && (
        <div className="phase-balance">
          <h3 className="phase-balance__title">Three-Phase Load Balancing (Demand Current per Leg)</h3>
          <div className="grid grid--3">
            {["A", "B", "C"].map((leg) => (
              <div key={leg} className="stat-card">
                <span className="stat-card__label">Phase {leg}</span>
                <span className="stat-card__value">
                  {currentByLeg[leg].toFixed(2)}
                  <span className="stat-card__unit"> A</span>
                </span>
              </div>
            ))}
          </div>
          {currentByLeg.threePhase > 0 && (
            <div className="grid grid--3" style={{ marginTop: "0.6rem" }}>
              <div className="stat-card">
                <span className="stat-card__label">3-Phase (3Φ) Loads</span>
                <span className="stat-card__value">
                  {currentByLeg.threePhase.toFixed(2)}
                  <span className="stat-card__unit"> A</span>
                </span>
              </div>
            </div>
          )}
          <p className="helper-text" style={{ marginTop: "0.6rem" }}>
            3-Pole (3Φ) loads draw this same current on all three legs simultaneously, so they're
            kept separate above rather than folded into A/B/C. For best balance, try to keep the
            three leg currents close to each other — use the Phase column to move loads between
            legs.
          </p>
        </div>
      )}
    </section>
  );
}
