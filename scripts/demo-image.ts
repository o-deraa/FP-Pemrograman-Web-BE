import sharp from "sharp";
import { SEED } from "./demo-data";

/**
 * Neutral placeholder photo: muted road surfaces and an abstract parked shape.
 * No faces, no plates, no text. Sharp does not copy EXIF from an SVG, so the
 * new image starts with no metadata at all.
 */
export async function renderPlaceholder(seed: number): Promise<Buffer> {
  let a = (seed ^ SEED) >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const carX = 120 + Math.floor(next() * 420);
  const carY = 360 + Math.floor(next() * 120);
  const tone = 170 + Math.floor(next() * 30);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="720">
    <rect width="960" height="720" fill="#dfe2e4"/>
    <rect y="300" width="960" height="420" fill="#b7bcc0"/>
    <rect y="300" width="960" height="6" fill="#e8eaeb"/>
    <rect y="470" width="960" height="10" fill="#cdd1d4" opacity="0.7"/>
    <rect y="600" width="960" height="10" fill="#cdd1d4" opacity="0.7"/>
    <rect x="${carX}" y="${carY}" width="210" height="120" rx="24" fill="rgb(${tone},${tone},${tone})"/>
    <rect x="${carX + 30}" y="${carY + 22}" width="70" height="46" rx="10" fill="#8d9499"/>
    <rect x="${carX + 118}" y="${carY + 22}" width="60" height="46" rx="10" fill="#8d9499"/>
    <circle cx="${carX + 46}" cy="${carY + 124}" r="17" fill="#5c6165"/>
    <circle cx="${carX + 168}" cy="${carY + 124}" r="17" fill="#5c6165"/>
    <rect x="${carX + 30}" y="${carY + 86}" width="140" height="8" rx="4" fill="#a3a9ad"/>
    <rect x="700" y="330" width="150" height="14" rx="7" fill="#9ea4a8"/>
    <rect x="60" y="640" width="300" height="12" rx="6" fill="#a6abaf"/>
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 82 }).toBuffer();
}
