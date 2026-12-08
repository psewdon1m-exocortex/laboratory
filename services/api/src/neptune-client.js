import fs from "node:fs";
import http from "node:http";

function call(config, method, route, body = null, timeout = 30_000) {
  if (!config.neptuneControlTokenFile) throw Object.assign(new Error("Servitor Backup control token is not configured"), { status: 503 });
  let token;
  try { token = fs.readFileSync(config.neptuneControlTokenFile, "utf8").trim(); }
  catch { throw Object.assign(new Error("Servitor Backup control token is unavailable"), { status: 503 }); }
  const payload = body == null ? null : Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const request = http.request({
      socketPath: config.neptuneSocketPath,
      path: `/v1/projects/${encodeURIComponent(config.neptuneProjectId)}${route}`,
      method,
      timeout,
      headers: {
        Host: "neptune.local", Accept: "application/json", "X-Neptune-Token": token,
        ...(payload ? { "Content-Type": "application/json", "Content-Length": String(payload.length) } : {}),
      },
    }, (response) => {
      const chunks = [];
      let size = 0;
      response.on("error", reject);
      response.on("data", (chunk) => {
        size += chunk.length;
        if (size > 1024 * 1024) request.destroy(new Error("Servitor Backup response exceeds 1 MB"));
        else chunks.push(chunk);
      });
      response.on("end", () => {
        let value = {};
        try { value = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); }
        catch { reject(Object.assign(new Error("Servitor Backup returned invalid JSON"), { status: 502 })); return; }
        if (response.statusCode < 200 || response.statusCode >= 300) {
          reject(Object.assign(new Error(value.error || `Servitor Backup returned HTTP ${response.statusCode}`), { status: [400, 404, 409, 410, 413, 422, 426, 503].includes(response.statusCode) ? response.statusCode : 502, upstreamStatus: response.statusCode }));
        } else resolve(value);
      });
    });
    request.on("timeout", () => request.destroy(new Error("Servitor Backup request timed out")));
    request.on("error", (error) => reject(Object.assign(new Error(
      ["ENOENT", "ECONNREFUSED", "EACCES"].includes(error.code) ? "The backup worker is unavailable on this host" : error.message,
    ), { status: ["ENOENT", "ECONNREFUSED", "EACCES"].includes(error.code) ? 503 : 502 })));
    if (payload) request.write(payload);
    request.end();
  });
}

export function createNeptuneClient(config) {
  let lastKnown;
  return {
    policy: (method = "GET", body, suffix = "") => {
      if (!["GET", "PUT", "POST"].includes(method) || !["", "/runs"].includes(suffix)) throw new Error("Unsupported backup policy operation");
      return call(config, method, "/policy" + suffix, body);
    },
    async availability() {
      try {
        const status = await call(config, "GET", "/status");
        lastKnown = { ...status, installed: true, linked: true, state: status.project?.unlinking ? "unlinking" : "linked", last_verified_at: new Date().toISOString() };
        return lastKnown;
      } catch (error) {
        const state = error.upstreamStatus === 404 ? "unlinked" : [401, 403].includes(error.upstreamStatus) ? "authorization_failed" : "unavailable";
        return { installed: null, linked: null, ...lastKnown, state, ...(state === "unlinked" ? { installed: true, linked: false } : {}), error: error.message };
      }
    },
    status: () => call(config, "GET", "/status"),
    schedule: (enabled, intervalHours) => call(config, "PUT", "/schedule", { enabled, intervalHours }),
    run: () => call(config, "POST", "/runs"),
  };
}
