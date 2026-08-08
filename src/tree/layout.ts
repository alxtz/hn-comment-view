import type { TreeNode } from "../types";

// 卡片尺寸 / 間距 (見決策日誌：top-align DFS 佈局、固定卡寬、固定卡高)
export const CARD_W = 320; // 拉寬一點，閱讀手感比 240 好 (HN 留言通常 60+ 字)
export const CARD_H = 96; // 一般卡片固定高度 (body 3 行 line-clamp)
export const MAX_FOCUSED_H = 360; // 選取卡片可以長高到這個上限 (約 18 行)，超出就在 body 內捲
export const MARK_H = CARD_H; // 「+N more」marker 高度 = 一張完整卡片；preview 整體加 opacity、朝向被藏方向那半疊遮罩 label
const H_STEP = CARD_W + 64; // 層級間水平間距 (depth → x)
const LINE_VISUAL_UNITS = 44; // 320px 寬 / 13px font，每行約 44 個「half-unit」(Latin=1, CJK=2)
const LINE_HEIGHT = 17.55; // 13 * 1.35

/**
 * 文字的「視覺寬度 (half-unit)」：CJK / 全形字算 2，其他算 1。
 * 中文字寬度約是 Latin 兩倍，否則用 `text.length / 44` 估行數會嚴重低估。
 */
function visualWidth(text: string): number {
  let units = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    const isCJK =
      (code >= 0x3000 && code <= 0x9fff) || (code >= 0xff00 && code <= 0xffef);
    units += isCJK ? 2 : 1;
  }
  return units;
}

/**
 * 估算「展開後 focus 卡片」需要多少高度 (head + body all-lines)。
 * 不需要精準像素 ── 跟 css line-height 一致就行；最後夾在 [CARD_H, MAX_FOCUSED_H]。
 */
export function approxFocusedHeight(plain: string): number {
  const chrome = 16 + 24 + 4; // padding-top/bottom + head 一行 + body 上 margin
  const lines = Math.max(1, Math.ceil(visualWidth(plain) / LINE_VISUAL_UNITS));
  return Math.max(CARD_H, Math.min(MAX_FOCUSED_H, Math.ceil(chrome + lines * LINE_HEIGHT)));
}
const V_GAP = 16; // 區塊間垂直間隙 (節點/marker 都共用，視覺一致)

export interface LayoutLink {
  source: TreeNode;
  target: TreeNode | LayoutMarker;
  /** d3 data join key；child link 用 child.id；marker link 用 `${parent.id}:${direction}` */
  key: string;
}

/**
 * 每層 cap 規則的結果：哪些 child 留下、上方/下方各被截幾個、點擊粘條時跳去哪個 sibling。
 */
export interface ChildrenCap {
  visible: TreeNode[];
  aboveCount: number;
  belowCount: number;
  aboveTarget: TreeNode | null; // 視窗緊鄰上方的 sibling (點 +N ↑ 跳去這個)
  belowTarget: TreeNode | null;
}

/**
 * 「+N more ↑/↓」粘條 (在 child 那一欄，緊鄰可見手足區段的上方或下方)。
 * 結構含 `h`、`x`、`y` 滿足 `NodeBox`，可以直接餵給 `elbowPath` 跟 parent 連線。
 */
export interface LayoutMarker {
  parent: TreeNode;
  direction: "above" | "below";
  count: number;
  target: TreeNode; // 點擊跳去這個 sibling
  x: number;
  y: number;
  h: number; // = MARK_H
}

export interface LayoutResult {
  nodes: TreeNode[];
  links: LayoutLink[];
  markers: LayoutMarker[];
  width: number;
  height: number;
}

export interface LayoutOpts {
  /** node 自身的子樹是否要完全收 (使用者 Space / 預設展開層級) */
  isCollapsed: (n: TreeNode) => boolean;
  /** parent 的 children 是否要套 cap；null 代表不截 (≤5 個或關閉焦點) */
  capOf: (parent: TreeNode) => ChildrenCap | null;
  /** 此節點要用多高 (focus 卡片可以變大) */
  heightOf: (n: TreeNode) => number;
}

/**
 * Top-align DFS 右展開佈局：**parent.y = 第一個可見 child 的最終 y**。
 *
 * 關鍵順序：先遞迴 place 第一個 child (它自己可能還有 above marker 而被推下去)
 * → 再回填 parent.y = firstChild.y → 再把 parent 的 above marker 放在 parent.y - 24。
 *
 * 這樣 (a) parent 跟 first child 嚴格同列；(b) 同樣 top-aligned 的多個 parent 的
 * above marker 自然落在同一條水平線上，視覺上 column 間的 +N more ↑ 對齊。
 */
