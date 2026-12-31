// A QR code as a picture, for an address of up to 106 letters: bytes, error correction M, versions 1 to 6 (ISO/IEC 18004). qr(text) -> an SVG.
const SIZES = [[16, 10, 1], [28, 16, 1], [44, 26, 1], [32, 18, 2], [43, 24, 2], [27, 16, 4]]; // of each version: data words in a block, words for correction, blocks
const EXP = [], LOG = [];
for (let n = 0, x = 1; n < 255; n++) { EXP[n] = x; LOG[x] = n; x = x << 1 ^ (x > 127 ? 0x11d : 0); }
const times = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);
function correction(data, count) {
  let factors = [1];
  for (let n = 0; n < count; n++) factors = [...factors, 0].map((one, at) => one ^ times(factors[at - 1] || 0, EXP[n]));
  const rest = [...data, ...Array(count).fill(0)];
  for (let n = 0; n < data.length; n++) { const lead = rest[n]; if (lead) factors.forEach((one, at) => { rest[n + at] ^= times(one, lead); }); }
  return rest.slice(data.length);
}
const MASKS = [(x, y) => (x + y) % 2, (x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3, (x, y) => ((y >> 1) + Math.floor(x / 3)) % 2, (x, y) => x * y % 2 + x * y % 3, (x, y) => (x * y % 2 + x * y % 3) % 2, (x, y) => ((x + y) % 2 + x * y % 3) % 2];

export function squares(text) {
  const bytes = [...new TextEncoder().encode(text)], version = SIZES.findIndex(([data, , blocks]) => data * blocks >= bytes.length + 2) + 1;
  if (!version) throw new Error('This address is too long for a picture.');
  const [length, extra, blocks] = SIZES[version - 1], size = 17 + 4 * version, room = length * blocks;
  let bits = '0100' + [bytes.length, ...bytes].map((one) => one.toString(2).padStart(8, '0')).join('') + '0000';
  bits = bits.slice(0, room * 8).padEnd(Math.ceil(Math.min(bits.length, room * 8) / 8) * 8, '0');
  const words = bits.match(/.{8}/g).map((one) => parseInt(one, 2));
  for (let n = 0; words.length < room; n++) words.push(n % 2 ? 0x11 : 0xec);
  const parts = Array.from({ length: blocks }, (_, n) => words.slice(n * length, (n + 1) * length)), checks = parts.map((part) => correction(part, extra)), order = [];
  for (let n = 0; n < length; n++) for (const part of parts) order.push(part[n]);
  for (let n = 0; n < extra; n++) for (const part of checks) order.push(part[n]);
  const stream = order.map((one) => one.toString(2).padStart(8, '0')).join('');

  // What stands in every code: the three eyes, the small one, the dotted lines, and the room for the format.
  const base = Array.from({ length: size }, () => Array(size).fill(null)), put = (x, y, dark) => { if (x >= 0 && y >= 0 && x < size && y < size) base[y][x] = Boolean(dark); };
  for (const [left, top] of [[0, 0], [size - 7, 0], [0, size - 7]]) for (let y = -1; y < 8; y++) for (let x = -1; x < 8; x++) { const far = Math.max(Math.abs(x - 3), Math.abs(y - 3)); put(left + x, top + y, far !== 2 && far < 4); }
  if (version > 1) for (let y = -2; y < 3; y++) for (let x = -2; x < 3; x++) put(size - 7 + x, size - 7 + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
  for (let n = 8; n < size - 8; n++) { put(n, 6, n % 2 === 0); put(6, n, n % 2 === 0); }
  const format = (grid, mask) => {
    let rest = mask << 10;
    for (let n = 14; n > 9; n--) if (rest >> n & 1) rest ^= 0x537 << n - 10;
    const word = (mask << 10 | rest) ^ 0x5412, bit = (n) => Boolean(word >> n & 1);
    for (let n = 0; n < 15; n++) {
      grid[n < 6 ? n : n < 8 ? n + 1 : size - 15 + n][8] = bit(n);
      grid[8][n < 8 ? size - 1 - n : n < 9 ? 15 - n : 14 - n] = bit(n);
    }
    grid[size - 8][8] = true;
  };
  format(base, 0);
  const fill = (mask) => {
    const grid = base.map((row) => [...row]);
    let at = 0, up = true;
    for (let right = size - 1; right > 0; right -= 2, up = !up) {
      if (right === 6) right = 5;
      for (let n = 0; n < size; n++) for (const x of [right, right - 1]) { const y = up ? size - 1 - n : n; if (base[y][x] === null) grid[y][x] = (stream[at++] === '1') !== !MASKS[mask](x, y); }
    }
    format(grid, mask);
    return grid;
  };
  // The pattern that a camera reads best: few long lines, few blocks, no second eye.
  const cost = (grid) => {
    const lines = [...grid, ...grid.map((_, x) => grid.map((row) => row[x]))].map((row) => row.map(Number).join(''));
    let sum = lines.reduce((all, row) => all + (row.match(/0{5,}|1{5,}/g) || []).reduce((most, run) => most + run.length - 2, 0) + 40 * [...row.matchAll(/(?=10111010000|00001011101)/g)].length, 0);
    for (let y = 1; y < size; y++) for (let x = 1; x < size; x++) if (grid[y][x] === grid[y - 1][x] && grid[y][x] === grid[y][x - 1] && grid[y][x] === grid[y - 1][x - 1]) sum += 3;
    return sum + 10 * Math.floor(Math.abs(grid.flat().filter(Boolean).length / size / size - 0.5) * 20);
  };
  return MASKS.map((_, mask) => fill(mask)).map((grid) => [cost(grid), grid]).sort((a, b) => a[0] - b[0])[0][1];
}
export function qr(text) {
  const grid = squares(text), size = grid.length + 8, make = (tag, words) => { const node = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [name, value] of Object.entries(words)) node.setAttribute(name, value); return node; };
  const svg = make('svg', { viewBox: `0 0 ${size} ${size}`, class: 'qr', role: 'img', 'aria-label': 'QR code: ' + text, 'shape-rendering': 'crispEdges' });
  svg.append(make('rect', { width: size, height: size, fill: '#fff' }), make('path', { fill: '#000', d: grid.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x + 4} ${y + 4}h1v1h-1z` : ''))).join('') }));
  return svg;
}
