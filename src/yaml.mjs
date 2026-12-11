// Zero-dependency YAML serializer tailored for Home Assistant configs.
const YAML_RESERVED = /^(?:true|false|yes|no|on|off|null|~|y|n)$/i;
const YAML_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$|^0x[0-9a-fA-F]+$|^0o[0-7]+$/;
const SAFE_BARE = /^[A-Za-z0-9._/%°·()+][A-Za-z0-9._/%°·()+ -]*$/;

const needsKeyQuote = (k) =>
  k === '' ||
  YAML_RESERVED.test(k) ||
  YAML_NUMBER.test(k) ||
  !/^[A-Za-z0-9_.$:-]+$/.test(k) ||
  k.startsWith('-') ||
  k.startsWith(':') ||
  k.endsWith(':');

const quoteSingle = (s) => `'${s.replaceAll("'", "''")}'`;

const formatKey = (k) => (needsKeyQuote(k) ? quoteSingle(k) : k);

const isSafeBare = (s) =>
  s.length > 0 &&
  s.trim() === s &&
  SAFE_BARE.test(s) &&
  !YAML_RESERVED.test(s) &&
  !YAML_NUMBER.test(s) &&
  !s.includes(': ') &&
  !s.includes(' #');

const formatScalar = (v, indent) => {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean' || typeof v === 'number') return String(v);
  if (typeof v !== 'string') throw new TypeError(`Unsupported YAML scalar: ${typeof v}`);

  if (v.includes('\n')) {
    const pad = ' '.repeat(indent);
    const chomp = v.endsWith('\n') ? '|' : '|-';
    const trimmed = v.endsWith('\n') ? v.slice(0, -1) : v;
    const body = trimmed
      .split('\n')
      .map((line) => (line === '' ? '' : `${pad}${line}`))
      .join('\n');
    return `${chomp}\n${body}`;
  }

  if (isSafeBare(v)) return v;
  if (/[\x00-\x1f\x7f]/.test(v)) return JSON.stringify(v);
  return quoteSingle(v);
};

const renderNode = (val, indent) => {
  const pad = ' '.repeat(indent);

  if (Array.isArray(val)) {
    if (val.length === 0) return '[]';
    return val
      .map((item) => {
        if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
          const entries = Object.entries(item);
          if (entries.length === 0) return `${pad}- {}`;
          const [firstKey, firstVal] = entries[0];
          const rest = entries.slice(1);
          const firstLine = renderEntry(firstKey, firstVal, indent + 2, `${pad}- `);
          if (rest.length === 0) return firstLine;
          const restLines = rest.map(([k, v]) => renderEntry(k, v, indent + 2, `${pad}  `)).join('\n');
          return `${firstLine}\n${restLines}`;
        }
        if (Array.isArray(item)) {
          return `${pad}-\n${renderNode(item, indent + 2)}`;
        }
        return `${pad}- ${formatScalar(item, indent + 2)}`;
      })
      .join('\n');
  }

  if (val !== null && typeof val === 'object') {
    const entries = Object.entries(val);
    if (entries.length === 0) return '{}';
    return entries.map(([k, v]) => renderEntry(k, v, indent, pad)).join('\n');
  }

  return `${pad}${formatScalar(val, indent)}`;
};

const renderEntry = (key, val, indent, prefix) => {
  const k = formatKey(key);
  if (val !== null && typeof val === 'object') {
    if (Array.isArray(val) && val.length === 0) return `${prefix}${k}: []`;
    if (!Array.isArray(val) && Object.keys(val).length === 0) return `${prefix}${k}: {}`;
    return `${prefix}${k}:\n${renderNode(val, indent + 2)}`;
  }
  return `${prefix}${k}: ${formatScalar(val, indent + 2)}`;
};

export const toYaml = (value) => `${renderNode(value, 0)}\n`;
