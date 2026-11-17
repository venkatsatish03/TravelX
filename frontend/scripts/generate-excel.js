const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

// Color data definition
const palette = [
  // --- BRAND CORE ---
  {
    category: 'Brand Core',
    token: 'colors.marigold',
    name: 'Chocolate Light Brown',
    hex: '#8C532B',
    rgb: '140, 83, 43',
    hsl: '25°, 41%, 36%',
    textContrast: 'White (#FFFFFF)',
    usage: 'Primary brand accent, primary CTA buttons, active tab indicators, visited map pins, route polylines',
  },
  {
    category: 'Brand Core',
    token: 'colors.coral',
    name: 'Deep Chocolate Roast',
    hex: '#653818',
    rgb: '101, 56, 24',
    hsl: '25°, 62%, 25%',
    textContrast: 'White (#FFFFFF)',
    usage: 'Secondary brand accent, high-priority action badges, deep contrast highlights',
  },
  {
    category: 'Brand Core',
    token: 'colors.darkBrown',
    name: 'Deep Dark Brown (Button Pressed)',
    hex: '#54280E',
    rgb: '84, 40, 14',
    hsl: '22°, 71%, 19%',
    textContrast: 'White (#FFFFFF)',
    usage: 'Interactive pressed/clicked feedback for all CTA buttons and active pills',
  },
  {
    category: 'Brand Core',
    token: 'colors.selectedLine',
    name: 'Chocolate Light Brown (Line)',
    hex: '#8C532B',
    rgb: '140, 83, 43',
    hsl: '25°, 41%, 36%',
    textContrast: 'White (#FFFFFF)',
    usage: 'Underline highlight for selected tabs, active category pills border',
  },

  // --- NEUTRAL SURFACES & CANVAS ---
  {
    category: 'Neutral Surfaces',
    token: 'colors.bg',
    name: 'Warm Cream Background',
    hex: '#FAF6EF',
    rgb: '250, 246, 239',
    hsl: '38°, 58%, 96%',
    textContrast: 'Espresso (#1C1917)',
    usage: 'Primary application screen canvas, page backgrounds, tab screen background',
  },
  {
    category: 'Neutral Surfaces',
    token: 'colors.surface',
    name: 'Crisp Pure White',
    hex: '#FFFFFF',
    rgb: '255, 255, 255',
    hsl: '0°, 0%, 100%',
    textContrast: 'Espresso (#1C1917)',
    usage: 'Elevated card containers, modal dialogs, search inputs, bottom sheet background',
  },
  {
    category: 'Neutral Surfaces',
    token: 'colors.surface2',
    name: 'Soft Warm Cream',
    hex: '#F4ECE0',
    rgb: '244, 236, 224',
    hsl: '36°, 48%, 92%',
    textContrast: 'Espresso (#1C1917)',
    usage: 'Secondary surface, nested cards, tag pills, inactive capsule backgrounds',
  },
  {
    category: 'Neutral Surfaces',
    token: 'colors.sand',
    name: 'Sand Surface',
    hex: '#F3ECE0',
    rgb: '243, 236, 224',
    hsl: '38°, 43%, 92%',
    textContrast: 'Espresso (#1C1917)',
    usage: 'Warm subtle background panels and grouped list cell containers',
  },

  // --- DIVIDERS & BORDERS ---
  {
    category: 'Dividers & Borders',
    token: 'colors.line',
    name: 'Subtle Warm Hairline',
    hex: '#EAE1D2',
    rgb: '234, 225, 210',
    hsl: '38°, 40%, 87%',
    textContrast: 'Espresso (#1C1917)',
    usage: 'Hairline card dividers, horizontal separators, input borders, tab bar top border',
  },
  {
    category: 'Dividers & Borders',
    token: 'colors.sandLine',
    name: 'Sand Border Line',
    hex: '#E2D7C5',
    rgb: '226, 215, 197',
    hsl: '37°, 36%, 83%',
    textContrast: 'Espresso (#1C1917)',
    usage: 'Outer borders for map cards and elevated containers requiring subtle definition',
  },

  // --- TYPOGRAPHY & INK ---
  {
    category: 'Typography & Ink',
    token: 'colors.cream / colors.ink',
    name: 'Deep Espresso Charcoal',
    hex: '#1C1917',
    rgb: '28, 25, 23',
    hsl: '24°, 10%, 10%',
    textContrast: 'Warm Cream (#FAF6EF)',
    usage: 'Primary headings (H1/H2), title text, strong body copy, heavy bold weights',
  },
  {
    category: 'Typography & Ink',
    token: 'colors.inkMuted',
    name: 'Warm Espresso Gray',
    hex: '#78716C',
    rgb: '120, 113, 108',
    hsl: '25°, 5%, 45%',
    textContrast: 'White (#FFFFFF)',
    usage: 'Subtitles, secondary labels, description text, input placeholder text',
  },
  {
    category: 'Typography & Ink',
    token: 'colors.muted',
    name: 'Warm Taupe',
    hex: '#857C72',
    rgb: '133, 124, 114',
    hsl: '32°, 8%, 48%',
    textContrast: 'White (#FFFFFF)',
    usage: 'Inactive tab icons & labels, timestamps, counter badges, metadata notes',
  },
  {
    category: 'Typography & Ink',
    token: 'colors.onMarigold',
    name: 'Button Foreground White',
    hex: '#FFFFFF',
    rgb: '255, 255, 255',
    hsl: '0°, 0%, 100%',
    textContrast: 'Chocolate (#8C532B)',
    usage: 'White text and icons placed directly on chocolate light brown buttons',
  },

  // --- STATUS & ALERTS ---
  {
    category: 'Status & Alerts',
    token: 'colors.mint',
    name: 'Emerald Mint',
    hex: '#059669',
    rgb: '5, 150, 105',
    hsl: '161°, 94%, 30%',
    textContrast: 'White (#FFFFFF)',
    usage: 'Success notifications, verified documents badge, active booking status',
  },
  {
    category: 'Status & Alerts',
    token: 'colors.green',
    name: 'Vibrant Green',
    hex: '#10B981',
    rgb: '16, 185, 129',
    hsl: '160°, 84%, 39%',
    textContrast: 'White (#FFFFFF)',
    usage: 'Live GPS online status indicator, positive live tracking ping',
  },
  {
    category: 'Status & Alerts',
    token: 'colors.warnBg',
    name: 'Soft Warm Cocoa Cream',
    hex: '#F7EBE1',
    rgb: '247, 235, 225',
    hsl: '27°, 61%, 93%',
    textContrast: 'Warning Cocoa (#7C441E)',
    usage: 'Warning callout card background, alert box surface',
  },
  {
    category: 'Status & Alerts',
    token: 'colors.warnFg',
    name: 'Warning Cocoa Brown',
    hex: '#7C441E',
    rgb: '124, 68, 30',
    hsl: '24°, 61%, 30%',
    textContrast: 'White (#FFFFFF)',
    usage: 'Warning titles, alert icon color, warning callout text',
  },

  // --- TRANSPARENCIES & HALOS ---
  {
    category: 'Transparencies & Halos',
    token: 'rgba(140, 83, 43, 0.12)',
    name: 'Cocoa Brown 12% Tint',
    hex: '#8C532B (12%)',
    rgb: 'rgba(140, 83, 43, 0.12)',
    hsl: 'hsla(25°, 41%, 36%, 0.12)',
    textContrast: 'Chocolate (#8C532B)',
    usage: 'Active tab bar pill container background, map zoom button press effect',
  },
  {
    category: 'Transparencies & Halos',
    token: 'rgba(140, 83, 43, 0.45)',
    name: 'Cocoa Brown 45% Halo',
    hex: '#8C532B (45%)',
    rgb: 'rgba(140, 83, 43, 0.45)',
    hsl: 'hsla(25°, 41%, 36%, 0.45)',
    textContrast: 'White (#FFFFFF)',
    usage: 'Animated pulsing radar halo on live map and visited place pins',
  },
  {
    category: 'Transparencies & Halos',
    token: 'rgba(255, 255, 255, 0.96)',
    name: 'Glass Frost White',
    hex: '#FFFFFF (96%)',
    rgb: 'rgba(255, 255, 255, 0.96)',
    hsl: 'hsla(0°, 0%, 100%, 0.96)',
    textContrast: 'Espresso (#1C1917)',
    usage: 'Floating map overlay controls pill, frosted header background',
  },

  // --- CATEGORY & CARD ACCENTS ---
  {
    category: 'Category Accents',
    token: 'store.community (Budget)',
    name: 'Warm Caramel Brown',
    hex: '#B36B39',
    rgb: '179, 107, 57',
    hsl: '25°, 52%, 46%',
    textContrast: 'White (#FFFFFF)',
    usage: 'Budget Trips community channel icon and badge color',
  },
  {
    category: 'Category Accents',
    token: 'store.community (HiddenGems)',
    name: 'Soft Lavender Violet',
    hex: '#8B5CF6',
    rgb: '139, 92, 246',
    hsl: '258°, 90%, 66%',
    textContrast: 'White (#FFFFFF)',
    usage: 'Hidden Gems community channel badge color',
  },
  {
    category: 'Category Accents',
    token: 'store.community (Itinerary)',
    name: 'Clear Sky Blue',
    hex: '#3B82F6',
    rgb: '59, 130, 246',
    hsl: '217°, 91%, 60%',
    textContrast: 'White (#FFFFFF)',
    usage: 'Itinerary Check community channel badge color',
  },
  {
    category: 'Category Accents',
    token: 'store.community (TravelHacks)',
    name: 'Vibrant Rose Pink',
    hex: '#EC4899',
    rgb: '236, 72, 153',
    hsl: '330°, 81%, 60%',
    textContrast: 'White (#FFFFFF)',
    usage: 'Travel Hacks community channel badge color',
  },
  {
    category: 'Category Accents',
    token: 'store.wallet (Flight)',
    name: 'IndiGo Cobalt Blue',
    hex: '#2563EB',
    rgb: '37, 99, 235',
    hsl: '221°, 83%, 53%',
    textContrast: 'White (#FFFFFF)',
    usage: 'Flight e-ticket card header accent in Travel Wallet',
  },
  {
    category: 'Category Accents',
    token: 'store.wallet (Hotel)',
    name: 'Deep Resort Teal',
    hex: '#0D9488',
    rgb: '13, 148, 136',
    hsl: '175°, 84%, 32%',
    textContrast: 'White (#FFFFFF)',
    usage: 'Hotel reservation voucher accent in Travel Wallet',
  },
  {
    category: 'Category Accents',
    token: 'store.wallet (GovtID)',
    name: 'Official Crimson Red',
    hex: '#DC2626',
    rgb: '220, 38, 38',
    hsl: '0°, 72%, 51%',
    textContrast: 'White (#FFFFFF)',
    usage: 'Govt Aadhaar card verification accent in Travel Wallet',
  },
];

