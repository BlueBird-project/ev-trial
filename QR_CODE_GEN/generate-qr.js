const QRCode = require('qrcode');
const path = require('path');
const fs = require('fs');

const CHARGER_COUNT = 4;
const OUTPUT_DIR = path.join(__dirname, 'output');

// Read base URL from command line argument
const baseUrl = process.argv[2];

if (!baseUrl) {
  console.error('Usage: node generate-qr.js <BASE_URL>');
  console.error('Example: node generate-qr.js https://192.168.1.50:5173');
  console.error('Example: node generate-qr.js https://ev-trial.example.com');
  process.exit(1);
}

// Ensure the URL has a scheme (http:// or https://) so mobile QR scanners open the browser
let cleanBaseUrl = baseUrl;
if (!/^https?:\/\//i.test(cleanBaseUrl)) {
  cleanBaseUrl = 'http://' + cleanBaseUrl;
  console.warn(`⚠  No scheme detected, using: ${cleanBaseUrl}`);
}

// Remove trailing slash if present
cleanBaseUrl = cleanBaseUrl.replace(/\/+$/, '');

async function generateQRCodes() {
  // Create output directory if it doesn't exist
  if (!fs.existsSync(OUTPUT_DIR)) {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  }

  console.log(`Generating ${CHARGER_COUNT} QR codes with base URL: ${cleanBaseUrl}\n`);

  for (let i = 1; i <= CHARGER_COUNT; i++) {
    const url = `${cleanBaseUrl}/qr/charger-${i}`;
    const filename = `charger-${i}.png`;
    const filepath = path.join(OUTPUT_DIR, filename);

    await QRCode.toFile(filepath, url, {
      width: 512,
      margin: 2,
      color: {
        dark: '#000000',
        light: '#FFFFFF',
      },
    });

    console.log(`  [${i}/${CHARGER_COUNT}] ${filename} -> ${url}`);
  }

  console.log(`\nQR codes saved to: ${OUTPUT_DIR}`);
}

generateQRCodes().catch((err) => {
  console.error('Error generating QR codes:', err);
  process.exit(1);
});
