// Inline SVG dark-room gradient backdrop so no external theme or image host is required.
import { BACKDROP } from './tokens.mjs';

const svg =
  `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200" preserveAspectRatio="none">` +
  `<defs>` +
  `<radialGradient id="a" cx="12%" cy="4%" r="70%"><stop offset="0" stop-color="${BACKDROP.cool}"/><stop offset="1" stop-color="${BACKDROP.cool}" stop-opacity="0"/></radialGradient>` +
  `<radialGradient id="b" cx="88%" cy="30%" r="55%"><stop offset="0" stop-color="${BACKDROP.dusk}"/><stop offset="1" stop-color="${BACKDROP.dusk}" stop-opacity="0"/></radialGradient>` +
  `</defs>` +
  `<rect width="100%" height="100%" fill="${BACKDROP.base}"/><rect width="100%" height="100%" fill="url(#a)"/><rect width="100%" height="100%" fill="url(#b)"/></svg>`;

export const background = {
  image: `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`,
  size: 'cover',
  attachment: 'fixed',
};
