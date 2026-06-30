import React from "react";

export default function Header() {
  return (
    <header className="app-header">
      <div className="app-header__brand">
        <div className="app-header__logo">SOL</div>
        <div>
          <h1 className="app-header__title">Schedule of Loads Builder</h1>
          <p className="app-header__subtitle">PEC 2017-Compliant Panel Load Calculator</p>
        </div>
      </div>
      <div className="app-header__badge">PEC 2017 • IEEE 242-2001</div>
    </header>
  );
}
