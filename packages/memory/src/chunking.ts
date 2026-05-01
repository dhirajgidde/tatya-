const DEFAULT_CHUNK_SIZE = 1600; // ~400 tokens at 4 chars/token
const DEFAULT_OVERLAP = 320;   // ~80 tokens overlap

export interface ChunkOptions {
  maxChars?: number;
  overlapChars?: number;
}

export interface Chunk {
  text: string;
  startOffset: number;
  endOffset: number;
}

export function chunkContent(
  text: string,
  options: ChunkOptions = {},
): Chunk[] {
  const maxChars = options.maxChars ?? DEFAULT_CHUNK_SIZE;
  const overlapChars = options.overlapChars ?? DEFAULT_OVERLAP;

  if (!text || text.trim().length === 0) return [];
  if (text.length <= maxChars) {
    return [{ text, startOffset: 0, endOffset: text.length }];
  }

  const lines = text.split("\n");
  const chunks: Chunk[] = [];
  let currentLines: string[] = [];
  let currentLen = 0;
  let chunkStart = 0;
  let lineOffset = 0;

  for (const line of lines) {
    const lineLen = line.length + 1; // +1 for the \n

    if (currentLen + lineLen > maxChars && currentLines.length > 0) {
      // Emit a chunk
      const chunkText = currentLines.join("\n");
      chunks.push({
        text: chunkText,
        startOffset: chunkStart,
        endOffset: chunkStart + chunkText.length,
      });

      // Calculate overlap: keep lines from the end totalling up to overlapChars
      let overlapLen = 0;
      let overlapStart = currentLines.length;
      for (let i = currentLines.length - 1; i >= 0; i--) {
        const lLen = currentLines[i].length + 1;
        if (overlapLen + lLen > overlapChars) break;
        overlapLen += lLen;
        overlapStart = i;
      }

      const overlapLines = currentLines.slice(overlapStart);
      chunkStart = lineOffset - overlapLen + 1;
      currentLines = [...overlapLines];
      currentLen = overlapLen;
    }

    currentLines.push(line);
    currentLen += lineLen;
    lineOffset += lineLen;
  }

  // Emit remaining
  if (currentLines.length > 0) {
    const chunkText = currentLines.join("\n");
    chunks.push({
      text: chunkText,
      startOffset: chunkStart,
      endOffset: chunkStart + chunkText.length,
    });
  }

  return chunks;
}
