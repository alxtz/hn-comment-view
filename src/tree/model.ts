import type { TreeNode } from "../types";

/** 深度優先走訪整棵樹 (含已收合節點)。 */
export function walk(node: TreeNode, fn: (n: TreeNode) => void): void {
  fn(node);
  for (const c of node.children) walk(c, fn);
}

export function maxDepth(root: TreeNode): number {
  let m = 0;
  walk(root, (n) => {
    if (n.depth > m) m = n.depth;
  });
  return m;
}

/** 收合全部，只留根的直接子節點可見 (即根展開、其餘收合)。 */
export function collapseAll(root: TreeNode): void {
  walk(root, (n) => {
    n.collapsed = n.children.length > 0 && n !== root;
  });
  root.collapsed = false;
}

export function expandAll(root: TreeNode): void {
  walk(root, (n) => {
    n.collapsed = false;
  });
}

/** 展開到第 level 層 (depth <= level-1 的節點展開，更深的收合)。 */
export function expandToLevel(root: TreeNode, level: number): void {
  walk(root, (n) => {
    if (n.children.length === 0) {
      n.collapsed = false;
      return;
    }
    // depth 從 0 起算；level=1 表示只展開根 → 看到 depth 1
    n.collapsed = n.depth >= level;
  });
}

/** 目前可見 (祖先都未收合) 的最深層級。 */
export function deepestVisibleDepth(root: TreeNode): number {
  let m = 0;
  const visit = (n: TreeNode) => {
    if (n.depth > m) m = n.depth;
    if (n.collapsed) return;
    n.children.forEach(visit);
  };
  visit(root);
  return m;
}

/** 漸進展開：打開「目前最淺的可見收合節點」那一層。 */
export function expandNextLevel(root: TreeNode): void {
  // 最淺的、可見的、有子的收合節點 depth = 下一個要展開的層
  let target = Infinity;
  const find = (n: TreeNode) => {
    if (n.collapsed) {
      if (n.children.length > 0) target = Math.min(target, n.depth);
      return; // 收合 → 子樹不可見
    }
    n.children.forEach(find);
  };
  find(root);
  if (target === Infinity) return;
  walk(root, (n) => {
    if (n.depth === target && n.children.length > 0) n.collapsed = false;
  });
}

/** 漸進收合：收合目前最深、仍展開的非葉節點層。 */
export function collapseDeepestLevel(root: TreeNode): void {
  const edge = deepestExpandedDepth(root);
  if (edge <= 0) return; // 只剩根展開時不再收
  walk(root, (n) => {
    if (n.depth === edge && n.children.length > 0) n.collapsed = true;
  });
}

/** 最深一層其節點仍展開(collapsed=false 且有子且可見)的 depth。 */
function deepestExpandedDepth(root: TreeNode): number {
  let edge = 0;
  const visit = (n: TreeNode) => {
    if (n.collapsed) return;
    if (n.children.length > 0 && n.depth > edge) edge = n.depth;
    n.children.forEach(visit);
  };
  visit(root);
  return edge;
}

/** 確保 node 在視圖中可見：展開其所有祖先。 */
export function revealNode(node: TreeNode): void {
  let p = node.parent;
  while (p) {
    p.collapsed = false;
    p = p.parent;
  }
}

/** node 是否可見 (所有祖先皆未收合)。 */
export function isVisible(node: TreeNode): boolean {
  let p = node.parent;
  while (p) {
    if (p.collapsed) return false;
    p = p.parent;
  }
  return true;
}

// —— 導航查詢 ——
export function firstChild(node: TreeNode): TreeNode | null {
  return node.children[0] ?? null;
}

export function sibling(node: TreeNode, dir: -1 | 1): TreeNode | null {
  const p = node.parent;
  if (!p) return null;
  const i = p.children.indexOf(node);
  return p.children[i + dir] ?? null;
}
