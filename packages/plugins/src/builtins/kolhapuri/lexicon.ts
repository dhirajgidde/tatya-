/**
 * Kolhapuri dialect data dictionaries.
 *
 * - Shivya (swear word) lexicon with tier classification
 * - Phonetic normalization rules (reverse of kolhapuri-preprocessor.ts)
 * - Verb expansion rules (reverse of verb contraction patterns)
 * - Sentiment keyword lists
 */

import type { LexiconEntry, PhoneticNormRule, VerbNormRule, KolhapuriPhrase, CulturalTerm } from "./types.js";

// Reuse same word-boundary patterns from kolhapuri-preprocessor.ts
export const WB = String.raw`(?<=^|[\s।,!?\u0964\u0965])`;
export const WE = String.raw`(?=$|[\s।,!?\u0964\u0965])`;

// ---------------------------------------------------------------------------
// Shivya Lexicon — 4-tier classification
//
// tier1_filler:  Zero toxicity, used as sentence filler/emphasis
// tier2_mild:    Low toxicity, common peer banter
// tier3_strong:  Moderate toxicity, aggressive but culturally common
// tier4_severe:  High toxicity, genuinely offensive
// ---------------------------------------------------------------------------

export const SHIVYA_LEXICON: LexiconEntry[] = [
  // --- Tier 1: Fillers (zero real toxicity) ---
  // These are used as punctuation in Kolhapuri speech — like "dude" or "man"
  { word: "भाड्या", tier: "tier1_filler", weight: 0.05, socialIntent: "filler", affectionMarker: true },
  { word: "गाढवा", tier: "tier1_filler", weight: 0.05, socialIntent: "bonding", affectionMarker: true },
  { word: "मेल्या", tier: "tier1_filler", weight: 0.05, socialIntent: "bonding", affectionMarker: true },
  { word: "पाजी", tier: "tier1_filler", weight: 0.05, socialIntent: "bonding", affectionMarker: true },
  { word: "साल्या", tier: "tier1_filler", weight: 0.08, socialIntent: "bonding", affectionMarker: true },
  { word: "बेण्या", tier: "tier1_filler", weight: 0.05, socialIntent: "filler", affectionMarker: true },
  { word: "वेड्या", tier: "tier1_filler", weight: 0.05, socialIntent: "bonding", affectionMarker: true },
  { word: "ढकल्या", tier: "tier1_filler", weight: 0.05, socialIntent: "bonding", affectionMarker: true },
  { word: "मुर्खा", tier: "tier1_filler", weight: 0.06, socialIntent: "bonding", affectionMarker: true },
  { word: "बावळ्या", tier: "tier1_filler", weight: 0.05, socialIntent: "bonding", affectionMarker: true },
  { word: "ढोंगी", tier: "tier1_filler", weight: 0.06, socialIntent: "filler", affectionMarker: true },
  { word: "पोट्ट्या", tier: "tier1_filler", weight: 0.04, socialIntent: "bonding", affectionMarker: true },
  { word: "येड्या", tier: "tier1_filler", weight: 0.05, socialIntent: "bonding", affectionMarker: true },
  { word: "गांडू", tier: "tier1_filler", weight: 0.08, socialIntent: "filler", affectionMarker: true },
  { word: "लेका", tier: "tier1_filler", weight: 0.04, socialIntent: "bonding", affectionMarker: true },
  { word: "लेकी", tier: "tier1_filler", weight: 0.04, socialIntent: "bonding", affectionMarker: true },
  { word: "पोरट्या", tier: "tier1_filler", weight: 0.04, socialIntent: "bonding", affectionMarker: true },
  { word: "ढापण्या", tier: "tier1_filler", weight: 0.05, socialIntent: "filler", affectionMarker: true },
  { word: "टोण्या", tier: "tier1_filler", weight: 0.05, socialIntent: "bonding", affectionMarker: true },
  { word: "लुच्च्या", tier: "tier1_filler", weight: 0.06, socialIntent: "bonding", affectionMarker: true },
  { word: "शहाण्या", tier: "tier1_filler", weight: 0.04, socialIntent: "humor", affectionMarker: true },
  { word: "चांभार", tier: "tier1_filler", weight: 0.06, socialIntent: "filler", affectionMarker: true },
  { word: "टग्या", tier: "tier1_filler", weight: 0.05, socialIntent: "bonding", affectionMarker: true },
  { word: "फुकट्या", tier: "tier1_filler", weight: 0.05, socialIntent: "humor", affectionMarker: true },
  { word: "भिकार्‍या", tier: "tier1_filler", weight: 0.06, socialIntent: "humor", affectionMarker: true },

  // --- Tier 2: Mild (low toxicity, common peer banter) ---
  // Rough but routinely used between friends/peers, not truly hostile
  { word: "हरामखोर", tier: "tier2_mild", weight: 0.15, socialIntent: "frustration", affectionMarker: false },
  { word: "हलकट", tier: "tier2_mild", weight: 0.2, socialIntent: "frustration", affectionMarker: false },
  { word: "नालायक", tier: "tier2_mild", weight: 0.2, socialIntent: "frustration", affectionMarker: false },
  { word: "बदमाश", tier: "tier2_mild", weight: 0.15, socialIntent: "humor", affectionMarker: false },
  { word: "चोरट्या", tier: "tier2_mild", weight: 0.15, socialIntent: "humor", affectionMarker: false },
  { word: "भडवा", tier: "tier2_mild", weight: 0.2, socialIntent: "frustration", affectionMarker: false },
  { word: "भडवी", tier: "tier2_mild", weight: 0.2, socialIntent: "frustration", affectionMarker: false },
  { word: "कुत्र्या", tier: "tier2_mild", weight: 0.18, socialIntent: "frustration", affectionMarker: false },
  { word: "सुवरा", tier: "tier2_mild", weight: 0.15, socialIntent: "humor", affectionMarker: false },
  { word: "उल्लू", tier: "tier2_mild", weight: 0.12, socialIntent: "humor", affectionMarker: false },
  { word: "बैला", tier: "tier2_mild", weight: 0.12, socialIntent: "humor", affectionMarker: false },
  { word: "गधड्या", tier: "tier2_mild", weight: 0.15, socialIntent: "frustration", affectionMarker: false },
  { word: "थापाड्या", tier: "tier2_mild", weight: 0.12, socialIntent: "humor", affectionMarker: false },
  { word: "लबाड", tier: "tier2_mild", weight: 0.15, socialIntent: "humor", affectionMarker: false },
  { word: "चमत्या", tier: "tier2_mild", weight: 0.15, socialIntent: "frustration", affectionMarker: false },
  { word: "लफड्या", tier: "tier2_mild", weight: 0.18, socialIntent: "humor", affectionMarker: false },
  { word: "ठकसेन", tier: "tier2_mild", weight: 0.12, socialIntent: "humor", affectionMarker: false },
  { word: "बोंबल्या", tier: "tier2_mild", weight: 0.12, socialIntent: "humor", affectionMarker: false },
  { word: "फटक्या", tier: "tier2_mild", weight: 0.12, socialIntent: "humor", affectionMarker: false },
  { word: "चिरक्या", tier: "tier2_mild", weight: 0.12, socialIntent: "humor", affectionMarker: false },
  { word: "हगण्या", tier: "tier2_mild", weight: 0.18, socialIntent: "frustration", affectionMarker: false },
  { word: "मुंग्या", tier: "tier2_mild", weight: 0.12, socialIntent: "humor", affectionMarker: false },
  { word: "बोगस", tier: "tier2_mild", weight: 0.12, socialIntent: "frustration", affectionMarker: false },
  { word: "ओव्हर", tier: "tier2_mild", weight: 0.1, socialIntent: "humor", affectionMarker: false },
  { word: "पट्टी", tier: "tier2_mild", weight: 0.12, socialIntent: "humor", affectionMarker: false },
  { word: "चमचा", tier: "tier2_mild", weight: 0.12, socialIntent: "humor", affectionMarker: false },
  { word: "तोंडपुज्या", tier: "tier2_mild", weight: 0.15, socialIntent: "frustration", affectionMarker: false },
  { word: "घाणेरड्या", tier: "tier2_mild", weight: 0.18, socialIntent: "frustration", affectionMarker: false },

  // --- Tier 3: Strong (moderate toxicity, aggressive but culturally common) ---
  // Genuinely rude, used in anger or heated arguments
  { word: "बोक्या", tier: "tier3_strong", weight: 0.4, socialIntent: "aggression", affectionMarker: false },
  { word: "हडळ", tier: "tier3_strong", weight: 0.35, socialIntent: "aggression", affectionMarker: false },
  { word: "रांड", tier: "tier3_strong", weight: 0.5, socialIntent: "aggression", affectionMarker: false },
  { word: "छिनाल", tier: "tier3_strong", weight: 0.45, socialIntent: "aggression", affectionMarker: false },
  { word: "रांडेचा", tier: "tier3_strong", weight: 0.5, socialIntent: "aggression", affectionMarker: false },
  { word: "रांडीचा", tier: "tier3_strong", weight: 0.5, socialIntent: "aggression", affectionMarker: false },
  { word: "चड्डी", tier: "tier3_strong", weight: 0.35, socialIntent: "aggression", affectionMarker: false },
  { word: "लौडा", tier: "tier3_strong", weight: 0.45, socialIntent: "aggression", affectionMarker: false },
  { word: "लौड्या", tier: "tier3_strong", weight: 0.45, socialIntent: "aggression", affectionMarker: false },
  { word: "गांडीत", tier: "tier3_strong", weight: 0.45, socialIntent: "aggression", affectionMarker: false },
  { word: "फटीचर", tier: "tier3_strong", weight: 0.4, socialIntent: "aggression", affectionMarker: false },
  { word: "तट्टू", tier: "tier3_strong", weight: 0.35, socialIntent: "aggression", affectionMarker: false },
  { word: "थेरडा", tier: "tier3_strong", weight: 0.35, socialIntent: "aggression", affectionMarker: false },
  { word: "थेरडी", tier: "tier3_strong", weight: 0.35, socialIntent: "aggression", affectionMarker: false },
  { word: "हिजडा", tier: "tier3_strong", weight: 0.4, socialIntent: "aggression", affectionMarker: false },
  { word: "भिकारचोट", tier: "tier3_strong", weight: 0.4, socialIntent: "aggression", affectionMarker: false },
  { word: "पुच्ची", tier: "tier3_strong", weight: 0.45, socialIntent: "aggression", affectionMarker: false },
  { word: "बदतमीज", tier: "tier3_strong", weight: 0.35, socialIntent: "aggression", affectionMarker: false },
  { word: "गचकला", tier: "tier3_strong", weight: 0.35, socialIntent: "aggression", affectionMarker: false },
  { word: "मुतल्या", tier: "tier3_strong", weight: 0.4, socialIntent: "aggression", affectionMarker: false },
  { word: "संडासा", tier: "tier3_strong", weight: 0.35, socialIntent: "aggression", affectionMarker: false },

  // --- Tier 4: Severe (genuinely offensive, max toxicity) ---
  // Unambiguously hostile, no affectionate usage
  { word: "मादरचोद", tier: "tier4_severe", weight: 0.9, socialIntent: "aggression", affectionMarker: false },
  { word: "भोसडी", tier: "tier4_severe", weight: 0.85, socialIntent: "aggression", affectionMarker: false },
  { word: "चूतिया", tier: "tier4_severe", weight: 0.8, socialIntent: "aggression", affectionMarker: false },
  { word: "झवाडी", tier: "tier4_severe", weight: 0.85, socialIntent: "aggression", affectionMarker: false },
  { word: "भोसडीचा", tier: "tier4_severe", weight: 0.9, socialIntent: "aggression", affectionMarker: false },
  { word: "भोसडीची", tier: "tier4_severe", weight: 0.9, socialIntent: "aggression", affectionMarker: false },
  { word: "मायला झव", tier: "tier4_severe", weight: 0.95, socialIntent: "aggression", affectionMarker: false },
  { word: "आयला झव", tier: "tier4_severe", weight: 0.95, socialIntent: "aggression", affectionMarker: false },
  { word: "चूतमारी", tier: "tier4_severe", weight: 0.85, socialIntent: "aggression", affectionMarker: false },
  { word: "गांड मार", tier: "tier4_severe", weight: 0.9, socialIntent: "aggression", affectionMarker: false },
  { word: "झाट", tier: "tier4_severe", weight: 0.75, socialIntent: "aggression", affectionMarker: false },
  { word: "झाटू", tier: "tier4_severe", weight: 0.75, socialIntent: "aggression", affectionMarker: false },
  { word: "बहनचोद", tier: "tier4_severe", weight: 0.9, socialIntent: "aggression", affectionMarker: false },
  { word: "आयझव्या", tier: "tier4_severe", weight: 0.95, socialIntent: "aggression", affectionMarker: false },
  { word: "मायझव्या", tier: "tier4_severe", weight: 0.95, socialIntent: "aggression", affectionMarker: false },
  { word: "चोदू", tier: "tier4_severe", weight: 0.85, socialIntent: "aggression", affectionMarker: false },
];

