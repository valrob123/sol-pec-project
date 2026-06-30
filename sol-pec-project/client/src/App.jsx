import React, { useMemo, useState } from "react";
import Header from "./components/Header.jsx";
import Sidebar from "./components/Sidebar.jsx";
import SOLTable from "./components/SOLTable.jsx";
import CalculationSheet from "./components/CalculationSheet.jsx";
import {
  computePanelSummary,
  createBlankLoad,
  buildSubPanelFeederLoad,
  buildPanelExportPayload,
  SYSTEM_VOLTAGE_OPTIONS,
  DEFAULT_SYSTEM_VOLTAGE,
  DEFAULT_WIRE_TEMPERATURE,
  THREE_PHASE_VOLTAGE_PRESETS
} from "./utils/calculations.js";
import "./styles/App.css";

const SQRT3 = Math.sqrt(3);

let nextId = 1;
let nextPanelId = 1;

function createPanel(isMain, name) {
  return {
    id: isMain ? "main" : `sub-${nextPanelId++}`,
    name,
    isMain,
    systemVoltage: DEFAULT_SYSTEM_VOLTAGE,
    wireTemperature: DEFAULT_WIRE_TEMPERATURE,
    mainKAIC: "10",
    mainBreakerType: "MCCB",
    feederPhaseLeg: "A",
    loads: []
  };
}

// Derives a panel's full voltage/phase config from its single chosen
// system voltage — the voltage directly implies the phase, so there is
// nothing else to derive independently.
function derivePanelConfig(panel) {
  const selectedVoltageOption =
    SYSTEM_VOLTAGE_OPTIONS.find((opt) => opt.value === panel.systemVoltage) || SYSTEM_VOLTAGE_OPTIONS[0];
  const voltage = selectedVoltageOption.value;
  const phase = selectedVoltageOption.phase;

  let phaseVoltage = voltage;
  if (phase === 3) {
    const preset = Object.values(THREE_PHASE_VOLTAGE_PRESETS).find((p) => p.line === voltage);
    phaseVoltage = preset ? preset.phaseVoltage : voltage / SQRT3;
  }

  return { selectedVoltageOption, voltage, phase, phaseVoltage };
}

