import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { readSessionStatuses, writeSessionStatuses } from "../../server/utils/pi-sessions.js";
import {
  computeSessionDirForCwd,
  deletePiProject,
  deletePiSession,
  expandUserPath,
  extractProjectName,
  groupRawSessionsForTui,
  type TuiProjectItem,
  type TuiSessionItem,
} from "../store.js";

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("tui/store", () => {
  it("extracts project name from cwd", () => {
    expect(extractProjectName("/Users/dev/github/pi-workspace")).toBe("pi-workspace");
    expect(extractProjectName("/Users/dev/github/pi-workspace/")).toBe("pi-workspace");
    expect(extractProjectName("")).toBe("(unknown)");
  });

  it("expands tilde paths relative to homeDir", () => {
    expect(expandUserPath("~", "/home/alice")).toBe("/home/alice");
    expect(expandUserPath("~/projects/demo", "/home/alice")).toBe("/home/alice/projects/demo");
    expect(expandUserPath("", "/home/alice")).toBe("");
  });

  it("groups sessions by project and sorts projects by latest modified descending", () => {
    const raw = [
      {
        id: "s-old",
        path: "/agent/sessions/a/s-old.jsonl",
        cwd: "/work/alpha",
        created: new Date("2026-01-01T00:00:00Z"),
        modified: new Date("2026-01-02T00:00:00Z"),
        messageCount: 3,
        firstMessage: "alpha old",
      },
      {
        id: "s-new",
        path: "/agent/sessions/b/s-new.jsonl",
        cwd: "/work/beta",
        created: new Date("2026-01-03T00:00:00Z"),
        modified: new Date("2026-01-05T00:00:00Z"),
        messageCount: 0,
        firstMessage: "",
      },
      {
        id: "s-alpha-2",
        path: "/agent/sessions/a/s-alpha-2.jsonl",
        cwd: "/work/alpha",
        name: "Named session",
        created: new Date("2026-01-01T00:00:00Z"),
        modified: new Date("2026-01-04T00:00:00Z"),
        messageCount: 8,
        firstMessage: "alpha newer",
      },
    ];

    const projects = groupRawSessionsForTui(raw, { "s-alpha-2": "in_progress" });

    expect(projects.map((p) => p.name)).toEqual(["beta", "alpha"]);
    expect(projects[0]?.sessions[0]?.status).toBe("initializing");
    expect(projects[1]?.sessions.map((s) => s.id)).toEqual(["s-alpha-2", "s-old"]);
    expect(projects[1]?.sessions[0]?.status).toBe("in_progress");
    expect(projects[1]?.sessions[1]?.status).toBe("pending_review");
  });

  it("deletes only Pi session storage and prunes status entries without touching source cwd", () => {
    const root = createTempDir("pi-tui-store-");
    const agentDir = path.join(root, "agent");
    const sourceCwd = path.join(root, "my-source-repo");
    mkdirSync(sourceCwd, { recursive: true });
    writeFileSync(path.join(sourceCwd, "README.md"), "keep me");

    const sessionDir = computeSessionDirForCwd(sourceCwd, agentDir);
    mkdirSync(sessionDir, { recursive: true });
    const sessionFile = path.join(sessionDir, "abc.jsonl");
    writeFileSync(sessionFile, "{}\n");

    writeSessionStatuses(agentDir, {
      "sess-1": "in_progress",
      "sess-keep": "completed",
    });

    const session: TuiSessionItem = {
      id: "sess-1",
      path: sessionFile,
      cwd: sourceCwd,
      firstMessage: "hi",
      messageCount: 1,
      created: new Date(),
      modified: new Date(),
      status: "in_progress",
    };
    const project: TuiProjectItem = {
      name: "my-source-repo",
      path: sourceCwd,
      latestModified: new Date(),
      sessions: [session],
    };

    deletePiProject(project, agentDir);

    expect(existsSync(sessionDir)).toBe(false);
    expect(existsSync(path.join(sourceCwd, "README.md"))).toBe(true);
    expect(readSessionStatuses(agentDir)).toEqual({ "sess-keep": "completed" });
  });

  it("deletes a single session file and prunes only its status", () => {
    const root = createTempDir("pi-tui-session-del-");
    const agentDir = path.join(root, "agent");
    const sessionDir = path.join(agentDir, "sessions", "--tmp--");
    mkdirSync(sessionDir, { recursive: true });

    const file1 = path.join(sessionDir, "s1.jsonl");
    const file2 = path.join(sessionDir, "s2.jsonl");
    writeFileSync(file1, "{}\n");
    writeFileSync(file2, "{}\n");

    writeSessionStatuses(agentDir, {
      s1: "pending_review",
      s2: "in_progress",
    });

    deletePiSession(
      {
        id: "s1",
        path: file1,
        cwd: "/tmp",
        firstMessage: "",
        messageCount: 1,
        created: new Date(),
        modified: new Date(),
        status: "pending_review",
      },
      agentDir,
    );

    expect(existsSync(file1)).toBe(false);
    expect(existsSync(file2)).toBe(true);
    expect(readSessionStatuses(agentDir)).toEqual({ s2: "in_progress" });
  });

  it("preserves another project's sessions when encoded storage directories collide", () => {
    const root = createTempDir("pi-tui-project-collision-");
    const agentDir = path.join(root, "agent");
    const firstCwd = path.join(root, "foo", "bar");
    const secondCwd = path.join(root, "foo-bar");
    for (const cwd of [firstCwd, secondCwd]) {
      mkdirSync(cwd, { recursive: true });
      writeFileSync(path.join(cwd, "source.txt"), "keep source");
    }

    const sessionDir = computeSessionDirForCwd(firstCwd, agentDir);
    expect(computeSessionDirForCwd(secondCwd, agentDir)).toBe(sessionDir);
    mkdirSync(sessionDir, { recursive: true });
    const rawSessions = [firstCwd, secondCwd].map((cwd, index) => {
      const id = `session-${index}`;
      const sessionPath = path.join(sessionDir, `${id}.jsonl`);
      writeFileSync(sessionPath, "{}\n");
      return {
        id,
        path: sessionPath,
        cwd,
        firstMessage: "Test session",
        messageCount: 1,
        created: new Date(),
        modified: new Date(),
      };
    });
    writeSessionStatuses(agentDir, { "session-0": "in_progress", "session-1": "completed" });
    const projects = groupRawSessionsForTui(rawSessions, readSessionStatuses(agentDir));
    const firstProject = projects.find((project) => project.path === firstCwd)!;

    deletePiProject(firstProject, agentDir);

    expect(existsSync(rawSessions[0]!.path)).toBe(false);
    expect(existsSync(rawSessions[1]!.path)).toBe(true);
    expect(existsSync(path.join(firstCwd, "source.txt"))).toBe(true);
    expect(existsSync(path.join(secondCwd, "source.txt"))).toBe(true);
    expect(readSessionStatuses(agentDir)).toEqual({ "session-1": "completed" });
  });
});
