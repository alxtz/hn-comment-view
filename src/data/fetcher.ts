import type { AlgoliaItem, TreeNode } from "../types";
import { htmlToPlain } from "../util/html";

const API_BASE = "https://hn.algolia.com/api/v1/items";

export interface FetchResult {
  root: TreeNode;
  total: number; // 節點總數 (含根)
}

/** 從 HN 頁面 URL 或純數字解析出 story id。 */
export function parseStoryId(input: string): number | null {
  const trimmed = input.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  try {
    const url = new URL(trimmed);
    const id = url.searchParams.get("id");
    if (id && /^\d+$/.test(id)) return Number(id);
  } catch {
    /* not a url */
  }
  return null;
}

export async function fetchTree(storyId: number, signal?: AbortSignal): Promise<FetchResult> {
  const res = await fetch(`${API_BASE}/${storyId}`, { signal });
  if (!res.ok) {
    throw new Error(`Algolia API ${res.status} ${res.statusText}`);
  }
  const data = (await res.json()) as AlgoliaItem;
  let total = 0;

  const build = (item: AlgoliaItem, parent: TreeNode | null, depth: number): TreeNode => {
    total++;
    const deleted = item.text == null && item.title == null;
    const node: TreeNode = {
      id: item.id,
      author: item.author,
      html: item.text,
      plain: htmlToPlain(item.text ?? item.title),
      createdAtMs: (item.created_at_i ?? 0) * 1000,
      type: item.type,
      title: item.title,
      url: item.url,
      points: item.points,
      parent,
      children: [],
      depth,
      collapsed: false,
      deleted,
      descendantCount: 0,
      x: 0,
      y: 0,
      h: 0,
    };
    const kids = item.children ?? [];
    node.children = kids.map((c) => build(c, node, depth + 1));
    node.descendantCount = node.children.reduce(
      (sum, c) => sum + 1 + c.descendantCount,
      0,
    );
    return node;
  };

  const root = build(data, null, 0);
  return { root, total };
}
