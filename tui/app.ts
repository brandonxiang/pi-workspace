import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import {
  Input,
  Key,
  matchesKey,
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
  type Component,
  type Focusable,
} from "@earendil-works/pi-tui";
import type { SessionStatus } from "../server/utils/pi-sessions.js";
import {
  computeWindowRange,
  formatRelativeTime,
  formatSessionTitle,
  getActiveTarget,
  getSearchResults,
  getSelectedProject,
  getSelectedProjectIndex,
  getSelectedSessionIndex,
  moveSelection,
  shortenHomePath,
  type ModalState,
  type WorkspaceTuiState,
} from "./state.js";
import {
  expandUserPath,
  loadSessionPreview,
  type TuiProjectItem,
  type TuiSessionItem,
  type TuiSessionPreview,
} from "./store.js";

const RESET = "\x1b[0m";
const BOLD = "\x1b[1m";
const DIM = "\x1b[2m";
const CYAN = "\x1b[36m";
const GREEN = "\x1b[32m";
const YELLOW = "\x1b[33m";
const RED = "\x1b[31m";
const MAGENTA = "\x1b[35m";
const GRAY = "\x1b[90m";
const BG_ACTIVE = "\x1b[48;5;238m";
const BG_INACTIVE = "\x1b[48;5;235m";
const BG_HEADER = "\x1b[48;5;236m";
const FG_WHITE = "\x1b[97m";

const paint = (code: string, text: string) => `${code}${text}${RESET}`;

function inlineText(text: string): string {
  return stripTerminalSequences(text)
    .replace(/\s+/gu, " ")
    .replace(/\p{Cc}/gu, "")
    .trim();
}

function statusBadge(status: SessionStatus): string {
  switch (status) {
    case "in_progress":
      return paint(GREEN, "[active]");
    case "pending_review":
      return paint(YELLOW, "[review]");
    case "completed":
      return paint(GRAY, "[done]  ");
    case "initializing":
      return paint(CYAN, "[init]  ");
  }
}

function padLineToWidth(text: string, width: number): string {
  const truncated = truncateToWidth(text, width, "…", true);
  return truncated;
}

function renderModalFrame(
  title: string,
  bodyLines: string[],
  footerHint: string,
  width: number,
  accentCode = CYAN,
): string[] {
  const innerWidth = Math.max(10, width - 4);
  const titleText = ` ${title} `;
  const titleVis = visibleWidth(titleText);
  const rightRule = Math.max(1, innerWidth + 2 - titleVis - 1);
  const top = `${paint(accentCode, "╭─")}${paint(`${BOLD}${accentCode}`, titleText)}${paint(accentCode, `${"─".repeat(rightRule)}╮`)}`;
  const bottom = paint(accentCode, `╰${"─".repeat(innerWidth + 2)}╯`);

  const lines: string[] = [top];
  for (const raw of bodyLines) {
    const content = padLineToWidth(raw, innerWidth);
    lines.push(`${paint(accentCode, "│")} ${content} ${paint(accentCode, "│")}`);
  }
  lines.push(
    `${paint(accentCode, "│")} ${paint(GRAY, "─".repeat(innerWidth))} ${paint(accentCode, "│")}`,
  );
  lines.push(
    `${paint(accentCode, "│")} ${padLineToWidth(paint(DIM, footerHint), innerWidth)} ${paint(accentCode, "│")}`,
  );
  lines.push(bottom);
  return lines;
}

/**
 * Simple Tab completion for filesystem directory paths in the New Project modal.
 */
export function completeDirectoryPath(rawInput: string, homeDir = homedir()): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return "~/";

  const useTilde = trimmed === "~" || trimmed.startsWith("~/");
  const expanded =
    trimmed === "~"
      ? `${homeDir}/`
      : trimmed.startsWith("~/")
        ? path.join(homeDir, trimmed.slice(2))
        : path.resolve(trimmed);

  const endsWithSlash = trimmed.endsWith("/") || trimmed.endsWith(path.sep);
  const searchDir = endsWithSlash ? expanded : path.dirname(expanded);
  const prefix = endsWithSlash ? "" : path.basename(expanded);

  try {
    if (!existsSync(searchDir) || !statSync(searchDir).isDirectory()) {
      return rawInput;
    }
    const entries = readdirSync(searchDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith(prefix))
      .map((entry) => entry.name)
      .sort();

    if (entries.length === 0) return rawInput;

    let completedName = entries[0]!;
    if (entries.length > 1) {
      // Longest common prefix
      for (const name of entries.slice(1)) {
        let i = 0;
        while (i < completedName.length && i < name.length && completedName[i] === name[i]) {
          i += 1;
        }
        completedName = completedName.slice(0, i);
      }
    }

    const fullCompleted = path.join(searchDir, completedName) + (entries.length === 1 ? "/" : "");
    if (useTilde && fullCompleted.startsWith(`${homeDir}/`)) {
      return `~${fullCompleted.slice(homeDir.length)}`;
    }
    return fullCompleted;
  } catch {
    return rawInput;
  }
}

