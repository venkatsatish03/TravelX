const fs = require('fs');
const { toQR } = require('toqr');

const data = 'exp://c-sathvik472-i04kt0-mwf1e68hsbbqbm97.on.expo.app';
const qr = toQR(data);
const size = Math.round(Math.sqrt(qr.length));
console.log('Matrix size:', size);

const border = 4;
const totalSize = size + border * 2;
const grid = Array.from({ length: totalSize }, () => new Uint8Array(totalSize));

for (let y = 0; y < size; y++) {
  for (let x = 0; x < size; x++) {
    grid[y + border][x + border] = qr[y * size + x];
  }
}

// Generate crisp SVG
let rects = '';
for (let y = 0; y < totalSize; y++) {
  for (let x = 0; x < totalSize; x++) {
    if (grid[y][x] === 1) {
      rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="#000000"/>`;
    }
  }
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalSize} ${totalSize}" width="320" height="320" shape-rendering="crispEdges">
  <rect width="100%" height="100%" fill="#ffffff"/>
  ${rects}
</svg>`;

fs.writeFileSync('expo-qr.svg', svg);
console.log('Wrote expo-qr.svg');

// Render using half-block characters
let terminalQR = '';
for (let y = 0; y < totalSize; y += 2) {
  let line = '';
  for (let x = 0; x < totalSize; x++) {
    const top = grid[y][x];
    const bottom = (y + 1 < totalSize) ? grid[y + 1][x] : 0;
    
    if (top === 0 && bottom === 0) {
      line += '█';
    } else if (top === 0 && bottom === 1) {
      line += '▀';
    } else if (top === 1 && bottom === 0) {
      line += '▄';
    } else {
      line += ' ';
    }
  }
  terminalQR += line + '\n';
}

console.log('\n--- TERMINAL TUNNEL QR CODE (Scan with Expo Go) ---\n');
console.log(terminalQR);
