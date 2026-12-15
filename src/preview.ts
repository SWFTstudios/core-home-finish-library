/**
 * Preview (staging) safety. Branch previews run against the TEST database and bucket (see the `previews`
 * block in wrangler.jsonc and docs/20-preview-environment.md). Two rules keep them from bothering anyone:
 *
 *   1. Email: on a preview only the addresses in PREVIEW_EMAIL_TO are ever emailed. Anyone else is skipped.
 *   2. Sign-in: test accounts (test.* and demo.* @ the company domain) have no real mailbox, so on a preview
 *      with PREVIEW_SHOW_CODES=1 their sign-in code is shown on the page instead of emailed.
 *
 * Production never sets ENVIRONMENT=preview, so none of this changes how production behaves.
 */

export interface PreviewEnv {
  /** "preview" on branch previews (set in the previews block of wrangler.jsonc). Unset in production. */
  ENVIRONMENT?: string;
  /** Comma separated addresses that may receive email on a preview. Empty means no email at all. */
  PREVIEW_EMAIL_TO?: string;
  /** "1" lets test accounts see their sign-in code on a preview instead of an email. */
  PREVIEW_SHOW_CODES?: string;
}

export function isPreview(env: PreviewEnv): boolean {
  return env.ENVIRONMENT === "preview";
}

function previewRecipients(env: PreviewEnv): string[] {
  return (env.PREVIEW_EMAIL_TO ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/** A made-up test account: test.something@ or demo.something@ the company domain. */
export function isTestAccount(email: string, domain: string): boolean {
  const [local, host] = email.trim().toLowerCase().split("@");
  return host === domain.toLowerCase() && /^(test|demo)\.[a-z0-9._-]+$/.test(local ?? "");
}

/** May this sign-in code be returned to the page instead of emailed? Only on a preview, only for test accounts. */
export function canShowPreviewCode(env: PreviewEnv, email: string, domain: string): boolean {
  return isPreview(env) && env.PREVIEW_SHOW_CODES === "1" && isTestAccount(email, domain);
}

type EmailMessage = { to?: unknown } & Record<string, unknown>;

/** Wraps the EMAIL binding so a preview can only email PREVIEW_EMAIL_TO. Other recipients are skipped, not failed. */
export function guardedEmail(env: PreviewEnv, email: SendEmail): SendEmail {
  const allowed = new Set(previewRecipients(env));
  return {
    async send(message: EmailMessage) {
      const to = Array.isArray(message.to) ? (message.to as string[]) : [message.to as string];
      const keep = to.filter((address) => typeof address === "string" && allowed.has(address.trim().toLowerCase()));
      if (!keep.length) {
        console.warn(JSON.stringify({ event: "preview_email_skipped", recipients: to.length }));
        return { messageId: "preview-skipped" };
      }
      return email.send({ ...message, to: Array.isArray(message.to) ? keep : keep[0] } as never);
    },
  } as SendEmail;
}

/** The env a request should run with: on a preview, email goes through the guard; elsewhere nothing changes. */
export function withPreviewGuards<T extends PreviewEnv & { EMAIL?: SendEmail }>(env: T): T {
  if (!isPreview(env) || !env.EMAIL) return env;
  return { ...env, EMAIL: guardedEmail(env, env.EMAIL) };
}