export interface WorkspaceTuiActions {
  onResumeSession: (project: TuiProjectItem, session: TuiSessionItem) => void;
  onNewSession: (project: TuiProjectItem) => void;
  onCreateProject: (inputPath: string, createDirIfMissing: boolean) => void;
  onDeleteProject: (project: TuiProjectItem) => void;
  onDeleteSession: (project: TuiProjectItem, session: TuiSessionItem) => void;
  onRefresh: () => void;
  onQuit: () => void;
}

export interface WorkspaceTuiAppOptions {
  getRows: () => number;
  requestRender: () => void;
  homeDir?: string;
  actions: WorkspaceTuiActions;
}

export class WorkspaceTuiApp implements Component, Focusable {
  focused = false;

  private state: WorkspaceTuiState;
  private readonly getRows: () => number;
  private readonly requestRender: () => void;
  private readonly homeDir: string;
  private readonly actions: WorkspaceTuiActions;

  private readonly searchInput: Input;
  private readonly projectPathInput: Input;
  private readonly previewCache = new Map<
    string,
    { modifiedMs: number; preview: TuiSessionPreview }
  >();

  constructor(initialState: WorkspaceTuiState, options: WorkspaceTuiAppOptions) {
    this.state = initialState;
    this.getRows = options.getRows;
    this.requestRender = options.requestRender;
    this.homeDir = options.homeDir ?? homedir();
    this.actions = options.actions;

    this.searchInput = new Input({
      prompt: `${paint(CYAN, "/")} `,
      placeholder: "Type to fuzzy search projects & sessions...",
      placeholderStyle: (t) => paint(DIM, t),
    });

    this.projectPathInput = new Input({
      prompt: `${paint(CYAN, "Path:")} `,
      placeholder: "~/github/my-project (Tab to complete)",
      placeholderStyle: (t) => paint(DIM, t),
    });
  }

  getState(): WorkspaceTuiState {
    return this.state;
  }

  setState(next: WorkspaceTuiState): void {
    this.state = next;
    this.syncChildFocus();
    this.requestRender();
  }

  clearPreviewCache(): void {
    this.previewCache.clear();
  }

  invalidate(): void {
    this.searchInput.invalidate();
    this.projectPathInput.invalidate();
  }

  private syncChildFocus(): void {
    this.searchInput.focused =
      this.focused && this.state.modal.kind === "none" && this.state.searchActive;
    this.projectPathInput.focused = this.focused && this.state.modal.kind === "create-project";
  }

  private updateState(patch: Partial<WorkspaceTuiState>): void {
    this.state = { ...this.state, ...patch };
    this.syncChildFocus();
    this.requestRender();
  }

  private getPreviewFor(session: TuiSessionItem): TuiSessionPreview {
    const modifiedMs = session.modified.getTime();
    const cached = this.previewCache.get(session.id);
    if (cached && cached.modifiedMs === modifiedMs) {
      return cached.preview;
    }
    const preview = loadSessionPreview(session);
    this.previewCache.set(session.id, { modifiedMs, preview });
    return preview;
  }

  handleInput(data: string): void {
    // Global quit with Ctrl+C
    if (matchesKey(data, Key.ctrl("c"))) {
      this.actions.onQuit();
      return;
    }

    if (this.state.modal.kind !== "none") {
      this.handleModalInput(data, this.state.modal);
      return;
    }

    if (this.state.searchActive) {
      this.handleSearchInput(data);
      return;
    }

    this.handleNormalInput(data);
  }

