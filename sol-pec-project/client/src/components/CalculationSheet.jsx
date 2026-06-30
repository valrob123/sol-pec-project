import React from "react";
import { buildMainCalculationSteps } from "../utils/calculations.js";

function StepRow({ step }) {
  return (
    <div className="calc-step">
      <div className="calc-step__label">{step.label}</div>
      <div className="calc-step__formula">{step.formula}</div>
      <div className="calc-step__sub">{step.substitution}</div>
      <div className="calc-step__result">{step.result}</div>
    </div>
  );
}

export default function CalculationSheet({ panel, summary }) {
  const panelContext = {
    phase: panel.phase,
    lineVoltage: panel.lineVoltage,
    phaseVoltage: panel.phaseVoltage
  };

  const mainSteps = summary.loads.length > 0 ? buildMainCalculationSteps(summary, panelContext) : [];

  return (
    <aside className="calc-sheet">
      <div className="calc-sheet__header">
        <span className="calc-sheet__eyebrow">Live Engineering Calculation</span>
        <h2 className="calc-sheet__title">Main CB &amp; Feeder Sheet</h2>
      </div>

      <div className="calc-sheet__paper">
        <section className="calc-section">
          <h3 className="calc-section__title">Main CB &amp; Feeder — Panel Total</h3>
          {mainSteps.length > 0 ? (
            mainSteps.map((step, idx) => <StepRow key={idx} step={step} />)
          ) : (
            <p className="calc-sheet__empty">
              Add at least one load to compute the Main CB and Main Feeder sizing — the formula
              and substitution will update here live as loads are added or removed.
            </p>
          )}
        </section>

        {summary.loads.length > 0 && (
          <div className="calc-sheet__final">
            <span className="calc-sheet__final-label">Main CB</span>
            <span className="calc-sheet__final-value">{summary.mainCBRecommended} AT</span>
          </div>
        )}
      </div>
    </aside>
  );
}
