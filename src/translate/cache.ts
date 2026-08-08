// 翻譯 KV 快取 (IndexedDB)。key = `${postId}:${lang}:${promptHash}`，value = 翻譯後文字。
// promptHash 改變 (語言/prompt 模板) → key 不同 → 自然不會誤用舊翻譯。
const DB_NAME = "hn-treeverse";
const STORE = "translations";
const VERSION = 1;

interface Record {
  key: string;
  text: string;
  postId: number;
  lang: string;
  promptHash: string;
  at: number;
}

export class TranslationCache {
  private dbP: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    if (this.dbP) return this.dbP;
    this.dbP = new Promise((res, rej) => {
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: "key" });
        }
      };
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
    return this.dbP;
  }

  async get(key: string): Promise<string | null> {
    const db = await this.open();
    return new Promise((res) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => res((req.result as Record | undefined)?.text ?? null);
      req.onerror = () => res(null);
    });
  }

  async set(rec: Record): Promise<void> {
    const db = await this.open();
    return new Promise((res) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(rec);
      tx.oncomplete = () => res();
      tx.onerror = () => res();
    });
  }
}

export function makeKey(postId: number, lang: string, promptHash: string): string {
  return `${postId}:${lang}:${promptHash}`;
}

/** 算 prompt+lang 的短 hash (12 hex chars)，用來組 cache key。 */
export async function promptHashOf(systemPrompt: string, lang: string, model: string): Promise<string> {
  const data = new TextEncoder().encode(`${model}|${lang}|${systemPrompt}`);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(buf)]
    .slice(0, 6)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