  private handleModalInput(data: string, modal: Exclude<ModalState, { kind: "none" }>): void {
    if (modal.kind === "help") {
      if (
        matchesKey(data, Key.escape) ||
        matchesKey(data, Key.enter) ||
        matchesKey(data, "?") ||
        matchesKey(data, "q")
      ) {
        this.updateState({ modal: { kind: "none" } });
      }
      return;
    }

    if (modal.kind === "create-project") {
      if (matchesKey(data, Key.escape)) {
        this.updateState({ modal: { kind: "none" } });
        return;
      }
      if (matchesKey(data, Key.tab)) {
        const completed = completeDirectoryPath(this.projectPathInput.getValue(), this.homeDir);
        this.projectPathInput.setValue(completed);
        this.requestRender();
        return;
      }
      if (matchesKey(data, Key.enter)) {
        this.submitCreateProjectInput();
        return;
      }
      this.projectPathInput.handleInput(data);
      if (modal.error) {
        this.updateState({ modal: { kind: "create-project" } });
      } else {
        this.requestRender();
      }
      return;
    }

    const cancel =
      matchesKey(data, Key.escape) || matchesKey(data, "n") || matchesKey(data, Key.shift("n"));
    const confirm = matchesKey(data, "y") || matchesKey(data, Key.shift("y"));

    if (modal.kind === "confirm-create-dir") {
      if (cancel) {
        this.updateState({ modal: { kind: "create-project" } });
        return;
      }
      if (matchesKey(data, Key.enter) || confirm) {
        const target = modal.resolvedPath;
        this.updateState({ modal: { kind: "none" } });
        this.actions.onCreateProject(target, true);
      }
      return;
    }

    if (modal.kind === "confirm-delete-project") {
      if (cancel) {
        this.updateState({ modal: { kind: "none" } });
        return;
      }
      if (confirm) {
        const target = modal.project;
        this.updateState({ modal: { kind: "none" } });
        this.actions.onDeleteProject(target);
      }
      return;
    }

    if (modal.kind === "confirm-delete-session") {
      if (cancel) {
        this.updateState({ modal: { kind: "none" } });
        return;
      }
      if (confirm) {
        const { project, session } = modal;
        this.updateState({ modal: { kind: "none" } });
        this.actions.onDeleteSession(project, session);
      }
    }
  }

  private submitCreateProjectInput(): void {
    const raw = this.projectPathInput.getValue().trim();
    if (!raw) {
      this.updateState({
        modal: { kind: "create-project", error: "Please enter a directory path." },
      });
      return;
    }

    const resolved = expandUserPath(raw, this.homeDir);
    if (!existsSync(resolved)) {
      this.updateState({
        modal: { kind: "confirm-create-dir", resolvedPath: resolved },
      });
      return;
    }

    try {
      if (!statSync(resolved).isDirectory()) {
        this.updateState({
          modal: { kind: "create-project", error: `Not a directory: ${resolved}` },
        });
        return;
      }
    } catch (error) {
      this.updateState({
        modal: {
          kind: "create-project",
          error: error instanceof Error ? error.message : String(error),
        },
      });
      return;
    }

    this.updateState({ modal: { kind: "none" } });
    this.actions.onCreateProject(resolved, false);
  }

  private handleSearchInput(data: string): void {
    if (matchesKey(data, Key.escape)) {
      this.searchInput.setValue("");
      this.updateState({
        searchActive: false,
        searchQuery: "",
        selectedSearchIndex: 0,
      });
      return;
    }

    if (matchesKey(data, Key.down) || matchesKey(data, Key.ctrl("n"))) {
      this.setState(moveSelection(this.state, 1));
      return;
    }

    if (matchesKey(data, Key.up) || matchesKey(data, Key.ctrl("p"))) {
      this.setState(moveSelection(this.state, -1));
      return;
    }

    if (matchesKey(data, Key.enter)) {
      const target = getActiveTarget(this.state);
      if (target.project && target.session) {
        this.actions.onResumeSession(target.project, target.session);
      }
      return;
    }

    this.searchInput.handleInput(data);
    const nextQuery = this.searchInput.getValue();
    if (nextQuery !== this.state.searchQuery) {
      this.updateState({
        searchQuery: nextQuery,
        selectedSearchIndex: 0,
      });
    } else {
      this.requestRender();
    }
  }

