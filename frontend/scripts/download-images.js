const fs = require('fs');
const path = require('path');
const https = require('https');

const IMAGES = {
  // Domestic
  'gulmarg': 'https://images.unsplash.com/photo-1595815771614-ade9d652a65d?w=800&q=80',
  'goa': 'https://images.unsplash.com/photo-1512343879784-a960bf40e7f2?w=800&q=80',
  'jaipur-udaipur': 'https://images.unsplash.com/photo-1599661046289-e31897846e41?w=800&q=80',
  'rann-of-kutch': 'https://images.unsplash.com/photo-1609137144813-7d9921338f24?w=800&q=80',
  'ladakh': 'https://images.unsplash.com/photo-1581793745862-99fde7fa73d2?w=800&q=80',
  'manali': 'https://images.unsplash.com/photo-1626621341517-bbf3d9990a23?w=800&q=80',
  'munnar': 'https://images.unsplash.com/photo-1593693397690-362cb9666fc2?w=800&q=80',
  'ooty': 'https://images.unsplash.com/photo-1589182373726-e4f658ab50f0?w=800&q=80',
  'coorg': 'https://images.unsplash.com/photo-1600100397608-f010f443b794?w=800&q=80',
  'cherrapunji': 'https://images.unsplash.com/photo-1506197603052-3cc9c3a201bd?w=800&q=80',
  'wayanad': 'https://images.unsplash.com/photo-1544735716-392fe2489ffa?w=800&q=80',
  'valley-of-flowers': 'https://images.unsplash.com/photo-1464822759023-fed622ff2c3b?w=800&q=80',
  'darjeeling': 'https://images.unsplash.com/photo-1544644181-1484b3fdfc62?w=800&q=80',
  'hampi': 'https://images.unsplash.com/photo-1600100397858-a87754f21db5?w=800&q=80',
  'pondicherry': 'https://images.unsplash.com/photo-1582510003544-4d00b7f74220?w=800&q=80',
  'ziro-valley': 'https://images.unsplash.com/photo-1500534314209-a25ddb2bd429?w=800&q=80',

  // International
  'switzerland': 'https://images.unsplash.com/photo-1530122037265-a5f1f91d3b99?w=800&q=80',
  'dubai': 'https://images.unsplash.com/photo-1512453979798-5ea266f8880c?w=800&q=80',
  'lapland': 'https://images.unsplash.com/photo-1517411032315-54ef2cb783bb?w=800&q=80',
  'phuket': 'https://images.unsplash.com/photo-1589394815804-964ed0be2eb5?w=800&q=80',
  'bali': 'https://images.unsplash.com/photo-1537996194471-e657df975ab4?w=800&q=80',
  'amalfi': 'https://images.unsplash.com/photo-1533105079780-92b9be482077?w=800&q=80',
  'banff': 'https://images.unsplash.com/photo-1503614472-8c93d56e92ce?w=800&q=80',
  'santorini': 'https://images.unsplash.com/photo-1570077188670-e3a8d69ac5ff?w=800&q=80',
  'scotland': 'https://images.unsplash.com/photo-1506377247377-2a5b3b417ebb?w=800&q=80',
  'costa-rica': 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=800&q=80',
  'norway': 'https://images.unsplash.com/photo-1507272931001-fc06c17e4f43?w=800&q=80',
  'kyoto': 'https://images.unsplash.com/photo-1493976040374-85c8e12f0c0e?w=800&q=80',
  'paris': 'https://images.unsplash.com/photo-1502602898657-3e91760cbb34?w=800&q=80',
  'queenstown': 'https://images.unsplash.com/photo-1507699622108-4be3abd695ad?w=800&q=80',
};

const destDir = path.join(__dirname, '..', 'assets', 'destinations');
if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });

function downloadFile(url, dest) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (res.statusCode === 301 || res.statusCode === 302) {
        return downloadFile(res.headers.location, dest).then(resolve).catch(reject);
      }
      if (res.statusCode !== 200) {
        return reject(new Error(`Failed with status ${res.statusCode} for ${url}`));
      }
      const file = fs.createWriteStream(dest);
      res.pipe(file);
      file.on('finish', () => file.close(() => resolve(dest)));
      file.on('error', (err) => {
        fs.unlink(dest, () => reject(err));
      });
    }).on('error', reject);
  });
}

async function run() {
  const entries = Object.entries(IMAGES);
  console.log(`Starting download of ${entries.length} destination images...`);
  for (const [id, url] of entries) {
    const dest = path.join(destDir, `${id}.jpg`);
    try {
      await downloadFile(url, dest);
      console.log(`✓ Downloaded ${id}`);
    } catch (e) {
      console.error(`✗ Error downloading ${id}: ${e.message}`);
    }
  }
  console.log('Finished downloading images!');
}

run();

