import React, { useState } from "react";
import { exportToDXF } from "../services/api.js";
import { exportToExcel } from "../utils/excelExport.js";
import { getWireCount } from "../utils/calculations.js";

function StatCard({ label, value, unit, highlight }) {
  return (
    <div className={`stat-card ${highlight ? "stat-card--highlight" : ""}`}>
      <span className="stat-card__label">{label}</span>
      <span className="stat-card__value">
        {value}
        {unit && <span className="stat-card__unit"> {unit}</span>}
      </span>
    </div>
  );
}

export default function SummaryPanel({
  summary,
  projectName,
  panelName,
  loads,
  mainKAIC,
  mainBreakerType,
  allPanelExports,
  panelCount,
  skippedPanelNames
}) {
  const [isExporting, setIsExporting] = useState(false);
  const [isExportingExcel, setIsExportingExcel] = useState(false);
  const [exportError, setExportError] = useState("");
  const disabled = !loads.length;

  async function handleExportDXF() {
    setExportError("");
    if (!allPanelExports.length) {
      setExportError("No panel has any load items yet — add at least one load before exporting.");
      return;
    }
    setIsExporting(true);
    try {
      await exportToDXF({ projectName, panels: allPanelExports });
    } catch (err) {
      setExportError(err.message || "DXF export failed.");
    } finally {
      setIsExporting(false);
    }
  }

  async function handleExportExcel() {
    setExportError("");
    if (!allPanelExports.length) {
      setExportError("No panel has any load items yet — add at least one load before exporting.");
      return;
    }
    setIsExportingExcel(true);
    try {
      await exportToExcel({ projectName, panels: allPanelExports });
    } catch (err) {
      setExportError(err.message || "Excel export failed.");
    } finally {
      setIsExportingExcel(false);
    }
  }

  const feederLineCount = getWireCount(summary.phase === 3 ? "3P" : "1P");
  const feederLabel =
    summary.feederConductor.sets > 1
      ? `${summary.feederConductor.sets} sets of ${feederLineCount}-${summary.feederConductor.size}`
      : `${feederLineCount} - ${summary.feederConductor.size}`;

  return (
    <section className="card">
      <h2 className="card__title">Panel Summary &amp; Main Protective Device</h2>
      <div className="grid grid--4">
        <StatCard
          label="Total Connected Load"
          value={summary.totalConnectedVA.toLocaleString(undefined, { maximumFractionDigits: 0 })}
          unit="VA"
        />
        <StatCard
          label="Total Demand Load"
          value={summary.totalDemandVA.toLocaleString(undefined, { maximumFractionDigits: 0 })}
          unit="VA"
        />
        <StatCard
          label="Total Demand Current"
          value={summary.totalDemandCurrent.toFixed(2)}
          unit="A"
        />
        <StatCard label="Main CB" value={summary.mainCBRecommended} unit="AT" highlight />
      </div>

      <div className="grid grid--4" style={{ marginTop: "1rem" }}>
        <StatCard label="Main Breaker Type" value={mainBreakerType} />
        <StatCard label="Main KAIC Rating" value={mainKAIC} unit="kA" />
        <StatCard label="Main Feeder Wire" value={feederLabel} />
        <StatCard label="Main Feeder Ground" value={summary.feederGround} />
      </div>

      <div className="grid grid--2" style={{ marginTop: "1rem" }}>
        <StatCard label="Main Feeder Conduit" value={summary.feederConduit} />
        <StatCard label="Main CB Sizing Current" value={summary.mainCBCurrent.toFixed(2)} unit="A" />
      </div>

      <p className="helper-text" style={{ marginTop: "1rem" }}>
        {summary.phase === 3 ? (
          <>
            Main CB = 1.732 × (Highest Per-Phase Current) + 200% × (Highest Motor Load FLA) +
            3-Phase Current. The largest motor's own current is excluded from the Per-Phase
            Current and 3-Phase Current terms to avoid double-counting it — its contribution is
            fully represented by the 200% term instead. Main Feeder Wire uses the same formula
            with a 25% motor multiplier instead of 200%.
          </>
        ) : (
          <>
            Main CB = Total Load Currents + 1.50 × Largest Motor FLA. Main Feeder Wire = Total Load
            Currents + 0.25 × Largest Motor FLA, per PEC 2017 Rule 4.30.
          </>
        )}
      </p>

      <div className="export-actions">
        <button
          type="button"
          className="btn btn--secondary"
          onClick={handleExportExcel}
          disabled={disabled || isExportingExcel}
        >
          {isExportingExcel
            ? "Generating Excel…"
            : panelCount > 1
            ? `Export Excel — All ${panelCount} Panels`
            : "Export Excel (.xlsx)"}
        </button>
        <button
          type="button"
          className="btn btn--secondary"
          onClick={handleExportDXF}
          disabled={disabled || isExporting}
        >
          {isExporting
            ? "Generating DXF…"
            : panelCount > 1
            ? `Export DXF — All ${panelCount} Panels`
            : "Export DXF (AutoCAD)"}
        </button>
      </div>

      {exportError && <p className="field__error">{exportError}</p>}
      {disabled && <p className="helper-text">Add at least one load item to enable export.</p>}
      {skippedPanelNames && skippedPanelNames.length > 0 && (
        <p className="helper-text">
          Skipped from export (no loads yet): {skippedPanelNames.join(", ")}
        </p>
      )}
    </section>
  );
}
