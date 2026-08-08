import "./styles.css";
import { fetchTree, parseStoryId } from "./data/fetcher";
import type { TreeNode } from "./types";
import {
  collapseAll,
  collapseDeepestLevel,
  expandAll,
  expandNextLevel,
  expandToLevel,
  firstChild,
  revealNode,
  sibling,
} from "./tree/model";
import {
  Renderer,
  type CapsMap,
  type ChildrenCap,
  type Insets,
  type SearchState,
} from "./tree/renderer";
import { TranslationOrchestrator } from "./translate/orchestrator";
import { loadSettings, saveSettings, type TranslateSettings } from "./translate/settings";

type PanelMode = "sidebar" | "topbar" | "bubble" | "hidden";

/** 面板模式對照表 (insets / label / next)。hidden 模式下完全靠 focus 卡片本身展開閱讀。 */
const PANEL_MODES: Record<PanelMode, { insets: Insets; label: string; next: PanelMode }> = {
  sidebar: { insets: { top: 0, right: 360, bottom: 0, left: 0 }, label: "側邊", next: "topbar" },
  topbar: { insets: { top: 160, right: 0, bottom: 0, left: 0 }, label: "頂部", next: "bubble" },
  bubble: { insets: { top: 0, right: 0, bottom: 0, left: 0 }, label: "氣泡", next: "hidden" },
  hidden: { insets: { top: 0, right: 0, bottom: 0, left: 0 }, label: "隱藏", next: "sidebar" },
};
import { bindKeyboard, type NavController } from "./tree/navigator";
import { runSearch } from "./tree/search";
import { Panel } from "./ui/panel";

class HnTreeApp implements NavController {
  private root: TreeNode | null = null;
  private selected: TreeNode | null = null;
  private renderer: Renderer;
  private panel: Panel;
  private search: SearchState = { active: false, matches: new Set() };
  private searchOrdered: TreeNode[] = [];
  private searchIndex = -1;
  private focusMode = true;
  /** 焦點模式下每一層可見手足上限 (含 anchor)。超出由「+N more ↑/↓」粘條表示。 */
  private readonly CAP = 3;
  private panelMode: PanelMode = "sidebar";
  private translateSettings: TranslateSettings = loadSettings();
  private translator: TranslationOrchestrator;

  constructor(
    svg: SVGSVGElement,
    panelEl: HTMLElement,
    private els: {
      loader: HTMLElement;
      storyMeta: HTMLElement;
      searchBar: HTMLElement;
      searchInput: HTMLInputElement;
      help: HTMLElement;
      panel: HTMLElement;
      panelModeBtn: HTMLButtonElement;
      translateBtn: HTMLButtonElement;
      translateModal: HTMLElement;
    },
  ) {
    this.translator = new TranslationOrchestrator(this.translateSettings);
    this.translator.onUpdate(() => this.renderAll());

    this.renderer = new Renderer(svg, {
      onSelect: (n) => this.selectNode(n, { center: true }),
      onToggle: (n) => this.toggle(n),
      translationOf: (id) => this.translator.translatedFor(id),
    });
    this.panel = new Panel(panelEl, (n) => this.selectNode(n, { center: true }));
    this.panel.render(null);

    bindKeyboard(window, this);
    this.setupSearchBar();
    this.applyPanelMode(this.panelMode);
    this.els.panelModeBtn.addEventListener("click", () => this.cyclePanelMode());
    this.setupTranslateModal();
  }

  async load(id: number): Promise<void> {
    this.els.loader.hidden = false;
    this.els.loader.textContent = `載入 story ${id} …`;
    try {
      const { root, total } = await fetchTree(id);
      this.root = root;
      expandToLevel(root, 2); // 預設展開前 2 層
      this.selected = root;
      this.renderAll();
      this.renderer.resetView(root);
      this.panel.render(root);
      this.els.storyMeta.textContent = `${root.title ?? "(story)"} · ${total} 節點`;
      document.title = `🌳 ${root.title ?? id} — HN Treeverse`;
    } catch (err) {
      this.els.loader.textContent = `載入失敗：${(err as Error).message}`;
      return;
    }
    this.els.loader.hidden = true;
  }

  private renderAll(): void {
    if (!this.root) return;
    this.renderer.render(this.root, this.selected?.id ?? -1, this.search, this.computeCaps());
    void this.warmupTranslations();
  }

