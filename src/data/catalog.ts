export type GarmentSize = 'XS' | 'S' | 'M' | 'L' | 'XL';
export type GarmentCategory = 'Knitwear' | 'Jersey' | 'Outerwear';
export type CurrencyCode = 'USD' | 'EUR' | 'GBP' | 'JPY' | 'CAD' | 'AUD';

export interface GarmentColorway {
  id: string;
  name: string;
  hex: string;
  /** True when this colorway matches the original studio photograph without recoloring */
  isOriginal?: boolean;
  /** Target RGB dye color used by the canvas fabric shader (keeps wooden hanger natural) */
  dyeHex?: string;
  /** Legacy fallback CSS filter */
  filter: string;
}

export interface SizeMeasurement {
  chestCm: number;
  lengthCm: number;
  shoulderCm: number;
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  category: GarmentCategory;
  priceUsd: number;
  weightGrams: number;
  fabric: string;
  gsm: number;
  origin: string;
  fitNotes: string;
  careNote: string;
  backDetailTitle: string;
  backDetailNotes: string;
  imageUrl: string;
  /** Normalized Y (0..1) where metal hook + wooden hanger ends before garment shoulders */
  hangerEndY: number;
  /** Average luminance (0..255) of the original garment cloth for accurate dye recoloring */
  baseClothLum: number;
  colorways: GarmentColorway[];
  measurements: Record<GarmentSize, SizeMeasurement>;
  stockBySize: Record<GarmentSize, number>;
  /** Absent on legacy stock. Staff must explicitly allocate before checkout. */
  stockByColorway?: Record<string, Record<GarmentSize, number>>;
  sortOrder: number;
}

export const GARMENT_SIZES: GarmentSize[] = ['XS', 'S', 'M', 'L', 'XL'];

export const SUPPORTED_CURRENCIES: {
  code: CurrencyCode;
  symbol: string;
  label: string;
  zeroDecimal?: boolean;
}[] = [
  { code: 'USD', symbol: '$', label: 'US Dollar' },
  { code: 'EUR', symbol: '€', label: 'Euro' },
  { code: 'GBP', symbol: '£', label: 'British Pound' },
  { code: 'JPY', symbol: '¥', label: 'Japanese Yen', zeroDecimal: true },
  { code: 'CAD', symbol: 'C$', label: 'Canadian Dollar' },
  { code: 'AUD', symbol: 'A$', label: 'Australian Dollar' },
];

export const BASELINE_FX_RATES: Record<CurrencyCode, number> = {
  USD: 1.0,
  EUR: 0.92,
  GBP: 0.79,
  JPY: 154.5,
  CAD: 1.38,
  AUD: 1.53,
};

