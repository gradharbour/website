const WIDTH = 690;
const HEIGHT = 270;
const START = 38;
const SPAN = 614;
const STATIONS = [0.09, 0.5, 0.91];
const TOWERS = [0.32, 0.68];

function deckY(position) {
  return 177 - 47 * Math.sin(Math.PI * position);
}

function deckX(position) {
  return START + SPAN * position;
}

export function mountBridge(canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let position = STATIONS[0];
  let target = position;
  let frame = 0;

  function line(points, color, width = 1) {
    ctx.beginPath();
    points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  function circle(x, y, radius, fill, stroke) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 2 * Math.PI);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
  }

  function trace(end, offset = 0) {
    return Array.from({ length: 45 }, (_, i) => {
      const ratio = end * i / 44;
      return [deckX(ratio), deckY(ratio) + offset];
    });
  }

  function drawLandscape() {
    const sky = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
    sky.addColorStop(0, '#101e1a');
    sky.addColorStop(0.55, '#1b3029');
    sky.addColorStop(1, '#101d19');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    for (let x = 29; x < WIDTH; x += 29) {
      line([[x, 18], [x, HEIGHT - 18]], '#8fb0a016');
    }
    for (let y = 26; y < HEIGHT; y += 26) {
      line([[18, y], [WIDTH - 18, y]], '#8fb0a016');
    }

    // The low banks and water contours give the deck a fixed landscape.
    line([[0, 152], [48, 133], [98, 139], [148, 156], [205, 174], [289, 182], [395, 185], [479, 175], [543, 157], [599, 135], [648, 129], [690, 145]], '#88aa92aa');
    for (let band = 0; band < 7; band += 1) {
      const row = [];
      for (let x = 0; x <= WIDTH; x += 10) {
        const y = 197 + band * 9 + Math.sin(x / 79 + band * 0.4) * (5 + band * 1.1);
        row.push([x, y]);
      }
      line(row, band % 3 === 0 ? '#89ad9649' : '#89ad9625');
    }

    const silhouettes = [[26, 123, 18], [49, 110, 23], [77, 122, 19], [102, 104, 21], [128, 129, 20], [546, 124, 17], [568, 110, 24], [597, 118, 16], [618, 97, 21], [644, 111, 25]];
    for (const [x, top, width] of silhouettes) {
      ctx.fillStyle = '#9abd9d20';
      ctx.fillRect(x, top, width, 32);
      line([[x, top + 30], [x, top], [x + width, top], [x + width, top + 32]], '#80a68b52');
      line([[x + 6, top + 8], [x + width - 6, top + 8]], '#a2ba9666');
    }
  }

  function drawSpan() {
    for (const tower of TOWERS) {
      const x = deckX(tower);
      const base = deckY(tower);
      const top = base - 70;
      line([[x - 11, base + 70], [x - 4, top], [x + 4, top], [x + 11, base + 70]], '#b7cbb4', 1.5);
      line([[x - 8, base + 42], [x + 8, base + 42]], '#b7cbb479');
      for (const distance of [0.06, 0.12, 0.18, 0.24]) {
        for (const side of [-1, 1]) {
          const anchor = tower + distance * side;
          line([[x + side * 3, top], [deckX(anchor), deckY(anchor)]], '#a9c2ab86', 1.15);
        }
      }
    }

    line(trace(1, 8), '#789581', 2);
    line(trace(1), '#b7cbb4', 2);
    for (let stud = 0; stud <= 32; stud += 1) {
      const ratio = stud / 32;
      line([[deckX(ratio), deckY(ratio) + 2], [deckX(ratio), deckY(ratio) + 7]], '#91ad9284');
    }
  }

  function drawRoute() {
    const routeColor = '#d7f895';
    line(trace(position), routeColor, 3);
    for (const station of STATIONS) {
      const x = deckX(station);
      const y = deckY(station);
      line([[x, y + 11], [x, y + 29]], '#c8ddaf88');
      circle(x, y, 7, '#192c25', station <= position ? routeColor : '#a4bb9d');
    }
    const x = deckX(position);
    const y = deckY(position);
    circle(x, y, 23, '#d7f8951b');
    circle(x, y, 14, '#d7f8952c', '#d7f895b3');
    circle(x, y, 6, routeColor);
  }

  function draw() {
    if (!canvas.width || !canvas.height) return;
    ctx.setTransform(canvas.width / WIDTH, 0, 0, canvas.height / HEIGHT, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    drawLandscape();
    drawSpan();
    drawRoute();
  }

  function resize() {
    const density = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.round(canvas.clientWidth * density);
    const height = Math.round(canvas.clientHeight * density);
    if (!width || !height) return;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    draw();
  }

  function settle() {
    cancelAnimationFrame(frame);
    position = target;
    draw();
  }

  resize();
  if ('ResizeObserver' in window) new ResizeObserver(resize).observe(canvas);
  else window.addEventListener('resize', resize);
  reduced.addEventListener('change', () => { if (reduced.matches) settle(); });

  return (step) => {
    target = STATIONS[step];
    canvas.dataset.station = String(step + 1);
    cancelAnimationFrame(frame);
    if (reduced.matches) { settle(); return; }
    const from = position;
    const start = performance.now();
    const duration = 270 + Math.abs(target - from) * 380;
    function advance(now) {
      const t = Math.min((now - start) / duration, 1);
      const eased = t * t * (3 - 2 * t);
      position = from + (target - from) * eased;
      draw();
      if (t < 1) frame = requestAnimationFrame(advance);
    }
    frame = requestAnimationFrame(advance);
  };
}
