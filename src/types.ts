// Algolia API 原始回應 (https://hn.algolia.com/api/v1/items/{id})
export interface AlgoliaItem {
  id: number;
  created_at: string;
  created_at_i: number;
  type: "story" | "comment" | "poll" | "pollopt" | string;
  author: string | null;
  title: string | null;
  url: string | null;
  text: string | null; // HTML
  points: number | null;
  parent_id: number | null;
  story_id: number | null;
  children: AlgoliaItem[];
  options?: unknown[];
}

// 內部樹節點 (帶 UI / 導航狀態)
export interface TreeNode {
  id: number;
  author: string | null;
  /** 原始 HTML (留言內文)，已刪除為 null */
  html: string | null;
  /** 去 HTML 後的純文字，用於摘要與搜尋 */
  plain: string;
  createdAtMs: number;
  type: string;
  title: string | null;
  url: string | null;
  points: number | null;

  parent: TreeNode | null;
  children: TreeNode[];
  depth: number; // 根 = 0

  // 狀態
  collapsed: boolean;
  deleted: boolean;
  descendantCount: number; // 所有子孫總數 (不含自己)

  // layout 結果 (畫布座標 + 高度，每次重算填入)
  x: number;
  y: number;
  h: number;
}
