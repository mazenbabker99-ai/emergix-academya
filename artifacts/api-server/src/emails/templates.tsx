import { env } from '../config/env';

export interface EmailContent {
  html: string;
  text: string;
}

interface ActionEmailProps {
  preview: string;
  heading: string;
  body: string;
  ctaLabel?: string;
  url?: string;
  footer?: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function actionEmail({ preview, heading, body, ctaLabel, url, footer }: ActionEmailProps): EmailContent {
  const safeAppName = escapeHtml(env.APP_NAME);
  const safePreview = escapeHtml(preview);
  const safeHeading = escapeHtml(heading);
  const safeBody = escapeHtml(body).replace(/\n/g, '<br />');
  const safeFooter = escapeHtml(footer ?? 'If you did not request this, you can safely ignore this e-mail.');
  const safeUrl = url ? escapeHtml(url) : '';
  const safeCta = ctaLabel ? escapeHtml(ctaLabel) : '';

  const buttonBlock =
    url && ctaLabel
      ? `<p style="margin:24px 0;"><a href="${safeUrl}" style="display:inline-block;background-color:#17483b;color:#ffffff;padding:12px 22px;border-radius:8px;font-weight:700;text-decoration:none;">${safeCta}</a></p>`
      : '';

  const fallbackLinkBlock = url
    ? `<p style="color:#60758d;font-size:12px;word-break:break-all;line-height:18px;">If the button does not work, copy this link into your browser:<br />${safeUrl}</p>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>${safeHeading}</title>
  </head>
  <body style="background-color:#f3f8ff;font-family:Inter,Arial,sans-serif;margin:0;padding:24px 12px;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${safePreview}</div>
    <div style="background-color:#ffffff;margin:0 auto;padding:32px;max-width:520px;border-radius:12px;border:1px solid #e2e8f0;">
      <p style="color:#0A2342;font-weight:800;font-size:18px;margin:0 0 12px;">${safeAppName}</p>
      <h1 style="color:#0A2342;font-size:22px;margin:0 0 16px;">${safeHeading}</h1>
      <p style="color:#3b4f66;font-size:15px;line-height:24px;margin:0 0 16px;">${safeBody}</p>
      ${buttonBlock}
      ${fallbackLinkBlock}
      <hr style="border:0;border-top:1px solid #dce7f2;margin:24px 0;" />
      <p style="color:#60758d;font-size:12px;line-height:18px;margin:0 0 8px;">${safeFooter}</p>
      <p style="color:#60758d;font-size:11px;line-height:16px;margin:0;">Not affiliated with or endorsed by the Royal College of Emergency Medicine.</p>
    </div>
  </body>
</html>`;

  const textParts = [
    env.APP_NAME,
    heading,
    '',
    body,
    ...(url ? ['', `${ctaLabel ?? 'Open link'}: ${url}`] : []),
    '',
    footer ?? 'If you did not request this, you can safely ignore this e-mail.',
    'Not affiliated with or endorsed by the Royal College of Emergency Medicine.',
  ];

  return { html, text: textParts.join('\n') };
}

export function verifyEmailMessage(name: string, url: string): EmailContent {
  return actionEmail({
    preview: `Confirm your ${env.APP_NAME} e-mail address`,
    heading: 'Confirm your e-mail address',
    body: `Hi ${name}, please confirm your e-mail address to finish creating your account. The link expires in one hour.`,
    ctaLabel: 'Confirm e-mail',
    url,
  });
}

export function resetPasswordMessage(name: string, url: string): EmailContent {
  return actionEmail({
    preview: `Reset your ${env.APP_NAME} password`,
    heading: 'Reset your password',
    body: `Hi ${name}, we received a request to reset your password. The link expires in one hour.`,
    ctaLabel: 'Choose a new password',
    url,
  });
}

export function changeEmailMessage(name: string, newEmail: string, url: string): EmailContent {
  return actionEmail({
    preview: 'Approve your e-mail address change',
    heading: 'Approve your e-mail address change',
    body: `Hi ${name}, you asked to change your account e-mail to ${newEmail}. Approve the change with the button below.`,
    ctaLabel: 'Approve change',
    url,
  });
}

export function newDeviceMessage(name: string, device: string, when: string): EmailContent {
  return actionEmail({
    preview: 'New sign-in to your account',
    heading: 'New sign-in to your account',
    body: `Hi ${name}, your account was just signed in to from a new device (${device}) at ${when}. If this was you, no action is needed. If not, change your password and sign out other devices from your account page.`,
    footer: 'You receive this alert whenever a new device signs in.',
  });
}

/** Internal notification sent to the support inbox when someone uses the public contact form. */
export function contactNotificationMessage(m: {
  id: string;
  name: string;
  email: string;
  topic: string;
  message: string;
}): EmailContent {
  return actionEmail({
    preview: `New contact message from ${m.name}`,
    heading: `Contact form: ${m.topic}`,
    body: `From: ${m.name} <${m.email}>\n\n${m.message}\n\nMessage id: ${m.id}`,
    footer: 'Reply to this e-mail to answer the sender directly.',
  });
}
