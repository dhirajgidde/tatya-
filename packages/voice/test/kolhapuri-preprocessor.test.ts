import { describe, it, expect } from "vitest";
import { preprocessKolhapuri, listRules } from "../src/tts/kolhapuri-preprocessor.js";

// ---------------------------------------------------------------------------
// Layer 1 — Generic verb contractions
// ---------------------------------------------------------------------------
describe("verb contractions", () => {
  // Hardcoded verbs from IDENTITY.md
  it("contracts करतो आहे → करतूय", () => {
    expect(preprocessKolhapuri("मी करतो आहे")).toBe("मी करतूय");
  });

  it("contracts करते आहे → करत्ये", () => {
    expect(preprocessKolhapuri("ती करते आहे")).toBe("ती करत्ये");
  });

  it("contracts करत आहेत → करतायत", () => {
    expect(preprocessKolhapuri("ते करत आहेत")).toBe("त्ये करतायत");
  });

  it("contracts गेला आहे → गेलाय", () => {
    expect(preprocessKolhapuri("तो गेला आहे")).toBe("तो गेलाय");
  });

  it("contracts गेली आहे → गेलीय", () => {
    expect(preprocessKolhapuri("ती गेली आहे")).toBe("ती गेलीय");
  });

  it("contracts गेलं आहे → गेलंय", () => {
    expect(preprocessKolhapuri("काम गेलं आहे")).toBe("काम गेलंय");
  });

  it("contracts केलं आहे → केलंय", () => {
    expect(preprocessKolhapuri("मी केलं आहे")).toBe("मी केलंय");
  });

  it("contracts करतो आहेस → करतोयस", () => {
    expect(preprocessKolhapuri("तू करतो आहेस")).toBe("तू करतोयस");
  });

  it("contracts येतील → येत्याल", () => {
    expect(preprocessKolhapuri("ते येतील")).toBe("त्ये येत्याल");
  });

  it("contracts करतील → करत्याल", () => {
    expect(preprocessKolhapuri("ते करतील")).toBe("त्ये करत्याल");
  });

  // Generic verbs NOT in the original hardcoded list
  it("contracts बोलतो आहे → बोलतूय (generic)", () => {
    expect(preprocessKolhapuri("तो बोलतो आहे")).toBe("तो बोलतूय");
  });

  it("contracts जातो आहे → जातूय (generic)", () => {
    expect(preprocessKolhapuri("मी जातो आहे")).toBe("मी जातूय");
  });

  it("contracts बसतो आहे → बसतूय (generic)", () => {
    expect(preprocessKolhapuri("तो बसतो आहे")).toBe("तो बसतूय");
  });

  it("contracts आला आहे → आलाय (generic)", () => {
    expect(preprocessKolhapuri("तो आला आहे")).toBe("तो आलाय");
  });

  it("contracts बोलली आहे → बोललीय (generic)", () => {
    expect(preprocessKolhapuri("ती बोलली आहे")).toBe("ती बोललीय");
  });

  it("contracts बोलत आहेत → बोलतायत (generic)", () => {
    expect(preprocessKolhapuri("ते बोलत आहेत")).toBe("त्ये बोलतायत");
  });

  it("contracts पाठवतील → पाठवत्याल (generic)", () => {
    expect(preprocessKolhapuri("ते पाठवतील")).toBe("त्ये पाठवत्याल");
  });

  it("does NOT contract standalone तो आहे (pronoun + verb)", () => {
    // "तो आहे" should become "तो हाय" via phonetic layer, not "तूय"
    expect(preprocessKolhapuri("तो आहे")).toBe("तो हाय");
  });

  it("does NOT contract standalone ते (pronoun) as verb suffix", () => {
    expect(preprocessKolhapuri("ते")).toBe("त्ये");
  });
});

