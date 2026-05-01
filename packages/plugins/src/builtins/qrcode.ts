import type { PluginDefinition, PluginContext } from "@tatya/core";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";

export function createQRCodePlugin(): PluginDefinition {
  const outputDir = "./data/qrcodes";

  return {
    id: "tatya-qrcode",
    name: "QR Code",

    async activate(ctx: PluginContext) {
      ctx.registerTool(
        "generate_qrcode",
        "Generate a QR code image from text or URL content. Returns the file path to the generated PNG.",
        {
          type: "object",
          properties: {
            content: { type: "string", description: "Text or URL to encode in the QR code" },
            format: { type: "string", description: "Output format: png or svg (default png)", enum: ["png", "svg"] },
          },
          required: ["content"],
        },
        async (args) => {
          const content = String(args.content);
          const format = args.format ? String(args.format) : "png";

          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          let QRCode: any;
          try {
            const mod = await import("qrcode");
            QRCode = mod.default ?? mod;
          } catch {
            return JSON.stringify({ error: "qrcode package not installed. Run: pnpm add qrcode" });
          }

          mkdirSync(outputDir, { recursive: true });
          const id = `qr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          const ext = format === "svg" ? "svg" : "png";
          const filePath = join(outputDir, `${id}.${ext}`);

          try {
            if (format === "svg") {
              const svg = await QRCode.toString(content, { type: "svg" });
              writeFileSync(filePath, svg);
            } else {
              await QRCode.toFile(filePath, content, { width: 400, margin: 2 });
            }
            return JSON.stringify({ filePath, content: content.slice(0, 100), format });
          } catch (err) {
            return JSON.stringify({ error: `QR generation failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.registerTool(
        "read_qrcode",
        "Read and decode a QR code from a PNG image file.",
        {
          type: "object",
          properties: {
            filePath: { type: "string", description: "Path to the PNG image file containing the QR code" },
          },
          required: ["filePath"],
        },
        async (args) => {
          const filePath = String(args.filePath);

          if (!existsSync(filePath)) return JSON.stringify({ error: `File not found: ${filePath}` });

          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          let jsQR: any;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          let PNG: any;
          try {
            const jsQRMod = await import("jsqr");
            jsQR = jsQRMod.default ?? jsQRMod;
            const pngjsMod = await import("pngjs");
            PNG = pngjsMod.PNG ?? (pngjsMod as { default?: { PNG: unknown } }).default?.PNG;
          } catch {
            return JSON.stringify({ error: "jsqr or pngjs packages not installed. Run: pnpm add jsqr pngjs" });
          }

          try {
            const fileBuffer = readFileSync(filePath);
            const png = PNG.sync.read(fileBuffer);
            const code = jsQR(
              new Uint8ClampedArray(png.data),
              png.width,
              png.height,
            );

            if (!code) return JSON.stringify({ error: "No QR code found in image" });
            return JSON.stringify({ decoded: code.data, filePath });
          } catch (err) {
            return JSON.stringify({ error: `QR reading failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.logger.info("QR code plugin activated (2 tools)");
    },
  };
}
