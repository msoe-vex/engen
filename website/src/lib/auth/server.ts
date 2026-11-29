import { betterAuth } from "better-auth";
import { twoFactor } from "better-auth/plugins";
import { passkey } from "@better-auth/passkey";
import { documentStoreAdapter } from "./documentStoreAdapter";
import { getWebsiteDocumentStore } from "../api/httpDocumentStore";

const authSecret = process.env.BETTER_AUTH_SECRET;
// Skip secret validation during `next build` — secrets aren't injected at build time.
// The check still fires at runtime (server startup) in production.
if (
  process.env.NODE_ENV === "production" &&
  process.env.NEXT_PHASE !== "phase-production-build" &&
  !authSecret
) {
  throw new Error("BETTER_AUTH_SECRET must be set in production");
}

export const auth = betterAuth({
  database: documentStoreAdapter(getWebsiteDocumentStore()),
  secret: authSecret || "dev-better-auth-secret-key-min-32-chars-long",
  baseURL: process.env.BETTER_AUTH_URL || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
  onAPIError: {
    errorURL: "/",
  },
  socialProviders: {
    github: {
      clientId: process.env.GITHUB_CLIENT_ID || "dev_github_client_id",
      clientSecret: process.env.GITHUB_CLIENT_SECRET || "dev_github_client_secret",
      scope: ["user:email", "read:user"],
      mapProfileToUser: (profile) => {
        if (profile.email) {
          return {
            email: profile.email,
            emailVerified: true,
            needsEmailOnboarding: false,
          };
        }
        // Placeholder email when GitHub keeps all emails private; gated to onboarding UI
        return {
          email: `pending-${profile.id}@placeholder.local`,
          emailVerified: false,
          needsEmailOnboarding: true,
        };
      },
      enabled: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET),
    },
    discord: {
      clientId: process.env.DISCORD_CLIENT_ID || "dev_discord_client_id",
      clientSecret: process.env.DISCORD_CLIENT_SECRET || "dev_discord_client_secret",
      enabled: Boolean(process.env.DISCORD_CLIENT_ID && process.env.DISCORD_CLIENT_SECRET),
    },
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID || "dev_google_client_id",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || "dev_google_client_secret",
      enabled: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    },
    linkedin: {
      clientId: process.env.LINKEDIN_CLIENT_ID || "dev_linkedin_client_id",
      clientSecret: process.env.LINKEDIN_CLIENT_SECRET || "dev_linkedin_client_secret",
      enabled: Boolean(process.env.LINKEDIN_CLIENT_ID && process.env.LINKEDIN_CLIENT_SECRET),
    },
  },
  emailAndPassword: {
    enabled: true,
  },
  user: {
    additionalFields: {
      needsEmailOnboarding: {
        type: "boolean",
        required: false,
        defaultValue: false,
      },
    },
    changeEmail: {
      enabled: true,
    },
  },
  account: {
    accountLinking: {
      enabled: true,
      disableImplicitLinking: true,
      allowDifferentEmails: true,
      trustedProviders: ["google"],
    },
  },
  plugins: [
    twoFactor({
      issuer: "Engineering Notebook",
      otpOptions: {
        async sendOTP({ user, otp }) {
          const apiKey = process.env.RESEND_API_KEY?.trim();
          const from = process.env.RESEND_FROM?.trim() || "ENGen <engen@msoevex.com>";
          if (!apiKey) {
            console.log(`[2FA OTP] ${user.email}: ${otp}`);
            return;
          }
          await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: {
              authorization: `Bearer ${apiKey}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({
              from,
              to: [user.email],
              subject: "Your ENGen verification code",
              text: `Your ENGen two-factor verification code is: ${otp}\n\nThis code expires shortly. If you didn't request it, you can ignore this email.`,
              html: `<!DOCTYPE html><html><body style="margin:0;padding:32px 16px;background:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111827"><div style="max-width:480px;margin:0 auto;background:#fff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden"><div style="height:4px;background:#d9282f"></div><div style="padding:20px 24px;border-bottom:1px solid #e5e7eb"><div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#d9282f">ENGen</div><h1 style="margin:2px 0 0;font-size:18px;color:#111827">Verification code</h1></div><div style="padding:24px"><p style="margin:0 0 16px">Use this code to complete sign-in:</p><div style="font-size:28px;font-weight:700;letter-spacing:0.2em;padding:12px 16px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;text-align:center;color:#111827">${otp}</div><p style="margin:16px 0 0;font-size:13px;color:#6b7280">If you didn't request this code, you can safely ignore this email.</p></div></div></body></html>`,
            }),
          });
        },
      },
    }),
    passkey({
      rpID: (() => {
        const appUrl = process.env.BETTER_AUTH_URL || process.env.NEXT_PUBLIC_APP_URL;
        if (!appUrl) return "localhost";
        try {
          return new URL(appUrl.startsWith("http") ? appUrl : `https://${appUrl}`).hostname;
        } catch {
          return "localhost";
        }
      })(),
      rpName: "Engineering Notebook",
      origin: (() => {
        const appUrl = process.env.BETTER_AUTH_URL || process.env.NEXT_PUBLIC_APP_URL;
        if (!appUrl) return "http://localhost:3000";
        return appUrl.startsWith("http") ? appUrl : `https://${appUrl}`;
      })(),
    }),
  ],
});
