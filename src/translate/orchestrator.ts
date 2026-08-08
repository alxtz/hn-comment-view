// 翻譯總調度：(1) warmup 一組「目前可見」節點；(2) 先查 IndexedDB 快取、再查 in-flight、最後才發 API；
// (3) 譯文回來 → 觸發 listener (App 會 re-render，卡片就會顯示翻譯)。
import type { TreeNode } from "../types";
import { makeKey, promptHashOf, TranslationCache } from "./cache";
import { translateOnce } from "./openai";
import { renderedSystemPrompt, type TranslateSettings } from "./settings";

/** 同時發出去的 OpenAI 請求上限 (避免一次刷一堆) */
const MAX_CONCURRENT = 3;

export class TranslationOrchestrator {
  private cache = new TranslationCache();
  /** post id → 譯文 (記憶體層；missing = 還沒看過或還在等) */
  private mem = new Map<number, string>();
  private inFlight = new Set<number>();
  private queue: TreeNode[] = [];
  private running = 0;
  private listener: (() => void) | null = null;
  private promptHash = "";
  private hashReady: Promise<void> | null = null;

  constructor(private settings: TranslateSettings) {
    this.hashReady = this.recomputeHash();
  }

  onUpdate(fn: () => void): void {
    this.listener = fn;
  }

  /** 設定更新；若 prompt/lang/model 變了，promptHash 變、舊記憶體層清空 (cache 還在但 key 不同)。 */
  async setSettings(s: TranslateSettings): Promise<void> {
    const oldHash = this.promptHash;
    this.settings = s;
    this.hashReady = this.recomputeHash();
    await this.hashReady;
    if (this.promptHash !== oldHash) {
      this.mem.clear();
      this.inFlight.clear();
      this.queue = [];
      this.listener?.();
    }
  }

  isEnabled(): boolean {
    return this.settings.enabled && this.settings.apiKey.length > 0;
  }

  /** 取目前可用的譯文 (沒有就 null；caller 應 fallback 到原文)。 */
  translatedFor(postId: number): string | null {
    return this.mem.get(postId) ?? null;
  }

  /** 對一組節點做 lazy 翻譯：cache 命中直接記入記憶體；沒命中就排隊發 API。 */
  async warmup(nodes: TreeNode[]): Promise<void> {
    if (!this.isEnabled()) return;
    await this.hashReady;
    let cacheHits = 0;
    for (const n of nodes) {
      if (!n.plain || n.deleted) continue;
      if (this.mem.has(n.id) || this.inFlight.has(n.id)) continue;
      const cached = await this.cache.get(makeKey(n.id, this.settings.targetLang, this.promptHash));
      if (cached) {
        this.mem.set(n.id, cached);
        cacheHits++;
        continue;
      }
      this.enqueue(n);
    }
    if (cacheHits > 0) this.listener?.();
    this.pump();
  }

  private enqueue(n: TreeNode): void {
    if (this.inFlight.has(n.id) || this.queue.some((q) => q.id === n.id)) return;
    this.inFlight.add(n.id);
    this.queue.push(n);
  }

  private async pump(): Promise<void> {
    while (this.running < MAX_CONCURRENT && this.queue.length > 0) {
      const n = this.queue.shift()!;
      this.running++;
      this.fetchOne(n).finally(() => {
        this.running--;
        this.pump();
      });
    }
  }

  private async fetchOne(n: TreeNode): Promise<void> {
    try {
      const translated = await translateOnce({
        apiKey: this.settings.apiKey,
        model: this.settings.model,
        systemPrompt: renderedSystemPrompt(this.settings),
        text: n.plain,
      });
      if (!translated) return;
      this.mem.set(n.id, translated);
      await this.cache.set({
        key: makeKey(n.id, this.settings.targetLang, this.promptHash),
        text: translated,
        postId: n.id,
        lang: this.settings.targetLang,
        promptHash: this.promptHash,
        at: Date.now(),
      });
      this.listener?.();
    } catch (e) {
      console.warn("translate failed for", n.id, e);
    } finally {
      this.inFlight.delete(n.id);
    }
  }

  private async recomputeHash(): Promise<void> {
    this.promptHash = await promptHashOf(
      renderedSystemPrompt(this.settings),
      this.settings.targetLang,
      this.settings.model,
    );
  }
}
