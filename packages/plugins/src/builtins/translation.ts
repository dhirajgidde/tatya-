import type { PluginDefinition, PluginContext } from "@tatya/core";

export interface TranslationOptions {
  provider?: "lingva" | "mymemory" | "libretranslate";
  libreTranslateUrl?: string;
}

const LANGUAGES: Record<string, string> = {
  af: "Afrikaans", ar: "Arabic", az: "Azerbaijani", be: "Belarusian", bg: "Bulgarian",
  bn: "Bengali", ca: "Catalan", cs: "Czech", cy: "Welsh", da: "Danish", de: "German",
  el: "Greek", en: "English", eo: "Esperanto", es: "Spanish", et: "Estonian",
  eu: "Basque", fa: "Persian", fi: "Finnish", fr: "French", ga: "Irish",
  gl: "Galician", gu: "Gujarati", ha: "Hausa", he: "Hebrew", hi: "Hindi",
  hr: "Croatian", hu: "Hungarian", hy: "Armenian", id: "Indonesian", is: "Icelandic",
  it: "Italian", ja: "Japanese", ka: "Georgian", kk: "Kazakh", km: "Khmer",
  kn: "Kannada", ko: "Korean", la: "Latin", lt: "Lithuanian", lv: "Latvian",
  mk: "Macedonian", ml: "Malayalam", mn: "Mongolian", mr: "Marathi", ms: "Malay",
  mt: "Maltese", my: "Burmese", ne: "Nepali", nl: "Dutch", no: "Norwegian",
  pa: "Punjabi", pl: "Polish", pt: "Portuguese", ro: "Romanian", ru: "Russian",
  si: "Sinhala", sk: "Slovak", sl: "Slovenian", so: "Somali", sq: "Albanian",
  sr: "Serbian", sv: "Swedish", sw: "Swahili", ta: "Tamil", te: "Telugu",
  th: "Thai", tl: "Filipino", tr: "Turkish", uk: "Ukrainian", ur: "Urdu",
  uz: "Uzbek", vi: "Vietnamese", zh: "Chinese", zu: "Zulu",
};

export function createTranslationPlugin(options?: TranslationOptions): PluginDefinition {
  const provider = options?.provider ?? "mymemory";

  return {
    id: "tatya-translation",
    name: "Translation",

    async activate(ctx: PluginContext) {
      ctx.registerTool(
        "translate_text",
        "Translate text between languages.",
        {
          type: "object",
          properties: {
            text: { type: "string", description: "Text to translate" },
            from: { type: "string", description: "Source language code (e.g. 'en', 'es'). Use 'auto' for detection." },
            to: { type: "string", description: "Target language code (e.g. 'fr', 'de')" },
          },
          required: ["text", "to"],
        },
        async (args) => {
          const text = String(args.text);
          const from = args.from ? String(args.from) : "auto";
          const to = String(args.to);

          if (provider === "libretranslate" && options?.libreTranslateUrl) {
            const url = `${options.libreTranslateUrl}/translate`;
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 15000);
            try {
              const res = await fetch(url, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ q: text, source: from, target: to }),
                signal: controller.signal,
              });
              clearTimeout(timeoutId);
              const data = await res.json() as { translatedText?: string; error?: string };
              if (data.error) return JSON.stringify({ error: data.error });
              return JSON.stringify({ from, to, original: text, translated: data.translatedText });
            } catch (err) {
              clearTimeout(timeoutId);
              return JSON.stringify({ error: `LibreTranslate failed: ${(err as Error).message}` });
            }
          }

          if (provider === "lingva") {
            const url = `https://lingva.ml/api/v1/${encodeURIComponent(from)}/${encodeURIComponent(to)}/${encodeURIComponent(text)}`;
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 15000);
            try {
              const res = await fetch(url, { signal: controller.signal });
              clearTimeout(timeoutId);
              const data = await res.json() as { translation?: string };
              return JSON.stringify({ from, to, original: text, translated: data.translation });
            } catch (err) {
              clearTimeout(timeoutId);
              return JSON.stringify({ error: `Lingva failed: ${(err as Error).message}` });
            }
          }

          // MyMemory (default)
          const langpair = `${from === "auto" ? "" : from}|${to}`;
          const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(langpair)}`;
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 15000);
          try {
            const res = await fetch(url, { signal: controller.signal });
            clearTimeout(timeoutId);
            const data = await res.json() as { responseData?: { translatedText: string; match: number }; responseStatus?: number; responseDetails?: string };
            if (data.responseStatus && data.responseStatus >= 400) {
              return JSON.stringify({ error: data.responseDetails ?? `MyMemory error ${data.responseStatus}` });
            }
            return JSON.stringify({
              from,
              to,
              original: text,
              translated: data.responseData?.translatedText,
              confidence: data.responseData?.match,
            });
          } catch (err) {
            clearTimeout(timeoutId);
            return JSON.stringify({ error: `MyMemory failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.registerTool(
        "detect_language",
        "Detect the language of a given text.",
        {
          type: "object",
          properties: {
            text: { type: "string", description: "Text to detect language of" },
          },
          required: ["text"],
        },
        async (args) => {
          const text = String(args.text);

          if (provider === "lingva") {
            // Lingva auto-detection: translate from auto to en and check source
            const url = `https://lingva.ml/api/v1/auto/en/${encodeURIComponent(text.slice(0, 200))}`;
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 15000);
            try {
              const res = await fetch(url, { signal: controller.signal });
              clearTimeout(timeoutId);
              const data = await res.json() as { info?: { detectedSource?: string } };
              const detected = data.info?.detectedSource ?? "unknown";
              return JSON.stringify({ text: text.slice(0, 100), detectedLanguage: detected, languageName: LANGUAGES[detected] ?? detected });
            } catch (err) {
              clearTimeout(timeoutId);
              return JSON.stringify({ error: `Detection failed: ${(err as Error).message}` });
            }
          }

          // MyMemory-based detection (translate from auto to en)
          const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text.slice(0, 200))}&langpair=|en`;
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 15000);
          try {
            const res = await fetch(url, { signal: controller.signal });
            clearTimeout(timeoutId);
            const data = await res.json() as { responseData?: { detectedLanguage?: string } };
            const detected = data.responseData?.detectedLanguage ?? "unknown";
            return JSON.stringify({ text: text.slice(0, 100), detectedLanguage: detected, languageName: LANGUAGES[detected] ?? detected });
          } catch (err) {
            clearTimeout(timeoutId);
            return JSON.stringify({ error: `Detection failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.registerTool(
        "list_languages",
        "List all supported language codes and their names.",
        {
          type: "object",
          properties: {},
        },
        async () => {
          return JSON.stringify({
            count: Object.keys(LANGUAGES).length,
            languages: Object.entries(LANGUAGES).map(([code, name]) => ({ code, name })),
          });
        },
      );

      ctx.logger.info("Translation plugin activated (3 tools)");
    },
  };
}