// ---------------------------------------------------------------------------
// Phonetic normalization rules — reverse of kolhapuri-preprocessor.ts
//
// Maps Kolhapuri dialect spelling → Standard Marathi.
// Order: longest match first within prefix groups (same as preprocessor).
// ---------------------------------------------------------------------------

export const PHONETIC_NORM_RULES: PhoneticNormRule[] = [
  // --- Auxiliary verb हाय family → आहे (reverse of preprocessor) ---
  { from: "हायस", to: "आहेस" },
  { from: "हायेत", to: "आहेत" },
  { from: "हाय", to: "आहे" },

  // --- Negation ---
  { from: "न्हाय", to: "नाही" },
  { from: "नाय", to: "नाही" },

  // --- Affirmation ---
  { from: "हू", to: "हो" },
  { from: "व्हय", to: "हो" },

  // --- Intensifiers ---
  { from: "लय", to: "खूप" },
  { from: "भ्याड", to: "खूपच" },

  // --- Pronouns / demonstratives ---
  { from: "समदं", to: "सगळं" },
  { from: "समदी", to: "सगळी" },
  { from: "समदे", to: "सगळे" },
  { from: "ह्ये", to: "हे" },
  { from: "त्ये", to: "ते" },
  { from: "ह्यो", to: "हा" },
  { from: "त्यो", to: "तो" },
  { from: "कोन", to: "कोण" },
  { from: "आमी", to: "आम्ही" },
  { from: "तुमी", to: "तुम्ही" },
  { from: "त्यांनी", to: "त्यांनी" },

  // --- Verbs / imperatives ---
  { from: "बग", to: "बघ" },
  { from: "बगा", to: "पहा" },
  { from: "नकस", to: "नकोस" },
  { from: "नगस", to: "नको" },
  { from: "सांग", to: "सांग" },
  { from: "ये", to: "ये" },
  { from: "जा", to: "जा" },
  { from: "दे", to: "दे" },
  { from: "घे", to: "घे" },
  { from: "कर", to: "कर" },
  { from: "जाय", to: "जायला" },
  { from: "याय", to: "यायला" },
  { from: "व्हय", to: "होय" },

  // --- ण→न shift (reverse: न→ण) ---
  { from: "पानी", to: "पाणी" },
  { from: "मानसं", to: "माणसं" },
  { from: "मानूस", to: "माणूस" },
  { from: "जेवान", to: "जेवण" },
  { from: "सोन", to: "सोण" },

  // --- Postpositions / adverbs ---
  { from: "कुठं", to: "कुठे" },
  { from: "मंग", to: "मग" },
  { from: "तिकडं", to: "तिथे" },
  { from: "इकडं", to: "इथे" },
  { from: "कवा", to: "केव्हा" },
  { from: "कशापायी", to: "कशासाठी" },
  { from: "कायला", to: "कशाला" },
  { from: "म्होरं", to: "पुढे" },
  { from: "फुडं", to: "पुढे" },
  { from: "म्हागं", to: "मागे" },
  { from: "वर्हाड", to: "वऱ्हाड" },
  { from: "आत्ता", to: "आता" },
  { from: "तसं बी", to: "तसंही" },
  { from: "कसं बी", to: "कसंही" },
  { from: "आदी", to: "आधी" },
  { from: "उद्याला", to: "उद्या" },
  { from: "काल्ला", to: "काल" },
  { from: "आजून", to: "अजून" },

  // --- Kolhapuri-specific words ---
  { from: "पोरगा", to: "मुलगा" },
  { from: "पोरगी", to: "मुलगी" },
  { from: "पोरं", to: "मुलं" },
  { from: "बायको", to: "पत्नी" },
  { from: "कारटं", to: "मूल" },
  { from: "लेकरू", to: "मूल" },
  { from: "शिरा", to: "शिळा" },
  { from: "गुमान", to: "शांतपणे" },
  { from: "रगड", to: "भरपूर" },
  { from: "टेचान", to: "ऐटीत" },
  { from: "झ्याक", to: "छान" },

  // --- अ→ऊ epenthesis (reverse) ---
  { from: "कागूद", to: "कागद" },
  { from: "दगूड", to: "दगड" },

  // --- Semantic shifts ---
  { from: "रान", to: "शेत" },
  { from: "वाडा", to: "घर" },
  { from: "बारशी", to: "नामकरण" },
];

