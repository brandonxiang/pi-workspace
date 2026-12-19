import { fuzzyFilter } from "@earendil-works/pi-tui";
import type { TuiProjectItem, TuiSessionItem } from "./store.js";

export type FocusPane = "projects" | "sessions";

export type ModalState =
  | { kind: "none" }
  | { kind: "create-project"; error?: string }
  | { kind: "confirm-create-dir"; resolvedPath: string }
  | { kind: "confirm-delete-project"; project: TuiProjectItem }
  | { kind: "confirm-delete-session"; project: TuiProjectItem; session: TuiSessionItem }
  | { kind: "help" };

export interface SearchResultItem {
  project: TuiProjectItem;
  session: TuiSessionItem;
}

export interface WorkspaceTuiState {
  projects: TuiProjectItem[];
  focusPane: FocusPane;
  selectedProjectPath: string | null;
  selectedSessionIdByProject: Record<string, string>;
  searchActive: boolean;
  searchQuery: string;
  selectedSearchIndex: number;
  showPreview: boolean;
  modal: ModalState;
  statusMessage: { text: string; tone: "info" | "error" } | null;
}

export function createInitialState(projects: TuiProjectItem[]): WorkspaceTuiState {
  const firstProject = projects[0] ?? null;
  const selectedSessionIdByProject: Record<string, string> = {};
  if (firstProject && firstProject.sessions[0]) {
    selectedSessionIdByProject[firstProject.path] = firstProject.sessions[0].id;
  }

  return {
    projects,
    focusPane: "sessions",
    selectedProjectPath: firstProject?.path ?? null,
    selectedSessionIdByProject,
    searchActive: false,
    searchQuery: "",
    selectedSearchIndex: 0,
    showPreview: true,
    modal: { kind: "none" },
    statusMessage: null,
  };
}

export function reconcileProjects(
  state: WorkspaceTuiState,
  nextProjects: TuiProjectItem[],
  preferredProjectPath?: string | null,
  preferredSessionId?: string | null,
): WorkspaceTuiState {
  const targetPath = preferredProjectPath ?? state.selectedProjectPath;
  const matchedProject = nextProjects.find((p) => p.path === targetPath) ?? nextProjects[0] ?? null;

  const nextSelectedByProject: Record<string, string> = {};
  for (const project of nextProjects) {
    const prevId =
      project.path === matchedProject?.path && preferredSessionId
        ? preferredSessionId
        : state.selectedSessionIdByProject[project.path];
    const matchedSession =
      project.sessions.find((s) => s.id === prevId) ?? project.sessions[0] ?? null;
    if (matchedSession) {
      nextSelectedByProject[project.path] = matchedSession.id;
    }
  }

  const nextState: WorkspaceTuiState = {
    ...state,
    projects: nextProjects,
    selectedProjectPath: matchedProject?.path ?? null,
    selectedSessionIdByProject: nextSelectedByProject,
  };

  if (nextState.searchQuery.trim()) {
    const matches = getSearchResults(nextState);
    nextState.selectedSearchIndex = clampIndex(nextState.selectedSearchIndex, matches.length);
  } else {
    nextState.selectedSearchIndex = 0;
  }

  return nextState;
}

export function getSelectedProjectIndex(state: WorkspaceTuiState): number {
  if (!state.selectedProjectPath) return state.projects.length > 0 ? 0 : -1;
  const idx = state.projects.findIndex((p) => p.path === state.selectedProjectPath);
  return idx >= 0 ? idx : state.projects.length > 0 ? 0 : -1;
}

export function getSelectedProject(state: WorkspaceTuiState): TuiProjectItem | null {
  const idx = getSelectedProjectIndex(state);
  return idx >= 0 ? (state.projects[idx] ?? null) : null;
}

export function getSelectedSessionIndex(state: WorkspaceTuiState): number {
  const project = getSelectedProject(state);
  if (!project || project.sessions.length === 0) return -1;
  const selectedId = state.selectedSessionIdByProject[project.path];
  if (!selectedId) return 0;
  const idx = project.sessions.findIndex((s) => s.id === selectedId);
  return idx >= 0 ? idx : 0;
}

export function getSelectedSession(state: WorkspaceTuiState): TuiSessionItem | null {
  if (state.searchQuery.trim()) {
    const results = getSearchResults(state);
    const hit = results[clampIndex(state.selectedSearchIndex, results.length)];
    return hit?.session ?? null;
  }
  const project = getSelectedProject(state);
  if (!project) return null;
  const idx = getSelectedSessionIndex(state);
  return idx >= 0 ? (project.sessions[idx] ?? null) : null;
}

