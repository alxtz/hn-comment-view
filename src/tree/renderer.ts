import { select, type Selection } from "d3-selection";
import { zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import "d3-transition"; // 讓 selection.transition() 可用
import type { TreeNode } from "../types";
import {
  CARD_H,
  CARD_W,
  MARK_H,
  approxFocusedHeight,
  computeLayout,
  elbowPath,
  type ChildrenCap,
  type LayoutLink,
  type LayoutMarker,
  type LayoutResult,
} from "./layout";
import { relativeTime } from "../util/time";

export interface RendererCallbacks {
  onSelect: (node: TreeNode) => void;
  onToggle: (node: TreeNode) => void; // 點 badge 展開/收合
  /** 查詢此節點是否有譯文 (null = 沒有，照舊顯示原文)。 */
  translationOf?: (postId: number) => string | null;
}

export interface SearchState {
  active: boolean;
  matches: Set<number>;
}

// 焦點模式：每個 visible parent 的 children cap 結果 (key = parent.id)。
export type CapsMap = Map<number, ChildrenCap>;
export type { ChildrenCap } from "./layout";

const SUMMARY_LEN = 200; // 320 寬 × 3 行可以放 ~180+ 字 (line-clamp 會再裁，這只是上限)
const DEFAULT_SCALE = 1; // 固定縮放；目前停用使用者自由 zoom/pan

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}
/**
 * 導航時 layout transition 與 viewport transition 共用同一個 duration ──
 * 這樣兩個 transition 在每個瞬間都相互對沖 (focus_attr_y(t) + viewport_ty(t) = const)，
 * focus 元素在螢幕上的位置完全不動，只有周遭的世界在滑動。
 */
const NAV_SHIFT_MS = 380;

export class Renderer {
  private svg: Selection<SVGSVGElement, unknown, null, undefined>;
  private viewport: Selection<SVGGElement, unknown, null, undefined>;
  private linksLayer: Selection<SVGGElement, unknown, null, undefined>;
  private markersLayer: Selection<SVGGElement, unknown, null, undefined>;
  private nodesLayer: Selection<SVGGElement, unknown, null, undefined>;
  private zoomBehavior: ZoomBehavior<SVGSVGElement, unknown>;
  private transform: ZoomTransform = zoomIdentity;
  private cardEls = new Map<number, HTMLDivElement>();
  private layout: LayoutResult | null = null;
  // 面板佔用的視口邊界 (centerOn 用來避開)；預設為 sidebar 模式 right=360
  private insets: Insets = { top: 0, right: 360, bottom: 0, left: 0 };

  constructor(
    private svgEl: SVGSVGElement,
    private cb: RendererCallbacks,
  ) {
    this.svg = select(svgEl);
    this.viewport = this.svg.append("g").attr("class", "viewport");
    this.linksLayer = this.viewport.append("g").attr("class", "links");
    this.markersLayer = this.viewport.append("g").attr("class", "markers");
    this.nodesLayer = this.viewport.append("g").attr("class", "nodes");

    this.zoomBehavior = zoom<SVGSVGElement, unknown>()
      .scaleExtent([DEFAULT_SCALE, DEFAULT_SCALE])
      .filter(() => false) // 停用所有使用者手勢 (拖曳/滾輪/雙擊)，只保留程式化置中
      // 用線性 view 插值取代預設的 interpolateZoom (smooth-zoom 曲線)。
      // 配上同樣 cubic ease 跟同樣 duration，zoom transition 的時間曲線就跟 attr
      // transition 一致 → focus 螢幕位置在過渡期間零漂移。
      // (ZoomView = [centerX, centerY, span]；scale 固定時 span 為常數，等同線性 pan。)
      .interpolate((a, b) => (t) => [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
      ])
      .on("zoom", (e) => {
        this.transform = e.transform;
        this.viewport.attr("transform", this.transform.toString());
      });
    this.svg.call(this.zoomBehavior);
  }

  render(root: TreeNode, selectedId: number, search: SearchState, caps: CapsMap): void {
    this.layout = computeLayout(root, {
      isCollapsed: (n) => n.collapsed,
      capOf: (n) => caps.get(n.id) ?? null,
      // focus 卡片高度依「實際會顯示的文字」估算 (譯文 > 原文)，上限 MAX_FOCUSED_H；其他維持 CARD_H
      heightOf: (n) => {
        if (n.id !== selectedId) return CARD_H;
        const original = n.depth === 0 && n.title ? n.title : n.plain;
        const text = (!n.deleted && this.cb.translationOf?.(n.id)) || original;
        return approxFocusedHeight(text);
      },
    });
    this.renderLinks();
    this.renderMarkers();
    this.renderNodes(selectedId, search);
  }