// ---------------------------------------------------------------------------
// Layer 2 — Phonetic substitutions
// ---------------------------------------------------------------------------
describe("phonetic substitutions", () => {
  // आहे family
  it("आहे → हाय", () => {
    expect(preprocessKolhapuri("तो घरात आहे")).toBe("तो घरात हाय");
  });

  it("आहेस → हायस", () => {
    expect(preprocessKolhapuri("कुठे आहेस")).toBe("कुठं हायस");
  });

  it("आहेत → हायेत", () => {
    expect(preprocessKolhapuri("समदी आहेत")).toBe("समदी हायेत");
  });

  // Negation
  it("नाही → न्हाय", () => {
    expect(preprocessKolhapuri("मला नाही कळलं")).toBe("मला न्हाय कळलं");
  });

  // Affirmation
  it("हो → हू", () => {
    expect(preprocessKolhapuri("हो मी येतो")).toBe("हू मी येतो");
  });

  // Intensifiers
  it("खूप → लय", () => {
    expect(preprocessKolhapuri("खूप छान")).toBe("लय छान");
  });

  it("फार → लय", () => {
    expect(preprocessKolhapuri("फार भारी")).toBe("लय भारी");
  });

  // सगळ family
  it("सगळं → समदं", () => {
    expect(preprocessKolhapuri("सगळं झालं")).toBe("समदं झालं");
  });

  it("सगळी → समदी", () => {
    expect(preprocessKolhapuri("सगळी मानसं")).toBe("समदी मानसं");
  });

  it("सगळे → समदे", () => {
    expect(preprocessKolhapuri("सगळे आले")).toBe("समदे आले");
  });

  // Demonstratives
  it("हे → ह्ये", () => {
    expect(preprocessKolhapuri("हे बरोबर")).toBe("ह्ये बरोबर");
  });

  it("ते → त्ये", () => {
    expect(preprocessKolhapuri("ते चांगलं")).toBe("त्ये चांगलं");
  });

  // Verbs / imperatives
  it("बघ → बग", () => {
    expect(preprocessKolhapuri("बघ काय झालं")).toBe("बग काय झालं");
  });

  it("पहा → बगा", () => {
    expect(preprocessKolhapuri("पहा ह्ये")).toBe("बगा ह्ये");
  });

  it("नको → नगस", () => {
    expect(preprocessKolhapuri("नको करू")).toBe("नगस करू");
  });

  it("नकोस → नकस", () => {
    expect(preprocessKolhapuri("करू नकोस")).toBe("करू नकस");
  });

  // ण→न shift
  it("पाणी → पानी", () => {
    expect(preprocessKolhapuri("पाणी दे")).toBe("पानी दे");
  });

  it("माणसं → मानसं", () => {
    expect(preprocessKolhapuri("माणसं आली")).toBe("मानसं आली");
  });

  it("माणूस → मानूस", () => {
    expect(preprocessKolhapuri("तो माणूस चांगला")).toBe("तो मानूस चांगला");
  });

  // Postpositions / adverbs
  it("कुठे → कुठं", () => {
    expect(preprocessKolhapuri("कुठे गेला")).toBe("कुठं गेला");
  });

  it("मग → मंग", () => {
    expect(preprocessKolhapuri("मग काय केलं")).toBe("मंग काय केलं");
  });

  it("तिथे → तिकडं", () => {
    expect(preprocessKolhapuri("तिथे जा")).toBe("तिकडं जा");
  });

  it("इथे → इकडं", () => {
    expect(preprocessKolhapuri("इथे ये")).toBe("इकडं ये");
  });

  // अ→ऊ epenthesis
  it("कागद → कागूद", () => {
    expect(preprocessKolhapuri("कागद आण")).toBe("कागूद आण");
  });

  it("दगड → दगूड", () => {
    expect(preprocessKolhapuri("दगड पडला")).toBe("दगूड पडला");
  });

  // Semantic shift
  it("शेत → रान", () => {
    expect(preprocessKolhapuri("शेत मोठं")).toBe("रान मोठं");
  });
});

