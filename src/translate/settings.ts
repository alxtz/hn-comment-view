// 翻譯功能的設定 (存 localStorage)。改任一個影響 prompt 內容的欄位 → promptHash 變
// → cache key 變 → 舊翻譯自動失效。
export interface TranslateSettings {
  enabled: boolean;
  apiKey: string;
  model: string;
  targetLang: string;
  /** 給 OpenAI 的 system prompt；user message 會直接帶入原文。 */
  systemPrompt: string;
}

const DEFAULT_PROMPT = `你是一位精準的翻譯員。請把下方 Hacker News 留言翻譯成{LANG}。

規則：
- 直接輸出譯文，不要前言、解釋、引號
- 保留技術名詞 (英文或慣用譯名)、程式碼片段、URL 不動
- 保留原文的段落結構與語氣 (簡潔、直接)
- 不要加入原文沒有的內容`;

const DEFAULTS: TranslateSettings = {
  enabled: false,
  apiKey: "",
  model: "gpt-4o-mini",
  targetLang: "繁體中文 (台灣)",
  systemPrompt: DEFAULT_PROMPT,
};

const STORAGE_KEY = "hn-treeverse.translate.v1";

export function loadSettings(): TranslateSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    /* ignore */
  }
  return { ...DEFAULTS };
}

export function saveSettings(s: TranslateSettings): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
}

export function defaultPrompt(): string {
  return DEFAULT_PROMPT;
}

/** 把 system prompt 裡的 {LANG} 替換成目標語言。 */
export function renderedSystemPrompt(s: TranslateSettings): string {
  return s.systemPrompt.replace(/\{LANG\}/g, s.targetLang);
}
