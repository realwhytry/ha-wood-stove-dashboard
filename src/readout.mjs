// Side-by-side live readout pane (used for probe Wi-Fi signal and uptime).
import { textPane } from './glass.mjs';
import { INK } from './tokens.mjs';

export const readout = (items, extra = {}) => textPane(
  { type: 'markdown', content: items.map((item) => `- **${item.value}** ${item.name}`).join('\n'), ...extra },
  `ul { list-style: none; margin: 0 !important; padding: 0 !important; display: grid; grid-template-columns: repeat(${items.length}, 1fr); }` +
    ` li { display: flex; flex-direction: column; gap: 4px; padding: 2px 12px; font-size: 12px; line-height: 1.25; color: ${INK.secondary}; }` +
    ` li + li { border-left: 1px solid ${INK.hairline}; }` +
    ` li strong { font-size: 26px; line-height: 1.1; font-weight: 300; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; color: ${INK.primary}; }` +
    items.map((item, i) => (item.color ? ` li:nth-child(${i + 1}) strong { color: ${item.color}; }` : '')).join(''),
  'padding: 8px 4px;',
);
