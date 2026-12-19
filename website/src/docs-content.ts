import type { Locale } from "./content";

export type DocId = "start" | "tui" | "web" | "configuration" | "troubleshooting";

type DocSection = {
  title: string;
  paragraphs?: string[];
  code?: string;
  items?: string[];
  keys?: [string, string][];
  note?: string;
};

type DocPage = {
  id: DocId;
  number: string;
  nav: string;
  eyebrow: string;
  title: string;
  summary: string;
  sections: DocSection[];
};

export const docContent: Record<
  Locale,
  { title: string; label: string; next: string; pages: DocPage[] }
> = {
  en: {
    title: "Documentation",
    label: "GUIDES / 01—05",
    next: "Continue reading",
    pages: [
      {
        id: "start",
        number: "01",
        nav: "Quick start",
        eyebrow: "GET STARTED",
        title: "Make yourself at home.",
        summary: "Install pi-workspace, choose your interface, and get back to your Pi sessions.",
        sections: [
          {
            title: "Before you begin",
            paragraphs: [
              "Use Node.js 22.19.0 or later. Install the Pi CLI and make sure the pi command is available when you want to resume sessions in the terminal.",
            ],
          },
          {
            title: "Install pi-workspace",
            paragraphs: [
              "Install the CLI globally with npm. The piw command is a short alias for pi-workspace.",
            ],
            code: "npm install -g pi-workspace",
          },
          {
            title: "Choose your workspace",
            paragraphs: [
              "Start the keyboard-first terminal workspace, or open the local Web UI in your browser.",
            ],
            code: "piw                 # terminal workspace\npiw web             # Web UI at 127.0.0.1:8787\npiw web --port 8888 # choose a port",
            note: "Both interfaces use Pi sessions stored on your machine. The TUI returns to its list after you exit Pi.",
          },
          {
            title: "Open from Pi",
            paragraphs: [
              "Install pi-workspace as a Pi package, then restart Pi or run /reload. Run /workspace inside Pi to open the TUI; press q to return to your original session. Run /workspace web to start the Web UI in the background and /workspace web stop to stop it. The server stops when the Pi session shuts down or reloads.",
            ],
            code: "pi install npm:pi-workspace\n# Inside Pi, after restarting or running /reload:\n/workspace\n/workspace web\n/workspace web --port 8888\n/workspace web status\n/workspace web stop",
            note: "The Pi extension is not included in npm version 0.7.0; it will be available in the next release. To try the current checkout, build it and run pi install /path/to/pi-workspace.",
          },
        ],
      },
      {
        id: "tui",
        number: "02",
        nav: "Terminal UI",
        eyebrow: "INTERFACE / TERMINAL",
        title: "Everything, a keystroke away.",
        summary:
          "Find a project, preview its sessions, and hand the terminal over to the native Pi CLI.",
        sections: [
          {
            title: "Open and navigate",
            paragraphs: [
              "Run piw or pi-workspace. Projects are on the left, sessions on the right, and the selected session is previewed below. Use Tab to switch panes and the arrow keys or j / k to move.",
            ],
            code: "piw\npi-workspace tui",
          },
          {
            title: "Resume a session",
            paragraphs: [
              "Select a session in the right pane and press Enter. Pi opens with that session in its project directory; when Pi exits, the list refreshes and the TUI returns.",
              "Press / to search across projects, paths, session titles, and first messages. Use the arrow keys to choose a result and Enter to resume it.",
            ],
            note: "Pi must be available on PATH. Set PI_BIN to a different executable if needed.",
          },
          {
            title: "Keyboard reference",
            keys: [
              ["Tab / h / l", "Switch project and session panes"],
              ["↑ / ↓ or j / k", "Move the selection"],
              ["Enter", "Resume the selected session"],
              ["/", "Search projects and sessions"],
              ["n / N", "Start a Pi session / add a project"],
              ["d / D", "Delete selected item / delete project"],
              ["p / r", "Toggle preview / refresh from disk"],
              ["? / q", "Show help / quit"],
            ],
          },
          {
            title: "Create and delete",
            paragraphs: [
              "Press n to start a new Pi session in the selected project. Press N to add a project path; the TUI can create a missing directory after confirmation.",
              "Press d with the relevant pane focused, then y to confirm or n / Esc to cancel. Deleting a project removes its Pi session history, not the source directory.",
            ],
            note: "If you delete the last session, the project disappears from the list because projects are discovered from session files.",
          },
        ],
      },
      {
        id: "web",
        number: "03",
        nav: "Web UI",
        eyebrow: "INTERFACE / BROWSER",
        title: "A little more room to work.",
        summary: "Continue a conversation, review its history, or open Pi in a browser terminal.",
        sections: [
          {
            title: "Start the Web UI",
            paragraphs: [
              "Run the command below, then open the address in your browser. The server listens on localhost.",
            ],
            code: "piw web\n# Open http://127.0.0.1:8787",
          },
          {
            title: "Browse and continue",
            paragraphs: [
              "The sidebar groups Pi sessions by project. Select a session to review its history and continue in Chat mode. Create sessions, rename them, and change their status from the session controls.",
            ],
            items: [
              "Responses stream as they arrive.",
              "Choose a model in Settings and attach images when the selected model supports vision.",
              "Queue a follow-up or steer an active response.",
            ],
          },
          {
            title: "Switch to the terminal",
            paragraphs: [
              "Choose Terminal mode in Settings → Mode to open an interactive terminal in the selected session’s project. Pi starts with that session. Switch back to Chat mode to continue in the browser.",
            ],
            note: "Chat sessions use Pi's configured or default tools, which can include shell and file operations. Terminal mode runs the native Pi CLI with its own configured tools.",
          },
          {
            title: "Return to a session",
            paragraphs: [
              "The URL identifies the selected session and panel, so you can bookmark a view on your machine.",
            ],
            code: "/sessions/<sessionId>?panel=chat\n/sessions/<sessionId>?panel=terminal",
          },
        ],
      },
      {
        id: "configuration",
        number: "04",
        nav: "Configuration",
        eyebrow: "REFERENCE / SETUP",
        title: "Use what you already have.",
        summary: "pi-workspace reads your local Pi setup and keeps configuration close to home.",
        sections: [
          {
            title: "Pi credentials and sessions",
            paragraphs: [
              "The Web server reads your Pi credentials and custom models from the local Pi agent directory. Sessions are discovered from Pi’s session storage.",
            ],
            code: "~/.pi/agent/auth.json\n~/.pi/agent/models.json\n~/.pi/agent/sessions/",
            note: "Provider credentials stay on the server. Environment variables can override provider credentials at runtime.",
          },
          {
            title: "Choose a port",
            paragraphs: [
              "Pass a port to the web command, or set PORT in the shell before starting it.",
            ],
            code: "piw web --port 8888\nPORT=8888 piw web",
          },
          {
            title: "Choose the Pi executable",
            paragraphs: [
              "The TUI looks for pi on PATH. PI_BIN overrides the executable used to resume or start a session.",
            ],
            code: "PI_BIN=/path/to/pi piw",
          },
          {
            title: "Local access",
            paragraphs: [
              "The Web UI listens on 127.0.0.1 and has no built-in authentication. Keep it local unless you add authentication and appropriate isolation.",
            ],
          },
        ],
      },
      {
        id: "troubleshooting",
        number: "05",
        nav: "Troubleshooting",
        eyebrow: "REFERENCE / HELP",
        title: "Back on track.",
        summary: "A few quick checks for the most common setup and navigation issues.",
        sections: [
          {
            title: "Pi executable not found",
            paragraphs: [
              "Check that pi is installed and available from your shell. If it lives somewhere else, start piw with PI_BIN set to its path.",
            ],
            code: "which pi\nPI_BIN=/path/to/pi piw",
          },
          {
            title: "A project or session is missing",
            paragraphs: [
              "Press r in the TUI to reload sessions from disk. A project appears when Pi has a session for its working directory. If its source directory was moved or deleted, restore the directory before resuming the session.",
            ],
          },
          {
            title: "A shortcut does not work",
            paragraphs: [
              "Shortcuts operate on the focused pane. Press Tab to switch panes; the focused heading has a dot. Search mode accepts text, so press Esc to leave it before using list shortcuts. Press ? for the built-in key reference.",
            ],
          },
          {
            title: "The browser will not open",
            paragraphs: [
              "Make sure piw web is still running, then visit the address it prints. If the port is in use, pass a different one.",
            ],
            code: "piw web --port 8888",
          },
        ],
      },
    ],
  },
  zh: {
    title: "使用文档",
    label: "使用指南 / 01—05",
    next: "继续阅读",
    pages: [
      {
        id: "start",
        number: "01",
        nav: "快速开始",
        eyebrow: "开始使用",
        title: "从这里开始。",
        summary: "安装 pi-workspace，选择适合自己的界面，继续你的 Pi 会话。",
        sections: [
          {
            title: "开始之前",
            paragraphs: [
              "需要 Node.js 22.19.0 或更高版本。若要在终端中恢复会话，请先安装 Pi CLI，并确保可以运行 pi 命令。",
            ],
          },
          {
            title: "安装 pi-workspace",
            paragraphs: ["使用 npm 全局安装。piw 是 pi-workspace 的简短别名。"],
            code: "npm install -g pi-workspace",
          },
          {
            title: "选择工作方式",
            paragraphs: ["启动键盘优先的终端工作台，或在浏览器中打开本地 Web UI。"],
            code: "piw                 # 终端工作台\npiw web             # Web UI：127.0.0.1:8787\npiw web --port 8888 # 指定端口",
            note: "两个界面使用同一份本地 Pi 会话。退出 Pi 后，TUI 会自动返回列表。",
          },
          {
            title: "在 Pi 中打开",
            paragraphs: [
              "将 pi-workspace 安装为 Pi package，然后重启 Pi 或运行 /reload。在 Pi 中输入 /workspace 打开 TUI；按 q 返回原会话。输入 /workspace web 在后台启动 Web UI，输入 /workspace web stop 停止。Pi 会话关闭或重新加载时，服务也会停止。",
            ],
            code: "pi install npm:pi-workspace\n# 重启 Pi 或运行 /reload 后，在 Pi 中输入：\n/workspace\n/workspace web\n/workspace web --port 8888\n/workspace web status\n/workspace web stop",
            note: "npm 的 0.7.0 版本尚未包含 Pi 扩展，该功能将在下个版本发布。也可以先构建本地仓库，再运行 pi install /path/to/pi-workspace 试用。",
          },
        ],
      },
      {
        id: "tui",
        number: "02",
        nav: "终端 TUI",
        eyebrow: "界面 / 终端",
        title: "指尖可及的工作台。",
        summary: "找到项目、预览会话，将终端交给原生 Pi CLI 继续工作。",
        sections: [
          {
            title: "打开与导航",
            paragraphs: [
              "运行 piw 或 pi-workspace。左侧是项目，右侧是会话，下方显示选中会话的预览。按 Tab 切换栏位，用方向键或 j / k 移动。",
            ],
            code: "piw\npi-workspace tui",
          },
          {
            title: "恢复会话",
            paragraphs: [
              "在右侧选中会话并按 Enter。Pi 会在对应项目目录中打开该会话；退出 Pi 后列表会刷新并返回 TUI。",
              "按 / 可搜索项目、路径、会话标题和首条消息；用方向键选择结果，按 Enter 恢复。",
            ],
            note: "需要在 PATH 中找到 pi；也可以用 PI_BIN 指定可执行文件。",
          },
          {
            title: "快捷键速查",
            keys: [
              ["Tab / h / l", "切换项目与会话栏"],
              ["↑ / ↓ 或 j / k", "移动选中项"],
              ["Enter", "恢复选中的会话"],
              ["/", "搜索项目和会话"],
              ["n / N", "新建 Pi 会话 / 添加项目"],
              ["d / D", "删除当前项 / 删除项目"],
              ["p / r", "切换预览 / 从磁盘刷新"],
              ["? / q", "显示帮助 / 退出"],
            ],
          },
          {
            title: "创建与删除",
            paragraphs: [
              "按 n 在当前项目启动新的 Pi 会话。按 N 输入项目路径；目录不存在时，可在确认后创建。",
              "将焦点切到目标栏位后按 d，再按 y 确认，或按 n / Esc 取消。删除项目会移除该项目的 Pi 会话记录，不会删除源码目录。",
            ],
            note: "项目由会话文件发现；删除最后一个会话后，该项目会从列表消失。",
          },
        ],
      },
      {
        id: "web",
        number: "03",
        nav: "Web UI",
        eyebrow: "界面 / 浏览器",
        title: "给工作多一点空间。",
        summary: "继续对话、查看历史，或在浏览器终端里打开 Pi。",
        sections: [
          {
            title: "启动 Web UI",
            paragraphs: ["运行下面的命令，然后在浏览器中打开对应地址。服务只监听本机。"],
            code: "piw web\n# 浏览器打开 http://127.0.0.1:8787",
          },
          {
            title: "浏览并继续",
            paragraphs: [
              "侧边栏按项目组织 Pi 会话。选择会话即可查看历史，并在对话模式下继续。通过会话菜单可新建、重命名及切换状态。",
            ],
            items: [
              "回复会随着生成实时显示。",
              "在设置中选择模型；支持视觉的模型可以接收图片。",
              "可在回复期间排队发送后续消息，或立即调整方向。",
            ],
          },
          {
            title: "切换到终端",
            paragraphs: [
              "在 设置 → 模式 中选择终端模式，即可在选中会话的项目目录打开交互终端，Pi 会使用该会话启动。切回对话模式可继续在浏览器中交流。",
            ],
            note: "对话会话使用 Pi 已配置或默认的工具，可能包含 Shell 和文件操作；终端模式运行原生 Pi CLI 及其配置的工具。",
          },
          {
            title: "返回会话",
            paragraphs: ["网址包含选中的会话与面板，可以在本机保存书签。"],
            code: "/sessions/<sessionId>?panel=chat\n/sessions/<sessionId>?panel=terminal",
          },
        ],
      },
      {
        id: "configuration",
        number: "04",
        nav: "配置",
        eyebrow: "参考 / 配置",
        title: "沿用已有的设置。",
        summary: "pi-workspace 读取本机 Pi 环境，让配置留在手边。",
        sections: [
          {
            title: "Pi 凭据与会话",
            paragraphs: [
              "Web 服务从本地 Pi agent 目录读取凭据和自定义模型，并从 Pi 的会话存储发现会话。",
            ],
            code: "~/.pi/agent/auth.json\n~/.pi/agent/models.json\n~/.pi/agent/sessions/",
            note: "模型服务商凭据保留在服务端；运行时环境变量可以覆盖相应的凭据。",
          },
          {
            title: "选择端口",
            paragraphs: ["向 web 命令传入端口，或在启动前设置 PORT 环境变量。"],
            code: "piw web --port 8888\nPORT=8888 piw web",
          },
          {
            title: "选择 Pi 可执行文件",
            paragraphs: [
              "TUI 默认在 PATH 中查找 pi。使用 PI_BIN 可指定恢复或新建会话时调用的程序。",
            ],
            code: "PI_BIN=/path/to/pi piw",
          },
          {
            title: "本机访问",
            paragraphs: [
              "Web UI 监听 127.0.0.1，且没有内置认证。若需对外开放，先增加认证和适当的隔离。",
            ],
          },
        ],
      },
      {
        id: "troubleshooting",
        number: "05",
        nav: "常见问题",
        eyebrow: "参考 / 帮助",
        title: "继续向前。",
        summary: "遇到安装或导航问题时，可以先检查这些地方。",
        sections: [
          {
            title: "找不到 Pi 命令",
            paragraphs: [
              "确认 Pi 已安装，且当前 Shell 能找到 pi。如果安装在其他位置，启动 piw 时通过 PI_BIN 指定路径。",
            ],
            code: "which pi\nPI_BIN=/path/to/pi piw",
          },
          {
            title: "项目或会话没有出现",
            paragraphs: [
              "在 TUI 按 r 从磁盘重新加载。Pi 在工作目录中产生会话后，该项目才会出现在列表中。如果源码目录已移动或删除，请先恢复目录再打开会话。",
            ],
          },
          {
            title: "快捷键没有反应",
            paragraphs: [
              "快捷键作用于当前焦点所在栏位。按 Tab 切换，带圆点的标题表示焦点。搜索模式会接收文字，使用列表快捷键前按 Esc 退出搜索；按 ? 查看内置快捷键。",
            ],
          },
          {
            title: "浏览器无法打开",
            paragraphs: [
              "确认 piw web 仍在运行，然后访问终端输出的地址。如果端口被占用，请换一个端口。",
            ],
            code: "piw web --port 8888",
          },
        ],
      },
    ],
  },
};

export function resolveDocId(hash: string): DocId | null {
  if (hash === "#docs" || hash === "#docs/") return "start";
  const id = hash.startsWith("#docs/") ? hash.slice("#docs/".length) : "";
  return docContent.en.pages.some((page) => page.id === id) ? (id as DocId) : null;
}
