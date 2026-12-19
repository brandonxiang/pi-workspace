import { existsSync, mkdirSync, rmdirSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { getAgentDir, SessionManager } from "@earendil-works/pi-coding-agent";
import {
  inferBranchModel,
  readSessionStatuses,
  truncateFirstMessage,
  VALID_STATUSES,
  writeSessionStatuses,
  type PiBranchModel,
  type SessionStatus,
} from "../server/utils/pi-sessions.js";

export interface TuiSessionItem {
  id: string;
  path: string;
  cwd: string;
  name?: string;
  firstMessage: string;
  messageCount: number;
  created: Date;
  modified: Date;
  status: SessionStatus;
}

export interface TuiProjectItem {
  name: string;
  path: string;
  latestModified: Date;
  sessions: TuiSessionItem[];
}

export interface TuiSessionPreview {
  sessionId: string;
  model: PiBranchModel | null;
  lastMessageRole?: string;
  lastMessageText?: string;
}

interface RawSessionInfo {
  id: string;
  path: string;
  cwd: string;
  name?: string;
  created: Date;
  modified: Date;
  messageCount: number;
  firstMessage: string;
}

interface PiSessionEntryLike {
  type: string;
  id: string;
  timestamp: string;
  message?: {
    role?: string;
    content?: unknown;
    provider?: string;
    model?: string;
  };
}

export function extractProjectName(cwd: string): string {
  if (!cwd) return "(unknown)";
  const trimmed = cwd.replace(/[/\\]+$/, "");
  if (!trimmed) return cwd;
  return path.basename(trimmed) || "(unknown)";
}

export function expandUserPath(input: string, homeDir = homedir()): string {
  const trimmed = input.trim();
  if (!trimmed) return "";
  if (trimmed === "~") return homeDir;
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(homeDir, trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

export function groupRawSessionsForTui(
  rawSessions: readonly RawSessionInfo[],
  statuses: Record<string, SessionStatus>,
): TuiProjectItem[] {
  const groups = new Map<string, { path: string; sessions: TuiSessionItem[] }>();

  for (const session of rawSessions) {
    const key = session.cwd || "";
    let group = groups.get(key);
    if (!group) {
      group = { path: session.cwd, sessions: [] };
      groups.set(key, group);
    }

    const stored = statuses[session.id];
    const status: SessionStatus =
      stored && VALID_STATUSES.has(stored)
        ? stored
        : session.messageCount === 0
          ? "initializing"
          : "pending_review";

    group.sessions.push({
      id: session.id,
      path: session.path,
      cwd: session.cwd,
      name: session.name?.trim() || undefined,
      firstMessage: truncateFirstMessage(session.firstMessage),
      messageCount: session.messageCount,
      created: session.created,
      modified: session.modified,
      status,
    });
  }

  const projects: TuiProjectItem[] = [];
  for (const [cwd, group] of groups) {
    group.sessions.sort((a, b) => b.modified.getTime() - a.modified.getTime());
    const latestModified = group.sessions[0]?.modified ?? new Date(0);
    projects.push({
      name: extractProjectName(cwd),
      path: group.path,
      latestModified,
      sessions: group.sessions,
    });
  }

  projects.sort((a, b) => {
    const diff = b.latestModified.getTime() - a.latestModified.getTime();
    if (diff !== 0) return diff;
    return a.name.localeCompare(b.name);
  });

  return projects;
}

export function computeSessionDirForCwd(projectPath: string, agentDir = getAgentDir()): string {
  const resolvedCwd = path.resolve(projectPath);
  const safePath = `--${resolvedCwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
  return path.join(agentDir, "sessions", safePath);
}

export async function loadTuiProjects(agentDir = getAgentDir()): Promise<TuiProjectItem[]> {
  const rawSessions = (await SessionManager.listAll()) as RawSessionInfo[];
  const statuses = readSessionStatuses(agentDir);
  return groupRawSessionsForTui(rawSessions, statuses);
}

export interface CreateProjectOptions {
  createDirIfMissing?: boolean;
}

export interface CreateProjectResult {
  cwd: string;
  sessionId: string;
  sessionPath: string;
}

export function createPiProject(
  inputPath: string,
  options: CreateProjectOptions = {},
): CreateProjectResult {
  const resolved = expandUserPath(inputPath);
  if (!resolved) {
    throw new Error("Project path is required");
  }

  if (!existsSync(resolved)) {
    if (options.createDirIfMissing) {
      mkdirSync(resolved, { recursive: true });
    } else {
      throw new Error(`Directory does not exist: ${resolved}`);
    }
  } else if (!statSync(resolved).isDirectory()) {
    throw new Error(`Path is not a directory: ${resolved}`);
  }

  const sm = SessionManager.create(resolved);
  // SessionManager.create() defers file writes until an assistant message arrives.
  // Force-write the header so SessionManager.listAll() discovers the new project immediately.
  (sm as unknown as { _rewriteFile(): void })._rewriteFile();

  const sessionPath = sm.getSessionFile();
  if (!sessionPath) {
    throw new Error("Failed to persist new Pi session file");
  }

  return {
    cwd: resolved,
    sessionId: sm.getSessionId(),
    sessionPath,
  };
}

export function deletePiProject(project: TuiProjectItem, agentDir = getAgentDir()): void {
  const dirsToRemove = new Set<string>();
  const defaultDir = computeSessionDirForCwd(project.path, agentDir);
  if (existsSync(defaultDir)) {
    dirsToRemove.add(defaultDir);
  }

  const sessionsRoot = path.resolve(path.join(agentDir, "sessions"));
  for (const session of project.sessions) {
    rmSync(session.path, { force: true });
    const dir = path.resolve(path.dirname(session.path));
    if (dir.startsWith(`${sessionsRoot}${path.sep}`) && existsSync(dir)) {
      dirsToRemove.add(dir);
    }
  }

  for (const dir of dirsToRemove) {
    try {
      // Encoded cwd names can collide. Only remove an empty directory after
      // deleting the confirmed sessions, preserving any other session files.
      rmdirSync(dir);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTEMPTY" && code !== "EEXIST") {
        throw error;
      }
    }
  }

  pruneSessionStatuses(
    agentDir,
    project.sessions.map((s) => s.id),
  );
}

export function deletePiSession(session: TuiSessionItem, agentDir = getAgentDir()): void {
  if (existsSync(session.path)) {
    rmSync(session.path, { force: true });
  }

  pruneSessionStatuses(agentDir, [session.id]);
}

function pruneSessionStatuses(agentDir: string, sessionIds: readonly string[]): void {
  if (sessionIds.length === 0) return;
  const statuses = readSessionStatuses(agentDir);
  let changed = false;
  for (const id of sessionIds) {
    if (id in statuses) {
      delete statuses[id];
      changed = true;
    }
  }
  if (changed) {
    writeSessionStatuses(agentDir, statuses);
  }
}

function extractPlainText(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    if (
      typeof block === "object" &&
      block !== null &&
      "type" in block &&
      (block as { type?: unknown }).type === "text" &&
      "text" in block &&
      typeof (block as { text?: unknown }).text === "string"
    ) {
      parts.push((block as { text: string }).text);
    }
  }
  return parts.join("\n").trim();
}

export function loadSessionPreview(session: TuiSessionItem): TuiSessionPreview {
  try {
    const sm = SessionManager.open(session.path);
    const entries = sm.getBranch() as unknown as PiSessionEntryLike[];
    const model = inferBranchModel(entries);

    let lastMessageRole: string | undefined;
    let lastMessageText: string | undefined;

    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const entry = entries[i];
      if (entry.type !== "message" || !entry.message) continue;
      const role = entry.message.role;
      if (role !== "user" && role !== "assistant") continue;
      const text = extractPlainText(entry.message.content);
      if (!text) continue;
      lastMessageRole = role;
      lastMessageText = text.replace(/\s+/g, " ").slice(0, 240);
      break;
    }

    return {
      sessionId: session.id,
      model,
      lastMessageRole,
      lastMessageText,
    };
  } catch {
    return {
      sessionId: session.id,
      model: null,
    };
  }
}
