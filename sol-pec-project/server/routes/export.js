import express from "express";
import { spawn } from "child_process";
import path from "path";
import fs from "fs";
import os from "os";
import crypto from "crypto";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = express.Router();

const PYTHON_BIN = process.env.PYTHON_BIN || (process.platform === "win32" ? "python" : "python3");
const SCRIPT_PATH = path.join(__dirname, "..", "python", "generate_dxf.py");

/**
 * Validates a single panel's Schedule of Loads fields. Returns an array of
 * error messages (empty if valid).
 */
function validatePanel(panel, label) {
  const errors = [];

  if (!Array.isArray(panel.loads) || panel.loads.length === 0) {
    errors.push(`${label}: at least one load item is required.`);
  } else {
    panel.loads.forEach((load, idx) => {
      if (!load.description || typeof load.description !== "string") {
        errors.push(`${label}, Load #${idx + 1}: description is required.`);
      }
      if (typeof load.connectedVA !== "number" || Number.isNaN(load.connectedVA)) {
        errors.push(`${label}, Load #${idx + 1}: connectedVA must be a number.`);
      }
      if (typeof load.current !== "number" || Number.isNaN(load.current)) {
        errors.push(`${label}, Load #${idx + 1}: current must be a number.`);
      }
    });
  }

  if (panel.voltage !== undefined && typeof panel.voltage !== "number") {
    errors.push(`${label}: voltage must be a number.`);
  }

  if (panel.phase !== undefined && ![1, 3].includes(panel.phase)) {
    errors.push(`${label}: phase must be 1 or 3.`);
  }

  if (panel.mainCBRecommended !== undefined && typeof panel.mainCBRecommended !== "number") {
    errors.push(`${label}: mainCBRecommended must be a number.`);
  }

  return errors;
}

/**
 * Validates the incoming export payload before handing it to the Python
 * DXF generator. Supports two shapes:
 *   1. Multi-panel: { projectName, panels: [ {panelName, loads, ...}, ... ] }
 *      — every panel in the array is validated and drawn into one document.
 *   2. Single-panel (backward compatible): the panel's fields directly on
 *      the top-level request body, same as before.
 * Returns an array of error messages (empty if valid).
 */
function validatePayload(body) {
  const errors = [];

  if (!body || typeof body !== "object") {
    errors.push("Request body must be a JSON object.");
    return errors;
  }

  if (Array.isArray(body.panels)) {
    if (body.panels.length === 0) {
      errors.push("At least one panel is required.");
    } else {
      body.panels.forEach((panel, idx) => {
        const label = `Panel #${idx + 1} (${panel.panelName || "unnamed"})`;
        errors.push(...validatePanel(panel, label));
      });
    }
    return errors;
  }

  return validatePanel(body, "Panel");
}

router.post("/dxf", async (req, res) => {
  const errors = validatePayload(req.body);
  if (errors.length > 0) {
    return res.status(400).json({ error: errors.join(" ") });
  }

  const tmpDir = path.join(os.tmpdir(), "sol-pec-exports");
  try {
    fs.mkdirSync(tmpDir, { recursive: true });
  } catch (err) {
    console.error("[export/dxf] Failed to create temp dir:", err);
    return res.status(500).json({ error: "Failed to prepare export workspace." });
  }

  const jobId = crypto.randomUUID();
  const inputPath = path.join(tmpDir, `${jobId}-input.json`);
  const outputPath = path.join(tmpDir, `${jobId}-output.dxf`);

  try {
    fs.writeFileSync(inputPath, JSON.stringify(req.body), "utf-8");
  } catch (err) {
    console.error("[export/dxf] Failed to write input JSON:", err);
    return res.status(500).json({ error: "Failed to stage export data." });
  }

  if (!fs.existsSync(SCRIPT_PATH)) {
    return res.status(500).json({ error: "DXF generator script not found on server." });
  }

  const pythonProcess = spawn(PYTHON_BIN, [SCRIPT_PATH, inputPath, outputPath]);

  let stderrOutput = "";
  pythonProcess.stderr.on("data", (chunk) => {
    stderrOutput += chunk.toString();
  });

  pythonProcess.on("error", (err) => {
    console.error("[export/dxf] Failed to start Python process:", err);
    cleanup();
    return res.status(500).json({
      error:
        "Could not start the Python DXF generator. Ensure Python 3 and ezdxf are installed " +
        "and PYTHON_BIN is configured correctly."
    });
  });

  pythonProcess.on("close", (code) => {
    if (code !== 0) {
      console.error("[export/dxf] Python script exited with code", code, stderrOutput);
      cleanup();
      if (!res.headersSent) {
        return res.status(500).json({
          error: "DXF generation failed. " + (stderrOutput.trim() || "Unknown Python error.")
        });
      }
      return;
    }

    if (!fs.existsSync(outputPath)) {
      cleanup();
      if (!res.headersSent) {
        return res.status(500).json({ error: "DXF file was not generated." });
      }
      return;
    }

    const filename = `${(req.body.projectName || "Schedule_of_Loads").replace(/\s+/g, "_")}.dxf`;
    res.setHeader("Content-Type", "application/dxf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);

    const stream = fs.createReadStream(outputPath);
    stream.pipe(res);
    stream.on("close", cleanup);
    stream.on("error", (err) => {
      console.error("[export/dxf] Stream error:", err);
      cleanup();
    });
  });

  function cleanup() {
    fs.unlink(inputPath, () => {});
    fs.unlink(outputPath, () => {});
  }
});

export default router;
