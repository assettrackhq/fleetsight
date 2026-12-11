// The one markup every letter is drawn in, and the one place a letter's brand is read from.
// Tables and inline styles, because Gmail and Outlook honour little else; the `<style>` block only
// adds the narrow-screen padding and the dark palette for clients that read it, and Outlook's
// Word engine gets a VML button. The server sends this and the console previews it by calling
// the same function.

/**
 * What a letter wears. Read through `letterBrand` and nowhere else, so the settings that choose a
 * logo, a colour and the footer's links are connected there and the template does not change.
 * `logo` is an address a mail client can fetch: Gmail drops an inline `data:` image.
 */
export interface LetterBrand {
  name: string;
  color: string;
  logo: string | null;
  support: string | null;
  privacy: string | null;
  terms: string | null;
}

export const DEFAULT_BRAND_COLOR = '#2563eb';

export function letterBrand(install: { installName: string }): LetterBrand {
  return {
    name: install.installName,
    color: DEFAULT_BRAND_COLOR,
    logo: null,
    support: null,
    privacy: null,
    terms: null,
  };
}

export type Block = { text: string } | { rows: string[] };

export interface Content {
  subject: string;
  heading: string;
  blocks: Block[];
  button: { label: string; url: string } | null;
}

export interface Written {
  subject: string;
  text: string;
  html: string;
}

interface Dress {
  signature: string;
}

interface Options {
  scheme?: 'light' | 'dark';
  parts?: boolean;
}

const PALETTE = {
  light: {
    page: '#f4f5f7',
    card: '#ffffff',
    ink: '#14161a',
    text: '#3d4451',
    soft: '#7a8190',
    line: '#e7e9ee',
    well: '#f7f8fa',
  },
  dark: {
    page: '#0b0c0f',
    card: '#15171b',
    ink: '#f2f3f5',
    text: '#c4c8d0',
    soft: '#8b919d',
    line: '#272a31',
    well: '#1a1c21',
  },
} as const;

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";
const MONO = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';

const esc = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const safeColor = (color: string): string =>
  /^#[0-9a-f]{6}$/i.test(color) ? color : DEFAULT_BRAND_COLOR;

/// White or near-black, whichever reads on the colour; the weights are the sRGB luma ones.
function onColor(color: string): string {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? '#14161a' : '#ffffff';
}

/// Only these reach an href: a link written into a template must not become a script.
const isWeb = (url: string): boolean => /^(https?:\/\/|mailto:)/i.test(url);

const linked = (text: string): string =>
  esc(text).replace(
    /https?:\/\/[^\s<]+/g,
    (url) => `<a href="${url}" style="color:inherit;text-decoration:underline">${url}</a>`,
  );

const supportLink = (support: string): string =>
  isWeb(support) ? support : support.includes('@') ? `mailto:${support}` : '';

const paragraphs = (text: string, style: string, mark: string): string =>
  text
    .split(/\n{2,}/)
    .map((para) => `<p ${mark}style="${style}">${linked(para).replace(/\n/g, '<br>')}</p>`)
    .join('');

function darkRules(): string {
  const d = PALETTE.dark;
  const rules = [
    ['.bg', `background:${d.page}`],
    ['.card', `background:${d.card};border-color:${d.line}`],
    ['.well', `background:${d.well}`],
    ['.ink', `color:${d.ink}`],
    ['.text', `color:${d.text}`],
    ['.soft', `color:${d.soft}`],
    ['.line', `border-color:${d.line}`],
  ] as const;
  // Outlook's apps mark their own dark mode with [data-ogsc]; the rest read the media query.
  const important = (rule: string) => rule.split(';').join(' !important;');
  return rules
    .map(([name, rule]) => `${name},[data-ogsc] ${name}{${important(rule)} !important}`)
    .join('');
}