  private handleNormalInput(data: string): void {
    if (matchesKey(data, "q")) {
      this.actions.onQuit();
      return;
    }

    if (matchesKey(data, "?")) {
      this.updateState({ modal: { kind: "help" }, statusMessage: null });
      return;
    }

    if (matchesKey(data, "/")) {
      this.searchInput.setValue(this.state.searchQuery);
      this.updateState({ searchActive: true, statusMessage: null });
      return;
    }

    if (matchesKey(data, Key.escape)) {
      if (this.state.searchQuery) {
        this.searchInput.setValue("");
        this.updateState({ searchQuery: "", selectedSearchIndex: 0 });
      } else if (this.state.statusMessage) {
        this.updateState({ statusMessage: null });
      }
      return;
    }

    if (matchesKey(data, Key.tab) || matchesKey(data, Key.shift("tab"))) {
      this.updateState({
        focusPane: this.state.focusPane === "projects" ? "sessions" : "projects",
        statusMessage: null,
      });
      return;
    }

    if (matchesKey(data, Key.left) || matchesKey(data, "h")) {
      if (this.state.focusPane !== "projects") {
        this.updateState({ focusPane: "projects", statusMessage: null });
      }
      return;
    }

    if (matchesKey(data, Key.right) || matchesKey(data, "l")) {
      if (this.state.focusPane !== "sessions") {
        this.updateState({ focusPane: "sessions", statusMessage: null });
      }
      return;
    }

    if (matchesKey(data, Key.down) || matchesKey(data, "j")) {
      this.setState(moveSelection(this.state, 1));
      return;
    }

    if (matchesKey(data, Key.up) || matchesKey(data, "k")) {
      this.setState(moveSelection(this.state, -1));
      return;
    }

    if (matchesKey(data, Key.pageDown)) {
      this.setState(moveSelection(this.state, 8));
      return;
    }

    if (matchesKey(data, Key.pageUp)) {
      this.setState(moveSelection(this.state, -8));
      return;
    }

    if (matchesKey(data, "p")) {
      this.updateState({ showPreview: !this.state.showPreview });
      return;
    }

    if (matchesKey(data, "r") || matchesKey(data, Key.shift("r"))) {
      this.actions.onRefresh();
      return;
    }

    if (matchesKey(data, Key.shift("n"))) {
      const currentProject = getSelectedProject(this.state);
      const defaultDir = currentProject
        ? shortenHomePath(path.dirname(currentProject.path), this.homeDir) + "/"
        : shortenHomePath(process.cwd(), this.homeDir);
      this.projectPathInput.setValue(defaultDir);
      this.updateState({
        modal: { kind: "create-project" },
        statusMessage: null,
      });
      return;
    }

    if (matchesKey(data, "n")) {
      const project = getSelectedProject(this.state);
      if (project) {
        this.actions.onNewSession(project);
      } else {
        this.updateState({
          statusMessage: {
            text: "No project selected. Press Shift+N to create a new project.",
            tone: "info",
          },
        });
      }
      return;
    }

    if (matchesKey(data, "d") || matchesKey(data, Key.delete) || matchesKey(data, Key.backspace)) {
      const target = getActiveTarget(this.state);
      if (this.state.focusPane === "projects" && !this.state.searchQuery.trim()) {
        if (target.project) {
          this.updateState({
            modal: { kind: "confirm-delete-project", project: target.project },
            statusMessage: null,
          });
        }
      } else if (target.project && target.session) {
        this.updateState({
          modal: {
            kind: "confirm-delete-session",
            project: target.project,
            session: target.session,
          },
          statusMessage: null,
        });
      }
      return;
    }

    if (matchesKey(data, Key.shift("d"))) {
      const project = getSelectedProject(this.state);
      if (project) {
        this.updateState({
          modal: { kind: "confirm-delete-project", project },
          statusMessage: null,
        });
      }
      return;
    }

    if (matchesKey(data, Key.enter)) {
      if (this.state.focusPane === "projects" && !this.state.searchQuery.trim()) {
        const project = getSelectedProject(this.state);
        if (project && project.sessions.length > 0) {
          this.updateState({ focusPane: "sessions" });
        }
        return;
      }

      const target = getActiveTarget(this.state);
      if (target.project && target.session) {
        this.actions.onResumeSession(target.project, target.session);
      }
    }
  }

