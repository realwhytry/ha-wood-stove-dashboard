// Glassmorphic card helpers applied via card-mod so the view works without a custom HA theme.
import { FONT, GLASS, INK } from './tokens.mjs';

const surface = (g) =>
  `background: linear-gradient(180deg, ${GLASS.sheen}, transparent 42%), ${g.fill};` +
  ` -webkit-backdrop-filter: blur(${g.blur}px) saturate(160%); backdrop-filter: blur(${g.blur}px) saturate(160%);` +
  ` border: 1px solid ${INK.hairline}; border-radius: ${g.radius}px;` +
  ` box-shadow: inset 0 1px 0 ${GLASS.edge}, ${g.shadow};`;

const TYPE = `font-family: ${FONT}; --ha-font-family-body: ${FONT}; --primary-text-color: ${INK.primary}; --secondary-text-color: ${INK.secondary};`;

const FALLBACKS =
  ` @media (prefers-reduced-transparency: reduce) { ha-card { background: ${GLASS.solid}; -webkit-backdrop-filter: none; backdrop-filter: none; } }` +
  ` @media (prefers-contrast: more) { ha-card { background: ${GLASS.highContrastBg}; border-color: ${GLASS.highContrastBorder}; } }`;

export const DISPLAY_TEXT =
  ':host, ha-markdown-element, ha-markdown-element * { cursor: default !important; -webkit-user-select: none !important; user-select: none !important; } a, a * { cursor: pointer !important; } ';

export const pane = (card, extra = '', rules = '') => ({
  ...card,
  card_mod: {
    style: `ha-card { ${surface(GLASS.pane)} ${TYPE} overflow: hidden; ${extra} }${rules}${FALLBACKS}`,
  },
});

export const textPane = (card, textCss, extra = '') => ({
  ...card,
  card_mod: {
    style: {
      '.': pane(card, `cursor: default; -webkit-user-select: none; user-select: none; ${extra}`).card_mod.style,
      'ha-markdown$': DISPLAY_TEXT + textCss,
    },
  },
});

export const bare = (card, css) => ({ ...card, card_mod: { style: css } });

export const full = { columns: 'full' };

export const label = (heading) => ({ type: 'heading', heading, heading_style: 'subtitle' });

const PHONE = '(max-width: 767px)';

export const onPhone = (card) => ({ ...card, visibility: [{ condition: 'screen', media_query: PHONE }] });

export const onWide = (card) => ({ ...card, visibility: [{ condition: 'screen', media_query: `not all and ${PHONE}` }] });

export const note = (content) =>
  bare(
    { type: 'markdown', text_only: true, content, grid_options: full },
    `ha-card { --primary-text-color: ${INK.secondary}; font-size: 13px; padding: 4px; }`,
  );
