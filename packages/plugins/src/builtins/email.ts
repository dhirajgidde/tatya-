import type { PluginDefinition, PluginContext } from "@tatya/core";

export interface EmailOptions {
  imap: {
    host: string;
    port: number;
    user: string;
    password: string;
    tls?: boolean;
  };
  smtp: {
    host: string;
    port: number;
    user: string;
    password: string;
    tls?: boolean;
  };
  fromAddress?: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function loadImapFlow(): Promise<any> {
  return import("imapflow");
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function loadNodemailer(): Promise<any> {
  return import("nodemailer");
}

export function createEmailPlugin(options: EmailOptions): PluginDefinition {
  function makeImapClient() {
    // loadImapFlow() must have been awaited before calling this
    // We re-import here; the module is cached by Node.
    const ImapFlowMod = require("imapflow") as { ImapFlow: new (opts: unknown) => unknown };
    return new ImapFlowMod.ImapFlow({
      host: options.imap.host,
      port: options.imap.port,
      auth: { user: options.imap.user, pass: options.imap.password },
      secure: options.imap.tls !== false,
      logger: false,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any;
  }

  return {
    id: "tatya-email",
    name: "Email",

    async activate(ctx: PluginContext) {
      ctx.registerTool(
        "email_list",
        "List emails from the inbox. Returns subject, from, date, and sequence number.",
        {
          type: "object",
          properties: {
            folder: { type: "string", description: "Mailbox folder (default INBOX)" },
            limit: { type: "number", description: "Max emails to return (default 10)" },
            unseen: { type: "string", description: "Only show unread messages (true/false, default false)" },
          },
        },
        async (args) => {
          const folder = args.folder ? String(args.folder) : "INBOX";
          const limit = args.limit ? Number(args.limit) : 10;
          const unseenOnly = args.unseen === "true";

          try {
            await loadImapFlow();
          } catch {
            return JSON.stringify({ error: "imapflow package not installed. Run: pnpm add imapflow" });
          }

          const client = makeImapClient();
          try {
            await client.connect();
            const lock = await client.getMailboxLock(folder);
            try {
              const messages: Array<{ seq: number; subject: string; from: string; date: string; seen: boolean }> = [];

              for await (const msg of client.fetch("1:*", { envelope: true, flags: true }, { uid: false })) {
                messages.push({
                  seq: msg.seq,
                  subject: msg.envelope?.subject ?? "(no subject)",
                  from: msg.envelope?.from?.[0]?.address ?? "unknown",
                  date: msg.envelope?.date?.toISOString?.() ?? "",
                  seen: msg.flags?.has?.("\\Seen") ?? false,
                });
              }

              let results = messages.reverse();
              if (unseenOnly) results = results.filter((m) => !m.seen);
              results = results.slice(0, limit);

              return JSON.stringify({ folder, count: results.length, emails: results });
            } finally {
              lock.release();
            }
          } catch (err) {
            return JSON.stringify({ error: `IMAP error: ${(err as Error).message}` });
          } finally {
            await client.logout().catch(() => {});
          }
        },
      );

      ctx.registerTool(
        "email_read",
        "Read the full content of an email by its sequence number.",
        {
          type: "object",
          properties: {
            seq: { type: "number", description: "Email sequence number (from email_list)" },
            folder: { type: "string", description: "Mailbox folder (default INBOX)" },
          },
          required: ["seq"],
        },
        async (args) => {
          const seq = Number(args.seq);
          const folder = args.folder ? String(args.folder) : "INBOX";

          try {
            await loadImapFlow();
          } catch {
            return JSON.stringify({ error: "imapflow package not installed" });
          }

          const client = makeImapClient();
          try {
            await client.connect();
            const lock = await client.getMailboxLock(folder);
            try {
              const msg = await client.fetchOne(String(seq), {
                envelope: true,
                source: true,
                flags: true,
              }, { uid: false });

              if (!msg) return JSON.stringify({ error: `Message not found: seq ${seq}` });

              const source = msg.source?.toString() ?? "";
              // Extract plain text body (basic extraction)
              let body = "";
              const textMatch = source.match(/Content-Type:\s*text\/plain[\s\S]*?\r\n\r\n([\s\S]*?)(?:\r\n--|\r\n\.\r\n|$)/i);
              if (textMatch) {
                body = textMatch[1].trim();
              } else {
                const htmlMatch = source.match(/Content-Type:\s*text\/html[\s\S]*?\r\n\r\n([\s\S]*?)(?:\r\n--|\r\n\.\r\n|$)/i);
                if (htmlMatch) {
                  body = htmlMatch[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
                }
              }

              return JSON.stringify({
                seq,
                subject: msg.envelope?.subject ?? "(no subject)",
                from: msg.envelope?.from?.map((a: { name?: string; address?: string }) => `${a.name ?? ""} <${a.address}>`).join(", ") ?? "unknown",
                to: msg.envelope?.to?.map((a: { name?: string; address?: string }) => `${a.name ?? ""} <${a.address}>`).join(", ") ?? "",
                date: msg.envelope?.date?.toISOString?.() ?? "",
                body: body.slice(0, 5000),
              });
            } finally {
              lock.release();
            }
          } catch (err) {
            return JSON.stringify({ error: `IMAP error: ${(err as Error).message}` });
          } finally {
            await client.logout().catch(() => {});
          }
        },
      );

      ctx.registerTool(
        "email_send",
        "Send an email via SMTP.",
        {
          type: "object",
          properties: {
            to: { type: "string", description: "Recipient email address" },
            subject: { type: "string", description: "Email subject" },
            body: { type: "string", description: "Email body (plain text)" },
            cc: { type: "string", description: "CC recipients (comma-separated)" },
          },
          required: ["to", "subject", "body"],
        },
        async (args) => {
          let nodemailer;
          try {
            nodemailer = await loadNodemailer();
          } catch {
            return JSON.stringify({ error: "nodemailer package not installed. Run: pnpm add nodemailer" });
          }

          const createTransport = nodemailer.createTransport ?? nodemailer.default?.createTransport;
          const transporter = createTransport({
            host: options.smtp.host,
            port: options.smtp.port,
            auth: { user: options.smtp.user, pass: options.smtp.password },
            secure: options.smtp.tls !== false,
          });

          try {
            const info = await transporter.sendMail({
              from: options.fromAddress ?? options.smtp.user,
              to: String(args.to),
              cc: args.cc ? String(args.cc) : undefined,
              subject: String(args.subject),
              text: String(args.body),
            });
            return JSON.stringify({
              sent: true,
              messageId: info.messageId,
              to: String(args.to),
              subject: String(args.subject),
            });
          } catch (err) {
            return JSON.stringify({ error: `SMTP error: ${(err as Error).message}` });
          }
        },
      );

      ctx.registerTool(
        "email_search",
        "Search emails by from address, subject, or date range.",
        {
          type: "object",
          properties: {
            from: { type: "string", description: "Filter by sender address" },
            subject: { type: "string", description: "Filter by subject (substring match)" },
            since: { type: "string", description: "Emails since date (YYYY-MM-DD)" },
            before: { type: "string", description: "Emails before date (YYYY-MM-DD)" },
            folder: { type: "string", description: "Mailbox folder (default INBOX)" },
            limit: { type: "number", description: "Max results (default 10)" },
          },
        },
        async (args) => {
          const folder = args.folder ? String(args.folder) : "INBOX";
          const limit = args.limit ? Number(args.limit) : 10;

          try {
            await loadImapFlow();
          } catch {
            return JSON.stringify({ error: "imapflow package not installed" });
          }

          const client = makeImapClient();
          try {
            await client.connect();
            const lock = await client.getMailboxLock(folder);
            try {
              const results: Array<{ seq: number; subject: string; from: string; date: string }> = [];

              for await (const msg of client.fetch("1:*", { envelope: true }, { uid: false })) {
                const fromAddr = msg.envelope?.from?.[0]?.address ?? "";
                const subject = msg.envelope?.subject ?? "";
                const date = msg.envelope?.date;

                let match = true;
                if (args.from && !fromAddr.toLowerCase().includes(String(args.from).toLowerCase())) match = false;
                if (args.subject && !subject.toLowerCase().includes(String(args.subject).toLowerCase())) match = false;
                if (args.since && date && date < new Date(String(args.since))) match = false;
                if (args.before && date && date > new Date(String(args.before))) match = false;

                if (match) {
                  results.push({
                    seq: msg.seq,
                    subject,
                    from: fromAddr,
                    date: date?.toISOString?.() ?? "",
                  });
                }
              }

              const sorted = results.reverse().slice(0, limit);
              return JSON.stringify({ folder, count: sorted.length, emails: sorted });
            } finally {
              lock.release();
            }
          } catch (err) {
            return JSON.stringify({ error: `IMAP search error: ${(err as Error).message}` });
          } finally {
            await client.logout().catch(() => {});
          }
        },
      );

      ctx.logger.info("Email plugin activated (4 tools)");
    },
  };
}