  render(width: number): string[] {
    this.syncChildFocus();
    const safeWidth = Math.max(30, width);
    const totalRows = Math.max(12, this.getRows());

    const headerLines = this.renderHeader(safeWidth);
    const searchLines = this.renderSearchBar(safeWidth);
    const footerLines = this.renderFooter(safeWidth);

    const bodyHeight = Math.max(
      4,
      totalRows - headerLines.length - searchLines.length - footerLines.length,
    );

    const bodyLines = this.state.searchQuery.trim()
      ? this.renderSearchBody(safeWidth, bodyHeight)
      : this.renderSplitBody(safeWidth, bodyHeight);

    const screen = [...headerLines, ...searchLines, ...bodyLines, ...footerLines].slice(
      0,
      totalRows,
    );

    while (screen.length < totalRows) {
      screen.push(" ".repeat(safeWidth));
    }

    if (this.state.modal.kind !== "none") {
      return this.compositeModal(screen, safeWidth, totalRows, this.state.modal);
    }

    return screen.map((line) => truncateToWidth(line, safeWidth, "…", true));
  }

  private renderHeader(width: number): string[] {
    const totalProjects = this.state.projects.length;
    const totalSessions = this.state.projects.reduce((sum, p) => sum + p.sessions.length, 0);
    const left = ` ${paint(`${BOLD}${CYAN}`, "pi-workspace")} ${paint(DIM, "TUI")}  ${paint(GRAY, `${totalProjects} projects · ${totalSessions} sessions`)}`;
    const right = `${paint(DIM, "[/] Search  [N] New Project  [?] Help ")}`;
    const leftWidth = visibleWidth(left);
    const rightWidth = visibleWidth(right);
    const gap = Math.max(1, width - leftWidth - rightWidth);
    const bar = `${left}${" ".repeat(gap)}${right}`;
    return [`${BG_HEADER}${truncateToWidth(bar, width, "…", true)}${RESET}`];
  }

  private renderSearchBar(width: number): string[] {
    const innerWidth = Math.max(10, width - 2);
    let content: string;
    if (this.state.searchActive) {
      const inputLine = this.searchInput.render(innerWidth)[0] ?? "";
      content = ` ${inputLine}`;
    } else if (this.state.searchQuery.trim()) {
      content = ` ${paint(CYAN, "/")} ${inlineText(this.state.searchQuery)}  ${paint(DIM, "(Esc to clear, / to edit)")}`;
    } else {
      content = ` ${paint(DIM, "/ Press '/' to fuzzy search across all projects & sessions")}`;
    }
    return [truncateToWidth(content, width, "…", true), paint(GRAY, "─".repeat(width))];
  }

  private renderSplitBody(width: number, height: number): string[] {
    const dividerWidth = 3; // " │ "
    const leftWidth = Math.max(20, Math.min(36, Math.floor(width * 0.32)));
    const rightWidth = Math.max(20, width - leftWidth - dividerWidth);

    const leftLines = this.renderProjectsPane(leftWidth, height);
    const rightLines = this.renderSessionsAndPreviewPane(rightWidth, height);

    const sep = paint(GRAY, " │ ");
    const combined: string[] = [];
    for (let row = 0; row < height; row += 1) {
      const l = padLineToWidth(leftLines[row] ?? "", leftWidth);
      const r = padLineToWidth(rightLines[row] ?? "", rightWidth);
      combined.push(`${l}${sep}${r}`);
    }
    return combined;
  }

  private renderProjectsPane(width: number, height: number): string[] {
    const isFocused = this.state.focusPane === "projects" && !this.state.searchActive;
    const titleColor = isFocused ? `${BOLD}${CYAN}` : BOLD;
    const lines: string[] = [
      padLineToWidth(
        `${paint(titleColor, `PROJECTS (${this.state.projects.length})`)}${isFocused ? paint(CYAN, " ●") : ""}`,
        width,
      ),
    ];

    const listHeight = Math.max(1, height - 1);
    if (this.state.projects.length === 0) {
      lines.push(paint(DIM, "No Pi projects found."));
      lines.push(paint(DIM, "Press N to add a project."));
      while (lines.length < height) lines.push("");
      return lines.slice(0, height);
    }

    const selectedIndex = getSelectedProjectIndex(this.state);
    const { start, end } = computeWindowRange(
      selectedIndex,
      this.state.projects.length,
      listHeight,
    );

    for (let i = start; i < end; i += 1) {
      const project = this.state.projects[i]!;
      const selected = i === selectedIndex;
      const countText = `(${project.sessions.length})`;
      const prefix = selected ? (isFocused ? paint(CYAN, "▸ ") : paint(GRAY, "▸ ")) : "  ";
      const maxNameWidth = Math.max(4, width - visibleWidth(prefix) - countText.length - 1);
      const nameStr = truncateToWidth(inlineText(project.name), maxNameWidth, "…");
      const pad = Math.max(
        1,
        width - visibleWidth(prefix) - visibleWidth(nameStr) - countText.length,
      );

      let rowText = `${prefix}${selected ? paint(`${BOLD}${FG_WHITE}`, nameStr) : nameStr}${" ".repeat(pad)}${paint(DIM, countText)}`;
      rowText = padLineToWidth(rowText, width);
      if (selected) {
        rowText = `${isFocused ? BG_ACTIVE : BG_INACTIVE}${rowText}${RESET}`;
      }
      lines.push(rowText);
    }

    while (lines.length < height) {
      lines.push("");
    }
    return lines.slice(0, height);
  }

