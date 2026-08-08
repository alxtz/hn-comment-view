import type { TreeNode } from "../types";
import { absoluteTime, relativeTime } from "../util/time";
import { sanitizeFragment } from "../util/html";

// 右側閱讀面板：完整留言 + 麵包屑路徑。M0 用 vanilla DOM (Preact 延到 M1)。
export class Panel {
  private root: HTMLElement;
  constructor(
    container: HTMLElement,
    private onCrumbClick: (node: TreeNode) => void,
  ) {
    this.root = container;
  }

  render(node: TreeNode | null): void {
    this.root.replaceChildren();
    if (!node) {
      const empty = document.createElement("div");
      empty.className = "panel-empty";
      empty.textContent = "選擇一個節點以閱讀完整留言";
      this.root.append(empty);
      return;
    }

    this.root.append(this.breadcrumb(node));

    const head = document.createElement("div");
    head.className = "panel-head";
    const author = document.createElement("a");
    author.className = "panel-author";
    author.textContent = node.deleted ? "[deleted]" : (node.author ?? "—");
    if (node.author) {
      author.href = `https://news.ycombinator.com/user?id=${encodeURIComponent(node.author)}`;
      author.target = "_blank";
      author.rel = "noopener noreferrer";
    }
    head.append(author);

    if (node.createdAtMs) {
      const time = document.createElement("span");
      time.className = "panel-time";
      time.textContent = `${absoluteTime(node.createdAtMs)} · ${relativeTime(node.createdAtMs)}`;
      head.append(time);
    }
    this.root.append(head);

    if (node.depth === 0 && node.title) {
      const title = document.createElement("h2");
      title.className = "panel-title";
      title.textContent = node.title;
      this.root.append(title);
      if (node.url) {
        const link = document.createElement("a");
        link.className = "panel-storylink";
        link.href = node.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = node.url;
        this.root.append(link);
      }
    }

    const bodyEl = document.createElement("div");
    bodyEl.className = "panel-body";
    if (node.deleted) {
      bodyEl.textContent = "[此留言已刪除]";
      bodyEl.classList.add("deleted");
    } else {
      bodyEl.append(sanitizeFragment(node.html));
    }
    this.root.append(bodyEl);

    const hnLink = document.createElement("a");
    hnLink.className = "panel-hnlink";
    hnLink.href = `https://news.ycombinator.com/item?id=${node.id}`;
    hnLink.target = "_blank";
    hnLink.rel = "noopener noreferrer";
    hnLink.textContent = "在 HN 開啟 ↗";
    this.root.append(hnLink);
  }

  private breadcrumb(node: TreeNode): HTMLElement {
    const path: TreeNode[] = [];
    let p: TreeNode | null = node;
    while (p) {
      path.unshift(p);
      p = p.parent;
    }
    const wrap = document.createElement("div");
    wrap.className = "breadcrumb";
    path.forEach((n, i) => {
      if (i > 0) {
        const sep = document.createElement("span");
        sep.className = "crumb-sep";
        sep.textContent = "›";
        wrap.append(sep);
      }
      const crumb = document.createElement("button");
      crumb.className = "crumb";
      if (n === node) crumb.classList.add("current");
      crumb.textContent = n.deleted ? "[deleted]" : (n.author ?? "—");
      crumb.addEventListener("click", () => this.onCrumbClick(n));
      wrap.append(crumb);
    });
    return wrap;
  }
}