export default function App() {
  const [projectName, setProjectName] = useState("");
  const [panels, setPanels] = useState(() => [createPanel(true, "Main Panel")]);
  const [activePanelId, setActivePanelId] = useState("main");

  function updatePanel(panelId, changes) {
    setPanels((prev) => prev.map((p) => (p.id === panelId ? { ...p, ...changes } : p)));
  }

  function handleAddSubPanel() {
    const newPanel = createPanel(false, `Sub-Panel ${panels.filter((p) => !p.isMain).length + 1}`);
    setPanels((prev) => [...prev, newPanel]);
    setActivePanelId(newPanel.id);
  }

  function handleRenamePanel(panelId, newName) {
    updatePanel(panelId, { name: newName });
  }

  function handleRemoveSubPanel(panelId) {
    setPanels((prev) => prev.filter((p) => p.id !== panelId));
    setActivePanelId("main");
  }

  function handleAddLoad(partial) {
    const newLoad = { ...createBlankLoad(nextId++), ...partial };
    updatePanel(activePanelId, {
      loads: [...panels.find((p) => p.id === activePanelId).loads, newLoad]
    });
  }

  function handleRemoveLoad(id) {
    const panel = panels.find((p) => p.id === activePanelId);
    updatePanel(activePanelId, { loads: panel.loads.filter((l) => l.id !== id) });
  }

  function handleUpdateLoad(id, changes) {
    const panel = panels.find((p) => p.id === activePanelId);
    updatePanel(activePanelId, {
      loads: panel.loads.map((l) => (l.id === id ? { ...l, ...changes } : l))
    });
  }

  function handleSystemVoltageChange(value) {
    updatePanel(activePanelId, { systemVoltage: Number(value) });
  }

  function handleWireTemperatureChange(value) {
    updatePanel(activePanelId, { wireTemperature: Number(value) });
  }

  // Compute every panel's own summary independently first, then build the
  // Main Panel's summary with each sub-panel's demand injected as a single
  // feeder load — exactly how a real panel schedule represents a sub-panel
  // on its parent panel.
  const panelSummaries = useMemo(() => {
    const summaries = {};
    panels.forEach((panel) => {
      const { voltage, phase, phaseVoltage } = derivePanelConfig(panel);
      summaries[panel.id] = computePanelSummary(panel.loads, {
        phase,
        voltage,
        lineVoltage: voltage,
        phaseVoltage,
        wireTemperature: panel.wireTemperature
      });
    });

    const mainPanel = panels.find((p) => p.isMain);
    const subPanels = panels.filter((p) => !p.isMain);
    if (mainPanel && subPanels.length > 0) {
      const feederLoads = subPanels.map((sp) => buildSubPanelFeederLoad(summaries[sp.id], sp));
      const { voltage, phase, phaseVoltage } = derivePanelConfig(mainPanel);
      // No manual correction needed here: buildSubPanelFeederLoad already
      // attaches the sub-panel's real per-leg VA and current breakdown
      // (vaByLeg / currentByLeg), and computePanelSummary's own phaseLoadVA
      // / currentByLeg aggregation uses those directly — so an imbalanced
      // sub-panel already shows up as imbalanced on the Main Panel.
      summaries[mainPanel.id] = computePanelSummary([...mainPanel.loads, ...feederLoads], {
        phase,
        voltage,
        lineVoltage: voltage,
        phaseVoltage,
        wireTemperature: mainPanel.wireTemperature
      });
    }

    return summaries;
  }, [panels]);

  const activePanel = panels.find((p) => p.id === activePanelId) || panels[0];
  const activeConfig = derivePanelConfig(activePanel);
  const summary = panelSummaries[activePanel.id];

  // Export payloads for every panel, Main Panel first then each Sub-Panel —
  // this is what an "export all panels" DXF/Excel actually sends, so the
  // document always contains the full project regardless of which panel
  // tab happens to be active when the export button is clicked.
  const allPanelExports = useMemo(() => {
    const ordered = [...panels].sort((a, b) => (a.isMain ? -1 : b.isMain ? 1 : 0));
    return ordered
      .map((panel) => buildPanelExportPayload(projectName, panel, panelSummaries[panel.id]))
      // A newly-created Sub-Panel with no loads yet would otherwise fail the
      // backend's validation and block exporting everything else — skip it
      // instead, and the UI surfaces which panels were skipped.
      .filter((payload) => payload.loads.length > 0);
  }, [panels, panelSummaries, projectName]);

  const skippedPanelNames = useMemo(() => {
    const exportedNames = new Set(allPanelExports.map((p) => p.panelName));
    return panels.filter((p) => !exportedNames.has(p.name)).map((p) => p.name);
  }, [panels, allPanelExports]);

  const panelContext = useMemo(
    () => ({
      phase: activeConfig.phase,
      lineVoltage: activeConfig.voltage,
      phaseVoltage: activeConfig.phaseVoltage
    }),
    [activeConfig.phase, activeConfig.voltage, activeConfig.phaseVoltage]
  );

  return (
    <div className="app-shell">
      <Header />
      <div className="app-body">
        <aside className="app-sidebar">
          <Sidebar
            projectInfoProps={{
              projectName,
              setProjectName,
              panelName: activePanel.name,
              setPanelName: (name) => updatePanel(activePanel.id, { name })
            }}
            panelSelectorProps={{
              panels,
              activePanelId,
              onSelectPanel: setActivePanelId,
              onAddSubPanel: handleAddSubPanel,
              onRenamePanel: handleRenamePanel,
              onRemoveSubPanel: handleRemoveSubPanel
            }}
            panelSettingsProps={{
              voltage: activeConfig.voltage,
              phase: activeConfig.phase,
              systemVoltage: activePanel.systemVoltage,
              onSystemVoltageChange: handleSystemVoltageChange,
              wireTemperature: activePanel.wireTemperature,
              onWireTemperatureChange: handleWireTemperatureChange,
              mainBreakerType: activePanel.mainBreakerType,
              setMainBreakerType: (v) => updatePanel(activePanel.id, { mainBreakerType: v }),
              mainKAIC: activePanel.mainKAIC,
              setMainKAIC: (v) => updatePanel(activePanel.id, { mainKAIC: v })
            }}
            loadFormProps={{
              voltage: activeConfig.voltage,
              phase: activeConfig.phase,
              phaseVoltage: activeConfig.phaseVoltage,
              wireTemperature: activePanel.wireTemperature,
              existingLoads: activePanel.loads,
              onAddLoad: handleAddLoad
            }}
            summaryPanelProps={{
              summary,
              projectName,
              panelName: activePanel.name,
              loads: activePanel.loads,
              mainKAIC: activePanel.mainKAIC,
              mainBreakerType: activePanel.mainBreakerType,
              allPanelExports,
              panelCount: allPanelExports.length,
              skippedPanelNames
            }}
          />
        </aside>

        <main className="app-content">
          <SOLTable
            loads={summary.loads}
            phase={summary.phase}
            currentByLeg={summary.currentByLeg}
            onRemoveLoad={handleRemoveLoad}
            onUpdateLoad={handleUpdateLoad}
            onViewSubPanel={setActivePanelId}
          />
          <CalculationSheet panel={panelContext} summary={summary} />
        </main>
      </div>
      <footer className="app-footer">
        <p>SOL-PEC Builder — PEC 2017 Compliant Schedule of Loads &amp; DXF Export Tool</p>
      </footer>
    </div>
  );
}