// ---------------------------------------------------------------------------
// Combined / integration
// ---------------------------------------------------------------------------
describe("combined transformations", () => {
  it("applies verb contraction + phonetic subs in one sentence", () => {
    expect(preprocessKolhapuri("मी करतो आहे, तो घरात आहे, सगळं छान आहे")).toBe(
      "मी करतूय, तो घरात हाय, समदं छान हाय",
    );
  });

  it("handles multiple verb contractions in one sentence", () => {
    expect(preprocessKolhapuri("तो बोलतो आहे आणि ती करते आहे")).toBe(
      "तो बोलतूय आणि ती करत्ये",
    );
  });

  it("handles verb contraction followed by negation", () => {
    expect(preprocessKolhapuri("मी करतो आहे पण तो नाही")).toBe("मी करतूय पण तो न्हाय");
  });

  it("handles mixed Kolhapuri + standard in one sentence", () => {
    expect(preprocessKolhapuri("लय भारी, पण सगळं बघ")).toBe("लय भारी, पण समदं बग");
  });
});

// ---------------------------------------------------------------------------
// Safety — code spans and English
// ---------------------------------------------------------------------------
describe("safety rules", () => {
  it("skips text inside backticks", () => {
    expect(preprocessKolhapuri("ह्ये `आहे` बरोबर")).toBe("ह्ये `आहे` बरोबर");
  });

  it("skips ASCII/English words", () => {
    expect(preprocessKolhapuri("server आहे running")).toBe("server हाय running");
  });

  it("preserves code blocks with Devanagari comments", () => {
    expect(preprocessKolhapuri("`const x = आहे`")).toBe("`const x = आहे`");
  });

  it("handles mixed English and Marathi sentence", () => {
    expect(preprocessKolhapuri("API call करतो आहे")).toBe("API call करतूय");
  });

  it("handles empty string", () => {
    expect(preprocessKolhapuri("")).toBe("");
  });

  it("handles string with only English", () => {
    expect(preprocessKolhapuri("hello world")).toBe("hello world");
  });

  it("handles string with only code", () => {
    expect(preprocessKolhapuri("`npm install`")).toBe("`npm install`");
  });
});

// ---------------------------------------------------------------------------
// Idempotency — already-Kolhapuri text should pass through unchanged
// ---------------------------------------------------------------------------
describe("idempotency", () => {
  it("already-Kolhapuri text is unchanged", () => {
    const kolhapuri = "मी करतूय, तो घरात हाय, समदं छान हाय";
    expect(preprocessKolhapuri(kolhapuri)).toBe(kolhapuri);
  });

  it("double-application produces same result", () => {
    const input = "मी करतो आहे, सगळं छान आहे, तो कुठे आहे";
    const once = preprocessKolhapuri(input);
    const twice = preprocessKolhapuri(once);
    expect(twice).toBe(once);
  });
});

// ---------------------------------------------------------------------------
// Edge cases
// ---------------------------------------------------------------------------
describe("edge cases", () => {
  it("handles word at start of string", () => {
    expect(preprocessKolhapuri("आहे")).toBe("हाय");
  });

  it("handles word at end of string", () => {
    expect(preprocessKolhapuri("तो आहे")).toBe("तो हाय");
  });

  it("handles purna viram (।) as word boundary", () => {
    expect(preprocessKolhapuri("आहे। आहे")).toBe("हाय। हाय");
  });

  it("does not replace inside longer words", () => {
    // "आहेर" (gift) should NOT be transformed — "आहे" is a substring
    expect(preprocessKolhapuri("आहेर दिला")).toBe("आहेर दिला");
  });

  it("handles comma-separated words", () => {
    expect(preprocessKolhapuri("आहे,आहे")).toBe("हाय,हाय");
  });

  it("handles question mark boundary", () => {
    expect(preprocessKolhapuri("कुठे आहे?")).toBe("कुठं हाय?");
  });

  it("handles exclamation boundary", () => {
    expect(preprocessKolhapuri("खूप छान!")).toBe("लय छान!");
  });
});

// ---------------------------------------------------------------------------
// Rule listing (for tuning)
// ---------------------------------------------------------------------------
describe("listRules", () => {
  it("returns all rules with metadata", () => {
    const rules = listRules();
    expect(rules.length).toBeGreaterThan(20);
    expect(rules.every((r) => r.layer && r.impact && r.confidence)).toBe(true);
  });

  it("includes both verb and phonetic layers", () => {
    const rules = listRules();
    const layers = new Set(rules.map((r) => r.layer));
    expect(layers.has("verb")).toBe(true);
    expect(layers.has("phonetic")).toBe(true);
  });
});
