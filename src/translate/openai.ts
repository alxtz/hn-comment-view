// OpenAI chat completions 呼叫 (瀏覽器直發；API key 是使用者自己提供，存在 localStorage)。
export interface TranslateRequest {
  apiKey: string;
  model: string;
  systemPrompt: string;
  text: string;
  signal?: AbortSignal;
}

const ENDPOINT = "https://api.openai.com/v1/chat/completions";

export async function translateOnce(req: TranslateRequest): Promise<string> {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${req.apiKey}`,
    },
    body: JSON.stringify({
      model: req.model,
      messages: [
        { role: "system", content: req.systemPrompt },
        { role: "user", content: req.text },
      ],
      temperature: 0.2,
    }),
    signal: req.signal,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`OpenAI ${res.status}: ${body.slice(0, 200)}`);
  }
  const data = (await res.json()) as {
    choices: { message: { content: string } }[];
  };
  return data.choices[0]?.message?.content?.trim() ?? "";
}