  private renderSessionsAndPreviewPane(width: number, height: number): string[] {
    const project = getSelectedProject(this.state);
    const session = getActiveTarget(this.state).session;

    const previewHeight = this.state.showPreview && height >= 10 ? 6 : 0;
    const listHeight = Math.max(3, height - previewHeight);

    const listLines = this.renderSessionsList(project, width, listHeight);
    if (previewHeight === 0) {
      return listLines.slice(0, height);
    }

    const previewLines = this.renderPreviewPane(project, session, width, previewHeight);
    return [...listLines, ...previewLines].slice(0, height);
  }

  private renderSessionsList(
    project: TuiProjectItem | null,
    width: number,
    height: number,
  ): string[] {
    const isFocused = this.state.focusPane === "sessions" && !this.state.searchActive;
    const titleColor = isFocused ? `${BOLD}${CYAN}` : BOLD;

    if (!project) {
      const lines = [paint(titleColor, "SESSIONS"), paint(DIM, "Select or create a project.")];
      while (lines.length < height) lines.push("");
      return lines.slice(0, height);
    }

    const headerPath = inlineText(shortenHomePath(project.path, this.homeDir));
    const header = `${paint(titleColor, `SESSIONS · ${inlineText(project.name)}`)} ${paint(DIM, headerPath)}${isFocused ? paint(CYAN, " ●") : ""}`;
    const lines: string[] = [padLineToWidth(header, width)];

    const visibleRows = Math.max(1, height - 1);
    if (project.sessions.length === 0) {
      lines.push(paint(DIM, "No sessions in this project. Press n to start one."));
      while (lines.length < height) lines.push("");
      return lines.slice(0, height);
    }

    const selectedIndex = getSelectedSessionIndex(this.state);
    const { start, end } = computeWindowRange(selectedIndex, project.sessions.length, visibleRows);

    for (let i = start; i < end; i += 1) {
      const session = project.sessions[i]!;
      const selected = i === selectedIndex;
      lines.push(this.formatSessionRow(session, width, selected, isFocused));
    }

    while (lines.length < height) {
      lines.push("");
    }
    return lines.slice(0, height);
  }

  private formatSessionRow(
    session: TuiSessionItem,
    width: number,
    selected: boolean,
    isFocused: boolean,
    projectPrefix?: string,
  ): string {
    const pointer = selected ? (isFocused ? paint(CYAN, "▸ ") : paint(GRAY, "▸ ")) : "  ";
    const badge = statusBadge(session.status);
    const relTime = formatRelativeTime(session.modified);
    const meta = `${session.messageCount}m · ${relTime}`;
    const metaStyled = paint(DIM, meta);

    const titleRaw = inlineText(formatSessionTitle(session));
    const prefixPart = projectPrefix
      ? `${paint(MAGENTA, inlineText(projectPrefix))} ${paint(GRAY, "/")} `
      : "";

    const fixedWidth =
      visibleWidth(pointer) +
      visibleWidth(badge) +
      1 +
      visibleWidth(prefixPart) +
      2 +
      visibleWidth(metaStyled);
    const availTitle = Math.max(6, width - fixedWidth);
    const titleTruncated = truncateToWidth(titleRaw, availTitle, "…");
    const titleStyled = selected ? paint(`${BOLD}${FG_WHITE}`, titleTruncated) : titleTruncated;

    const leftPart = `${pointer}${badge} ${prefixPart}${titleStyled}`;
    const gap = Math.max(1, width - visibleWidth(leftPart) - visibleWidth(metaStyled));
    let row = padLineToWidth(`${leftPart}${" ".repeat(gap)}${metaStyled}`, width);

    if (selected) {
      row = `${isFocused ? BG_ACTIVE : BG_INACTIVE}${row}${RESET}`;
    }
    return row;
  }