const EXAMPLE_CATALOG: Product[] = [
  {
    id: 'merino-ribbed-crew',
    sku: 'SOR-KN-01',
    name: 'Fine-Gauge Merino Crewneck',
    category: 'Knitwear',
    priceUsd: 185,
    weightGrams: 460,
    fabric: '100% Extra-Fine Australian Merino Wool',
    gsm: 340,
    origin: 'Knitted in Biella, Italy',
    fitNotes: 'Relaxed shoulder line with tubular rib collar and linked cuffs.',
    careNote: 'Cold hand wash flat dry or gentle wool cycle.',
    backDetailTitle: 'Full-Fashioned Saddle Back Seam',
    backDetailNotes:
      'Zero-waste whole-garment back yoke with hand-linked neck tape and 2x2 double-folded rib hem for lasting structure.',
    imageUrl: '/src/assets/images/cutouts/merino_crewneck.webp',
    hangerEndY: 0.165,
    baseClothLum: 162,
    colorways: [
      { id: 'oatmeal', name: 'Oatmeal Heather', hex: '#BFB5A4', isOriginal: true, filter: 'none' },
      { id: 'cobalt', name: 'Cobalt Knit', hex: '#284CC2', dyeHex: '#284CC2', filter: 'none' },
      { id: 'terracotta', name: 'Burnt Sienna', hex: '#C2532C', dyeHex: '#C2532C', filter: 'none' },
      { id: 'pine', name: 'Alpine Pine', hex: '#2C4A3B', dyeHex: '#2C4A3B', filter: 'none' },
      { id: 'charcoal', name: 'Graphite Ink', hex: '#2B2C2F', dyeHex: '#2B2C2F', filter: 'none' },
    ],
    measurements: {
      XS: { chestCm: 102, lengthCm: 64, shoulderCm: 45 },
      S: { chestCm: 108, lengthCm: 66, shoulderCm: 47 },
      M: { chestCm: 114, lengthCm: 69, shoulderCm: 49 },
      L: { chestCm: 120, lengthCm: 71, shoulderCm: 51 },
      XL: { chestCm: 126, lengthCm: 74, shoulderCm: 53 },
    },
    stockBySize: { XS: 4, S: 9, M: 7, L: 3, XL: 5 },
    sortOrder: 1,
  },
  {
    id: 'loopback-fleece-hoodie',
    sku: 'SOR-JS-02',
    name: 'Heavyweight Loopback Hoodie',
    category: 'Jersey',
    priceUsd: 165,
    weightGrams: 720,
    fabric: '100% Organic Loopwheel Cotton',
    gsm: 480,
    origin: 'Milled in Wakayama, Japan',
    fitNotes: 'Boxy studio drape with double-lined hood and cross-grain side panels.',
    careNote: 'Machine wash cold inside-out; line dry.',
    backDetailTitle: 'Cross-Grain Back & Double Hood',
    backDetailNotes:
      'Cut on the cross grain to eliminate vertical shrinkage, finished with flatlock reinforcement stitching along the shoulder seam.',
    imageUrl: '/src/assets/images/cutouts/loopback_hoodie.webp',
    hangerEndY: 0.195,
    baseClothLum: 148,
    colorways: [
      { id: 'stone-grey', name: 'Heather Stone', hex: '#949593', isOriginal: true, filter: 'none' },
      { id: 'ink-black', name: 'Obsidian Wash', hex: '#242528', dyeHex: '#242528', filter: 'none' },
      { id: 'cobalt', name: 'Electric Indigo', hex: '#2948B8', dyeHex: '#2948B8', filter: 'none' },
      { id: 'sage', name: 'Eucalyptus Sage', hex: '#637A67', dyeHex: '#637A67', filter: 'none' },
      { id: 'burgundy', name: 'Oxblood Fleece', hex: '#6E2A33', dyeHex: '#6E2A33', filter: 'none' },
    ],
    measurements: {
      XS: { chestCm: 112, lengthCm: 65, shoulderCm: 50 },
      S: { chestCm: 118, lengthCm: 67, shoulderCm: 52 },
      M: { chestCm: 124, lengthCm: 70, shoulderCm: 54 },
      L: { chestCm: 130, lengthCm: 72, shoulderCm: 56 },
      XL: { chestCm: 136, lengthCm: 75, shoulderCm: 58 },
    },
    stockBySize: { XS: 6, S: 8, M: 5, L: 2, XL: 4 },
    sortOrder: 2,
  },
  {
    id: 'supima-boxy-tee',
    sku: 'SOR-JS-03',
    name: 'Supima Heavy Boxy Tee',
    category: 'Jersey',
    priceUsd: 78,
    weightGrams: 290,
    fabric: '100% Long-Staple Supima Cotton',
    gsm: 285,
    origin: 'Sewn in Porto, Portugal',
    fitNotes: 'Slightly cropped architectural silhouette with high 2.5cm ribbed mock collar.',
    careNote: 'Machine wash cold with similar colors.',
    backDetailTitle: 'Single-Needle Twin Yoke Back',
    backDetailNotes:
      'Clean uninterrupted back drape with internal herringbone neck binding and subtle tonal studio specification stamp at inner nape.',
    imageUrl: '/src/assets/images/cutouts/boxy_tee.webp',
    hangerEndY: 0.16,
    baseClothLum: 234,
    colorways: [
      { id: 'chalk', name: 'Chalk White', hex: '#F2EFE9', isOriginal: true, filter: 'none' },
      { id: 'cobalt', name: 'Ultramarine Blue', hex: '#1E46D9', dyeHex: '#1E46D9', filter: 'none' },
      { id: 'tangerine', name: 'Studio Terracotta', hex: '#DC5B1E', dyeHex: '#DC5B1E', filter: 'none' },
      { id: 'forest', name: 'Cypress Green', hex: '#234D38', dyeHex: '#234D38', filter: 'none' },
      { id: 'onyx', name: 'Carbon Black', hex: '#222326', dyeHex: '#222326', filter: 'none' },
    ],
    measurements: {
      XS: { chestCm: 106, lengthCm: 65, shoulderCm: 48 },
      S: { chestCm: 112, lengthCm: 68, shoulderCm: 50 },
      M: { chestCm: 118, lengthCm: 70, shoulderCm: 52 },
      L: { chestCm: 124, lengthCm: 73, shoulderCm: 54 },
      XL: { chestCm: 130, lengthCm: 75, shoulderCm: 56 },
    },
    stockBySize: { XS: 11, S: 14, M: 9, L: 6, XL: 3 },
    sortOrder: 3,
  },
  {
    id: 'brushed-alpaca-cardigan',
    sku: 'SOR-KN-04',
    name: 'Brushed Alpaca Cardigan',
    category: 'Knitwear',
    priceUsd: 240,
    weightGrams: 540,
    fabric: '78% Peruvian Baby Alpaca · 22% Merino',
    gsm: 410,
    origin: 'Knitted in Lima, Peru',
    fitNotes: 'Softly brushed halo knit with five genuine matte horn buttons.',
    careNote: 'Air after wear; dry clean or cold wool hand wash.',
    backDetailTitle: 'Brushed Halo Back & Rib Placket',
    backDetailNotes:
      'Double-brushed loft traps warmth without weight; reinforced interior shoulder tape prevents hanger stretching.',
    imageUrl: '/src/assets/images/cutouts/alpaca_cardigan.webp',
    hangerEndY: 0.165,
    baseClothLum: 92,
    colorways: [
      { id: 'moss', name: 'Moss Olive', hex: '#5E623F', isOriginal: true, filter: 'none' },
      { id: 'camel', name: 'Toasted Camel', hex: '#A87D51', dyeHex: '#A87D51', filter: 'none' },
      { id: 'fjord', name: 'Deep Fjord', hex: '#2C4D5C', dyeHex: '#2C4D5C', filter: 'none' },
      { id: 'merlot', name: 'Mulberry Knit', hex: '#6B2C38', dyeHex: '#6B2C38', filter: 'none' },
      { id: 'espresso', name: 'Espresso Charcoal', hex: '#2E2926', dyeHex: '#2E2926', filter: 'none' },
    ],
    measurements: {
      XS: { chestCm: 106, lengthCm: 63, shoulderCm: 45 },
      S: { chestCm: 112, lengthCm: 65, shoulderCm: 47 },
      M: { chestCm: 118, lengthCm: 68, shoulderCm: 49 },
      L: { chestCm: 124, lengthCm: 70, shoulderCm: 51 },
      XL: { chestCm: 130, lengthCm: 72, shoulderCm: 53 },
    },
    stockBySize: { XS: 3, S: 6, M: 4, L: 2, XL: 0 },
    sortOrder: 4,
  },
  {
    id: 'washed-poplin-overshirt',
    sku: 'SOR-OW-05',
    name: 'Washed Poplin Overshirt',
    category: 'Outerwear',
    priceUsd: 210,
    weightGrams: 510,
    fabric: '100% High-Density Japanese Cotton Twill',
    gsm: 315,
    origin: 'Tailored in Okayama, Japan',
    fitNotes: 'Structured shirt-jacket cut for layering over tees or fine knits.',
    careNote: 'Machine wash cold gentle; warm steam iron.',
    backDetailTitle: 'Inverted Center Box Pleat',
    backDetailNotes:
      'Two-piece split back yoke with a crisp center box pleat for effortless shoulder mobility and clean tailored drape.',
    imageUrl: '/src/assets/images/cutouts/poplin_overshirt.webp',
    hangerEndY: 0.145,
    baseClothLum: 86,
    colorways: [
      { id: 'slate-navy', name: 'Slate Navy', hex: '#3D4856', isOriginal: true, filter: 'none' },
      { id: 'olive-drab', name: 'Field Olive', hex: '#4B5440', dyeHex: '#4B5440', filter: 'none' },
      { id: 'sandstone', name: 'Washed Sand', hex: '#B5A894', dyeHex: '#B5A894', filter: 'none' },
      { id: 'rust', name: 'Clay Ochre', hex: '#9A4B33', dyeHex: '#9A4B33', filter: 'none' },
      { id: 'carbon', name: 'Carbon Wash', hex: '#262729', dyeHex: '#262729', filter: 'none' },
    ],
    measurements: {
      XS: { chestCm: 110, lengthCm: 70, shoulderCm: 46 },
      S: { chestCm: 116, lengthCm: 72, shoulderCm: 48 },
      M: { chestCm: 122, lengthCm: 74, shoulderCm: 50 },
      L: { chestCm: 128, lengthCm: 76, shoulderCm: 52 },
      XL: { chestCm: 134, lengthCm: 78, shoulderCm: 54 },
    },
    stockBySize: { XS: 5, S: 7, M: 8, L: 4, XL: 2 },
    sortOrder: 5,
  },
  {
    id: 'cashmere-rib-turtleneck',
    sku: 'SOR-KN-06',
    name: 'Ribbed Cashmere Turtleneck',
    category: 'Knitwear',
    priceUsd: 295,
    weightGrams: 520,
    fabric: '100% Grade-A Inner Mongolian Cashmere',
    gsm: 390,
    origin: 'Knitted in Hawick, Scotland',
    fitNotes: 'Architectural 5-gauge fisherman rib with structured fold-over collar.',
    careNote: 'Cold hand wash with cashmere shampoo; dry flat.',
    backDetailTitle: 'Continuous 5-Gauge Vertical Rib',
    backDetailNotes:
      'Fully fashioned back raglan shaping maintains uninterrupted rib columns from folded collar down to the hem.',
    imageUrl: '/src/assets/images/cutouts/cashmere_turtleneck.webp',
    hangerEndY: 0.145,
    baseClothLum: 58,
    colorways: [
      { id: 'espresso', name: 'Espresso Charcoal', hex: '#2E2A27', isOriginal: true, filter: 'none' },
      { id: 'ivory', name: 'Chalk Cashmere', hex: '#DDD6C9', dyeHex: '#DDD6C9', filter: 'none' },
      { id: 'navy', name: 'Midnight Indigo', hex: '#233252', dyeHex: '#233252', filter: 'none' },
      { id: 'camel', name: 'Warm Vicuña', hex: '#9D7552', dyeHex: '#9D7552', filter: 'none' },
      { id: 'crimson', name: 'Deep Garnet', hex: '#752530', dyeHex: '#752530', filter: 'none' },
    ],
    measurements: {
      XS: { chestCm: 100, lengthCm: 63, shoulderCm: 44 },
      S: { chestCm: 106, lengthCm: 65, shoulderCm: 46 },
      M: { chestCm: 112, lengthCm: 68, shoulderCm: 48 },
      L: { chestCm: 118, lengthCm: 70, shoulderCm: 50 },
      XL: { chestCm: 124, lengthCm: 73, shoulderCm: 52 },
    },
    stockBySize: { XS: 2, S: 5, M: 6, L: 3, XL: 2 },
    sortOrder: 6,
  },
];

