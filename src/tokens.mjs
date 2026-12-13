// Visual design tokens: glass surface material, typography, ink hierarchy, and chart colors.
export const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Inter", system-ui, "Segoe UI", Roboto, sans-serif';

export const INK = {
  primary: 'rgba(255,255,255,0.94)',
  secondary: 'rgba(235,235,245,0.70)',
  tertiary: 'rgba(235,235,245,0.50)',
  hairline: 'rgba(255,255,255,0.12)',
  hairlineHover: 'rgba(255,255,255,0.24)',
  focusRing: 'rgba(255,255,255,0.78)',
};

export const BACKDROP = {
  base: '#0a0c11',
  cool: '#1d2a44',
  dusk: '#2a2338',
};

export const GLASS = {
  pane: { radius: 22, fill: 'rgba(255,255,255,0.055)', blur: 20, shadow: '0 18px 40px rgba(0,0,0,0.30)' },
  sheen: 'rgba(255,255,255,0.05)',
  edge: 'rgba(255,255,255,0.16)',
  activeRow: 'rgba(255,255,255,0.09)',
  activeFill: 'rgba(255,255,255,0.105)',
  solid: '#1b1d23',
  highContrastBg: '#14161b',
  highContrastBorder: 'rgba(255,255,255,0.50)',
};

export const CHART = {
  grid: 'rgba(255,255,255,0.06)',
  annotation: 'rgba(255,255,255,0.40)',
  sweetSpot: '#ff9a3c',
  sweetTrack: 'rgba(255,154,60,0.55)',
  hotTrack: 'rgba(255,122,26,0.32)',
  tooHotTrack: 'rgba(255,90,77,0.42)',
  hotBurn: '#ff7a1a',
  hotProgress: 'rgba(255,122,26,0.90)',
  barTrack: 'rgba(255,255,255,0.08)',
  secondarySeries: 'rgba(235,235,245,0.58)',
  markerHalo: 'rgba(10,12,17,0.65)',
};
