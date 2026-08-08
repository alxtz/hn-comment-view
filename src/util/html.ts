// HN 留言內文是「HTML 片段」(含 <p> <a> <pre> <code> <i> 等)。
// 兩個需求：1) 卡片/搜尋要純文字摘要；2) 閱讀面板要安全顯示有限 HTML。

const ALLOWED_TAGS = new Set(["P", "A", "PRE", "CODE", "I", "B", "EM", "STRONG", "BR"]);
const ALLOWED_ATTR: Record<string, Set<string>> = {
  A: new Set(["href", "rel", "target"]),
};

/** 把 HTML 片段轉成純文字 (給摘要 / 搜尋用)。 */
export function htmlToPlain(html: string | null): string {
  if (!html) return "";
  const doc = new DOMParser().parseFromString(html, "text/html");
  // <p> 之間補空白，避免黏在一起
  doc.querySelectorAll("p").forEach((p) => p.append(" "));
  return (doc.body.textContent ?? "").replace(/\s+/g, " ").trim();
}

/**
 * 清洗 HN 的 HTML 片段，只留白名單標籤/屬性，回傳安全的 DocumentFragment。
 * 防止留言內容夾帶 <script>/onclick 等造成 XSS。
 */
export function sanitizeFragment(html: string | null): DocumentFragment {
  const out = document.createDocumentFragment();
  if (!html) return out;
  const doc = new DOMParser().parseFromString(html, "text/html");

  const clean = (src: Node): Node | null => {
    if (src.nodeType === Node.TEXT_NODE) {
      return document.createTextNode(src.textContent ?? "");
    }
    if (src.nodeType !== Node.ELEMENT_NODE) return null;
    const el = src as Element;
    if (!ALLOWED_TAGS.has(el.tagName)) {
      // 不允許的標籤：丟標籤、保留其子內容
      const frag = document.createDocumentFragment();
      el.childNodes.forEach((c) => {
        const cleaned = clean(c);
        if (cleaned) frag.append(cleaned);
      });
      return frag;
    }
    const copy = document.createElement(el.tagName.toLowerCase());
    const allowed = ALLOWED_ATTR[el.tagName];
    if (allowed) {
      for (const attr of Array.from(el.attributes)) {
        if (!allowed.has(attr.name)) continue;
        if (attr.name === "href" && !isSafeUrl(attr.value)) continue;
        copy.setAttribute(attr.name, attr.value);
      }
    }
    if (copy.tagName === "A") {
      copy.setAttribute("target", "_blank");
      copy.setAttribute("rel", "noopener noreferrer");
    }
    el.childNodes.forEach((c) => {
      const cleaned = clean(c);
      if (cleaned) copy.append(cleaned);
    });
    return copy;
  };

  doc.body.childNodes.forEach((c) => {
    const cleaned = clean(c);
    if (cleaned) out.append(cleaned);
  });
  return out;
}

function isSafeUrl(url: string): boolean {
  const trimmed = url.trim().toLowerCase();
  return (
    trimmed.startsWith("http://") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("mailto:") ||
    trimmed.startsWith("/")
  );
}
