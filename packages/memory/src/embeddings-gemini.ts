import type { EmbeddingProvider } from "./embeddings.js";

export class GeminiEmbeddingProvider implements EmbeddingProvider {
  readonly id = "gemini";
  readonly dimensions = 768;
  private client: import("@google/generative-ai").GoogleGenerativeAI | null = null;

  constructor(
    private apiKey: string,
    private model = "text-embedding-004",
  ) {}

  private async getClient(): Promise<import("@google/generative-ai").GoogleGenerativeAI> {
    if (!this.client) {
      const { GoogleGenerativeAI } = await import("@google/generative-ai");
      this.client = new GoogleGenerativeAI(this.apiKey);
    }
    return this.client;
  }

  async embed(text: string): Promise<Float64Array> {
    const client = await this.getClient();
    const model = client.getGenerativeModel({ model: this.model });
    const result = await model.embedContent(text);
    return new Float64Array(result.embedding.values);
  }

  async embedBatch(texts: string[]): Promise<Float64Array[]> {
    return Promise.all(texts.map((t) => this.embed(t)));
  }
}
