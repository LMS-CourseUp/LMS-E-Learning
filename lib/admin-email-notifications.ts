import "server-only";

import sanitizeHtml from "sanitize-html";

const allowedTags = [
  "a", "b", "blockquote", "br", "caption", "code", "del", "div", "em", "font", "h1", "h2", "h3", "h4",
  "h5", "h6", "hr", "i", "img", "li", "ol", "p", "pre", "s", "span", "strong", "sub", "sup", "table",
  "tbody", "td", "th", "thead", "tr", "u", "ul",
];

export function sanitizeNotificationHtml(html: string) {
  return sanitizeHtml(html, {
    allowedTags,
    allowedAttributes: {
      a: ["href", "rel", "target"],
      img: ["src", "alt", "width", "height"],
      ol: ["start"],
      td: ["colspan", "rowspan"],
      th: ["colspan", "rowspan"],
      "*": ["style"],
    },
    allowedSchemes: ["https", "http", "mailto"],
    allowedSchemesByTag: { img: ["https"] },
    allowProtocolRelative: false,
    allowedStyles: {
      "*": {
        "background-color": [/^#[\da-f]{3}(?:[\da-f]{3})?$/i, /^rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)$/i],
        color: [/^#[\da-f]{3}(?:[\da-f]{3})?$/i, /^rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)$/i],
        "text-align": [/^(?:left|center|right|justify)$/],
      },
    },
  });
}

export function buildNotificationEmail(html: string, text: string, subject: string) {
  const appUrl = "https://lms.xi-rekayasa.my.id";
  const escapedSubject = subject.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character] ?? character);
  return {
    subject,
    text: `${text || "Pesan ini berisi gambar."}\n\nPesan ini dikirim oleh administrator CourseUp.\nHubungi tim CourseUp: ${appUrl}/contact`,
    html: `<!doctype html>
<html lang="id">
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapedSubject}</title></head>
  <body style="margin:0;padding:24px 12px;background:#f3f6fa;font-family:Arial,Helvetica,sans-serif;color:#26343d">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;margin:0 auto;border-collapse:separate;border-spacing:0">
      <tr><td style="padding:20px 24px;background:#123e4c;border-radius:12px 12px 0 0;color:#fff;font-size:20px;font-weight:bold">CourseUp</td></tr>
      <tr><td style="height:4px;background:#f4d985;font-size:0">&nbsp;</td></tr>
      <tr><td style="padding:28px 24px;background:#fff;border:1px solid #e5eaf0;line-height:1.7"><div style="font-size:15px;overflow-wrap:break-word">${html}</div></td></tr>
      <tr><td style="padding:18px 20px;background:#f8fafc;border:1px solid #e5eaf0;border-top:0;border-radius:0 0 12px 12px;text-align:center;color:#64748b;font-size:12px;line-height:1.6">Pesan ini dikirim oleh administrator CourseUp.<br><a href="${appUrl}/contact" style="color:#16766f;font-weight:bold">Hubungi tim CourseUp</a></td></tr>
    </table>
  </body>
</html>`,
  };
}

export function notificationPlainText(html: string) {
  const withBreaks = html.replace(/<\/(?:p|div|h[1-6]|li|tr|blockquote|pre)>/gi, "\n");
  return sanitizeHtml(withBreaks, { allowedTags: ["br"], allowedAttributes: {} })
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/&nbsp;/gi, " ")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]+/g, " ")
    .trim();
}
