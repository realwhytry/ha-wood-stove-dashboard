// Ladder card: one row per item with a color bar. Used for the flue scale (active row lit)
// and optional room-temperature readout (leadAt: 'right', no active row).
import { textPane } from './glass.mjs';
import { GLASS, INK } from './tokens.mjs';

const LEAD = {
  left: {
    columns: '4px 6.6em 1fr',
    css: ` li strong { font-weight: 500; color: ${INK.secondary}; }`,
    current: ` strong { color: ${INK.primary}; }`,
  },
  right: {
    columns: '4px 1fr auto',
    css: ' li strong { order: 1; font-size: 22px; line-height: 1; font-weight: 300; letter-spacing: -0.02em; color: var(--band); }',
    current: '',
  },
};

export const ladder = ({ heading, rows, current = 0, leadAt = 'left' }, extra = {}) => {
  const lead = LEAD[leadAt];
  const now = `li:nth-child(${current})`;

  return textPane(
    {
      type: 'markdown',
      content: `${heading ? `###### ${heading}\n\n` : ''}${rows.map((row) => `- **${row.lead}** ${row.text}`).join('\n')}`,
      ...extra,
    },
    `h6 { margin: 0 0 10px 10px; font-size: 11px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; color: ${INK.secondary}; }` +
      ' ul { list-style: none; margin: 0 !important; padding: 0 !important; }' +
      ` li { display: grid; grid-template-columns: ${lead.columns}; column-gap: 12px; align-items: center; padding: 9px 10px; border-radius: 12px;` +
      ` position: relative; font-size: 14px; font-variant-numeric: tabular-nums; color: ${INK.secondary}; transition: background-color 240ms ease; }` +
      ` li::before { content: ''; height: 20px; border-radius: 2px; opacity: 0.55; background: var(--band); }` +
      lead.css +
      rows.map((row, i) => ` li:nth-child(${i + 1}) { --band: ${row.color}; }`).join('') +
      ` ${now} { background: ${GLASS.activeRow}; color: ${INK.primary}; } ${now}::before { opacity: 1; }` +
      (lead.current ? ` ${now}${lead.current}` : '') +
      ` ${now}::after { content: ''; position: absolute; inset: 0; border-radius: inherit; pointer-events: none;` +
      ' border: 1px solid var(--band); opacity: 0.55; }' +
      ' @media (prefers-reduced-motion: reduce) { li { transition: none; } }',
    'padding: 6px 6px 8px;',
  );
};
