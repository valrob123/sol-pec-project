import React from "react";
import { SYSTEM_VOLTAGE_OPTIONS, WIRE_TEMPERATURE_OPTIONS, BREAKER_TYPES, KAIC_OPTIONS } from "../utils/calculations.js";

export default function PanelSettings({
  voltage,
  phase,
  systemVoltage,
  onSystemVoltageChange,
  wireTemperature,
  onWireTemperatureChange,
  mainBreakerType,
  setMainBreakerType,
  mainKAIC,
  setMainKAIC
}) {
  return (
    <div className="grid grid--2">
      <div className="field">
        <label htmlFor="voltage">Voltage System</label>
        <select id="voltage" value={systemVoltage} onChange={(e) => onSystemVoltageChange(e.target.value)}>
          {SYSTEM_VOLTAGE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <span className="field__hint field__hint--confirm">
          ✓ {voltage}V, {phase}-Phase
        </span>
      </div>
      <div className="field">
        <label htmlFor="wireTemperature">Wire Temperature Rating</label>
        <select
          id="wireTemperature"
          value={wireTemperature}
          onChange={(e) => onWireTemperatureChange(e.target.value)}
        >
          {WIRE_TEMPERATURE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <span className="field__hint">
          Must match the actual insulation type being installed — using the wrong rating here
          is a real safety risk (insulation overheating).
        </span>
      </div>
      <div className="field">
        <label htmlFor="mainBreakerType">Main Breaker Type</label>
        <select id="mainBreakerType" value={mainBreakerType} onChange={(e) => setMainBreakerType(e.target.value)}>
          {BREAKER_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="mainKAIC">Main Breaker KAIC Rating</label>
        <select id="mainKAIC" value={mainKAIC} onChange={(e) => setMainKAIC(e.target.value)}>
          {KAIC_OPTIONS.map((k) => (
            <option key={k} value={k}>
              {k} kA
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