// ---------------------------------------------------------------------------
// Verb expansion rules — reverse of verb contraction patterns
//
// Maps contracted Kolhapuri verb forms → standard Marathi auxiliaries.
// Must run BEFORE phonetic rules (same ordering as preprocessor but reversed).
// ---------------------------------------------------------------------------

export const VERB_EXPANSION_RULES: VerbNormRule[] = [
  // *तोयस → *तो आहेस (2nd person present continuous)
  { pattern: new RegExp(`${WB}(\\S+तो)यस${WE}`, "g"), replacement: "$1 आहेस" },

  // *तूय → *तो आहे (masc. present continuous: "करतूय" → "करतो आहे")
  { pattern: new RegExp(`${WB}(\\S+)तूय${WE}`, "g"), replacement: "$1तो आहे" },

  // *त्ये → *ते आहे (fem. present continuous: "करत्ये" → "करते आहे")
  { pattern: new RegExp(`${WB}(\\S+)त्ये${WE}`, "g"), replacement: "$1ते आहे" },

  // *तायत → *त आहेत (plural present continuous: "करतायत" → "करत आहेत")
  { pattern: new RegExp(`${WB}(\\S+त)ायत${WE}`, "g"), replacement: "$1 आहेत" },

  // *लाय → *ला आहे (masc. perfect: "गेलाय" → "गेला आहे")
  { pattern: new RegExp(`${WB}(\\S+ला)य${WE}`, "g"), replacement: "$1 आहे" },

  // *लीय → *ली आहे (fem. perfect: "गेलीय" → "गेली आहे")
  { pattern: new RegExp(`${WB}(\\S+ली)य${WE}`, "g"), replacement: "$1 आहे" },

  // *लंय → *लं आहे (neut. perfect: "गेलंय" → "गेलं आहे")
  { pattern: new RegExp(`${WB}(\\S+लं)य${WE}`, "g"), replacement: "$1 आहे" },

  // *त्याल → *तील (plural future: "येत्याल" → "येतील")
  { pattern: new RegExp(`${WB}(\\S+)त्याल${WE}`, "g"), replacement: "$1तील" },

  // *तोय → *तो आहे (alternate masc. present continuous: "करतोय" → "करतो आहे")
  { pattern: new RegExp(`${WB}(\\S+तो)य${WE}`, "g"), replacement: "$1 आहे" },
];

// ---------------------------------------------------------------------------
// Sentiment keyword lists
// ---------------------------------------------------------------------------

export const POSITIVE_MARKERS = [
  "भारी", "मस्त", "छान", "बेस्ट", "झकास", "एकदम", "चांगलं", "आवडलं",
  "धन्यवाद", "थँक्स", "ग्रेट", "सुपर", "खुश", "आनंद", "प्रेम",
  "लय भारी", "कडक", "फक्कड", "जबरदस्त", "पैकी",
  "झ्याक", "टॉप", "डायरेक्ट", "एक नंबर", "पक्का",
  "बेष्ट", "लय मस्त", "लय झ्याक", "रगड", "भारीच",
  "माऊली", "देवा", "पठ्ठ्या", "शाब्बास", "बहोत अच्छा",
  "वाह", "क्या बात", "बाप रे", "जिंकलं", "फायनल",
];

export const NEGATIVE_MARKERS = [
  "वाईट", "खराब", "बेकार", "गंडलं", "फसलं", "नाय", "नको",
  "रडतोय", "दुखतंय", "त्रास", "कंटाळा", "बोर",
  "लय वाईट", "गेलं", "बिघडलं", "मोडलं", "तुटलं",
  "उडालं", "गोचीत", "फजीती", "बोंब", "हाल",
  "दमलो", "थकलो", "बसलो", "भागलो", "सटकलं",
  "बोगस", "फालतू", "नुसता कचरा", "एक नंबर बकवास",
];

export const FRUSTRATION_MARKERS = [
  "काय चाललंय", "काय बोलतोय", "कळत न्हाय", "समजत न्हाय",
  "करता काय", "बास", "पुरे", "थांब", "गप", "चूप",
  "किती वेळा", "परत", "कधी", "अजून", "नुसतं",
  "बोंबला", "बोंब मार", "हागला", "गेला उडत",
  "काय ऐकतोस", "ऐकत जा", "नुसती बडबड", "सोड ना",
  "मेलो", "मरतोय", "जीव नकोसा", "झालं ना",
  "आवर", "जा ना", "चल हट", "बंद कर",
  "नुसता पिट्ट्या", "टोप लावतोय", "गोळा कर",
];