  /** 把目前可見節點 + 視窗外緊鄰 marker 目標丟給 orchestrator (lazy 翻譯)。 */
  private async warmupTranslations(): Promise<void> {
    if (!this.translator.isEnabled() || !this.root) return;
    const layout = this.renderer.currentLayout();
    if (!layout) return;
    const targets: TreeNode[] = [...layout.nodes];
    for (const m of layout.markers) targets.push(m.target);
    await this.translator.warmup(targets);
  }

  /**
   * 焦點模式：**所有 visible parent 的 children 都套 cap=CAP**。
   * 每層 anchor 取「該層位於 root→selected 路徑上的 child」；若無 (e.g. selected 是 parent 本身、
   * 或該層在另一支)，則取 DFS 前序 index 離 selected 最近的 child。
   * 視窗永遠存在 → 跨層界時不會「規則突然啟動」造成 reflow。
   * 搜尋中或關閉焦點模式時跳過。
   */
  private computeCaps(): CapsMap {
    const caps: CapsMap = new Map();
    const sel = this.selected;
    if (!this.focusMode || this.search.active || !sel || !this.root) return caps;

    // 1. 全樹 DFS 前序 index + 子樹大小 (作為「垂直距離」的代理；top-align 下兩者近線性)
    const orderOf = new Map<number, number>();
    const sizeOf = new Map<number, number>();
    let counter = 0;
    const walk = (n: TreeNode): number => {
      orderOf.set(n.id, counter++);
      let size = 1;
      for (const c of n.children) size += walk(c);
      sizeOf.set(n.id, size);
      return size;
    };
    walk(this.root);
    const selOrder = orderOf.get(sel.id)!;

    // 2. selected 的祖先集合 (含自己) → 用來判斷某 child 是否「在 selected 路徑上」
    const ancestorsOfSel = new Set<number>();
    let p: TreeNode | null = sel;
    while (p) {
      ancestorsOfSel.add(p.id);
      p = p.parent;
    }

    // 3. DFS top-down 對每個 visible parent 算 cap；被截掉的 child 不再往下遞迴
    const visit = (n: TreeNode) => {
      if (n.collapsed) return;
      const kids = n.children;
      if (kids.length === 0) return;
      const cap = this.computeChildrenCap(kids, ancestorsOfSel, orderOf, sizeOf, selOrder);
      if (cap) caps.set(n.id, cap);
      const visibleKids = cap ? cap.visible : kids;
      for (const c of visibleKids) visit(c);
    };
    visit(this.root);
    return caps;
  }

  private computeChildrenCap(
    kids: TreeNode[],
    ancestorsOfSel: Set<number>,
    orderOf: Map<number, number>,
    sizeOf: Map<number, number>,
    selOrder: number,
  ): ChildrenCap | null {
    if (kids.length <= this.CAP) return null;

    // anchor：優先選「在 selected 路徑上的 child」；沒有的話用 DFS 前序距離最近的
    let anchorIdx = kids.findIndex((c) => ancestorsOfSel.has(c.id));
    if (anchorIdx === -1) {
      let bestDist = Infinity;
      let best = 0;
      for (let i = 0; i < kids.length; i++) {
        const c = kids[i];
        const lo = orderOf.get(c.id)!;
        const hi = lo + sizeOf.get(c.id)! - 1;
        const dist = selOrder < lo ? lo - selOrder : selOrder > hi ? selOrder - hi : 0;
        if (dist < bestDist) {
          bestDist = dist;
          best = i;
        }
      }
      anchorIdx = best;
    }

    // 以 anchorIdx 為中心開 CAP 大小的視窗，邊界 clip 到 [0, kids.length-1]
    const half = Math.floor(this.CAP / 2);
    let lo = anchorIdx - half;
    let hi = anchorIdx + (this.CAP - 1 - half);
    if (lo < 0) {
      hi += -lo;
      lo = 0;
    }
    if (hi >= kids.length) {
      lo = Math.max(0, lo - (hi - kids.length + 1));
      hi = kids.length - 1;
    }

    return {
      visible: kids.slice(lo, hi + 1),
      aboveCount: lo,
      belowCount: kids.length - hi - 1,
      aboveTarget: lo > 0 ? kids[lo - 1] : null,
      belowTarget: hi < kids.length - 1 ? kids[hi + 1] : null,
    };
  }