  private renderLinks(): void {
    if (!this.layout) return;
    // 用 d3 原生 `.attr("d", ...)` + transition：interpolateString 會讀「當下實際 attribute 值」
    // 當起點，被中斷時也能正確接續、不會像自管 __pos 那樣彈到上次 transition 的目標終點。
    // 這需要 `elbowPath` 永遠輸出同結構 (6 段 M H Q V Q H)，d3 才能逐個 token 對齊內插 ── 已保證。
    const sel = this.linksLayer
      .selectAll<SVGPathElement, LayoutLink>("path.link")
      .data(this.layout.links, (d) => d.key);

    sel.exit().transition("layout").duration(NAV_SHIFT_MS).style("opacity", 0).remove();

    const enter = sel
      .enter()
      .append("path")
      .attr("class", "link")
      .attr("d", (d) => elbowPath(d.source, d.target))
      .style("opacity", 0);

    enter
      .merge(sel)
      .transition("layout")
      .duration(NAV_SHIFT_MS)
      .style("opacity", 1)
      .attr("d", (d) => elbowPath(d.source, d.target));
  }

  private renderMarkers(): void {
    if (!this.layout) return;
    const key = (m: LayoutMarker) => `${m.parent.id}:${m.direction}`;
    const sel = this.markersLayer
      .selectAll<SVGForeignObjectElement, LayoutMarker>("foreignObject.marker-fo")
      .data(this.layout.markers, key);

    sel.exit().transition("layout").duration(NAV_SHIFT_MS).style("opacity", 0).remove();

    const enter = sel
      .enter()
      .append("foreignObject")
      .attr("class", "marker-fo")
      .attr("width", CARD_W)
      .attr("height", MARK_H)
      .attr("x", (d) => d.x)
      .attr("y", (d) => d.y)
      .style("opacity", 0);

    const merged = enter.merge(sel);
    merged.each((d, i, groups) => {
      const fo = groups[i];
      fo.replaceChildren(this.buildMarker(d));
    });
    merged
      .transition("layout")
      .duration(NAV_SHIFT_MS)
      .attr("x", (d) => d.x)
      .attr("y", (d) => d.y)
      .style("opacity", 1);
  }

  /**
   * 完整卡片 marker：底層是「緊鄰視窗外那個 sibling」的真實 preview (跟一般 card 同樣 head + body)，
   * 整體加 opacity 看起來淡淡的；朝向被藏方向那一半疊半透明漸層遮罩，遮罩上顯示 `+N more ↑/↓`。
   */
  private buildMarker(m: LayoutMarker): HTMLDivElement {
    const wrap = document.createElement("button");
    wrap.type = "button";
    wrap.className = `marker ${m.direction}`;
    wrap.title =
      m.direction === "above"
        ? `點擊跳到上方下一個 sibling (@${m.target.author ?? "—"})`
        : `點擊跳到下方下一個 sibling (@${m.target.author ?? "—"})`;

    // preview：跟正常 card 結構一致 (.card-head + .card-body)，外層透過 opacity 整體 dim
    const preview = document.createElement("div");
    preview.className = "marker-preview";

    const head = document.createElement("div");
    head.className = "card-head";
    const author = document.createElement("span");
    author.className = "author";
    author.textContent = m.target.deleted ? "[deleted]" : (m.target.author ?? "—");
    const time = document.createElement("span");
    time.className = "time";
    time.textContent = m.target.createdAtMs ? relativeTime(m.target.createdAtMs) : "";
    head.append(author, time);

    const body = document.createElement("div");
    body.className = "card-body";
    const original = m.target.deleted ? "[deleted]" : m.target.plain;
    const translated = m.target.deleted ? null : this.cb.translationOf?.(m.target.id) ?? null;
    const raw = translated ?? original;
    if (translated) body.classList.add("translated");
    body.textContent = raw.length > SUMMARY_LEN ? raw.slice(0, SUMMARY_LEN) + "…" : raw;

    preview.append(head, body);

    // 遮罩 + label (朝向被藏方向那半，全不透明、不被 preview opacity 影響)
    const mask = document.createElement("div");
    mask.className = "marker-mask";
    const arrow = m.direction === "above" ? "↑" : "↓";
    mask.textContent = `+${m.count} more ${arrow}`;

    wrap.append(preview, mask);
    wrap.addEventListener("click", (e) => {
      e.stopPropagation();
      this.cb.onSelect(m.target);
    });
    return wrap as unknown as HTMLDivElement;
  }