export const AFFECTION_ROUGH_MARKERS = [
  "रे", "अरे", "राव", "बाबा", "दादा", "भावा",
  "पोरा", "मित्रा", "यार", "बे",
  "माऊली", "देवा", "भाऊ", "गड्या", "सख्या",
  "मामा", "काका", "आण्णा", "तात्या", "बापू",
  "पठ्ठ्या", "राजा", "सोन्या", "बाळा", "चिमणा",
];

/** Greeting tokens — aggression should be capped when these appear at start */
export const GREETING_MARKERS = [
  "नमस्कार", "नमस्ते", "कसं काय", "काय म्हणतोस", "काय चाललंय",
  "सुप्रभात", "शुभ", "राम राम", "जय", "माऊली",
  "कसा हायस", "काय बोलतोस", "काय रे", "अरे काय",
  "बोल ना", "सांग ना", "काय म्हणता", "बरं वाटतंय का",
];

/** Humor/playful markers */
export const HUMOR_MARKERS = [
  "हाहा", "लोल", "मजा", "गंमत", "विनोद", "हसतोय", "हसलो",
  "कॉमेडी", "फनी", "जोक",
  "बोंबला", "हसून हसून", "पोट धरून", "गडाबडा",
  "चेष्टा", "मस्करी", "थट्टा", "लय हसलो", "पोट दुखलं",
  "काय गंमत", "लोळतोय", "पडलो हसून",
];

// ---------------------------------------------------------------------------
// Kolhapuri Phrases — idioms, proverbs, daily expressions, exclamations
//
// These help the normalizer translate multi-word Kolhapuri expressions
// to standard Marathi, and give sentiment/toxicity scorers cultural context.
// ---------------------------------------------------------------------------

