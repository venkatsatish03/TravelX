const QRCode = require('qrcode');
const fs = require('fs');

const url = 'exp://c-sathvik472-i04kt0-mwf1e68hsbbqbm97.on.expo.app';

async function run() {
  await QRCode.toFile('expo-qr.png', url, {
    width: 480,
    margin: 2,
    color: {
      dark: '#000000',
      light: '#ffffff'
    }
  });
  console.log('Generated expo-qr.png');

  // Base64 data url for direct embedding in html
  const dataUrl = await QRCode.toDataURL(url, {
    width: 360,
    margin: 2,
  });

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Tavira Expo QR</title>
  <style>
    body {
      background: #0E2A2F;
      color: #fff;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      margin: 0;
      padding: 20px;
    }
    .card {
      background: #ffffff;
      padding: 32px;
      border-radius: 28px;
      text-align: center;
      box-shadow: 0 16px 40px rgba(0,0,0,0.5);
      max-width: 400px;
    }
    h2 { color: #0E2A2F; margin: 0 0 8px 0; font-size: 22px; }
    p { color: #666; margin: 0 0 20px 0; font-size: 14px; }
    img { width: 320px; height: 320px; display: block; margin: 0 auto; border-radius: 12px; }
    .url {
      margin-top: 20px;
      padding: 10px 14px;
      background: #f3f4f6;
      color: #1f2937;
      border-radius: 10px;
      font-family: monospace;
      font-size: 12px;
      word-break: break-all;
    }
  </style>
</head>
<body>
  <div class="card">
    <h2>Scan with Phone Camera or Expo Go</h2>
    <p>Expo Go Cloud Tunnel</p>
    <img src="${dataUrl}" alt="Expo QR Code" />
    <div class="url">${url}</div>
  </div>
</body>
</html>`;

  fs.writeFileSync('qr.html', html);
  console.log('Updated qr.html');
}

run();

