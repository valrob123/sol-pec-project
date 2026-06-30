import ExcelJS from "exceljs";
import { saveAs } from "file-saver";
import { formatWireLabel, getWireCount, POLE_OPTIONS, BREAKER_TYPES, KAIC_OPTIONS } from "./calculations.js";

/**
 * Adds one Schedule of Loads worksheet to the workbook for a single panel.
 *
 * Single-phase column arrangement:
 *   Ckt # | Description | Qty | HP | VA | Voltage | AMP | OCPD[AT, KAIC,
 *   Type, Pole] | Wire | Ground | Conduit
 *
 * Three-phase column arrangement:
 *   Ckt # | Description | Qty | HP | VA | Voltage | AMPERE[AN, BN, CN,
 *   3-PH] | OCPD[AT, KAIC, Type, Pole] | Wire | Ground | Conduit
 *
 * The sheet ends with a GRAND TOTAL row carrying the relevant main/summary
 * value into each column.
 */
export function addPanelSheet(workbook, panelData, sheetIndex) {
  const {
    projectName,
    panelName,
    voltage,
    phase,
    loads,
    totalQty,
    totalConnectedVA,
    totalDemandCurrent,
    mainCBRecommended,
    mainKAIC,
    mainBreakerType,
    feederConductor,
    feederGround,
    feederConduit,
    currentByLeg
  } = panelData;

  // Excel worksheet names can't contain \ / ? * [ ] : and must be <= 31 chars.
  const safeName = (panelName || `Panel ${sheetIndex + 1}`).replace(/[\\/?*[\]:]/g, "").slice(0, 31);
  const sheet = workbook.addWorksheet(safeName || `Panel ${sheetIndex + 1}`, {
    pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true }
  });

  const isThreePhase = phase === 3;
  const ampereCols = isThreePhase ? 4 : 1;
  const columnCount = 6 + ampereCols + 4 + 3;
  const lastColLetter = sheet.getColumn(columnCount).letter;
  const col = (n) => sheet.getColumn(n).letter;

  sheet.mergeCells(`A1:${lastColLetter}1`);
  sheet.getCell("A1").value = `SCHEDULE OF LOADS — ${projectName || "Untitled Project"}`;
  sheet.getCell("A1").font = { bold: true, size: 14 };
  sheet.getCell("A1").alignment = { horizontal: "center" };

  sheet.mergeCells(`A2:${lastColLetter}2`);
  sheet.getCell("A2").value = `Panel: ${panelName || "N/A"}  |  Voltage: ${voltage}V  |  Phase: ${
    phase
  }-Phase  |  PEC 2017 Compliant`;
  sheet.getCell("A2").alignment = { horizontal: "center" };
  sheet.getCell("A2").font = { italic: true, size: 10, color: { argb: "FF555555" } };

  sheet.addRow([]);

  const headerRow1Number = sheet.lastRow.number + 1;
  const headerRow2Number = headerRow1Number + 1;

  const ocpdStartCol = 6 + ampereCols + 1;
  const ocpdEndCol = ocpdStartCol + 3;
  const wireCol = ocpdEndCol + 1;

  const row1Values = ["Ckt #", "Description", "Qty", "HP", "VA", "Voltage"];
  if (isThreePhase) {
    row1Values.push("AMPERE", "", "", "");
  } else {
    row1Values.push("AMP");
  }
  row1Values.push("OCPD", "", "", "");
  row1Values.push("Wire", "Ground", "Conduit");
  sheet.addRow(row1Values);

  const row2Values = ["", "", "", "", "", ""];
  if (isThreePhase) row2Values.push("AN", "BN", "CN", "3-PH");
  else row2Values.push("");
  row2Values.push("AT", "KAIC", "Type", "Pole");
  row2Values.push("", "", "");
  sheet.addRow(row2Values);

  const verticalMergeCols = [1, 2, 3, 4, 5, 6, wireCol, wireCol + 1, wireCol + 2];
  if (!isThreePhase) verticalMergeCols.push(7);
  verticalMergeCols.forEach((c) => {
    sheet.mergeCells(`${col(c)}${headerRow1Number}:${col(c)}${headerRow2Number}`);
  });

  if (isThreePhase) {
    sheet.mergeCells(`${col(7)}${headerRow1Number}:${col(10)}${headerRow1Number}`);
  }
  sheet.mergeCells(`${col(ocpdStartCol)}${headerRow1Number}:${col(ocpdEndCol)}${headerRow1Number}`);

  [headerRow1Number, headerRow2Number].forEach((rowNum) => {
    sheet.getRow(rowNum).eachCell((cell) => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F3864" } };
      cell.alignment = { horizontal: "center", vertical: "middle" };
    });
  });

  const dataRowNumbers = [];
  loads.forEach((load) => {
    const qty = Number(load.quantity) || 0;
    const isFeederRow = !!load.isSubPanelFeeder;
    const row = [
      load.circuitNo,
      load.description,
      qty,
      load.isMotor ? `${load.hp} HP` : "-",
      Number(load.connectedVA.toFixed(2)),
      load.voltageLabel
    ];
    if (isThreePhase) {
      row.push(
        load.currentA > 0 ? Number(load.currentA.toFixed(2)) : "-",
        load.currentB > 0 ? Number(load.currentB.toFixed(2)) : "-",
        load.currentC > 0 ? Number(load.currentC.toFixed(2)) : "-",
        load.current3P > 0 ? Number(load.current3P.toFixed(2)) : "-"
      );
    } else {
      row.push(Number(load.current.toFixed(2)));
    }
    row.push(
      `${load.breakerSize} AT`,
      `${load.kaic} kA`,
      load.breakerType,
      load.pole,
      formatWireLabel(load.wireSize, load.pole, load.wireSets || 1),
      load.groundSize,
      load.conduitSize
    );
    const addedRow = sheet.addRow(row);
    const rowNum = addedRow.number;
    dataRowNumbers.push(rowNum);

    // VA = Qty × Unit VA, as a live formula — recalculates in Excel if the
    // Qty cell is edited. Skipped for motor loads (VA there comes from a
    // multi-dimensional FLA table, not a simple per-unit multiplication)
    // and sub-panel feeder rows (VA is the sub-panel's own aggregate
    // total, not a per-unit quantity).
    if (!load.isMotor && !isFeederRow && load.unitVA != null) {
      const unitVA = Number(load.unitVA) || 0;
      addedRow.getCell(5).value = { formula: `${col(3)}${rowNum}*${unitVA}` };
    }

    // Current = VA ÷ Voltage — holds exactly for every 1-phase/2-pole load
    // in this app's own engine (connectedVA = V × current), so it's safe
    // to express as a live formula rather than a frozen value.
    if (!isThreePhase) {
      const ampColNum = 7;
      addedRow.getCell(ampColNum).value = { formula: `${col(5)}${rowNum}/${voltage}` };
    }

    if (isFeederRow) {
      addedRow.eachCell((cell) => {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3E3D2" } };
        cell.font = { bold: true };
      });
    }
  });

  // Dropdown data validation — Pole, Breaker Type, and KAIC are editable
  // directly in Excel via a selection list, matching the same options
  // available in the app itself, rather than freeform text.
  if (dataRowNumbers.length > 0) {
    const poleListFormula = `"${POLE_OPTIONS.map((o) => o.value).join(",")}"`;
    const breakerTypeListFormula = `"${BREAKER_TYPES.join(",")}"`;
    const kaicListFormula = `"${KAIC_OPTIONS.map((k) => `${k} kA`).join(",")}"`;

    dataRowNumbers.forEach((rowNum) => {
      sheet.getCell(`${col(ocpdStartCol + 3)}${rowNum}`).dataValidation = {
        type: "list",
        allowBlank: false,
        formulae: [poleListFormula]
      };
      sheet.getCell(`${col(ocpdStartCol + 2)}${rowNum}`).dataValidation = {
        type: "list",
        allowBlank: false,
        formulae: [breakerTypeListFormula]
      };
      sheet.getCell(`${col(ocpdStartCol + 1)}${rowNum}`).dataValidation = {
        type: "list",
        allowBlank: false,
        formulae: [kaicListFormula]
      };
    });
  }

  const feederLineCount = getWireCount(isThreePhase ? "3P" : "1P");
  const feederLabel =
    feederConductor.sets > 1
      ? `${feederConductor.sets} sets of ${feederLineCount}-${feederConductor.size}`
      : `${feederLineCount} - ${feederConductor.size}`;

  const firstDataRow = dataRowNumbers[0];
  const lastDataRow = dataRowNumbers[dataRowNumbers.length - 1];
  const hasDataRows = dataRowNumbers.length > 0;

  const grandTotalRow = [
    "-",
    "GRAND TOTAL",
    hasDataRows ? { formula: `SUM(${col(3)}${firstDataRow}:${col(3)}${lastDataRow})` } : totalQty,
    "-",
    hasDataRows ? { formula: `SUM(${col(5)}${firstDataRow}:${col(5)}${lastDataRow})` } : Number(totalConnectedVA.toFixed(2)),
    `${voltage}V`
  ];
  if (isThreePhase) {
    grandTotalRow.push(
      hasDataRows ? { formula: `SUM(${col(7)}${firstDataRow}:${col(7)}${lastDataRow})` } : Number(currentByLeg.A.toFixed(2)),
      hasDataRows ? { formula: `SUM(${col(8)}${firstDataRow}:${col(8)}${lastDataRow})` } : Number(currentByLeg.B.toFixed(2)),
      hasDataRows ? { formula: `SUM(${col(9)}${firstDataRow}:${col(9)}${lastDataRow})` } : Number(currentByLeg.C.toFixed(2)),
      hasDataRows ? { formula: `SUM(${col(10)}${firstDataRow}:${col(10)}${lastDataRow})` } : currentByLeg.threePhase
    );
  } else {
    grandTotalRow.push(
      hasDataRows ? { formula: `SUM(${col(7)}${firstDataRow}:${col(7)}${lastDataRow})` } : Number(totalDemandCurrent.toFixed(2))
    );
  }
  grandTotalRow.push(
    `${mainCBRecommended} AT`,
    `${mainKAIC || "10"} kA`,
    mainBreakerType || "MCCB",
    phase === 3 ? "3P" : "-",
    feederLabel,
    feederGround,
    feederConduit
  );

  sheet.addRow(grandTotalRow);
  const grandTotalRowNumber = sheet.lastRow.number;

  if (isThreePhase) {
    sheet.addRow([]);
    const addPhaseRow = (label, value) => {
      const labelCol = ocpdStartCol + 2;
      const row = new Array(labelCol - 1).fill("");
      row.push(label, value);
      const addedRow = sheet.addRow(row);
      addedRow.getCell(labelCol).font = { bold: true };
      addedRow.getCell(labelCol + 1).font = { bold: true };
    };
    addPhaseRow("Total Demand Current (A)", Number(totalDemandCurrent.toFixed(2)));
  }

  const baseWidths = [9, 28, 6, 9, 12, 16];
  if (isThreePhase) baseWidths.push(9, 9, 9, 9);
  else baseWidths.push(8);
  baseWidths.push(8, 9, 11, 7, 16, 16, 18);
  sheet.columns = baseWidths.map((width) => ({ width }));

  for (let r = headerRow1Number; r <= sheet.lastRow.number; r++) {
    sheet.getRow(r).eachCell((cell) => {
      if (!cell.border) {
        cell.border = {
          top: { style: "thin", color: { argb: "FFD9D9D9" } },
          bottom: { style: "thin", color: { argb: "FFD9D9D9" } },
          left: { style: "thin", color: { argb: "FFD9D9D9" } },
          right: { style: "thin", color: { argb: "FFD9D9D9" } }
        };
      }
    });
  }

  sheet.getRow(grandTotalRowNumber).eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFC8732B" } };
    cell.border = {
      top: { style: "medium" },
      bottom: { style: "medium" },
      left: { style: "thin", color: { argb: "FFC8732B" } },
      right: { style: "thin", color: { argb: "FFC8732B" } }
    };
  });
}

