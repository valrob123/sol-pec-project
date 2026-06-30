import React, { useMemo, useState } from "react";
import { LOAD_LIBRARY, LOAD_CATEGORIES } from "../utils/calculations.js";

const CATEGORY_BADGE_LABEL = {
  lighting: "LIGHTING",
  receptacle: "RECEPTACLE",
  aircon: "AIR CONDITIONING",
  motor: "MOTOR",
  appliance: "APPLIANCE",
  equipment: "EQUIPMENT"
};

export default function LoadLibrary({ onAdd, onClose }) {
  const [search, setSearch] = useState("");
  const [activeCategory, setActiveCategory] = useState("all");

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return LOAD_LIBRARY.filter((item) => {
      const matchesCategory = activeCategory === "all" || item.category === activeCategory;
      const matchesSearch = !term || item.label.toLowerCase().includes(term);
      return matchesCategory && matchesSearch;
    });
  }, [search, activeCategory]);

  return (
    <div className="load-library-overlay" onClick={onClose}>
      <div className="load-library" onClick={(e) => e.stopPropagation()}>
        <div className="load-library__header">
          <div className="load-library__title-group">
            <span className="load-library__icon">📋</span>
            <h2>Load Schedule Library</h2>
          </div>
          <button type="button" className="load-library__close" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>

        <div className="load-library__search">
          <span className="load-library__search-icon">🔍</span>
          <input
            type="text"
            placeholder="Search loads..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="load-library__tabs">
          {LOAD_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              className={`load-library__tab${activeCategory === cat.id ? " load-library__tab--active" : ""}`}
              onClick={() => setActiveCategory(cat.id)}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div className="load-library__grid">
          {filtered.length === 0 && (
            <p className="empty-state">No loads match your search. Try a different term or category.</p>
          )}
          {filtered.map((item, idx) => (
            <div className="load-card" key={`${item.label}-${idx}`}>
              <div className="load-card__header">
                <h3>{item.label}</h3>
                <span className="load-card__badge">{CATEGORY_BADGE_LABEL[item.category] || item.category}</span>
              </div>
              <div className="load-card__row">
                <span>{item.isMotor ? `HP: ${item.hp}` : `VA: ${item.unitVA}W`}</span>
                <span>Pole: {item.pole || "2P"}</span>
              </div>
              <div className="load-card__row">
                <span>Phase: {item.pole === "3P" ? "3Φ" : "A"}</span>
                <span>Breaker: {item.isMotor ? "MCCB" : "MCB"}</span>
              </div>
              <button type="button" className="load-card__add" onClick={() => onAdd(item)}>
                Click to Add
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