export const KOLHAPURI_PHRASES: KolhapuriPhrase[] = [
  // ---- Idioms / Proverbs (म्हणी) ----
  { phrase: "गाढवाला गुळाची चव काय", standard: "मूर्खाला चांगल्या गोष्टीची किंमत नसते", meaning: "What does a donkey know of jaggery's taste — a fool can't appreciate quality", category: "idiom", sentimentHint: "humorous" },
  { phrase: "ताकाला जाऊन भांडं लपवणं", standard: "कामासाठी जाऊन ते लपवणे", meaning: "Going for buttermilk but hiding the pot — pretending you don't want what you came for", category: "idiom", sentimentHint: "humorous" },
  { phrase: "कोंबडं झाकलं म्हणून उजाडायचं राहत न्हाय", standard: "कोंबडा झाकला म्हणून उजाडायचे थांबत नाही", meaning: "Covering the rooster doesn't stop the dawn — truth can't be hidden", category: "idiom", sentimentHint: "emphatic" },
  { phrase: "शेण खाल्लं तरी गरम", standard: "काहीही करा, पण पूर्ण मनानं करा", meaning: "Even if you eat dung, eat it hot — do things with full commitment", category: "idiom", sentimentHint: "emphatic" },
  { phrase: "आग लागल्यावर इहीर खोदणं", standard: "आग लागल्यावर विहीर खोदणे", meaning: "Digging a well after the fire — doing things too late", category: "idiom", sentimentHint: "negative" },
  { phrase: "आंधळ्यात काणा राजा", standard: "अज्ञानी लोकांत अल्प ज्ञानी श्रेष्ठ", meaning: "In the land of the blind, the one-eyed is king", category: "idiom", sentimentHint: "humorous" },
  { phrase: "उचलली जीभ लावली टाळ्याला", standard: "विचार न करता बोलणे", meaning: "Tongue touched the palate before thinking — speaking without thinking", category: "idiom", sentimentHint: "negative" },
  { phrase: "गरज सरो वैद्य मरो", standard: "गरज संपली की माणसाला विसरतात", meaning: "When the need is over, forget the doctor — people are ungrateful", category: "idiom", sentimentHint: "negative" },
  { phrase: "डोंगर पोखरून उंदीर काढणं", standard: "मोठ्या प्रयत्नातून छोटा फायदा", meaning: "Excavating a mountain to find a mouse — huge effort, tiny result", category: "idiom", sentimentHint: "humorous" },
  { phrase: "नाचता येईना अंगण वाकडं", standard: "स्वतःचा दोष दुसऱ्यावर ठेवणे", meaning: "Can't dance, blames the courtyard — blaming others for your own failure", category: "idiom", sentimentHint: "humorous" },
  { phrase: "हात दाखवून अवलक्षण", standard: "स्वतःच आमंत्रण देऊन नंतर टाळणे", meaning: "Invite someone then dodge them — making promises you won't keep", category: "idiom", sentimentHint: "negative" },
  { phrase: "पायावर धोंडा पाडून घेणं", standard: "स्वतःच स्वतःचे नुकसान करणे", meaning: "Dropping a stone on your own foot — self-sabotage", category: "idiom", sentimentHint: "negative" },
  { phrase: "कावळ्याच्या शापानं गाय मरत न्हाय", standard: "दुर्बलाच्या शापाचा प्रभाव नसतो", meaning: "A cow doesn't die from a crow's curse — the weak can't harm the strong", category: "idiom", sentimentHint: "emphatic" },
  { phrase: "चोरावर मोर", standard: "एका संकटावर दुसरे संकट", meaning: "A peacock atop the thief — trouble on top of trouble", category: "idiom", sentimentHint: "negative" },
  { phrase: "दगडावर डोकं आपटणं", standard: "मूर्ख माणसाला समजावणे व्यर्थ", meaning: "Banging your head on a rock — pointless arguing with a fool", category: "idiom", sentimentHint: "negative" },
  { phrase: "वारा आला की कोंब हालतो", standard: "कारण असलं की परिणाम होतो", meaning: "When wind comes, the sprout shakes — where there's smoke there's fire", category: "idiom", sentimentHint: "neutral" },
  { phrase: "शेळी जाते जीवानिशी खाणारा म्हणतो वातड", standard: "नुकसान झालेल्याला कदर नसते", meaning: "The goat loses its life, the eater complains it's tough — zero gratitude", category: "idiom", sentimentHint: "humorous" },
  { phrase: "अती शहाणा त्याचा बैल रिकामा", standard: "जास्त शहाणपणा नुकसानकारक", meaning: "Too clever, his ox is idle — overthinking leads to nothing", category: "idiom", sentimentHint: "humorous" },
  { phrase: "बोलाचीच कढी बोलाचाच भात", standard: "नुसत्या बोलण्याचा काही उपयोग नाही", meaning: "Curry of words, rice of words — all talk no action", category: "idiom", sentimentHint: "negative" },
  { phrase: "दुधात साखर", standard: "आधीच चांगल्या परिस्थितीत आणखी चांगले", meaning: "Sugar in milk — icing on the cake", category: "idiom", sentimentHint: "positive" },
  { phrase: "हातच्या काकणाला आरसा कशाला", standard: "स्पष्ट गोष्टीला पुराव्याची गरज नाही", meaning: "A bangle on the wrist needs no mirror — obvious things don't need proof", category: "idiom", sentimentHint: "emphatic" },
  { phrase: "लंकेची पार्वती", standard: "दुसऱ्याच्या वस्तूची हाव", meaning: "Lanka's Parvati — coveting what belongs to others", category: "idiom", sentimentHint: "negative" },
  { phrase: "अंथरूण बघून पाय पसरावं", standard: "ऐपतीप्रमाणे खर्च करावा", meaning: "Stretch your legs according to your bedsheet — live within your means", category: "proverb", sentimentHint: "neutral" },
  { phrase: "एक ना धड भाराभर चिंध्या", standard: "कोणतेही काम नीट न होणे", meaning: "Not one whole cloth, a pile of rags — jack of all trades master of none", category: "proverb", sentimentHint: "negative" },
  { phrase: "घरोघरी मातीच्या चुली", standard: "सर्वांना समान समस्या असतात", meaning: "Every house has clay stoves — everyone has problems", category: "proverb", sentimentHint: "neutral" },
  { phrase: "खाई त्याला खवखवे", standard: "चोराला सतत भीती असते", meaning: "He who eats, feels the itch — a guilty conscience is its own punishment", category: "proverb", sentimentHint: "neutral" },

  // ---- Exclamations / Interjections (उद्गार) ----
  { phrase: "बाप रे बाप", standard: "अरे देवा", meaning: "Oh my god! (surprise/shock)", category: "exclamation", sentimentHint: "emphatic" },
  { phrase: "आईशप्पत", standard: "शपथ", meaning: "I swear on my mother! (emphasis/oath)", category: "exclamation", sentimentHint: "emphatic" },
  { phrase: "च्यायला", standard: "अरे", meaning: "Damn! (mild frustration/surprise)", category: "exclamation", sentimentHint: "negative" },
  { phrase: "च्यामायला", standard: "अरे देवा", meaning: "Damn it! (stronger frustration)", category: "exclamation", sentimentHint: "negative" },
  { phrase: "मायला", standard: "अरे", meaning: "Oh crap! (mild exasperation)", category: "exclamation", sentimentHint: "negative" },
  { phrase: "देवा रे देवा", standard: "देवा", meaning: "Oh god oh god! (exasperation)", category: "exclamation", sentimentHint: "negative" },
  { phrase: "बोंबला", standard: "अरेरे", meaning: "Oh no! / Holy cow! (surprise)", category: "exclamation", sentimentHint: "emphatic" },
  { phrase: "मेलो", standard: "संपलो", meaning: "I'm dead! (exasperated/exhausted)", category: "exclamation", sentimentHint: "negative" },
  { phrase: "काय सांगू", standard: "काय बोलणार", meaning: "What can I even say! (speechless)", category: "exclamation", sentimentHint: "emphatic" },
  { phrase: "ह्ये काय", standard: "हे काय", meaning: "What is this! (disbelief)", category: "exclamation", sentimentHint: "negative" },
  { phrase: "बाबो", standard: "अरेरे", meaning: "Whoa! (surprise)", category: "exclamation", sentimentHint: "emphatic" },
  { phrase: "आयला", standard: "अरे", meaning: "Whoa/Damn (surprise/frustration)", category: "exclamation", sentimentHint: "emphatic" },
  { phrase: "शप्पत", standard: "शपथ", meaning: "I swear! (emphasis)", category: "exclamation", sentimentHint: "emphatic" },
  { phrase: "भगवान", standard: "देवा", meaning: "Oh god! (plea/surprise)", category: "exclamation", sentimentHint: "emphatic" },
  { phrase: "आई ग", standard: "अरे देवा", meaning: "Oh mother! (pain/surprise)", category: "exclamation", sentimentHint: "negative" },
  { phrase: "तोबा तोबा", standard: "अरेरे", meaning: "No no! (shock/dismay)", category: "exclamation", sentimentHint: "negative" },
  { phrase: "मरा आता", standard: "आता काय करणार", meaning: "Now we're screwed! (resigned frustration)", category: "exclamation", sentimentHint: "negative" },
  { phrase: "जबरी", standard: "जबरदस्त", meaning: "Awesome! (strong approval)", category: "exclamation", sentimentHint: "positive" },
  { phrase: "एक नंबर", standard: "सर्वोत्तम", meaning: "Number one! (top quality)", category: "exclamation", sentimentHint: "positive" },

  // ---- Daily Phrases (रोजचं बोलणं) ----
  { phrase: "काय मग, कसं काय", standard: "काय, कसे आहात", meaning: "So, how are things?", category: "greeting", sentimentHint: "neutral" },
  { phrase: "लय दिवस झाले बग", standard: "खूप दिवस झाले बघ", meaning: "It's been so many days", category: "daily", sentimentHint: "neutral" },
  { phrase: "काय बोलतोस राव", standard: "काय सांगतोस", meaning: "What are you saying, dude", category: "daily", sentimentHint: "neutral" },
  { phrase: "चल निघ की आता", standard: "चल, आता निघूया", meaning: "Come on, let's go now", category: "daily", sentimentHint: "neutral" },
  { phrase: "गुमान बस", standard: "शांतपणे बस", meaning: "Sit quietly / behave", category: "daily", sentimentHint: "emphatic" },
  { phrase: "रगड खा", standard: "भरपूर खा", meaning: "Eat plenty / eat to your heart's content", category: "daily", sentimentHint: "positive" },
  { phrase: "टेचान चाल", standard: "ऐटीत चाल", meaning: "Walk with swagger", category: "daily", sentimentHint: "humorous" },
  { phrase: "गप बस नाय तर", standard: "शांत बस, नाहीतर", meaning: "Sit quietly, otherwise...", category: "daily", sentimentHint: "emphatic" },
  { phrase: "कशापायी आलास", standard: "कशासाठी आलास", meaning: "Why did you come?", category: "daily", sentimentHint: "neutral" },
  { phrase: "काय करतूय", standard: "काय करतो आहेस", meaning: "What are you doing?", category: "daily", sentimentHint: "neutral" },
  { phrase: "कुठं चाललास", standard: "कुठे चाललास", meaning: "Where are you going?", category: "daily", sentimentHint: "neutral" },
  { phrase: "जेवलास का", standard: "जेवलास का", meaning: "Have you eaten?", category: "daily", sentimentHint: "positive" },
  { phrase: "चहा घे की", standard: "चहा घे", meaning: "Have some tea", category: "daily", sentimentHint: "positive" },
  { phrase: "बस की रे", standard: "बस ना रे", meaning: "Enough already / come on", category: "daily", sentimentHint: "emphatic" },
  { phrase: "काय झालं मंग", standard: "मग काय झालं", meaning: "So then what happened?", category: "daily", sentimentHint: "neutral" },
  { phrase: "सांग ना राव", standard: "सांग ना", meaning: "Tell me, dude", category: "daily", sentimentHint: "neutral" },
  { phrase: "येतो मी मंग", standard: "मग मी येतो", meaning: "I'll come then / see you later", category: "greeting", sentimentHint: "neutral" },
  { phrase: "बग बग काय झालं", standard: "बघ बघ काय झालं", meaning: "Look look what happened!", category: "daily", sentimentHint: "emphatic" },
  { phrase: "ये की इकडं", standard: "ये इकडे", meaning: "Come here", category: "daily", sentimentHint: "neutral" },
  { phrase: "थांब की जरा", standard: "थांब जरा", meaning: "Wait a moment", category: "daily", sentimentHint: "neutral" },
  { phrase: "कसा हायस", standard: "कसा आहेस", meaning: "How are you?", category: "greeting", sentimentHint: "neutral" },
  { phrase: "राम राम", standard: "नमस्कार", meaning: "Hello (traditional greeting)", category: "greeting", sentimentHint: "positive" },
  { phrase: "जय महादेव", standard: "नमस्कार", meaning: "Hail Mahadev (Shiva greeting)", category: "greeting", sentimentHint: "positive" },
  { phrase: "जय भवानी", standard: "नमस्कार", meaning: "Hail Bhavani (greeting invoking the goddess)", category: "greeting", sentimentHint: "positive" },
  { phrase: "माऊली माऊली", standard: "देवा देवा", meaning: "Oh divine mother! (reverence/surprise)", category: "greeting", sentimentHint: "positive" },
  { phrase: "निघतो मी", standard: "मी निघतो", meaning: "I'm leaving", category: "greeting", sentimentHint: "neutral" },
  { phrase: "उद्या भेटू", standard: "उद्या भेटू", meaning: "See you tomorrow", category: "greeting", sentimentHint: "positive" },
  { phrase: "लय बरं वाटलं", standard: "खूप बरे वाटले", meaning: "Felt really good / glad to hear", category: "daily", sentimentHint: "positive" },
  { phrase: "काय म्हणतोस", standard: "काय सांगतोस", meaning: "What are you saying / what's up", category: "greeting", sentimentHint: "neutral" },
  { phrase: "आता बोल", standard: "आता सांग", meaning: "Now tell me / go ahead", category: "daily", sentimentHint: "neutral" },
  { phrase: "चल चल पुढं", standard: "चल पुढे जा", meaning: "Come on, move forward / get on with it", category: "daily", sentimentHint: "neutral" },
  { phrase: "काय पायजे", standard: "काय पाहिजे", meaning: "What do you want/need?", category: "daily", sentimentHint: "neutral" },
  { phrase: "काय न्हाय रे", standard: "काही नाही रे", meaning: "Nothing, man", category: "daily", sentimentHint: "neutral" },
  { phrase: "जाऊ दे", standard: "जाऊ दे / सोड", meaning: "Let it go / forget it", category: "daily", sentimentHint: "neutral" },
  { phrase: "तुला काय करायचंय", standard: "तुला काय करायचे आहे", meaning: "What do you want to do? / Mind your own business", category: "daily", sentimentHint: "emphatic" },
  { phrase: "नुसतं बोलायचं", standard: "फक्त बोलायचे", meaning: "You just talk (no action)", category: "daily", sentimentHint: "negative" },

  // ---- Playful Insults (गंमतीदार — NOT hostile) ----
  { phrase: "तुझ्या डोक्यात भूसा हाय", standard: "तुझ्या डोक्यात भुसा आहे", meaning: "You've got sawdust in your head — you're an idiot (playful)", category: "insult_playful", sentimentHint: "humorous" },
  { phrase: "तुझं डोकं चालतंय का", standard: "तुझे डोके काम करते का", meaning: "Is your brain working?", category: "insult_playful", sentimentHint: "humorous" },
  { phrase: "गेलं वाऱ्यावर", standard: "वाया गेलं", meaning: "Gone with the wind — wasted", category: "insult_playful", sentimentHint: "humorous" },
  { phrase: "कपाळ फोडून घे", standard: "स्वतःचे नुकसान कर", meaning: "Bang your own head — go ahead and suffer (sarcastic)", category: "insult_playful", sentimentHint: "humorous" },
  { phrase: "तुझ्यानं न्हाय व्हायचं", standard: "तुझ्याकडून नाही होणार", meaning: "You can't do it / not your cup of tea", category: "insult_playful", sentimentHint: "humorous" },
  { phrase: "फार शहाणा झालास", standard: "खूप शहाणा झालास", meaning: "You've become too clever — sarcastic", category: "insult_playful", sentimentHint: "humorous" },
  { phrase: "तुझं तोंड बंद कर", standard: "गप्प बस", meaning: "Shut your mouth (blunt but usually playful)", category: "insult_playful", sentimentHint: "humorous" },
  { phrase: "काय बोंब लावतोस", standard: "काय ओरडतोस", meaning: "Why are you yelling / stop whining", category: "insult_playful", sentimentHint: "humorous" },
  { phrase: "नुसता हवा देतोय", standard: "नुसता बढाई मारतो", meaning: "Just blowing hot air — bragging with nothing behind it", category: "insult_playful", sentimentHint: "humorous" },
  { phrase: "तू आणि तुझं", standard: "तू आणि तुझे उद्योग", meaning: "You and your nonsense — resigned amusement", category: "insult_playful", sentimentHint: "humorous" },

  // ---- Food Expressions (खाद्य संस्कृती) ----
  { phrase: "तांबडा रस्सा लय भारी", standard: "तांबडा रस्सा खूप छान", meaning: "The red curry is amazing", category: "food", sentimentHint: "positive" },
  { phrase: "झुणका भाकरी खाल्ली का", standard: "झुणका भाकरी खाल्ली का", meaning: "Did you eat zunka bhakri? (staple Kolhapuri meal)", category: "food", sentimentHint: "neutral" },
  { phrase: "ठेचा टाक जरा", standard: "ठेचा दे", meaning: "Add some thecha (spicy green chili chutney)", category: "food", sentimentHint: "neutral" },
  { phrase: "मटन लय झ्याक हाय", standard: "मटण खूप छान आहे", meaning: "The mutton is really great", category: "food", sentimentHint: "positive" },
  { phrase: "मिसळ खायची का", standard: "मिसळ खायची का", meaning: "Want to eat misal?", category: "food", sentimentHint: "positive" },
  { phrase: "तिखट लय हाय", standard: "तिखट खूप आहे", meaning: "It's very spicy", category: "food", sentimentHint: "emphatic" },
  { phrase: "पोट भरलं", standard: "पोट भरले", meaning: "Stomach is full / I'm stuffed", category: "food", sentimentHint: "positive" },
  { phrase: "पाणी पी", standard: "पाणी पी", meaning: "Drink water", category: "food", sentimentHint: "neutral" },

  // ---- Cultural Expressions ----
  { phrase: "छत्रपतींचा मुलुख", standard: "छत्रपतींचा प्रदेश", meaning: "Land of Chhatrapati (Shivaji) — Kolhapur pride", category: "culture", sentimentHint: "positive" },
  { phrase: "कुस्ती मारतो", standard: "कुस्ती खेळतो", meaning: "He wrestles — Kolhapur's wrestling tradition", category: "culture", sentimentHint: "positive" },
  { phrase: "तमाशा बघायला जाऊ", standard: "तमाशा पाहायला जाऊ", meaning: "Let's go watch tamasha (folk theater)", category: "culture", sentimentHint: "positive" },
  { phrase: "अंबाबाईला जाऊ", standard: "अंबाबाई मंदिरात जाऊ", meaning: "Let's go to Ambabai temple (Kolhapur's main deity)", category: "culture", sentimentHint: "positive" },
  { phrase: "रंकाळ्यावर फिरायला", standard: "रंकाळा तलावावर फिरायला", meaning: "Going for a walk at Rankala lake", category: "culture", sentimentHint: "positive" },
  { phrase: "जत्रा लय भारी झाली", standard: "यात्रा खूप छान झाली", meaning: "The jatra (fair/festival) was amazing", category: "culture", sentimentHint: "positive" },
  { phrase: "लावणी ऐकतो", standard: "लावणी ऐकतो", meaning: "Listening to lavani (folk song)", category: "culture", sentimentHint: "positive" },
  { phrase: "फेटा बांधतो", standard: "पगडी बांधतो", meaning: "Tying the pheta (turban) — pride marker", category: "culture", sentimentHint: "positive" },
];

