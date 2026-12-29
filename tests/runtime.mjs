import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { python, root, projection } from "../scripts/config.mjs";

for (const profile of ["development", "test"]) {
  const configFile = `infra/config/${profile}.json`;
  projection("api", configFile, profile);
  const settings = JSON.parse(
    await readFile(path.join(root, configFile), "utf8"),
  );
  const startupTimeout = settings.network.request_timeout_ms * 2;
  const shutdownTimeout = settings.network.shutdown_timeout_ms;
  const processes = [];
  try {
    for (const component of ["api", "worker"]) {
      const child = spawn(
        python,
        [
          "-m",
          `cv_${component}`,
          "--config",
          configFile,
          "--profile",
          profile,
          "--owned-stdio",
        ],
        { cwd: root, stdio: ["pipe", "pipe", "pipe"] },
      );
      child.stdout.resume();
      child.stderr.resume();
      processes.push({ child, component });
      const origin = settings.network[`${component}_origin`];
      const deadline = Date.now() + startupTimeout;
      let live;
      while (Date.now() < deadline && child.exitCode === null) {
        try {
          live = await fetch(`${origin}/live`, {
            signal: AbortSignal.timeout(settings.network.request_timeout_ms),
          });
          break;
        } catch {
          await delay(settings.network.request_timeout_ms / 100);
        }
      }
      if (!live?.ok || !(await live.json()).alive)
        throw new Error(`${component}: REAL_LIVENESS_FAILED`);
      const ready = await fetch(`${origin}/ready`);
      const status = await ready.json();
      if (
        ready.status !== 503 ||
        status.ready ||
        JSON.stringify(status.implemented_dependencies) !== '["database"]' ||
        status.capabilities.database.state !== "unavailable" ||
        status.capabilities.document.state !== "unavailable"
      )
        throw new Error("FALSE_DEPENDENCY_READINESS");
      const collision = spawn(
        python,
        [
          "-m",
          `cv_${component}`,
          "--config",
          configFile,
          "--profile",
          profile,
          "--owned-stdio",
        ],
        { cwd: root, stdio: ["pipe", "pipe", "pipe"] },
      );
      let collisionOutput = "";
      collision.stdout.resume();
      collision.stderr.on("data", (data) => {
        collisionOutput += data.toString();
      });
      try {
        const collisionExit = await Promise.race([
          once(collision, "exit"),
          delay(startupTimeout, "timeout", { ref: false }),
        ]);
        if (
          collisionExit === "timeout" ||
          collisionExit[0] === 0 ||
          !collisionOutput.includes("OWNED_PORT_UNAVAILABLE")
        )
          throw new Error("STRICT_PORT_NOT_FAILED");
      } finally {
        if (collision.exitCode === null) collision.kill();
      }
    }
  } finally {
    for (const { child, component } of processes) {
      if (child.exitCode === null) child.stdin.end("STOP\n");
      const exited =
        child.exitCode !== null
          ? [child.exitCode]
          : await Promise.race([
              once(child, "exit"),
              delay(shutdownTimeout, "timeout", { ref: false }),
            ]);
      if (exited === "timeout") throw new Error("OWNED_SHUTDOWN_TIMEOUT");
      if (exited[0] !== 0) throw new Error("OWNED_PROCESS_EXIT_FAILED");
      let closed = false;
      try {
        await fetch(`${settings.network[`${component}_origin`]}/live`, {
          signal: AbortSignal.timeout(settings.network.request_timeout_ms),
        });
      } catch {
        closed = true;
      }
      if (!closed) throw new Error("OWNED_PORT_LEFT_OPEN");
    }
  }
}
console.log(
  "REAL API/WORKER START, UNAVAILABLE READINESS, STRICT PORT AND OWNED STOP: PASS",
);
