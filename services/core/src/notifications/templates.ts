export type NotificationTemplateId =
  | "org_invite"
  | "secondary_email_verify"
  | "comment_mention"
  | "password_reset"
  | "primary_email_verify"
  | "email_verification"
  | "two_factor_otp";

export type ResolvedNotification = {
  subject: string;
  text: string;
  html: string;
};

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function wrapHtml(title: string, bodyHtml: string, siteUrl = "https://engen.msoevex.com"): string {
  const logoUrl = `${siteUrl.replace(/\/$/, "")}/logo.svg`;
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:32px 16px;background:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;line-height:1.6;color:#111827">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden">
    <div style="height:4px;background:#d9282f"></div>
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-bottom:1px solid #e5e7eb">
      <tr>
        <td style="padding:20px 0 20px 24px;width:40px;vertical-align:middle">
          <img src="${esc(logoUrl)}" alt="ENGen" width="28" height="28" style="display:block;border-radius:6px" />
        </td>
        <td style="padding:20px 24px 20px 12px;vertical-align:middle">
          <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#d9282f">ENGen</div>
          <h1 style="margin:2px 0 0;font-size:18px;font-weight:700;color:#111827">${esc(title)}</h1>
        </td>
      </tr>
    </table>
    <div style="padding:24px;font-size:15px">
      ${bodyHtml}
    </div>
    <div style="padding:16px 24px;border-top:1px solid #f3f4f6;background:#f9fafb;color:#6b7280;font-size:12px">
      Sent by <a href="${esc(siteUrl)}" style="color:#d9282f;text-decoration:none;font-weight:600">ENGen</a> · Engineering Notebook Generator<!--EMAIL_FOOTER-->
    </div>
  </div>
</body>
</html>`;
}

function renderVerificationEmail(
  title: string,
  intro: string,
  ctaLabel: string,
  verifyUrl: string
) {
  return wrapHtml(
    title,
    `<p>${esc(intro)}</p>
     <p style="margin:20px 0"><a href="${esc(verifyUrl)}" style="display:inline-block;padding:10px 18px;background:#d9282f;color:#fff;text-decoration:none;border-radius:8px;font-weight:600">${esc(ctaLabel)}</a></p>
     <p style="font-size:12px;color:#6b7280;word-break:break-all">Or paste this link into your browser: ${esc(verifyUrl)}</p>
     <p style="font-size:12px;color:#6b7280">If you didn't request this email, you can safely ignore it.</p>`
  );
}

