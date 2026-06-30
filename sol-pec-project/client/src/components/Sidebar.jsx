import React, { useState } from "react";
import ProjectInfo from "./ProjectInfo.jsx";
import PanelSettings from "./PanelSettings.jsx";
import PanelSelector from "./PanelSelector.jsx";
import LoadForm from "./LoadForm.jsx";
import SummaryPanel from "./SummaryPanel.jsx";

export default function Sidebar({ projectInfoProps, panelSelectorProps, panelSettingsProps, loadFormProps, summaryPanelProps }) {
  const [activeSection, setActiveSection] = useState(null);

  const activePanel = (panelSelectorProps.panels || []).find((p) => p.id === panelSelectorProps.activePanelId);
  const subPanelCount = (panelSelectorProps.panels || []).filter((p) => !p.isMain).length;
  const loadCount = (loadFormProps.existingLoads || []).length;
  const totalDemandVA = summaryPanelProps.summary?.totalDemandVA;

  const sections = [
    {
      id: "project",
      label: "Project Information",
      subtitle: projectInfoProps.projectName || "Untitled project",
      render: () => <ProjectInfo {...projectInfoProps} />
    },
    {
      id: "panels",
      label: "Panels & Settings",
      subtitle: `${activePanel ? activePanel.name : "—"}${subPanelCount > 0 ? ` · ${subPanelCount} sub-panel${subPanelCount > 1 ? "s" : ""}` : ""} · ${panelSettingsProps.voltage}V, ${panelSettingsProps.phase}Φ`,
      render: () => (
        <>
          <PanelSelector {...panelSelectorProps} />
          <hr className="divider" />
          <PanelSettings {...panelSettingsProps} />
        </>
      )
    },
    {
      id: "addload",
      label: "Add Load",
      subtitle: `${loadCount} circuit${loadCount === 1 ? "" : "s"} on this panel`,
      render: () => <LoadForm {...loadFormProps} />
    },
    {
      id: "summary",
      label: "Summary & Export",
      subtitle: totalDemandVA != null ? `${Math.round(totalDemandVA).toLocaleString()} VA demand` : "—",
      render: () => <SummaryPanel {...summaryPanelProps} />
    }
  ];

  const active = sections.find((s) => s.id === activeSection);

  return (
    <>
      <nav className="sidebar-nav">
        <h2 className="sidebar-nav__title">Project Setup</h2>

        {/* Quick panel switcher stays visible at all times — switching
            panels shouldn't require opening the "Panels" popup, since it's
            one of the most frequent actions. */}
        {(panelSelectorProps.panels || []).length > 1 && (
          <div className="sidebar-quick-tabs">
            {panelSelectorProps.panels.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`sidebar-quick-tabs__item${p.id === panelSelectorProps.activePanelId ? " sidebar-quick-tabs__item--active" : ""}`}
                onClick={() => panelSelectorProps.onSelectPanel(p.id)}
              >
                {p.name}
              </button>
            ))}
          </div>
        )}

        <ul className="sidebar-nav__list">
          {sections.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                className={`sidebar-nav__item${activeSection === s.id ? " sidebar-nav__item--active" : ""}`}
                onClick={() => setActiveSection(s.id)}
              >
                <span className="sidebar-nav__item-label">{s.label}</span>
                <span className="sidebar-nav__item-subtitle">{s.subtitle}</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>

      {active && (
        <div className="sidebar-popup-overlay" onClick={() => setActiveSection(null)}>
          <div className="sidebar-popup" onClick={(e) => e.stopPropagation()}>
            <div className="sidebar-popup__header">
              <h2>{active.label}</h2>
              <button
                type="button"
                className="sidebar-popup__close"
                onClick={() => setActiveSection(null)}
                aria-label="Close"
              >
                ×
              </button>
            </div>
            <div className="sidebar-popup__body">{active.render()}</div>
          </div>
        </div>
      )}
    </>
  );
}