// 1. Generate CSV (UTF-8 BOM for automatic Excel formatting)
function generateCSV() {
  const headers = ['Category', 'Token Name', 'Color Name', 'HEX Code', 'RGB Code', 'HSL Code', 'Recommended Text Contrast', 'Usage & Applied Components'];
  const rows = [headers.map(h => `"${h}"`).join(',')];

  palette.forEach(item => {
    rows.push([
      `"${item.category}"`,
      `"${item.token}"`,
      `"${item.name}"`,
      `"${item.hex}"`,
      `"${item.rgb}"`,
      `"${item.hsl}"`,
      `"${item.textContrast}"`,
      `"${item.usage.replace(/"/g, '""')}"`,
    ].join(','));
  });

  const csvContent = '\uFEFF' + rows.join('\r\n');
  const csvPath = path.join(process.cwd(), 'tavira-colour-codes.csv');
  fs.writeFileSync(csvPath, csvContent, 'utf8');
  console.log(`Generated CSV: ${csvPath}`);
}

// 2. Generate Native OpenXML .XLSX with styled XML and fills
function generateXLSX() {
  const tempDir = path.join(process.cwd(), '.excel_temp');
  if (fs.existsSync(tempDir)) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  fs.mkdirSync(path.join(tempDir, '_rels'), { recursive: true });
  fs.mkdirSync(path.join(tempDir, 'xl', '_rels'), { recursive: true });
  fs.mkdirSync(path.join(tempDir, 'xl', 'worksheets'), { recursive: true });

  // [Content_Types].xml
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;
  fs.writeFileSync(path.join(tempDir, '[Content_Types].xml'), contentTypes);

  // _rels/.rels
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;
  fs.writeFileSync(path.join(tempDir, '_rels', '.rels'), rootRels);

  // xl/_rels/workbook.xml.rels
  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;
  fs.writeFileSync(path.join(tempDir, 'xl', '_rels', 'workbook.xml.rels'), wbRels);

  // xl/workbook.xml
  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <bookViews>
    <workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="14000"/>
  </bookViews>
  <sheets>
    <sheet name="Tavira Colour Codes" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;
  fs.writeFileSync(path.join(tempDir, 'xl', 'workbook.xml'), workbookXml);

  // Generate styles.xml with real fill colors for each swatch!
  // Fills 0 = none, 1 = gray125, 2 = Header Fill (#1C1917), 3..N = palette swatches
  const swatchFills = [];
  palette.forEach(item => {
    // extract 6-char hex
    let hexClean = item.hex.replace('#', '').trim();
    if (hexClean.length > 6) hexClean = hexClean.substring(0, 6);
    if (hexClean.length === 6) {
      swatchFills.push(`FF${hexClean.toUpperCase()}`);
    } else {
      swatchFills.push('FFFFFFFF');
    }
  });

  let fillsXml = `  <fills count="${3 + swatchFills.length}">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <!-- Header fill: Deep Espresso Charcoal -->
    <fill><patternFill patternType="solid"><fgColor rgb="FF1C1917"/><bgColor indexed="64"/></patternFill></fill>\n`;

  swatchFills.forEach((argb) => {
    fillsXml += `    <fill><patternFill patternType="solid"><fgColor rgb="${argb}"/><bgColor indexed="64"/></patternFill></fill>\n`;
  });
  fillsXml += `  </fills>`;

  // Fonts: 0 = regular 11pt, 1 = bold 11pt white (header), 2 = bold 11pt dark
  const fontsXml = `  <fonts count="3">
    <font><sz val="11"/><name val="Segoe UI"/><color rgb="FF1C1917"/></font>
    <font><b/><sz val="11"/><name val="Segoe UI"/><color rgb="FFFFFFFF"/></font>
    <font><b/><sz val="11"/><name val="Segoe UI"/><color rgb="FF1C1917"/></font>
  </fonts>`;

  // Borders: 0 = none, 1 = thin hairline
  const bordersXml = `  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFEAE1D2"/></left>
      <right style="thin"><color rgb="FFEAE1D2"/></right>
      <top style="thin"><color rgb="FFEAE1D2"/></top>
      <bottom style="thin"><color rgb="FFEAE1D2"/></bottom>
      <diagonal/>
    </border>
  </borders>`;

  // cellXfs:
  // 0: default
  // 1: header cell (font 1, fill 2, border 1, center/left)
  // 2: normal data cell (font 0, fill 0, border 1)
  // 3: bold data cell (font 2, fill 0, border 1)
  // 4..(4 + swatchFills.length - 1): swatch cell (font 0/1 depending on contrast, fill (3 + i), border 1)
  let cellXfsXml = `  <cellXfs count="${4 + swatchFills.length}">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center" wrapText="1"/>
    </xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment vertical="center"/>
    </xf>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment vertical="center"/>
    </xf>\n`;

  swatchFills.forEach((argb, idx) => {
    const isWhiteText = palette[idx].textContrast.includes('White');
    const fontId = isWhiteText ? 1 : 2;
    cellXfsXml += `    <xf numFmtId="0" fontId="${fontId}" fillId="${3 + idx}" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center"/>
    </xf>\n`;
  });
  cellXfsXml += `  </cellXfs>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
${fontsXml}
${fillsXml}
${bordersXml}
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
${cellXfsXml}
  <cellStyles count="1">
    <cellStyle name="Normal" xfId="0" builtinId="0"/>
  </cellStyles>
</styleSheet>`;
  fs.writeFileSync(path.join(tempDir, 'xl', 'styles.xml'), stylesXml);

  // xl/worksheets/sheet1.xml
  const colWidths = `  <cols>
    <col min="1" max="1" width="18" customWidth="1"/>
    <col min="2" max="2" width="26" customWidth="1"/>
    <col min="3" max="3" width="28" customWidth="1"/>
    <col min="4" max="4" width="18" customWidth="1"/>
    <col min="5" max="5" width="20" customWidth="1"/>
    <col min="6" max="6" width="20" customWidth="1"/>
    <col min="7" max="7" width="26" customWidth="1"/>
    <col min="8" max="8" width="60" customWidth="1"/>
  </cols>`;

  const headerTitles = [
    'Category',
    'Token Name',
    'Color Name',
    'HEX Swatch & Code',
    'RGB Code',
    'HSL Code',
    'Text Contrast',
    'Usage & Applied Components',
  ];

  let sheetDataXml = '  <sheetData>\n';
  // Row 1: Header
  sheetDataXml += '    <row r="1" ht="28" customHeight="1">\n';
  headerTitles.forEach((t, colIdx) => {
    const colLetter = String.fromCharCode(65 + colIdx);
    sheetDataXml += `      <c r="${colLetter}1" t="inlineStr" s="1"><is><t>${escapeXml(t)}</t></is></c>\n`;
  });
  sheetDataXml += '    </row>\n';

  // Rows 2..N
  palette.forEach((item, rowIdx) => {
    const rNum = rowIdx + 2;
    const swatchStyleId = 4 + rowIdx;

    sheetDataXml += `    <row r="${rNum}" ht="24" customHeight="1">\n`;
    sheetDataXml += `      <c r="A${rNum}" t="inlineStr" s="3"><is><t>${escapeXml(item.category)}</t></is></c>\n`;
    sheetDataXml += `      <c r="B${rNum}" t="inlineStr" s="2"><is><t>${escapeXml(item.token)}</t></is></c>\n`;
    sheetDataXml += `      <c r="C${rNum}" t="inlineStr" s="3"><is><t>${escapeXml(item.name)}</t></is></c>\n`;
    sheetDataXml += `      <c r="D${rNum}" t="inlineStr" s="${swatchStyleId}"><is><t>${escapeXml(item.hex)}</t></is></c>\n`;
    sheetDataXml += `      <c r="E${rNum}" t="inlineStr" s="2"><is><t>${escapeXml(item.rgb)}</t></is></c>\n`;
    sheetDataXml += `      <c r="F${rNum}" t="inlineStr" s="2"><is><t>${escapeXml(item.hsl)}</t></is></c>\n`;
    sheetDataXml += `      <c r="G${rNum}" t="inlineStr" s="2"><is><t>${escapeXml(item.textContrast)}</t></is></c>\n`;
    sheetDataXml += `      <c r="H${rNum}" t="inlineStr" s="2"><is><t>${escapeXml(item.usage)}</t></is></c>\n`;
    sheetDataXml += '    </row>\n';
  });
  sheetDataXml += '  </sheetData>';

  const worksheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheetViews>
    <sheetView tabSelected="1" workbookViewId="0">
      <pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>
    </sheetView>
  </sheetViews>
  <sheetFormatPr defaultRowHeight="20"/>
${colWidths}
${sheetDataXml}
</worksheet>`;
  fs.writeFileSync(path.join(tempDir, 'xl', 'worksheets', 'sheet1.xml'), worksheetXml);

  // Zip the temp directory into tavira-colour-codes.xlsx using PowerShell
  const targetXlsx = path.join(process.cwd(), 'tavira-colour-codes.xlsx');
  if (fs.existsSync(targetXlsx)) fs.unlinkSync(targetXlsx);

  const psScript = `powershell -NoProfile -Command "Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory('${tempDir.replace(/\\/g, '\\\\')}', '${targetXlsx.replace(/\\/g, '\\\\')}')"`;
  execSync(psScript);

  fs.rmSync(tempDir, { recursive: true, force: true });
  console.log(`Generated XLSX: ${targetXlsx}`);
}

function escapeXml(str) {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

generateCSV();
generateXLSX();
