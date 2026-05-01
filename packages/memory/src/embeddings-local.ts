import type { EmbeddingProvider } from "./embeddings.js";

export class LocalEmbeddingProvider implements EmbeddingProvider {
  readonly id = "local";
  readonly dimensions = 768;
  private embeddingContext: unknown = null;

  constructor(
    private modelPath?: string,
    private modelName = "embeddinggemma-300m-qat-q8_0-GGUF",
  ) {}

  private async ensureContext(): Promise<unknown> {
    if (this.embeddingContext) return this.embeddingContext;

    const { getLlama } = await import("node-llama-cpp");
    const llamaInstance = await getLlama();

    let resolvedPath: string;
    if (this.modelPath) {
      resolvedPath = this.modelPath;
    } else {
      const { resolve, dirname } = await import("node:path");
      const { fileURLToPath } = await import("node:url");
      const { mkdirSync, existsSync } = await import("node:fs");
      const modelsDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../models");
      if (!existsSync(modelsDir)) mkdirSync(modelsDir, { recursive: true });
      resolvedPath = resolve(modelsDir, `${this.modelName}.gguf`);
    }

    const model = await llamaInstance.loadModel({ modelPath: resolvedPath });
    this.embeddingContext = await model.createEmbeddingContext();
    return this.embeddingContext;
  }

  async embed(text: string): Promise<Float64Array> {
    const ctx = await this.ensureContext() as { getEmbeddingFor(text: string): Promise<{ vector: number[] }> };
    const result = await ctx.getEmbeddingFor(text);
    return new Float64Array(result.vector);
  }

  async embedBatch(texts: string[]): Promise<Float64Array[]> {
    return Promise.all(texts.map((t) => this.embed(t)));
  }
}
