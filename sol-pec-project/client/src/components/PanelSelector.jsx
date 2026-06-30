import React, { useState } from "react";

export default function PanelSelector({
  panels,
  activePanelId,
  onSelectPanel,
  onAddSubPanel,
  onRenamePanel,
  onRemoveSubPanel
}) {
  const [renamingId, setRenamingId] = useState(null);
  const [renameValue, setRenameValue] = useState("");

  function startRename(panel) {
    setRenamingId(panel.id);
    setRenameValue(panel.name);
  }

  function commitRename() {
    if (renamingId && renameValue.trim()) {
      onRenamePanel(renamingId, renameValue.trim());
    }
    setRenamingId(null);
  }

  return (
    <section className="card panel-selector">
      <div className="panel-selector__tabs">
        {panels.map((panel) => (
          <div
            key={panel.id}
            className={`panel-tab ${panel.id === activePanelId ? "panel-tab--active" : ""} ${
              panel.isMain ? "panel-tab--main" : ""
            }`}
          >
            {renamingId === panel.id ? (
              <input
                type="text"
                className="panel-tab__rename-input"
                value={renameValue}
                autoFocus
                onChange={(e) => setRenameValue(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitRename();
                  if (e.key === "Escape") setRenamingId(null);
                }}
              />
            ) : (
              <button
                type="button"
                className="panel-tab__label"
                onClick={() => onSelectPanel(panel.id)}
                onDoubleClick={() => !panel.isMain && startRename(panel)}
                title={panel.isMain ? panel.name : `${panel.name} (double-click to rename)`}
              >
                {panel.isMain && <span className="panel-tab__badge">MAIN</span>}
                {panel.name}
              </button>
            )}
            {!panel.isMain && panel.id === activePanelId && (
              <button
                type="button"
                className="panel-tab__remove"
                onClick={() => onRemoveSubPanel(panel.id)}
                aria-label={`Remove ${panel.name}`}
                title="Remove this sub-panel"
              >
                ×
              </button>
            )}
          </div>
        ))}
        <button type="button" className="panel-tab panel-tab--add" onClick={onAddSubPanel}>
          + Add Sub-Panel
        </button>
      </div>
      <p className="helper-text" style={{ marginTop: "0.6rem" }}>
        Each Sub-Panel has its own Schedule of Loads. Its total demand automatically appears as a
        single feeder circuit on the Main Panel, sized to the Sub-Panel's own Main CB rating — just
        like a real panel schedule.
      </p>
    </section>
  );
}