/**
 * Generates a styled .xlsx workbook for the Schedule of Loads.
 *
 * Two supported call shapes:
 *   1. Multi-panel: exportToExcel({ projectName, panels: [panelData, ...] })
 *      — one worksheet per panel (Main Panel first, then each Sub-Panel).
 *   2. Single-panel (backward compatible):
 *      exportToExcel({ projectName, panelName, summary, mainKAIC, mainBreakerType })
 */
export async function exportToExcel(args) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "SOL-PEC Builder";
  workbook.created = new Date();

  const projectName = args.projectName;

  if (Array.isArray(args.panels) && args.panels.length > 0) {
    args.panels.forEach((panelData, idx) => {
      addPanelSheet(workbook, { ...panelData, projectName: panelData.projectName || projectName }, idx);
    });
  } else {
    const { panelName, summary, mainKAIC, mainBreakerType } = args;
    addPanelSheet(
      workbook,
      {
        projectName,
        panelName,
        voltage: summary.voltage,
        phase: summary.phase,
        loads: summary.loads,
        totalQty: summary.totalQty,
        totalConnectedVA: summary.totalConnectedVA,
        totalDemandCurrent: summary.totalDemandCurrent,
        mainCBRecommended: summary.mainCBRecommended,
        mainKAIC,
        mainBreakerType,
        feederConductor: summary.feederConductor,
        feederGround: summary.feederGround,
        feederConduit: summary.feederConduit,
        currentByLeg: summary.currentByLeg
      },
      0
    );
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  });
  saveAs(blob, `${(projectName || "Schedule_of_Loads").replace(/\s+/g, "_")}.xlsx`);
}