  private selectNode(node: TreeNode | null, opts: { center: boolean }): void {
    if (!node) return;
    revealNode(node);
    this.selected = node;
    this.renderAll(); // revealNode 可能改變可見性 → 重算
    this.panel.render(node);
    if (opts.center) this.renderer.centerOn(node);
  }

  private toggle(node: TreeNode): void {
    if (node.children.length === 0) return;
    node.collapsed = !node.collapsed;
    this.renderAll();
  }

  // —— NavController ——
  moveToParent(): void {
    if (this.selected?.parent) this.selectMove(this.selected.parent);
  }
  moveToFirstChild(): void {
    if (!this.selected) return;
    if (this.selected.collapsed) this.selected.collapsed = false;
    const c = firstChild(this.selected);
    if (c) this.selectMove(c);
    else this.renderAll();
  }
  moveToSibling(dir: -1 | 1): void {
    if (!this.selected) return;
    const s = sibling(this.selected, dir);
    if (s) this.selectMove(s);
  }
  private selectMove(node: TreeNode): void {
    revealNode(node);
    this.selected = node;
    this.renderAll();
    this.panel.render(node);
    this.renderer.centerOn(node);
  }
  toggleSelected(): void {
    if (this.selected) this.toggle(this.selected);
  }
  collapseAllCmd(): void {
    if (!this.root) return;
    collapseAll(this.root);
    this.ensureSelectedVisible();
    this.renderAll();
  }
  expandAllCmd(): void {
    if (!this.root) return;
    expandAll(this.root);
    this.renderAll();
  }
  expandToLevelCmd(level: number): void {
    if (!this.root) return;
    expandToLevel(this.root, level);
    this.ensureSelectedVisible();
    this.renderAll();
  }
  expandNextLevelCmd(): void {
    if (!this.root) return;
    expandNextLevel(this.root);
    this.renderAll();
  }
  collapseDeepestCmd(): void {
    if (!this.root) return;
    collapseDeepestLevel(this.root);
    this.ensureSelectedVisible();
    this.renderAll();
  }
  goHome(): void {
    if (this.root) this.selectMove(this.root);
  }
  openInPanel(): void {
    if (this.selected) {
      this.panel.render(this.selected);
      this.renderer.centerOn(this.selected);
    }
  }
  openSearch(): void {
    this.els.searchBar.hidden = false;
    this.els.searchInput.focus();
    this.els.searchInput.select();
  }
  toggleHelp(): void {
    this.els.help.hidden = !this.els.help.hidden;
  }
  fit(): void {
    // 已停用自由縮放：Ctrl+0 改為「回到預設視野」(以選取節點為中心)
    if (this.selected) this.renderer.centerOn(this.selected);
    else if (this.root) this.renderer.resetView(this.root);
  }
  toggleFocus(): void {
    this.focusMode = !this.focusMode;
    this.els.storyMeta.dataset.focus = this.focusMode ? "on" : "off";
    this.renderAll();
    if (this.selected) this.renderer.centerOn(this.selected);
  }