export function getActiveTarget(state: WorkspaceTuiState): {
  project: TuiProjectItem | null;
  session: TuiSessionItem | null;
} {
  if (state.searchQuery.trim()) {
    const results = getSearchResults(state);
    const hit = results[clampIndex(state.selectedSearchIndex, results.length)];
    return {
      project: hit?.project ?? null,
      session: hit?.session ?? null,
    };
  }

  const project = getSelectedProject(state);
  if (!project) return { project: null, session: null };
  const idx = getSelectedSessionIndex(state);
  return {
    project,
    session: idx >= 0 ? (project.sessions[idx] ?? null) : null,
  };
}

export function getSearchResults(state: WorkspaceTuiState): SearchResultItem[] {
  const query = state.searchQuery.trim();
  const flat: SearchResultItem[] = [];
  for (const project of state.projects) {
    for (const session of project.sessions) {
      flat.push({ project, session });
    }
  }
  if (!query) return flat;

  return fuzzyFilter(flat, query, (item) => {
    const title = item.session.name || item.session.firstMessage || "";
    return `${item.project.name} ${item.project.path} ${title} ${item.session.firstMessage} ${item.session.id}`;
  });
}

export function moveSelection(state: WorkspaceTuiState, delta: number): WorkspaceTuiState {
  if (state.searchQuery.trim()) {
    const results = getSearchResults(state);
    if (results.length === 0) return state;
    const nextIdx = wrapIndex(state.selectedSearchIndex + delta, results.length);
    return { ...state, selectedSearchIndex: nextIdx };
  }

  if (state.focusPane === "projects") {
    if (state.projects.length === 0) return state;
    const cur = getSelectedProjectIndex(state);
    const nextIdx = wrapIndex(cur + delta, state.projects.length);
    const nextProject = state.projects[nextIdx];
    if (!nextProject) return state;

    const nextSelectedByProject = { ...state.selectedSessionIdByProject };
    if (!nextSelectedByProject[nextProject.path] && nextProject.sessions[0]) {
      nextSelectedByProject[nextProject.path] = nextProject.sessions[0].id;
    }

    return {
      ...state,
      selectedProjectPath: nextProject.path,
      selectedSessionIdByProject: nextSelectedByProject,
    };
  }

  const project = getSelectedProject(state);
  if (!project || project.sessions.length === 0) return state;
  const cur = getSelectedSessionIndex(state);
  const nextIdx = wrapIndex(cur + delta, project.sessions.length);
  const nextSession = project.sessions[nextIdx];
  if (!nextSession) return state;

  return {
    ...state,
    selectedSessionIdByProject: {
      ...state.selectedSessionIdByProject,
      [project.path]: nextSession.id,
    },
  };
}

export function formatSessionTitle(session: TuiSessionItem): string {
  const name = session.name?.trim();
  if (name) return name;
  const first = session.firstMessage.replace(/\s+/g, " ").trim();
  if (first) return first;
  return "(New session)";
}

export function formatRelativeTime(date: Date, now: Date = new Date()): string {
  const diffSec = Math.max(0, Math.floor((now.getTime() - date.getTime()) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}h ago`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  const diffMonth = Math.floor(diffDay / 30);
  if (diffMonth < 12) return `${diffMonth}mo ago`;
  return `${Math.floor(diffMonth / 12)}y ago`;
}

export function shortenHomePath(fullPath: string, homeDir: string): string {
  if (!fullPath) return "";
  if (homeDir && (fullPath === homeDir || fullPath.startsWith(`${homeDir}/`))) {
    return `~${fullPath.slice(homeDir.length)}`;
  }
  return fullPath;
}

export function computeWindowRange(
  selectedIndex: number,
  totalCount: number,
  maxVisible: number,
): { start: number; end: number } {
  if (totalCount <= 0 || maxVisible <= 0) return { start: 0, end: 0 };
  if (totalCount <= maxVisible) return { start: 0, end: totalCount };
  const clamped = clampIndex(selectedIndex, totalCount);
  const half = Math.floor(maxVisible / 2);
  let start = Math.max(0, clamped - half);
  let end = start + maxVisible;
  if (end > totalCount) {
    end = totalCount;
    start = Math.max(0, end - maxVisible);
  }
  return { start, end };
}

function clampIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  return Math.max(0, Math.min(index, length - 1));
}

function wrapIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  return ((index % length) + length) % length;
}
