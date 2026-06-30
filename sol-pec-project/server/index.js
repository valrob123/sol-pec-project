import express from "express";
import cors from "cors";
import path from "path";
import { fileURLToPath } from "url";
import exportRouter from "./routes/export.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 4000;
const NODE_ENV = process.env.NODE_ENV || "development";

app.use(cors());
app.use(express.json({ limit: "5mb" }));

app.get("/api/health", (req, res) => {
  res.json({ status: "ok", service: "sol-pec-server", timestamp: new Date().toISOString() });
});

app.use("/api/export", exportRouter);

if (NODE_ENV === "production") {
  const clientDist = path.join(__dirname, "..", "client", "dist");
  app.use(express.static(clientDist));
  app.get("*", (req, res) => {
    res.sendFile(path.join(clientDist, "index.html"));
  });
}

// Centralized error handler
app.use((err, req, res, next) => {
  console.error("[SOL-PEC] Unhandled error:", err);
  res.status(500).json({ error: "Internal server error." });
});

app.listen(PORT, () => {
  console.log(`SOL-PEC server running on http://localhost:${PORT} [${NODE_ENV}]`);
});
