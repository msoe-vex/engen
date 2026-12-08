import net from "node:net";
import {
  resolveNotificationTemplate,
  type NotificationTemplateId,
} from "./templates.js";

export type NotificationMessage = {
  to: string;
  subject?: string;
  text?: string;
  html?: string;
  template?: NotificationTemplateId | string;
  data?: Record<string, unknown>;
};

export interface NotificationPort {
  send(message: NotificationMessage): Promise<void>;
}

function resolveMessage(message: NotificationMessage) {
  const resolved = resolveNotificationTemplate(message.template, message.data, {
    subject: message.subject,
    text: message.text,
    html: message.html,
  });
  return {
    to: message.to,
    subject: resolved.subject,
    text: resolved.text,
    html: resolved.html,
    template: message.template || "-",
  };
}

export class ConsoleNotificationAdapter implements NotificationPort {
  async send(message: NotificationMessage): Promise<void> {
    const resolved = resolveMessage(message);
    console.log(`[notify] template=${resolved.template}`);
    // Email bodies may contain verification links or one-time codes; never log them in production.
    if (process.env.NODE_ENV !== "production" && process.env.NOTIFICATION_LOG_BODY === "1" && resolved.text) {
      console.log(`[notify] body=${resolved.text.replace(/(\/unsubscribe[?#]token=)[^\s]+/g, "$1[redacted]").slice(0, 500)}`);
    }
  }
}

export class ResendNotificationAdapter implements NotificationPort {
  constructor(
    private readonly apiKey: string,
    private readonly from: string
  ) {}

  async send(message: NotificationMessage): Promise<void> {
    const resolved = resolveMessage(message);
    const optional = message.template === "org_invite" || message.template === "comment_mention";
    const unsubscribe = optional && typeof message.data?.unsubscribeUrl === "string" ? new URL(message.data.unsubscribeUrl) : null;
    const token = unsubscribe && new URLSearchParams(unsubscribe.hash.slice(1)).get("token");
    const oneClickUrl = token && unsubscribe ? `${unsubscribe.origin}/api/email/unsubscribe?token=${encodeURIComponent(token)}` : null;
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        from: this.from,
        to: [resolved.to],
        subject: resolved.subject,
        text: resolved.text,
        html: resolved.html || undefined,
        ...(oneClickUrl ? { headers: { "List-Unsubscribe": `<${oneClickUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } } : {}),
      }),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`resend ${res.status}: ${text}`);
    }
  }
}

export function createNotificationPort(): NotificationPort {
  const provider = (process.env.NOTIFICATION_PROVIDER || "console").toLowerCase().trim();
  if (provider === "none") {
    return {
      async send() {
        /* no-op */
      },
    };
  }
  if (provider === "resend") {
    const apiKey = process.env.RESEND_API_KEY?.trim();
    if (!apiKey) {
      console.warn(
        "[notify] NOTIFICATION_PROVIDER=resend but RESEND_API_KEY missing; falling back to console"
      );
      return new ConsoleNotificationAdapter();
    }
    const from =
      process.env.RESEND_FROM?.trim() || "ENGen <onboarding@resend.dev>";
    return new ResendNotificationAdapter(apiKey, from);
  }
  if (provider === "smtp") {
    const host = process.env.SMTP_HOST || "127.0.0.1";
    const port = Number(process.env.SMTP_PORT || 1025);
    const from = process.env.NOTIFICATION_FROM || "ENGen <noreply@localhost>";
    return {
      async send(msg) {
        const resolved = resolveNotificationTemplate(msg.template, msg.data);
        const body = [
          `From: ${from}`,
          `To: ${msg.to}`,
          `Subject: ${resolved.subject}`,
          `MIME-Version: 1.0`,
          `Content-Type: text/html; charset=utf-8`,
          ``,
          resolved.html || resolved.text || "",
        ].join("\r\n");
        await new Promise<void>((resolve, reject) => {
          const sock = net.createConnection({ host, port }, () => {
            const cmds = [
              `HELO localhost`,
              `MAIL FROM:<noreply@localhost>`,
              `RCPT TO:<${msg.to}>`,
              `DATA`,
              `${body}\r\n.`,
              `QUIT`,
            ];
            let i = 0;
            sock.on("data", () => {
              if (i < cmds.length) {
                sock.write(`${cmds[i++]}\r\n`);
              } else {
                sock.end();
                resolve();
              }
            });
          });
          sock.on("error", reject);
        });
      },
    };
  }
  return new ConsoleNotificationAdapter();
}