  private renderSearchBody(width: number, height: number): string[] {
    const results = getSearchResults(this.state);
    const previewHeight = this.state.showPreview && height >= 10 ? 6 : 0;
    const listHeight = Math.max(3, height - previewHeight);

    const lines: string[] = [
      padLineToWidth(
        `${paint(`${BOLD}${CYAN}`, `SEARCH RESULTS (${results.length})`)} ${paint(DIM, `for "${inlineText(this.state.searchQuery)}"`)}`,
        width,
      ),
    ];

    const visibleRows = Math.max(1, listHeight - 1);
    if (results.length === 0) {
      lines.push(paint(DIM, "No matching sessions. Press Esc to clear filter."));
    } else {
      const selectedIdx = Math.max(0, Math.min(this.state.selectedSearchIndex, results.length - 1));
      const { start, end } = computeWindowRange(selectedIdx, results.length, visibleRows);
      for (let i = start; i < end; i += 1) {
        const hit = results[i]!;
        lines.push(
          this.formatSessionRow(hit.session, width, i === selectedIdx, true, hit.project.name),
        );
      }
    }

    while (lines.length < listHeight) {
      lines.push("");
    }

    if (previewHeight === 0) {
      return lines.slice(0, height);
    }

    const active = getActiveTarget(this.state);
    const previewLines = this.renderPreviewPane(
      active.project,
      active.session,
      width,
      previewHeight,
    );
    return [...lines.slice(0, listHeight), ...previewLines].slice(0, height);
  }

  private renderPreviewPane(
    project: TuiProjectItem | null,
    session: TuiSessionItem | null,
    width: number,
    height: number,
  ): string[] {
    const lines: string[] = [paint(GRAY, "─".repeat(width))];

    if (!project || !session) {
      lines.push(paint(DIM, "No session selected."));
      while (lines.length < height) lines.push("");
      return lines.slice(0, height);
    }

    const preview = this.getPreviewFor(session);
    const pathDisplay = inlineText(shortenHomePath(project.path, this.homeDir));
    const modelLabel = preview.model
      ? inlineText(`${preview.model.provider}/${preview.model.modelId}`)
      : "default model";

    lines.push(
      padLineToWidth(
        `${paint(BOLD, "PREVIEW")}  ${paint(DIM, pathDisplay)}  ${paint(GRAY, "·")}  ${paint(CYAN, modelLabel)}`,
        width,
      ),
    );
    lines.push(
      padLineToWidth(
        `${paint(DIM, "ID:")} ${inlineText(session.id.slice(0, 12))}  ${paint(DIM, "Messages:")} ${session.messageCount}  ${paint(DIM, "Updated:")} ${formatRelativeTime(session.modified)}`,
        width,
      ),
    );
    lines.push(
      padLineToWidth(
        `${paint(DIM, "First:")} ${inlineText(session.firstMessage) || paint(DIM, "(empty)")}`,
        width,
      ),
    );
    if (preview.lastMessageText) {
      const roleTag = preview.lastMessageRole === "assistant" ? "Assistant" : "User";
      lines.push(
        padLineToWidth(
          `${paint(DIM, `Last (${roleTag}):`)} ${inlineText(preview.lastMessageText)}`,
          width,
        ),
      );
    } else {
      lines.push(paint(DIM, "Last: (no messages yet)"));
    }

    while (lines.length < height) {
      lines.push("");
    }
    return lines.slice(0, height);
  }

  private renderFooter(width: number): string[] {
    const rule = paint(GRAY, "─".repeat(width));
    if (this.state.statusMessage) {
      const toneCode = this.state.statusMessage.tone === "error" ? RED : GREEN;
      const msg = ` ${paint(toneCode, inlineText(this.state.statusMessage.text))}`;
      return [rule, padLineToWidth(msg, width)];
    }

    const hints = this.state.searchActive
      ? ["[Enter] Resume", "[↑/↓] Navigate", "[Esc] Clear Search", "[Ctrl+C] Quit"]
      : [
          "[Enter] Resume",
          "[n] New Session",
          "[N] New Project",
          "[d] Delete",
          "[Tab] Switch Pane",
          "[/] Search",
          "[p] Preview",
          "[r] Refresh",
          "[?] Help",
          "[q] Quit",
        ];

    return [rule, padLineToWidth(` ${paint(DIM, hints.join("  "))}`, width)];
  }

