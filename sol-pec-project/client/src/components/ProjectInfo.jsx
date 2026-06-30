import React from "react";

export default function ProjectInfo({ projectName, setProjectName, panelName, setPanelName }) {
  return (
    <div className="grid grid--2">
      <div className="field">
        <label htmlFor="projectName">Project Name</label>
        <input
          id="projectName"
          type="text"
          value={projectName}
          onChange={(e) => setProjectName(e.target.value)}
          placeholder="e.g. NMMC Biosafety Laboratory"
        />
      </div>
      <div className="field">
        <label htmlFor="panelName">Panel Designation</label>
        <input
          id="panelName"
          type="text"
          value={panelName}
          onChange={(e) => setPanelName(e.target.value)}
          placeholder="e.g. LP-1"
        />
      </div>
    </div>
  );
}
