import { GARMENT_SIZES, type GarmentSize, type Product } from '../data/catalog';
import type { CartItem } from '../types';
import { readVariantStock } from '../data/variantStock';

export const BAG_KEY = 'soraia.bag.v1';
export const MAX_QTY = 20;
export const MAX_LINES = 25;
const MAX_AGE = 30 * 24 * 60 * 60 * 1000;
type SavedLine = Pick<CartItem,'productId'|'colorwayId'|'size'|'quantity'>;
const idOk = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9][\w-]{0,119}$/.test(v);

export function savedLines(text: string | null, now = Date.now()): SavedLine[] {
  if (!text || text.length > 30000) return [];
  try {
    const data = JSON.parse(text);
    if (data?.v!==1 || !Number.isSafeInteger(data.at) || data.at>now || now-data.at>MAX_AGE ||
        !Array.isArray(data.items) || data.items.length > MAX_LINES) return [];
    return data.items.flatMap((x: Partial<SavedLine> | null) =>
      x && idOk(x.productId) && idOk(x.colorwayId) && GARMENT_SIZES.includes(x.size as GarmentSize) &&
      Number.isSafeInteger(x.quantity) && x.quantity!>0 && x.quantity!<=MAX_QTY
      ? [{productId:x.productId,colorwayId:x.colorwayId,size:x.size!,quantity:x.quantity!}] : []);
  } catch { return []; }
}

export function restoreBag(lines: SavedLine[], products: Product[]): CartItem[] {
  const productsById = new Map(products.map(p => [p.id,p]));
  const restored = new Map<string, CartItem>();
  for (const line of lines) {
    const p=productsById.get(line.productId), color=p?.colorways.find(c=>c.id===line.colorwayId);
    if (!p || !color || !Number.isFinite(p.priceUsd) || p.priceUsd<0) continue;
    const available = readVariantStock(p,color.id,line.size);
    const key=JSON.stringify([p.id,line.size,color.id]);
    const quantity = Math.min(MAX_QTY, available,(restored.get(key)?.quantity??0)+line.quantity);
    if (quantity < 1 || !Number.isSafeInteger(quantity)) continue;
    restored.set(key,{productId:p.id,sku:p.sku,name:p.name,imageUrl:p.imageUrl,size:line.size,
      colorwayId:color.id,colorwayName:color.name,colorwayHex:color.hex,colorwayFilter:color.filter,
      unitPriceUsd:p.priceUsd,weightGrams:p.weightGrams,quantity});
  }
  return [...restored.values()];
}

export function bagPayload(items:CartItem[], now=Date.now()) {
  return JSON.stringify({v:1,at:now,items:items.slice(0,MAX_LINES).map(({productId,size,colorwayId,quantity}) =>
    ({productId,size,colorwayId,quantity}))});
}
