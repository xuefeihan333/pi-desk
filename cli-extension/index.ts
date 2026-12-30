import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const RELEASES_URL = "https://github.com/xuefeihan333/pi-desk/releases";

function candidateExecutables() {
  const candidates: string[] = [];
  if (process.env.PI_DESK_PATH) {
    candidates.push(process.env.PI_DESK_PATH.trim());
  }
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA;
    const programFiles = process.env.ProgramFiles;
    const userProfile = process.env.USERPROFILE;
    if (localAppData) {
      candidates.push(path.join(localAppData, "Programs", "PI Desk", "PI Desk.exe"));
      candidates.push(path.join(localAppData, "PI Desk", "PI Desk.exe"));
    }
    if (programFiles) {
      candidates.push(path.join(programFiles, "PI Desk", "PI Desk.exe"));
    }
    if (userProfile) {
      candidates.push(path.join(userProfile, "Downloads", "PI-Desk-Windows-x64", "PI Desk.exe"));
    }
  }
  return candidates.filter(Boolean);
}

function findPiDeskExecutable(): string | null {
  for (const candidate of candidateExecutables()) {
    try {
      if (existsSync(candidate)) return candidate;
    } catch {
      // Ignore inaccessible paths
    }
  }
  return null;
}

export default function piDeskExtension(pi: any) {
  pi.registerCommand("desk", {
    description: "Open the current session in PI Desk (Windows desktop client)",
    handler: async (_args: string, ctx: any) => {
      const exe = findPiDeskExecutable();
      if (!exe) {
        ctx.ui?.notify?.(
          `PI Desk executable not found. Download from ${RELEASES_URL} or set PI_DESK_PATH to PI Desk.exe.`,
          "warning",
        );
        return;
      }

      const sessionFile = ctx.sessionManager?.getSessionFile?.();
      const args = typeof sessionFile === "string" && sessionFile.length > 0 ? ["--session", sessionFile] : [];

      try {
        const child = spawn(exe, args, {
          detached: true,
          stdio: "ignore",
          windowsHide: true,
        });
        child.on("error", (error: any) => {
          ctx.ui?.notify?.(`Failed to launch PI Desk: ${error?.message || String(error)}`, "error");
        });
        child.unref();
        ctx.ui?.notify?.(
          args.length ? "Launching PI Desk with the current session..." : "Launching PI Desk...",
          "info",
        );
      } catch (error: any) {
        ctx.ui?.notify?.(`Failed to launch PI Desk: ${error?.message || String(error)}`, "error");
      }
    },
  });
}
