import type { EmbeddingProvider } from "./embeddings.js";

export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  readonly id = "openai";
  readonly dimensions: number;
  private client: import("openai").default | null = null;

  constructor(
    private apiKey: string,
    private model = "text-embedding-3-small",
    dimensions = 1536,
  ) {
    this.dimensions = dimensions;
  }

  private async getClient(): Promise<import("openai").default> {
    if (!this.client) {
      const { default: OpenAI } = await import("openai");
      this.client = new OpenAI({ apiKey: this.apiKey });
    }
    return this.client;
  }

  async embed(text: string): Promise<Float64Array> {
    const client = await this.getClient();
    const res = await client.embeddings.create({
      model: this.model,
      input: text,
    });
    return new Float64Array(res.data[0].embedding);
  }

  async embedBatch(texts: string[]): Promise<Float64Array[]> {
    const client = await this.getClient();
    const res = await client.embeddings.create({
      model: this.model,
      input: texts,
    });
    return res.data.map((d) => new Float64Array(d.embedding));
  }
}
