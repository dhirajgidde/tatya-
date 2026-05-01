/**
 * Language detection — Devanagari script and Kolhapuri dialect markers.
 *
 * Pure regex, < 1ms. Used as a fast gate to skip non-Marathi messages.
 */

/** Known Kolhapuri-specific tokens for dialect detection */
const KOLHAPURI_TOKENS = [
  // Phonetic markers (unique to Kolhapuri, not standard Marathi)
  "हाय", "हायस", "हायेत", "न्हाय", "नाय", "लय", "समदे", "समदी", "समदं",
  "बग", "बगा", "ह्ये", "त्ये", "ह्यो", "त्यो", "मंग", "कुठं", "तिकडं", "इकडं",
  "नकस", "नगस", "पानी", "मानसं", "मानूस", "कागूद", "दगूड",
  "भारी", "कडक", "फक्कड", "राव", "तूय", "त्याल", "तायत",
  "लाय", "लीय", "लंय", "रान", "व्हय", "कवा", "कशापायी", "कायला",
  "म्होरं", "फुडं", "म्हागं", "आमी", "तुमी", "कोन",
  // Verb contractions
  "करतूय", "येतूय", "जातूय", "बोलतूय", "करतायत", "गेलाय", "आलाय", "केलंय",
  // Daily expressions
  "गुमान", "रगड", "टेचान", "झ्याक", "पोरगा", "पोरगी", "पोरं",
  // Exclamations
  "बोंबला", "च्यायला", "च्यामायला", "आयला", "मायला", "शप्पत", "आईशप्पत",
  // Shivya — common Kolhapuri rough speech (these ARE dialect markers)
  "भाड्या", "गाढवा", "मेल्या", "पाजी", "साल्या", "बायल्या", "उल्लू",
  "ढकन", "पोपट", "बैल", "चूतिया", "गांडू", "हलकट", "नालायक",
  "भडवा", "खंडोबा", "झवाडा", "रांडेचा",
  // Affection/address markers (Kolhapuri-specific usage)
  "भावा", "गड्या", "सख्या", "पठ्ठ्या", "राजा", "सोन्या", "बाळा", "चिमणा",
  // Food references (strong Kolhapuri signal)
  "तांबडा रस्सा", "पांढरा रस्सा", "झुणका", "ठेचा",
  // Cultural markers
  "जत्रा", "तमाशा", "लावणी", "अंबाबाई", "रंकाळा", "माऊली",
];

/** Devanagari Unicode block: U+0900–U+097F */
const DEVANAGARI_RE = /[\u0900-\u097F]/;

/** Check if text contains any Devanagari script characters. */
export function containsDevanagari(text: string): boolean {
  return DEVANAGARI_RE.test(text);
}

export interface DetectionResult {
  isDevanagari: boolean;
  isLikelyKolhapuri: boolean;
  markerCount: number;
}

/**
 * Detect Kolhapuri dialect markers in text.
 * Scans for known tokens that distinguish Kolhapuri from standard Marathi/Hindi.
 */
export function detectKolhapuriMarkers(text: string): DetectionResult {
  const isDevanagari = containsDevanagari(text);
  if (!isDevanagari) {
    return { isDevanagari: false, isLikelyKolhapuri: false, markerCount: 0 };
  }

  let markerCount = 0;
  for (const token of KOLHAPURI_TOKENS) {
    if (text.includes(token)) {
      markerCount++;
    }
  }

  return {
    isDevanagari: true,
    isLikelyKolhapuri: markerCount >= 1,
    markerCount,
  };
}
