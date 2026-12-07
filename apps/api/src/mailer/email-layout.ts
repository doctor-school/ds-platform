/** 003 EARS-29, design §13.5: reuse the existing code-email table unchanged. */
export interface EmailMessage {
  subject: string;
  text: string;
  html: string;
}

interface EmailContent {
  subject: string;
  preheader: string;
  intro: string;
  code?: { value: string; expiry: string };
  /**
   * 007 EARS-20 — a «было → стало» block between the intro and the paragraphs
   * (the owner's Stage-A pick «Блоком», #4412): `was` struck through and muted,
   * `now` bold; in the text part a `Было:` and a `Стало:` line.
   */
  change?: { was: string; now: string };
  /**
   * 007 EARS-21 — a block set apart before the paragraphs (the organisers'
   * message in the cancellation letter): in HTML one paragraph row per entry,
   * in text one line per entry closed by a blank line.
   */
  preface?: string[];
  paragraphs: string[];
  action?: { label: string; url: string };
  footer: string[];
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Content is shared by both parts; code/expiry and the permitted action are optional. */
export function composeEmail(content: EmailContent): EmailMessage {
  const action = content.code ? undefined : content.action;
  const paragraphs = [...content.paragraphs];
  if (content.code) paragraphs.push(content.code.expiry);
  const text = [
    "Здравствуйте!",
    "",
    content.intro + (content.code ? ` ${content.code.value}` : ""),
    "",
    ...(content.change
      ? [`Было: ${content.change.was}`, `Стало: ${content.change.now}`, ""]
      : []),
    ...(content.preface?.length ? [...content.preface, ""] : []),
    ...paragraphs,
    ...(action ? ["", `${action.label}: ${action.url}`] : []),
    "",
    ...content.footer,
  ].join("\n");

  const html = [
    `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${escapeHtml(content.preheader)}</div>`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f4f5f7;">`,
    `<tr><td align="center" style="padding:32px 16px;">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;background-color:#ffffff;border-radius:8px;">`,
    `<tr><td style="padding:32px 32px 0 32px;font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:bold;color:#2d84f2;">Doctor.School</td></tr>`,
    `<tr><td style="padding:24px 32px 0 32px;font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#1f2937;">Здравствуйте!</td></tr>`,
    `<tr><td style="padding:16px 32px 0 32px;font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#1f2937;">${escapeHtml(content.intro)}</td></tr>`,
    ...(content.code
      ? [
          `<tr><td align="center" style="padding:16px 32px 0 32px;font-family:Arial,Helvetica,sans-serif;font-size:32px;letter-spacing:6px;color:#111827;"><strong>${escapeHtml(content.code.value)}</strong></td></tr>`,
        ]
      : []),
    ...(content.change
      ? [
          `<tr><td style="padding:16px 32px 0 32px;">`,
          `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #e5e7eb;border-radius:6px;">`,
          `<tr><td style="padding:12px 0 0 16px;width:56px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#6b7280;">Было</td>`,
          `<td style="padding:12px 16px 0 12px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;text-decoration:line-through;color:#6b7280;">${escapeHtml(content.change.was)}</td></tr>`,
          `<tr><td style="padding:4px 0 12px 16px;width:56px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#6b7280;">Стало</td>`,
          `<td style="padding:4px 16px 12px 12px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1f2937;"><strong>${escapeHtml(content.change.now)}</strong></td></tr>`,
          `</table>`,
          `</td></tr>`,
        ]
      : []),
    // Keep the original code instruction and expiry in one row.
    ...[
      ...(content.preface ?? []),
      ...(content.code ? [paragraphs.join(" ")] : paragraphs),
    ].map(
      (paragraph) =>
        `<tr><td style="padding:16px 32px 0 32px;font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#1f2937;">${escapeHtml(paragraph)}</td></tr>`,
    ),
    ...(action
      ? [
          `<tr><td style="padding:16px 32px 0 32px;font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#1f2937;"><a href="${escapeHtml(action.url)}" style="color:#2d84f2;">${escapeHtml(action.label)}</a></td></tr>`,
        ]
      : []),
    `<tr><td style="padding:24px 32px 32px 32px;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#6b7280;">${content.footer.map(escapeHtml).join("<br><br>")}</td></tr>`,
    `</table>`,
    `</td></tr>`,
    `</table>`,
  ].join("\n");
  return { subject: content.subject, text, html };
}

/** Each transport keeps its configured sender address. */
export function emailSender(address = "noreply@doctor.school"): string {
  const mailbox = /<([^<>]+)>\s*$/.exec(address)?.[1] ?? address;
  return `Doctor.School <${mailbox.trim()}>`;
}
