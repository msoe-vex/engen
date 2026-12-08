import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { twoFactor } from "better-auth/plugins";
import { passkey } from "@better-auth/passkey";
import { emailClaimPath, loadAppSecretsFromEnv } from "@engineering-notebook/shared";
import { documentStoreAdapter } from "./documentStoreAdapter";
import { getWebsiteDocumentStore } from "../api/httpDocumentStore";
import { buildPasskeyPluginOptions, normalizeAuthBaseUrl } from "./passkeyConfig";

loadAppSecretsFromEnv();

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

async function sendCoreNotification(opts: {
  to: string;
  template: "email_verification" | "two_factor_otp" | "password_reset";
  data: Record<string, unknown>;
}) {
  const coreUrl = (
    process.env.CORE_API_INTERNAL_URL ||
    process.env.CORE_API_URL ||
    "http://127.0.0.1:8080"
  ).replace(/\/$/, "");
  const secret = process.env.INTERNAL_SERVICE_SECRET || "local-dev-secret";
  await fetch(`${coreUrl}/internal/notify`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-internal-secret": secret,
    },
    body: JSON.stringify(opts),
  });
}

export const auth = betterAuth({
  database: documentStoreAdapter(getWebsiteDocumentStore()),
  databaseHooks: {
    user: {
      create: {
        before: async (user) => {
          const email = typeof user.email === "string" ? user.email.trim().toLowerCase() : "";
          if (!email) return;
          const existing = await getWebsiteDocumentStore()
            .get(emailClaimPath(email))
            .catch(() => null);
          if (existing) {
            throw new APIError("BAD_REQUEST", {
              message: "This email is already associated with an account.",
            });
          }
        },
      },
    },
  },
  secret: authSecret || "dev-better-auth-secret-key-min-32-chars-long",
  baseURL: normalizeAuthBaseUrl(
    process.env.BETTER_AUTH_URL || process.env.NEXT_PUBLIC_APP_URL
  ),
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
    async sendResetPassword({ user, url }) {
      await sendCoreNotification({
        to: user.email,
        template: "password_reset",
        data: { resetUrl: url },
      });
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    autoSignInAfterVerification: true,
    async sendVerificationEmail({ user, url }) {
      await sendCoreNotification({
        to: user.email,
        template: "email_verification",
        data: { verifyUrl: url },
      });
    },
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
          await sendCoreNotification({
            to: user.email,
            template: "two_factor_otp",
            data: { otp },
          });
        },
      },
    }),
    passkey(
      buildPasskeyPluginOptions({
        BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
        NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
      })
    ),
  ],
});
