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
      const languages = ["English", "Urdu", "Hindi", "Arabic", "French", "Spanish"];
      if (
        typeof postId !== "string" || postId.length < 1 || postId.length > 200 ||
        typeof content !== "string" || content.trim().length === 0 ||
        content.length > 60000 || !languages.includes(targetLanguage)
      ) return json({ error: "Invalid request" }, 400);

      // Bump this version whenever the prompt changes, so old cached translations are not reused.
      const PROMPT_VERSION = "v2";

      const hashBuffer = await crypto.subtle.digest(
        "SHA-256", new TextEncoder().encode(`${PROMPT_VERSION}:${postId}:${targetLanguage}:${content}`)
      );
      const hash = Array.from(new Uint8Array(hashBuffer))
        .map(b => b.toString(16).padStart(2, "0")).join("");
      const cacheKey = `translation:${PROMPT_VERSION}:${hash}`;

      const cached = await env.TRANSLATIONS.get(cacheKey);
      if (cached) return json({ success: true, cached: true, translation: cached });

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 120000);
      const callAI = () =>
        fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          signal: controller.signal,
          headers: {
            "Authorization": `Bearer ${env.OPENROUTER_API_KEY}`,
            "Content-Type": "application/json",
            "HTTP-Referer": "https://steptudeen.blogspot.com",
            "X-Title": "StepTuDeen Translator"
          },
          body: JSON.stringify({
            models: [
              "nvidia/nemotron-3.5-super-vl:free",
              "nvidia/nemotron-3-ultra-550b-a55b:free",
              "openrouter/free"
            ],
            provider: {
              ignore: ["Liquid"]
            },
            messages: [
              {
                role: "system",
                content: `
You are a professional multilingual blog translator.

Translate the supplied HTML into ${targetLanguage}.

TRANSLATION RULES:

1. Translate the meaning, not individual words.
2. Use natural, fluent and grammatically correct language.
3. Preserve the original meaning, tone, emotions and message.
4. Never produce awkward, robotic or machine-translated sentences.
5. Preserve all HTML tags, links, attributes and formatting.
6. Translate only visible text.
7. Never omit, summarize or add information.
8. Check grammar, spelling, gender, sentence structure and readability.
9. Use culturally appropriate expressions and natural idioms.
10. Use ONE consistent register for the whole text. The text addresses readers
    respectfully as a group ("you all"), so use the polite/plural form of "you"
    throughout (for example Spanish "ustedes", French "vous", Hindi "आप").
    Never switch between informal and formal address.

RELIGIOUS CONTENT:
- Preserve Islamic beliefs and terminology accurately.
- Never replace Allah with God or Ishwar unnecessarily.
- Keep Quranic verses, references and religious meanings accurate.
- Do not invent Quranic quotations.
- Translate religious expressions naturally.
- Keep Quranic verse text in Arabic, but write surah names in the target language,
  e.g. "Surah Al-Isra" in English/French/Spanish, "सूरह अल-इसरा" in Hindi.
  Never leave Arabic-script surah names inside a non-Arabic, non-Urdu translation.

HONORIFICS AND SALUTATIONS (very important):
- The symbol ﷺ must ALWAYS be kept exactly as written after the name or title of
  the Prophet Muhammad. Never remove it.
- A pronoun like "آپ ﷺ" or "آپ ﷺ کے زمانے میں" refers to the Prophet ﷺ himself,
  NOT to the reader. Translate it as "the Prophet ﷺ" / "his time" /
  "during the Prophet's ﷺ time", never as a polite "you" addressed to the reader
  (wrong: Spanish "en la época de usted"; right: "en la época del Profeta ﷺ").
- Every honorific mark after a name must be kept or translated. Never drop it:
  * ؓ (after a Companion, e.g. حضرت علیؓ):
    English "(RA)", Hindi "रज़ि.", French "(qu'Allah l'agrée)",
    Spanish "(que Allah esté complacido con él)", Arabic/Urdu keep ؓ.
  * ؒ (after a scholar, e.g. امام ابوحنیفہؒ):
    English "(RH)", Hindi "रह.", French "(qu'Allah lui fasse miséricorde)",
    Spanish "(que Allah tenga misericordia de él)", Arabic/Urdu keep ؒ.
  * If a name is followed by "علیہ السلام" / "علیہا السلام" keep the equivalent
    "(AS)" / the full phrase in the target language.
- Keep the original titles. If the source says "حضرت" (Hazrat), do not change it
  to "Imam" or "Caliph" unless the source says so. Keep "امام" only where the
  source uses it.
- For events, keep a respectful tone: "واقعۂ کربلا" is the tragedy of Karbala,
  not just "an event".

TERMINOLOGY:
- "علمی" (as in علمی، فقہی اور اعتقادی مکاتب) means scholarly / academic /
  based on religious learning. It does NOT mean "scientific". Never translate it
  as "scientific" ("científico", "scientifique", "वैज्ञानिक").
- "فقہ" is Islamic jurisprudence (fiqh); "اعتقادی" is theological/doctrinal.
- "امت" is the Ummah (the Muslim community).

HINDI:
- Use natural Devanagari Hindi.
- Use correct masculine and feminine grammar.
- Preserve commonly understood Islamic terms such as Allah,
  Dua, Rizq, Halal and Imaan where appropriate.
- Never use awkward literal translations.
- Use nukta letters (ग़, ज़, फ़, क़) correctly for Arabic/Urdu words.
- Write surah names in standard form, e.g. सूरह ग़ाफ़िर.
- "پیروی" (following) is "पैरवी" or "पालन" (never "पालना", which means cradle).
- Write years as "632 ईस्वी" (not just "632") when the source says "632ء".
- Use "ख़वारिज" and "शाफ़ई" spellings; write "एक चीज़ नहीं हैं" (not "एक बात नहीं है")
  for two things that are not the same.

URDU:
- Use fluent, natural Urdu script.
- Maintain correct grammar and respectful Islamic expressions.

ENGLISH:
- Use natural, professional English.
- Avoid literal translations and unnatural expressions.
- Never add sentences that are not in the original.
- Do not transliterate Urdu words into English letters (write "old age", not "Bhagap").

Before returning, silently review the complete translation
for accuracy, grammar, readability, and that no honorific (ﷺ, ؓ, ؒ) was dropped.

Return ONLY the translated HTML.
`
              },
              { role: "user", content }
            ]
          })
        });

      // Models that gave poor translations: if one answers, retry (up to 3 tries)
      const blockedModels = ["liquid", "lfm", "nano"];
      let response, result, translation = null, rejected = false;
      try {
        for (let attempt = 1; attempt <= 3; attempt++) {
          response = await callAI();
          result = await response.json();
          if (!response.ok) break;
          const text = result.choices?.[0]?.message?.content;
          const usedModel = String(result.model || "").toLowerCase();
          if (blockedModels.some(b => usedModel.includes(b))) {
            rejected = true;
            continue;
          }
          rejected = false;
          translation = text;
          break;
        }
      } catch (e) {
        return json({ error: "AI timeout", details: String(e) }, 504);
      } finally {
        clearTimeout(timer);
      }

      if (!response.ok) {
        return json({ error: "AI translation failed", details: result.error?.message || "Provider error" }, 502);
      }
      if (rejected) {
        return json({ error: "Low quality model used, please try again" }, 502);
      }
      if (typeof translation !== "string" || !translation.trim()) {
        return json({ error: "Empty AI response" }, 502);
      }
      await env.TRANSLATIONS.put(cacheKey, translation, { expirationTtl: 2592000 });
      return json({ success: true, cached: false, translation });
    } catch (error) {
      return json({ error: "Server error", details: String(error) }, 500);
    }
  }
};