  private renderNodes(selectedId: number, search: SearchState): void {
    if (!this.layout) return;
    this.cardEls.clear();
    const sel = this.nodesLayer
      .selectAll<SVGForeignObjectElement, TreeNode>("foreignObject.node")
      .data(this.layout.nodes, (d) => d.id);

    sel.exit().transition("layout").duration(NAV_SHIFT_MS).style("opacity", 0).remove();

    const enter = sel
      .enter()
      .append("foreignObject")
      .attr("class", "node")
      .attr("width", CARD_W)
      .attr("x", (d) => d.x)
      .attr("y", (d) => d.y)
      .attr("height", (d) => d.h)
      .style("opacity", 0);

    const merged = enter.merge(sel);
    // 內容立即換 (selected class、文字)；位置/高度/透明度走 transition
    merged.each((d, i, groups) => {
      const fo = groups[i];
      const card = this.buildCard(d, selectedId, search);
      fo.replaceChildren(card);
      this.cardEls.set(d.id, card);
    });
    merged
      .transition("layout")
      .duration(NAV_SHIFT_MS)
      .attr("x", (d) => d.x)
      .attr("y", (d) => d.y)
      .attr("height", (d) => d.h)
      .style("opacity", 1);
  }

  private buildCard(node: TreeNode, selectedId: number, search: SearchState): HTMLDivElement {
    const card = document.createElement("div");
    card.className = "card";
    if (node.id === selectedId) card.classList.add("selected");
    if (node.deleted) card.classList.add("deleted");
    if (node.depth === 0) card.classList.add("root");
    if (search.active) {
      card.classList.toggle("match", search.matches.has(node.id));
      card.classList.toggle("dim", !search.matches.has(node.id));
    }

    const head = document.createElement("div");
    head.className = "card-head";
    const author = document.createElement("span");
    author.className = "author";
    author.textContent = node.deleted ? "[deleted]" : (node.author ?? "—");
    const time = document.createElement("span");
    time.className = "time";
    time.textContent = node.createdAtMs ? relativeTime(node.createdAtMs) : "";
    head.append(author, time);

    const body = document.createElement("div");
    body.className = "card-body";
    const original = node.deleted
      ? "[deleted]"
      : node.depth === 0 && node.title
        ? node.title
        : node.plain;
    // 如果有譯文 → 顯示譯文 (且加 .translated class 給樣式 hook)
    const translated = node.deleted ? null : this.cb.translationOf?.(node.id) ?? null;
    const text = translated ?? original;
    if (translated) body.classList.add("translated");
    // focus 卡片不截短 (CSS unset line-clamp 後可以全顯)；其他用 SUMMARY_LEN 截
    const isFocused = node.id === selectedId;
    body.textContent =
      isFocused || text.length <= SUMMARY_LEN ? text : text.slice(0, SUMMARY_LEN) + "…";

    card.append(head, body);

    if (node.collapsed && node.descendantCount > 0) {
      const badge = document.createElement("button");
      badge.className = "badge";
      badge.textContent = `+${node.descendantCount}`;
      badge.title = "展開子樹";
      badge.addEventListener("click", (e) => {
        e.stopPropagation();
        this.cb.onToggle(node);
      });
      card.append(badge);
    }

    card.addEventListener("click", () => this.cb.onSelect(node));
    return card;
  }

  /** 取目前 layout 結果 (給外部用，例如翻譯 orchestrator 拿可見節點/marker 目標)。 */
  currentLayout(): LayoutResult | null {
    return this.layout;
  }

  /** 只更新選取高亮，不重算 layout。 */
  updateSelection(selectedId: number): void {
    for (const [id, el] of this.cardEls) {
      el.classList.toggle("selected", id === selectedId);
    }
  }

  /** 設定面板佔用的視口邊界 (sidebar/topbar/bubble 切換時呼叫)。 */
  setInsets(insets: Insets): void {
    this.insets = insets;
  }

  /**
   * 把節點置中到視口 (扣掉面板佔用的邊界)。
   * 跟 renderLinks/Nodes/Markers 的 layout transition 共用 NAV_SHIFT_MS ──
   * 兩邊嚴格同步，focus 元素的螢幕位置在過渡期間保持不變。
   */
  centerOn(node: TreeNode, scale?: number): void {
    const rect = this.svgEl.getBoundingClientRect();
    const k = scale ?? DEFAULT_SCALE;
    const usableW = rect.width - this.insets.left - this.insets.right;
    const usableH = rect.height - this.insets.top - this.insets.bottom;
    const targetX = this.insets.left + usableW / 2 - (CARD_W * k) / 2;
    const targetY = this.insets.top + usableH / 2 - (node.h * k) / 2;
    const t = zoomIdentity
      .translate(targetX - node.x * k, targetY - node.y * k)
      .scale(k);
    this.svg.transition().duration(NAV_SHIFT_MS).call(this.zoomBehavior.transform, t);
  }

  /** 初始視圖：跟 centerOn 同一個定位邏輯，焦點 = 根節點。 */
  resetView(root: TreeNode): void {
    this.centerOn(root);
  }
}
