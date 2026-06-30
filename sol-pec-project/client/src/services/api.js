const API_BASE = "/api";

/**
 * Requests a DXF export of the Schedule of Loads from the backend, which
 * delegates rendering to the Python (ezdxf) microservice, then triggers a
 * browser download of the resulting .dxf file.
 */
export async function exportToDXF(payload) {
  const response = await fetch(`${API_BASE}/export/dxf`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    let message = "Failed to generate DXF file.";
    try {
      const errorBody = await response.json();
      if (errorBody && errorBody.error) message = errorBody.error;
    } catch {
      // ignore parse errors, use default message
    }
    throw new Error(message);
  }

  const blob = await response.blob();
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  const filename = `${(payload.projectName || "Schedule_of_Loads").replace(/\s+/g, "_")}.dxf`;
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.URL.revokeObjectURL(url);
}

/**
 * Health-check helper for the backend/Python pipeline.
 */
export async function checkBackendHealth() {
  const response = await fetch(`${API_BASE}/health`);
  if (!response.ok) throw new Error("Backend unreachable.");
  return response.json();
}
