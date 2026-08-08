// XMind 風格鍵盤導航：把鍵位映射到 controller 動作。
// 真正的狀態 (selectedNode) 由 controller (main.ts) 持有。
export interface NavController {
  moveToParent(): void;
  moveToFirstChild(): void;
  moveToSibling(dir: -1 | 1): void;
  toggleSelected(): void; // Space 展開/收合
  collapseAllCmd(): void; // /
  expandAllCmd(): void; // *
  expandToLevelCmd(level: number): void; // 1-5
  expandNextLevelCmd(): void; // Tab
  collapseDeepestCmd(): void; // Shift+Tab
  goHome(): void; // Home
  openInPanel(): void; // Enter
  openSearch(): void; // f
  toggleHelp(): void; // ?
  fit(): void; // Ctrl+0
  toggleFocus(): void; // z 焦點模式開關
}

export function bindKeyboard(target: Window, c: NavController): () => void {
  const handler = (e: KeyboardEvent) => {
    // 在輸入框內不攔截 (搜尋欄等)
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) {
      return;
    }

    switch (e.key) {
      case "ArrowLeft":
        c.moveToParent();
        break;
      case "ArrowRight":
        c.moveToFirstChild();
        break;
      case "ArrowUp":
        c.moveToSibling(-1);
        break;
      case "ArrowDown":
        c.moveToSibling(1);
        break;
      case " ":
        c.toggleSelected();
        break;
      case "/":
        c.collapseAllCmd();
        break;
      case "*":
        c.expandAllCmd();
        break;
      case "1":
      case "2":
      case "3":
      case "4":
      case "5":
        c.expandToLevelCmd(Number(e.key));
        break;
      case "Tab":
        if (e.shiftKey) c.collapseDeepestCmd();
        else c.expandNextLevelCmd();
        break;
      case "Enter":
        c.openInPanel();
        break;
      case "Home":
        c.goHome();
        break;
      case "f":
      case "F":
        c.openSearch();
        break;
      case "?":
        c.toggleHelp();
        break;
      case "z":
      case "Z":
        c.toggleFocus();
        break;
      case "0":
        if (e.ctrlKey || e.metaKey) c.fit();
        else return;
        break;
      default:
        return; // 其他鍵不處理，保留預設
    }
    e.preventDefault();
  };

  target.addEventListener("keydown", handler);
  return () => target.removeEventListener("keydown", handler);
}