  private compositeModal(
    baseScreen: string[],
    width: number,
    height: number,
    modal: Exclude<ModalState, { kind: "none" }>,
  ): string[] {
    const modalWidth = Math.max(36, Math.min(72, width - 6));
    const innerWidth = modalWidth - 4;
    let modalLines: string[];

    if (modal.kind === "create-project") {
      const inputLine = this.projectPathInput.render(innerWidth)[0] ?? "";
      const body: string[] = [
        "Enter the local directory path for the new Pi project:",
        "",
        inputLine,
      ];
      if (modal.error) {
        body.push("", paint(RED, modal.error));
      }
      modalLines = renderModalFrame(
        "New Pi Project",
        body,
        "[Enter] Create  [Tab] Complete Path  [Esc] Cancel",
        modalWidth,
        CYAN,
      );
    } else if (modal.kind === "confirm-create-dir") {
      const wrapped = wrapTextWithAnsi(
        `Directory does not exist:\n${inlineText(shortenHomePath(modal.resolvedPath, this.homeDir))}\n\nCreate this directory and initialize a Pi project?`,
        innerWidth,
      );
      modalLines = renderModalFrame(
        "Create Directory?",
        wrapped,
        "[y/Enter] Create Directory  [n/Esc] Back",
        modalWidth,
        YELLOW,
      );
    } else if (modal.kind === "confirm-delete-project") {
      const body = [
        ...wrapTextWithAnsi(
          `Delete Pi project "${inlineText(modal.project.name)}" (${modal.project.sessions.length} sessions)?`,
          innerWidth,
        ),
        "",
        ...wrapTextWithAnsi(
          paint(
            DIM,
            `Only Pi session history will be removed. Source files in ${inlineText(shortenHomePath(modal.project.path, this.homeDir))} will NOT be deleted.`,
          ),
          innerWidth,
        ),
      ];
      modalLines = renderModalFrame(
        "Delete Pi Project",
        body,
        "[y] Confirm Delete  [n/Esc] Cancel",
        modalWidth,
        RED,
      );
    } else if (modal.kind === "confirm-delete-session") {
      const title = inlineText(formatSessionTitle(modal.session));
      const body = [
        ...wrapTextWithAnsi(
          `Delete session "${title}" from project "${inlineText(modal.project.name)}"?`,
          innerWidth,
        ),
        "",
        paint(DIM, `Session ID: ${inlineText(modal.session.id)}`),
      ];
      modalLines = renderModalFrame(
        "Delete Pi Session",
        body,
        "[y] Confirm Delete  [n/Esc] Cancel",
        modalWidth,
        RED,
      );
    } else {
      const body = [
        `${paint(CYAN, "Enter")}         Resume selected Pi session (returns here on exit)`,
        `${paint(CYAN, "Tab / h / l")}   Switch focus between Projects and Sessions`,
        `${paint(CYAN, "j / k / ↑ / ↓")} Move selection up or down`,
        `${paint(CYAN, "/")}             Fuzzy search across all projects and sessions`,
        `${paint(CYAN, "n")}             Start a new Pi session in selected project`,
        `${paint(CYAN, "N")}             Create a new Pi project from a local directory`,
        `${paint(CYAN, "d")}             Delete selected session (or project when left focused)`,
        `${paint(CYAN, "D")}             Delete selected Pi project (keeps source files)`,
        `${paint(CYAN, "p")}             Toggle bottom preview panel`,
        `${paint(CYAN, "r")}             Reload projects and sessions from disk`,
        `${paint(CYAN, "q / Ctrl+C")}    Quit pi-workspace TUI`,
      ];
      modalLines = renderModalFrame("Keybindings", body, "[Esc / ? / q] Close", modalWidth, CYAN);
    }

    const startRow = Math.max(0, Math.floor((height - modalLines.length) / 2));
    const startCol = Math.max(0, Math.floor((width - modalWidth) / 2));

    const result = [...baseScreen];
    for (let i = 0; i < modalLines.length; i += 1) {
      const rowIdx = startRow + i;
      if (rowIdx >= height) break;
      const modalLine = padLineToWidth(modalLines[i]!, modalWidth);
      const leftPad = " ".repeat(startCol);
      const rightPad = " ".repeat(Math.max(0, width - startCol - modalWidth));
      result[rowIdx] = `${paint(DIM, leftPad)}${modalLine}${paint(DIM, rightPad)}`;
    }

    return result;
  }
}