export function computeLayout(root: TreeNode, opts: LayoutOpts): LayoutResult {
  const nodes: TreeNode[] = [];
  const links: LayoutLink[] = [];
  const markers: LayoutMarker[] = [];
  let width = 0;
  let height = 0;

  const pushNode = (n: TreeNode) => {
    nodes.push(n);
    width = Math.max(width, n.x + CARD_W);
    height = Math.max(height, n.y + n.h);
  };

  // 回傳此節點區塊的底部 y
  const place = (n: TreeNode, top: number): number => {
    n.h = opts.heightOf(n);
    n.x = n.depth * H_STEP;

    const collapsed = opts.isCollapsed(n);
    const kids = n.children;
    const cap = !collapsed && kids.length > 0 ? opts.capOf(n) : null;
    const visible = cap ? cap.visible : !collapsed ? kids : [];
    const childX = (n.depth + 1) * H_STEP;

    const hasAbove = !!(cap && cap.aboveCount > 0 && cap.aboveTarget);
    const hasBelow = !!(cap && cap.belowCount > 0 && cap.belowTarget);
    // 為 above marker 預留一格高度 (marker 之後會放在 n.y - MARK_H - V_GAP)
    const aboveReservation = hasAbove ? MARK_H + V_GAP : 0;

    const pushMarker = (direction: "above" | "below", y: number) => {
      const marker: LayoutMarker = {
        parent: n,
        direction,
        count: direction === "above" ? cap!.aboveCount : cap!.belowCount,
        target: (direction === "above" ? cap!.aboveTarget : cap!.belowTarget)!,
        x: childX,
        y,
        h: MARK_H,
      };
      markers.push(marker);
      links.push({ source: n, target: marker, key: `${n.id}:${direction}` });
    };

    if (visible.length === 0) {
      n.y = top + aboveReservation;
      pushNode(n);
      if (hasAbove) pushMarker("above", n.y - MARK_H - V_GAP);
      return n.y + n.h + V_GAP;
    }

    // 先擺 first child (它可能還有自己的 above marker，會繼續往下推)
    const firstChild = visible[0];
    links.push({ source: n, target: firstChild, key: `${firstChild.id}` });
    let nextChildTop = place(firstChild, top + aboveReservation);

    // 用 first child 的最終 y 回填 parent.y → 嚴格 top-align
    n.y = firstChild.y;
    pushNode(n);

    if (hasAbove) pushMarker("above", n.y - MARK_H - V_GAP);

    // 其餘 children 從 first child 區塊的底部開始往下堆
    for (let i = 1; i < visible.length; i++) {
      const c = visible[i];
      links.push({ source: n, target: c, key: `${c.id}` });
      nextChildTop = place(c, nextChildTop);
    }

    if (hasBelow) {
      pushMarker("below", nextChildTop);
      nextChildTop += MARK_H + V_GAP;
      height = Math.max(height, nextChildTop);
    }

    return Math.max(n.y + n.h + V_GAP, nextChildTop);
  };

  place(root, 0);
  return { nodes, links, markers, width, height };
}

/** elbowPath 用的最小型別，方便 attrTween 動畫中傳入內插後的座標 (非 TreeNode 物件)。 */
export interface NodeBox {
  x: number;
  y: number;
  h: number;
}

/**
 * 圓角折線 (elbow) 連線：父右緣中點 → 子左緣中點。
 * **路徑結構永遠一致** (M H Q V Q H，6 段)，r 可以是 0 (退化成直角)，
 * 這樣才能讓 attrTween 在每一幀現算路徑、且 d3 內插不會在結構不同時出現亂跳。
 */
export function elbowPath(source: NodeBox, target: NodeBox): string {
  const x1 = source.x + CARD_W;
  const y1 = source.y + source.h / 2;
  const x2 = target.x;
  const y2 = target.y + target.h / 2;
  const midX = x1 + (x2 - x1) / 2;
  const r = Math.max(0, Math.min(12, Math.abs(y2 - y1) / 2, Math.abs(x2 - x1) / 2));
  const dir = y2 >= y1 ? 1 : -1;
  return [
    `M${x1},${y1}`,
    `H${midX - r}`,
    `Q${midX},${y1} ${midX},${y1 + r * dir}`,
    `V${y2 - r * dir}`,
    `Q${midX},${y2} ${midX + r},${y2}`,
    `H${x2}`,
  ].join(" ");
}
