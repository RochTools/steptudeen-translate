const CACHE_VERSION = "v2"; // prompt ya model badlein to ise v3, v4... kar dein
const DEFAULT_MODEL = "meta-llama/llama-3.3-70b-instruct:free"; // env.MODEL se bhi badal sakte hain

const LANGUAGES = ["English", "Urdu", "Hindi", "Arabic", "French", "Spanish"];

const LANG_RULES = {
  English: `- Write "Allah", never "God".
- "وہ ذات" means "the One" or "He", never "quality" or "entity".
- Write "Surah Ghafir".
- Use natural, fluent English. No word-for-word translation.`,
  Hindi: `- Use natural Devanagari Hindi with common Islamic words (अल्लाह, दुआ, रिज़्क, हलाल, ईमान).
- "ذات" = "ज़ात". Keep verb gender consistent: Allah is masculine.
- Use nuqta letters (ज़, क़, ग़, फ़) correctly.
- Avoid awkward literal translations.`,
  Urdu: `- Use fluent, natural Urdu script with respectful Islamic expressions.
- Keep grammar and gender correct.`,
  Arabic: `- Use natural Modern Standard Arabic.
- Keep Quranic verses exactly as in the Mushaf.`,
  French: `- Use natural French. Write "Allah", not "Dieu".`,
  Spanish: `- Use natural Spanish. Write "Allah", not "Dios".`
};

function buildSystemPrompt(targetLanguage) {
  return `You are a professional translator of Islamic blog posts. The source text is HTML, usually in Urdu. Translate it into ${targetLanguage}.

Rules:
- Translate by meaning, not word for word. Sound natural, never robotic.
- Preserve the original meaning, tone and message.
- Preserve ALL HTML tags, attributes, links and formatting exactly. Translate only visible text.
- Do not add, remove, summarize or explain anything.
- Arabic Quranic verses: copy them unchanged, then give ONE natural translation. Never invent verses.
- Keep Islamic terms accurate. Never replace "Allah" with "God" or "Ishwar".

Language-specific rules:
${LANG_RULES[targetLanguage]}

Output ONLY the translated HTML. No comments, no explanations, no code fences.`;
}

function cleanOutput(text) {
  return text.replace(/^\s*```(?:html)?\s*/i, "").replace(/\s*```\s*$/, "").trim();
}

export default {
  async fetch(request, env) {
    const allowedOrigin = "https://steptudeen.blogspot.com";
    const origin = request.headers.get("Origin");
    const cors = {
      "Access-Control-Allow-Origin": allowedOrigin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Vary": "Origin"
    };
    const json = (data, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { ...cors, "Content-Type": "application/json" }
      });

    if (origin && origin !== allowedOrigin) return json({ error: "Origin not allowed" }, 403);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "POST") return json({ error: "POST method required" }, 405);

    try {
      const { postId, content, targetLanguage } = await request.json();

      if (
        typeof postId !== "string" || postId.length < 1 || postId.length > 200 ||
        typeof content !== "string" || content.trim().length === 0 ||
        content.length > 60000 || !LANGUAGES.includes(targetLanguage)
      ) return json({ error: "Invalid request" }, 400);

      // Cache key (version included so old bad translations are skipped)
      const hashBuffer = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(`${CACHE_VERSION}:${postId}:${targetLanguage}:${content}`)
      );
      const hash = Array.from(new Uint8Array(hashBuffer))
        .map(b => b.toString(16).padStart(2, "0")).join("");
      const cacheKey = `translation:${hash}`;

      const cached = await env.TRANSLATIONS.get(cacheKey);
      if (cached) return json({ success: true, cached: true, translation: cached });

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 40000);
      let response;
      try {
        response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          signal: controller.signal,
          headers: {
            "Authorization": `Bearer ${env.OPENROUTER_API_KEY}`,
            "Content-Type": "application/json",
            "HTTP-Referer": "https://steptudeen.blogspot.com",
            "X-Title": "StepTuDeen Translator"
          },
          body: JSON.stringify({
            model: env.MODEL || DEFAULT_MODEL,
            temperature: 0.2,
            messages: [
              { role: "system", content: buildSystemPrompt(targetLanguage) },
              { role: "user", content }
            ]
          })
        });
      } catch (e) {
        return json({ error: "AI timeout", details: String(e) }, 504);
      } finally {
        clearTimeout(timer);
      }

      let result;
      try {
        result = await response.json();
      } catch (e) {
        return json({ error: "Invalid AI response", details: String(e) }, 502);
      }

      if (!response.ok) {
        return json({ error: "AI translation failed", details: result.error?.message || "Provider error" }, 502);
      }

      const raw = result.choices?.[0]?.message?.content;
      if (typeof raw !== "string" || !raw.trim()) {
        return json({ error: "Empty AI response" }, 502);
      }

      const translation = cleanOutput(raw);
      if (!translation) return json({ error: "Empty AI response" }, 502);

      await env.TRANSLATIONS.put(cacheKey, translation, { expirationTtl: 2592000 });
      return json({ success: true, cached: false, translation });
    } catch (error) {
      return json({ error: "Server error", details: String(error) }, 500);
    }
  }
};