// These are synthetic showroom/demo counts only; never hydrate real inventory from them.
export const INITIAL_CATALOG:Product[]=EXAMPLE_CATALOG.map(p=>({...p,stockByColorway:Object.fromEntries(p.colorways.map((c,i)=>[c.id,Object.fromEntries(GARMENT_SIZES.map(s=>[s,Math.floor(p.stockBySize[s]/p.colorways.length)+(i<p.stockBySize[s]%p.colorways.length?1:0)])) as Record<GarmentSize,number>]))}));

export interface CountryShippingProfile {
  code: string;
  name: string;
  zone: 'domestic' | 'eu' | 'uk' | 'apac' | 'americas' | 'row';
  dutyRate: number;
  dutyThresholdUsd: number;
  baseCurrency: CurrencyCode;
}

export const SHIPPING_COUNTRIES: CountryShippingProfile[] = [
  { code: 'US', name: 'United States', zone: 'domestic', dutyRate: 0.0, dutyThresholdUsd: 800, baseCurrency: 'USD' },
  { code: 'CA', name: 'Canada', zone: 'americas', dutyRate: 0.05, dutyThresholdUsd: 150, baseCurrency: 'CAD' },
  { code: 'GB', name: 'United Kingdom', zone: 'uk', dutyRate: 0.12, dutyThresholdUsd: 170, baseCurrency: 'GBP' },
  { code: 'DE', name: 'Germany', zone: 'eu', dutyRate: 0.14, dutyThresholdUsd: 165, baseCurrency: 'EUR' },
  { code: 'FR', name: 'France', zone: 'eu', dutyRate: 0.14, dutyThresholdUsd: 165, baseCurrency: 'EUR' },
  { code: 'DK', name: 'Denmark', zone: 'eu', dutyRate: 0.15, dutyThresholdUsd: 165, baseCurrency: 'EUR' },
  { code: 'JP', name: 'Japan', zone: 'apac', dutyRate: 0.10, dutyThresholdUsd: 110, baseCurrency: 'JPY' },
  { code: 'AU', name: 'Australia', zone: 'apac', dutyRate: 0.10, dutyThresholdUsd: 650, baseCurrency: 'AUD' },
  { code: 'SG', name: 'Singapore', zone: 'apac', dutyRate: 0.09, dutyThresholdUsd: 290, baseCurrency: 'USD' },
  { code: 'CH', name: 'Switzerland', zone: 'eu', dutyRate: 0.08, dutyThresholdUsd: 70, baseCurrency: 'EUR' },
];

export const FREE_SHIPPING_THRESHOLD_USD = 280;