function styleBlock(scheme: Options['scheme']): string {
  const narrow =
    '@media (max-width:620px){.pad{padding:28px 22px !important}.wrap{padding:16px 10px !important}}';
  const rules = darkRules();
  const dark =
    scheme === 'light'
      ? ''
      : scheme === 'dark'
        ? rules
        : `@media (prefers-color-scheme:dark){${rules}}`;
  return `<style>:root{color-scheme:light dark;supported-color-schemes:light dark}${narrow}${dark}</style>`;
}

function textOf(content: Content, sender: Dress, brand: LetterBrand): string {
  const body = content.blocks.map((block) =>
    'rows' in block ? block.rows.join('\n') : block.text,
  );
  const links = [
    brand.support ? `Support: ${brand.support}` : '',
    brand.privacy ? `Privacy: ${brand.privacy}` : '',
    brand.terms ? `Terms: ${brand.terms}` : '',
  ].filter(Boolean);
  return [
    content.heading,
    ...body,
    content.button ? `${content.button.label}: ${content.button.url}` : '',
    sender.signature.trim(),
    ['--', brand.name, ...links].join('\n'),
  ]
    .filter(Boolean)
    .join('\n\n');
}

/// The lockup above the card: the logo, or a monogram in the brand colour beside the name.
function lockup(brand: LetterBrand, color: string, mark: string): string {
  if (brand.logo && isWeb(brand.logo))
    return `<img ${mark}src="${esc(brand.logo)}" alt="${esc(brand.name)}" height="28" style="display:block;height:28px;border:0">`;
  const initial = esc([...brand.name.trim()][0]?.toUpperCase() ?? '');
  return `<table ${mark}role="presentation" cellpadding="0" cellspacing="0"><tr><td width="28" height="28" align="center" valign="middle" bgcolor="${color}" style="width:28px;height:28px;border-radius:8px;background:${color};font-family:${FONT};font-size:14px;font-weight:700;line-height:28px;color:${onColor(color)}">${initial}</td><td class="ink" style="padding-left:10px;font-family:${FONT};font-size:15px;font-weight:600;letter-spacing:-0.01em;color:${PALETTE.light.ink}">${esc(brand.name)}</td></tr></table>`;
}

/// A button that is a real link everywhere: a VML rounded rectangle for Outlook's Word engine,
/// a padded anchor for the rest.
function buttonOf(label: string, url: string, color: string, mark: string): string {
  const ink = onColor(color);
  const width = Math.min(320, Math.max(160, 56 + label.length * 9));
  return `<table ${mark}role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 8px"><tr><td>
<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${esc(url)}" style="height:46px;v-text-anchor:middle;width:${width}px" arcsize="22%" stroke="f" fillcolor="${color}"><w:anchorlock/><center style="font-family:Arial,sans-serif;font-size:15px;font-weight:bold;color:${ink}">${esc(label)}</center></v:roundrect><![endif]-->
<!--[if !mso]><!--><a href="${esc(url)}" style="display:inline-block;min-height:46px;line-height:46px;padding:0 24px;border-radius:10px;background:${color};font-family:${FONT};font-size:15px;font-weight:600;color:${ink};text-decoration:none;text-align:center">${esc(label)}</a><!--<![endif]-->
</td></tr></table>`;
}

/// One line of a list as columns where the template spaced them out: a time, a unit, the rest.
function rowOf(row: string, first: boolean): string {
  const cells = row.split(/ {2,}/).filter(Boolean);
  const edge = first ? '' : `border-top:1px solid ${PALETTE.light.line};`;
  const cell = (text: string, at: number) =>
    at === 0 && cells.length > 1
      ? `<td class="soft line" valign="top" style="${edge}padding:12px 0 12px 16px;white-space:nowrap;font-family:${MONO};font-size:12px;line-height:20px;color:${PALETTE.light.soft}">${linked(text)}</td>`
      : `<td class="ink line" valign="top" colspan="${cells.length === 1 ? 3 : 1}" style="${edge}padding:12px 16px;font-family:${FONT};font-size:14px;line-height:20px;color:${PALETTE.light.ink}${at === 1 ? ';font-weight:600' : ''}">${linked(text)}</td>`;
  return `<tr>${cells.map(cell).join('')}</tr>`;
}