  // —— 翻譯設定 modal ——
  private setupTranslateModal(): void {
    const modal = this.els.translateModal;
    const btn = this.els.translateBtn;
    const form = modal.querySelector("form") as HTMLFormElement;
    const enabled = modal.querySelector("#tr-enabled") as HTMLInputElement;
    const apiKey = modal.querySelector("#tr-apikey") as HTMLInputElement;
    const model = modal.querySelector("#tr-model") as HTMLInputElement;
    const lang = modal.querySelector("#tr-lang") as HTMLInputElement;
    const prompt = modal.querySelector("#tr-prompt") as HTMLTextAreaElement;
    const fill = () => {
      enabled.checked = this.translateSettings.enabled;
      apiKey.value = this.translateSettings.apiKey;
      model.value = this.translateSettings.model;
      lang.value = this.translateSettings.targetLang;
      prompt.value = this.translateSettings.systemPrompt;
    };
    btn.addEventListener("click", () => {
      fill();
      modal.hidden = false;
    });
    modal.addEventListener("click", (e) => {
      if (e.target === modal) modal.hidden = true;
    });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const next: TranslateSettings = {
        enabled: enabled.checked,
        apiKey: apiKey.value.trim(),
        model: model.value.trim() || "gpt-4o-mini",
        targetLang: lang.value.trim() || "繁體中文 (台灣)",
        systemPrompt: prompt.value,
      };
      this.translateSettings = next;
      saveSettings(next);
      await this.translator.setSettings(next);
      this.updateTranslateBtnLabel();
      modal.hidden = true;
      void this.warmupTranslations();
    });
    this.updateTranslateBtnLabel();
  }

  private updateTranslateBtnLabel(): void {
    const on = this.translateSettings.enabled && this.translateSettings.apiKey.length > 0;
    this.els.translateBtn.textContent = on
      ? `🌐 翻譯: ${this.translateSettings.targetLang.replace(/[ ()].*/, "")}`
      : "🌐 翻譯設定";
    this.els.translateBtn.classList.toggle("active", on);
  }

  /** 循環切換閱讀面板顯示形態：sidebar → topbar → bubble → sidebar。 */
  cyclePanelMode(): void {
    const cfg = PANEL_MODES[this.panelMode];
    this.applyPanelMode(cfg.next);
  }

  private applyPanelMode(mode: PanelMode): void {
    this.panelMode = mode;
    const cfg = PANEL_MODES[mode];
    this.els.panel.className = `panel-${mode}`;
    this.els.panelModeBtn.textContent = `閱讀區: ${cfg.label}`;
    this.renderer.setInsets(cfg.insets);
    if (this.selected) this.renderer.centerOn(this.selected);
  }

  /** 收合後若選中節點被藏起來，往上找最近可見祖先。 */
  private ensureSelectedVisible(): void {
    let n = this.selected;
    while (n && n.parent) {
      if (n.parent.collapsed) n = n.parent;
      else break;
    }
    if (n) {
      this.selected = n;
      this.panel.render(n);
    }
  }

  private setupSearchBar(): void {
    const input = this.els.searchInput;
    input.addEventListener("input", () => this.applySearch(input.value));
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        this.clearSearch();
      } else if (e.key === "Enter") {
        e.preventDefault();
        this.gotoNextMatch();
      }
    });
  }

  private applySearch(query: string): void {
    if (!this.root) return;
    const { matches, ordered } = runSearch(this.root, query);
    this.search = { active: query.trim().length > 0, matches };
    this.searchOrdered = ordered;
    this.searchIndex = -1;
    this.renderAll();
  }

  private gotoNextMatch(): void {
    if (this.searchOrdered.length === 0) return;
    this.searchIndex = (this.searchIndex + 1) % this.searchOrdered.length;
    const node = this.searchOrdered[this.searchIndex];
    this.selected = node;
    revealNode(node);
    this.renderAll();
    this.panel.render(node);
    this.renderer.centerOn(node);
  }

  private clearSearch(): void {
    this.els.searchInput.value = "";
    this.search = { active: false, matches: new Set() };
    this.searchOrdered = [];
    this.searchIndex = -1;
    this.els.searchBar.hidden = true;
    this.renderAll();
  }
}

// —— bootstrap ——
function boot(): void {
  const svg = document.getElementById("canvas") as unknown as SVGSVGElement;
  const panelEl = document.getElementById("panel")!;
  const app = new HnTreeApp(svg, panelEl, {
    loader: document.getElementById("loader")!,
    storyMeta: document.getElementById("story-meta")!,
    searchBar: document.getElementById("search-bar")!,
    searchInput: document.getElementById("search-input") as HTMLInputElement,
    help: document.getElementById("help")!,
    panel: panelEl,
    panelModeBtn: document.getElementById("panel-mode-btn") as HTMLButtonElement,
    translateBtn: document.getElementById("translate-btn") as HTMLButtonElement,
    translateModal: document.getElementById("translate-modal")!,
  });

  const form = document.getElementById("load-form") as HTMLFormElement;
  const idInput = document.getElementById("story-input") as HTMLInputElement;
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const id = parseStoryId(idInput.value);
    if (id != null) {
      history.replaceState(null, "", `?id=${id}`);
      void app.load(id);
    } else {
      idInput.setCustomValidity("請輸入 HN story id 或 item 連結");
      idInput.reportValidity();
    }
  });
  idInput.addEventListener("input", () => idInput.setCustomValidity(""));

  // help overlay 點背景關閉
  document.getElementById("help")!.addEventListener("click", (e) => {
    if (e.target === e.currentTarget) (e.currentTarget as HTMLElement).hidden = true;
  });

  const urlId = parseStoryId(new URLSearchParams(location.search).get("id") ?? "");
  if (urlId != null) {
    idInput.value = String(urlId);
    void app.load(urlId);
  }
}

boot();