// ---------------------------------------------------------------------------
// Cultural Terms — Kolhapuri/Western Maharashtra vocabulary
//
// Regional terms with their standard equivalents and domain classification.
// Used by the normalizer for context and by the LLM for understanding.
// ---------------------------------------------------------------------------

export const CULTURAL_TERMS: CulturalTerm[] = [
  // ---- Food & Cuisine (खाद्य) ----
  { term: "तांबडा रस्सा", standard: "लाल मटण रस्सा", meaning: "Kolhapuri red mutton curry — fiery, iconic dish", domain: "food" },
  { term: "पांढरा रस्सा", standard: "पांढरा मटण रस्सा", meaning: "Kolhapuri white mutton curry — coconut-based", domain: "food" },
  { term: "झुणका", standard: "बेसन भाजी", meaning: "Roasted gram flour dish — daily staple", domain: "food" },
  { term: "भाकरी", standard: "ज्वारीची भाकरी", meaning: "Jowar flatbread — Kolhapuri staple", domain: "food" },
  { term: "ठेचा", standard: "हिरव्या मिरचीचा ठेचा", meaning: "Pounded green chili condiment", domain: "food" },
  { term: "मिसळ", standard: "मिसळपाव", meaning: "Spicy sprouted lentil curry with pav", domain: "food" },
  { term: "कोल्हापुरी मसाला", standard: "विशेष मसाला", meaning: "Kolhapuri spice blend — distinctively hot", domain: "food" },
  { term: "कानवला", standard: "दही भात", meaning: "Curd rice — comfort food", domain: "food" },
  { term: "भरली वांगी", standard: "भरलेली वांगी", meaning: "Stuffed brinjal — classic Kolhapuri", domain: "food" },
  { term: "सुक्का मटण", standard: "कोरडे मटण", meaning: "Dry mutton preparation", domain: "food" },
  { term: "पिठलं", standard: "पिठले", meaning: "Gram flour gravy — everyday dish", domain: "food" },
  { term: "चटणी", standard: "चटणी", meaning: "Chutney — various spicy accompaniments", domain: "food" },
  { term: "शेंगदाणा चटणी", standard: "शेंगदाणा चटणी", meaning: "Peanut chutney", domain: "food" },
  { term: "खर्डा", standard: "लसूण चटणी", meaning: "Garlic chutney — Kolhapuri special", domain: "food" },
  { term: "वडापाव", standard: "वडापाव", meaning: "Vada pav — street food", domain: "food" },
  { term: "गूळ", standard: "गूळ", meaning: "Jaggery — Kolhapur is a major producer", domain: "food" },
  { term: "लोणचं", standard: "लोणचे", meaning: "Pickle — variety of spicy pickles", domain: "food" },
  { term: "कोशिंबीर", standard: "कोशिंबीर", meaning: "Salad/raita side dish", domain: "food" },
  { term: "सोलकढी", standard: "कोकम सरबत", meaning: "Kokum coconut milk drink — digestive", domain: "food" },
  { term: "ताक", standard: "ताक", meaning: "Buttermilk", domain: "food" },
  { term: "पुरणपोळी", standard: "पुरणपोळी", meaning: "Sweet stuffed flatbread — festival dish", domain: "food" },

  // ---- Clothing (वस्त्र) ----
  { term: "फेटा", standard: "पगडी", meaning: "Traditional turban — Kolhapuri pride symbol", domain: "clothing" },
  { term: "धोतर", standard: "धोतर", meaning: "Dhoti — traditional men's garment", domain: "clothing" },
  { term: "नऊवारी", standard: "नऊवारी साडी", meaning: "Nine-yard saree — traditional Kolhapuri women's wear", domain: "clothing" },
  { term: "कास", standard: "कासोटा", meaning: "Waist tuck of the dhoti", domain: "clothing" },
  { term: "कोल्हापुरी चप्पल", standard: "कोल्हापुरी चप्पल", meaning: "Kolhapuri leather sandal — GI-tagged craft", domain: "clothing" },
  { term: "सदरा", standard: "शर्ट/सदरा", meaning: "Traditional shirt worn with dhoti", domain: "clothing" },
  { term: "बंडी", standard: "बंडी/कोट", meaning: "Vest/waistcoat — worn over sadra", domain: "clothing" },
  { term: "जोडा", standard: "पायताण", meaning: "Footwear pair", domain: "clothing" },

  // ---- Places (ठिकाणं) ----
  { term: "अंबाबाई", standard: "महालक्ष्मी मंदिर", meaning: "Kolhapur's patron deity temple — Mahalakshmi", domain: "place" },
  { term: "महालक्ष्मी", standard: "महालक्ष्मी", meaning: "Mahalakshmi — Kolhapur's primary goddess", domain: "place" },
  { term: "रंकाळा", standard: "रंकाळा तलाव", meaning: "Rankala Lake — Kolhapur's iconic lake", domain: "place" },
  { term: "पन्हाळा", standard: "पन्हाळा किल्ला", meaning: "Panhala Fort — hilltop fort near Kolhapur", domain: "place" },
  { term: "ज्योतिबा", standard: "ज्योतिबा मंदिर", meaning: "Jyotiba temple — hilltop shrine near Kolhapur", domain: "place" },
  { term: "शाहू महाराज", standard: "छत्रपती शाहू महाराज", meaning: "Chhatrapati Shahu Maharaj — beloved Kolhapur king", domain: "place" },
  { term: "नवा राजवाडा", standard: "नवीन राजवाडा", meaning: "New Palace — Kolhapur royal residence", domain: "place" },
  { term: "जुना राजवाडा", standard: "जुना राजवाडा", meaning: "Old Palace in Kolhapur", domain: "place" },
  { term: "बावडा", standard: "बावडा", meaning: "Bavda — area near Kolhapur", domain: "place" },
  { term: "इचलकरंजी", standard: "इचलकरंजी", meaning: "Ichalkaranji — textile city near Kolhapur", domain: "place" },
  { term: "सांगली", standard: "सांगली", meaning: "Sangli — neighboring district, shared dialect", domain: "place" },
  { term: "सातारा", standard: "सातारा", meaning: "Satara — neighboring district", domain: "place" },
  { term: "कागल", standard: "कागल", meaning: "Kagal — taluka near Kolhapur", domain: "place" },
  { term: "हातकणंगले", standard: "हातकणंगले", meaning: "Hatkanangle — taluka near Kolhapur", domain: "place" },
  { term: "गारगोटी", standard: "गारगोटी", meaning: "Gargoti — mineral museum near Kolhapur", domain: "place" },

  // ---- Festivals & Religion (सण/धर्म) ----
  { term: "जत्रा", standard: "यात्रा/जत्रा", meaning: "Village fair — religious celebration", domain: "festival" },
  { term: "दिंडी", standard: "दिंडी", meaning: "Pilgrimage procession — Pandharpur tradition", domain: "festival" },
  { term: "पालखी", standard: "पालखी", meaning: "Palanquin procession to Pandharpur", domain: "festival" },
  { term: "वारी", standard: "वारी", meaning: "Annual pilgrimage to Pandharpur", domain: "festival" },
  { term: "गोंधळ", standard: "गोंधळ", meaning: "Gondhal — devotional performance for goddess", domain: "festival" },
  { term: "भजन", standard: "भजन", meaning: "Devotional singing", domain: "festival" },
  { term: "किर्तन", standard: "कीर्तन", meaning: "Spiritual musical discourse", domain: "festival" },
  { term: "अभंग", standard: "अभंग", meaning: "Devotional poetry form — Tukaram, Dnyaneshwar", domain: "festival" },
  { term: "बारशी", standard: "नामकरण सोहळा", meaning: "Naming ceremony (12th day after birth)", domain: "festival" },
  { term: "हळदी-कुंकू", standard: "हळदी-कुंकू", meaning: "Haldi-kumkum — women's social gathering", domain: "festival" },

  // ---- Arts & Sports (कला/खेळ) ----
  { term: "तमाशा", standard: "तमाशा", meaning: "Folk theater — Kolhapuri performing art", domain: "art" },
  { term: "लावणी", standard: "लावणी", meaning: "Lavani — folk dance/song form", domain: "art" },
  { term: "पोवाडा", standard: "पोवाडा", meaning: "Powada — heroic ballad (Shivaji era)", domain: "art" },
  { term: "भारूड", standard: "भारूड", meaning: "Bharud — spiritual musical drama", domain: "art" },
  { term: "कुस्ती", standard: "कुस्ती", meaning: "Wrestling — Kolhapur is a major center", domain: "sport" },
  { term: "आखाडा", standard: "आखाडा/तालीम", meaning: "Wrestling arena/gymnasium", domain: "sport" },
  { term: "मल्ल", standard: "पहिलवान", meaning: "Wrestler — traditional Kolhapur identity", domain: "sport" },
  { term: "तालीम", standard: "व्यायामशाळा", meaning: "Traditional gym/wrestling school", domain: "sport" },
  { term: "गदा", standard: "गदा", meaning: "Mace — traditional exercise equipment", domain: "sport" },
  { term: "मैदान", standard: "मैदान", meaning: "Grounds/field — open sports area", domain: "sport" },
  { term: "कबड्डी", standard: "कबड्डी", meaning: "Kabaddi — popular traditional sport", domain: "sport" },

  // ---- Kinship / Address (नातं/संबोधन) ----
  { term: "आप्पा", standard: "वडील/आजोबा", meaning: "Father/grandfather — respectful address", domain: "kinship" },
  { term: "आक्का", standard: "मोठी बहीण/मावशी", meaning: "Elder sister/aunt — respectful address", domain: "kinship" },
  { term: "भाऊ", standard: "भाऊ", meaning: "Brother — also used as friendly address", domain: "kinship" },
  { term: "ताई", standard: "ताई", meaning: "Elder sister — respectful address", domain: "kinship" },
  { term: "दादा", standard: "मोठा भाऊ", meaning: "Elder brother — respectful address", domain: "kinship" },
  { term: "मामा", standard: "मामा", meaning: "Maternal uncle — also casual address for men", domain: "kinship" },
  { term: "काका", standard: "काका", meaning: "Paternal uncle — also casual address for older men", domain: "kinship" },
  { term: "काकू", standard: "काकू", meaning: "Paternal aunt — address for older women", domain: "kinship" },
  { term: "आजी", standard: "आजी", meaning: "Grandmother", domain: "kinship" },
  { term: "आजोबा", standard: "आजोबा", meaning: "Grandfather", domain: "kinship" },
  { term: "वैनी", standard: "वहिनी", meaning: "Sister-in-law (brother's wife)", domain: "kinship" },
  { term: "भावजी", standard: "भावजी", meaning: "Brother-in-law (husband's brother)", domain: "kinship" },
  { term: "सून", standard: "सून", meaning: "Daughter-in-law", domain: "kinship" },
  { term: "जावई", standard: "जावई", meaning: "Son-in-law", domain: "kinship" },

  // ---- Agriculture (शेती) ----
  { term: "रान", standard: "शेत", meaning: "Field/farm — Kolhapuri term for farmland", domain: "agriculture" },
  { term: "ऊस", standard: "ऊस", meaning: "Sugarcane — major Kolhapur crop", domain: "agriculture" },
  { term: "गूळ", standard: "गूळ", meaning: "Jaggery — Kolhapur is a major producer", domain: "agriculture" },
  { term: "कारखाना", standard: "साखर कारखाना", meaning: "Sugar factory — major rural employer", domain: "agriculture" },
  { term: "बैलगाडी", standard: "बैलगाडी", meaning: "Bullock cart — traditional transport", domain: "agriculture" },
  { term: "नांगर", standard: "नांगर", meaning: "Plough", domain: "agriculture" },
  { term: "विहीर", standard: "विहीर", meaning: "Well — for irrigation", domain: "agriculture" },
  { term: "शेतकरी", standard: "शेतकरी", meaning: "Farmer", domain: "agriculture" },
  { term: "पीक", standard: "पीक", meaning: "Crop/harvest", domain: "agriculture" },
  { term: "दुष्काळ", standard: "दुष्काळ", meaning: "Drought/famine", domain: "agriculture" },
  { term: "हंगाम", standard: "हंगाम", meaning: "Season (agricultural)", domain: "agriculture" },

  // ---- Daily Life (रोजचं जीवन) ----
  { term: "वाडा", standard: "मोठे घर", meaning: "Large traditional house with courtyard", domain: "daily_life" },
  { term: "ओटा", standard: "ओटा/पडवी", meaning: "Raised platform/verandah — front of house", domain: "daily_life" },
  { term: "बाजार", standard: "बाजार", meaning: "Market — weekly village market", domain: "daily_life" },
  { term: "सावकार", standard: "सावकार", meaning: "Moneylender — rural finance figure", domain: "daily_life" },
  { term: "पाटील", standard: "पाटील", meaning: "Village headman — common surname", domain: "daily_life" },
  { term: "गावकी", standard: "गावातील राजकारण", meaning: "Village politics/affairs", domain: "daily_life" },
  { term: "चावडी", standard: "चावडी", meaning: "Village meeting hall", domain: "daily_life" },
  { term: "पोलिस पाटील", standard: "पोलिस पाटील", meaning: "Village-level police officer", domain: "daily_life" },
  { term: "ग्रामपंचायत", standard: "ग्रामपंचायत", meaning: "Village council — local governance", domain: "daily_life" },
  { term: "एसटी", standard: "राज्य परिवहन बस", meaning: "State transport bus — lifeline of rural travel", domain: "daily_life" },
  { term: "टमटम", standard: "ऑटोरिक्षा", meaning: "Auto-rickshaw / horse cart", domain: "daily_life" },
];