export function resolveNotificationTemplate(
  template: NotificationTemplateId | string | undefined,
  data: Record<string, unknown> | undefined,
  overrides?: { subject?: string; text?: string; html?: string }
): ResolvedNotification {
  const d = data || {};
  const site = String(
    d.siteUrl || process.env.PUBLIC_APP_URL || "http://localhost:3000"
  ).replace(/\/$/, "");

  let subject = overrides?.subject || "";
  let text = overrides?.text || "";
  let html = overrides?.html || "";

  switch (template) {
    case "org_invite": {
      const role = String(d.role || "member");
      const acceptPath = String(d.acceptPath || "/");
      const acceptUrl = acceptPath.startsWith("http")
        ? acceptPath
        : `${site}${acceptPath.startsWith("/") ? "" : "/"}${acceptPath}`;
      subject = subject || "You're invited to an ENGen organization";
      text =
        text ||
        `You were invited to join an organization as ${role}.\n\nAccept the invite:\n${acceptUrl}\n`;
      html =
        html ||
        wrapHtml(
          "Organization invite",
          `<p>You were invited to join an organization as <strong>${esc(role)}</strong>.</p>
           <p style="margin:20px 0"><a href="${esc(acceptUrl)}" style="display:inline-block;padding:10px 18px;background:#d9282f;color:#fff;text-decoration:none;border-radius:8px;font-weight:600">Accept invite</a></p>`
        );
      break;
    }
    case "secondary_email_verify": {
      const verifyUrl = String(d.verifyUrl || "");
      subject = subject || "Verify secondary email";
      text =
        text ||
        `Confirm this email for your ENGen account:\n${verifyUrl}\n`;
      html =
        html ||
        renderVerificationEmail(
          "Verify secondary email",
          "Confirm this email for your ENGen account.",
          "Verify email",
          verifyUrl
        );
      break;
    }
    case "email_verification": {
      const verifyUrl = String(d.verifyUrl || "");
      subject = subject || "Verify your ENGen email address";
      text = text || `Verify your email address for ENGen:\n\n${verifyUrl}\n`;
      html =
        html ||
        renderVerificationEmail(
          "Verify your email",
          "Confirm your email address to finish setting up your ENGen account.",
          "Verify email address",
          verifyUrl
        );
      break;
    }
    case "two_factor_otp": {
      const otp = String(d.otp || "");
      subject = subject || "Your ENGen verification code";
      text =
        text ||
        `Your ENGen two-factor verification code is: ${otp}\n\nThis code expires shortly. If you didn't request it, you can ignore this email.`;
      html =
        html ||
        wrapHtml(
          "Verification code",
          `<p style="margin:0 0 16px">Use this code to complete sign-in:</p>
           <div style="font-size:28px;font-weight:700;letter-spacing:0.2em;padding:12px 16px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;text-align:center;color:#111827">${esc(otp)}</div>
           <p style="margin:16px 0 0;font-size:13px;color:#6b7280">If you didn't request this code, you can safely ignore this email.</p>`,
          site
        );
      break;
    }
    case "comment_mention": {
      const authorName = String(d.authorName || "Someone");
      const entryPathUrl = String(d.entryPathUrl || site);
      const snippet = String(d.snippet || "");
      subject = subject || "You were mentioned in a comment";
      text =
        text ||
        `${authorName} mentioned you on an entry: ${entryPathUrl}\n\n${snippet}\n`;
      html =
        html ||
        wrapHtml(
          "Comment mention",
          `<p><strong>${esc(authorName)}</strong> mentioned you on an entry.</p>
           ${snippet ? `<blockquote style="margin:12px 0;padding:10px 14px;border-left:3px solid #d9282f;background:#f9fafb;color:#374151">${esc(snippet)}</blockquote>` : ""}
           <p style="margin:20px 0"><a href="${esc(entryPathUrl)}" style="display:inline-block;padding:10px 18px;background:#d9282f;color:#fff;text-decoration:none;border-radius:8px;font-weight:600">Open entry</a></p>`
        );
      break;
    }
    case "password_reset": {
      const resetUrl = String(d.resetUrl || d.verifyUrl || "");
      subject = subject || "Reset your ENGen password";
      text = text || `Reset your ENGen password:\n${resetUrl}\n`;
      html =
        html ||
        renderVerificationEmail(
          "Reset your password",
          "Click below to choose a new password for your ENGen account.",
          "Reset password",
          resetUrl
        );
      break;
    }
    case "primary_email_verify": {
      const verifyUrl = String(d.verifyUrl || "");
      subject = subject || "Verify your email";
      text =
        text ||
        `Verify your ENGen account email:\n${verifyUrl}\n`;
      html =
        html ||
        wrapHtml(
          "Verify your email",
          `<p>Confirm your ENGen account email.</p>
           <p><a href="${esc(verifyUrl)}">Verify email</a></p>`
        );
      break;
    }
    default: {
      subject = subject || "ENGen notification";
      text = text || "";
      html = html || (text ? wrapHtml(subject, `<pre style="white-space:pre-wrap">${esc(text)}</pre>`) : "");
      break;
    }
  }

  if ((template === "org_invite" || template === "comment_mention") && typeof d.unsubscribeUrl === "string" && d.unsubscribeUrl) {
    const url = d.unsubscribeUrl;
    text += `\nEmail preferences / unsubscribe: ${url}\n`;
    const footer = `<div style="margin-top:8px"><a href="${esc(url)}" style="color:#6b7280;text-decoration:underline">Email preferences / unsubscribe</a></div>`;
    html = html.includes("<!--EMAIL_FOOTER-->")
      ? html.replace("<!--EMAIL_FOOTER-->", footer)
      : html;
  } else {
    html = html.replace("<!--EMAIL_FOOTER-->", "");
  }
  return { subject, text, html };
}
