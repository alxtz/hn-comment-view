import type { TreeNode } from "../types";
import { revealNode, walk } from "./model";

export interface SearchResult {
  matches: Set<number>;
  ordered: TreeNode[]; // 依文件順序，供 Enter 跳下一個
}

/** 全樹比對 plain 文字 (大小寫不敏感)，並展開所有命中節點的祖先。 */
export function runSearch(root: TreeNode, query: string): SearchResult {
  const q = query.trim().toLowerCase();
  const matches = new Set<number>();
  const ordered: TreeNode[] = [];
  if (!q) return { matches, ordered };

  walk(root, (n) => {
    const hay = (n.deleted ? "[deleted]" : n.plain).toLowerCase();
    const author = (n.author ?? "").toLowerCase();
    if (hay.includes(q) || author.includes(q)) {
      matches.add(n.id);
      ordered.push(n);
    }
  });
  for (const n of ordered) revealNode(n);
  return { matches, ordered };
}