/**
 * The finished letter: markup, the plain text sent beside it, and the subject. A sender's signature
 * and the brand are what every letter shares; the content is what this one says.
 */
export function dress(
  content: Content,
  sender: Dress,
  brand: LetterBrand,
  options: Options = {},
): Written {
  const light = PALETTE.light;
  const color = safeColor(brand.color);
  const mark = (part: string) => (options.parts ? `data-part="${part}" ` : '');
  const flow = `font-family:${FONT};font-size:16px;line-height:1.6;margin:0 0 16px`;

  const body = content.blocks
    .map((block) =>
      'rows' in block
        ? `<table ${mark('rows')}class="well line" role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 20px;border-collapse:separate;background:${light.well};border:1px solid ${light.line};border-radius:12px">${block.rows
            .map((row, at) => rowOf(row, at === 0))
            .join('')}</table>`
        : paragraphs(block.text, `${flow};color:${light.text}`, `class="text" ${mark('body')}`),
    )
    .join('');

  const button =
    content.button && isWeb(content.button.url)
      ? buttonOf(content.button.label, content.button.url, color, mark('button'))
      : '';

  const signature = sender.signature.trim()
    ? `<div class="line" style="border-top:1px solid ${light.line};margin-top:28px;padding-top:20px">${paragraphs(
        sender.signature.trim(),
        `${flow};font-size:14px;margin:0 0 8px;color:${light.soft}`,
        `class="soft" ${mark('signature')}`,
      )}</div>`
    : '';

  const support = brand.support
    ? supportLink(brand.support)
      ? `Questions? <a href="${esc(supportLink(brand.support))}" style="color:inherit;text-decoration:underline">${esc(brand.support)}</a>`
      : `Questions? ${esc(brand.support)}`
    : '';
  const legal = [
    brand.privacy && isWeb(brand.privacy)
      ? `<a href="${esc(brand.privacy)}" style="color:inherit;text-decoration:underline">Privacy</a>`
      : '',
    brand.terms && isWeb(brand.terms)
      ? `<a href="${esc(brand.terms)}" style="color:inherit;text-decoration:underline">Terms</a>`
      : '',
  ].filter(Boolean);
  const footer = [esc(brand.name), support, legal.join(' &nbsp;·&nbsp; ')]
    .filter(Boolean)
    .join('<br>');

  // The preview text a client shows after the subject, padded so the body does not leak into it.
  const preheader = content.blocks
    .map((block) => ('text' in block ? block.text : ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .slice(0, 110);
  const pad = '&#847;&zwnj;&nbsp;'.repeat(40);

  const html = `<!doctype html><html lang="en" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><meta name="x-apple-disable-message-reformatting"><title>${esc(content.subject)}</title><!--[if mso]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]-->${styleBlock(options.scheme)}</head><body class="bg" style="margin:0;padding:0;background:${light.page};-webkit-text-size-adjust:100%"><div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${esc(preheader)}${pad}</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="bg" style="background:${light.page}"><tr><td align="center" class="wrap" style="padding:40px 16px"><table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px"><tr><td style="padding:0 4px 20px">${lockup(brand, color, mark('brand'))}</td></tr><tr><td class="card pad" style="background:${light.card};border:1px solid ${light.line};border-top:3px solid ${color};border-radius:14px;padding:36px 36px 32px"><h1 class="ink" ${mark('heading')}style="font-family:${FONT};font-size:24px;line-height:1.25;font-weight:700;letter-spacing:-0.02em;margin:0 0 16px;color:${light.ink}">${esc(content.heading)}</h1>${body}${button}${signature}</td></tr><tr><td align="center" style="padding:24px 12px 0"><div class="soft" ${mark('footer')}style="font-family:${FONT};font-size:12px;line-height:1.7;color:${light.soft}">${footer}</div></td></tr></table></td></tr></table></body></html>`;

  return { subject: content.subject, text: textOf(content, sender, brand), html };
}
