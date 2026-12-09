import {GARMENT_SIZES, type GarmentSize, type Product} from './catalog.ts';

export type SizeStock = Record<GarmentSize,number>;
export type VariantStock = Record<string,SizeStock>;
type Inventory = Pick<Product,'colorways'|'stockBySize'|'stockByColorway'>;
export const emptySizes=():SizeStock=>({XS:0,S:0,M:0,L:0,XL:0});
const plain=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const count=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>=0&&Number(v)<=9999;
const safeId=(id:unknown):id is string=>typeof id==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id)&&!['constructor','prototype','__proto__'].includes(id);

export function sumVariantStock(product:Pick<Product,'colorways'>,input:unknown):SizeStock {
  if(!Array.isArray(product.colorways)||!product.colorways.length||product.colorways.length>32||!plain(input))throw Error('Invalid color allocation.');
  const ids=product.colorways.map(i=>i.id);
  if(!ids.every(safeId)||new Set(ids).size!==ids.length||ids.length!==Object.keys(input).length)throw Error('Color allocation must cover the current palette.');
  const sums=emptySizes();
  for(const id of ids){
    const row=Object.hasOwn(input,id)?input[id]:null;
    if(!plain(row)||Object.keys(row).length!==GARMENT_SIZES.length)throw Error('Each color needs a count for every size.');
    for(const s of GARMENT_SIZES){
      const v=row[s];if(!Object.hasOwn(row,s)||!count(v)||sums[s]+v>9999)throw Error('Invalid physical stock count.');
      sums[s]+=v;
    }
  }
  return sums;
}
export function validateAllocation(p:Inventory,rows:unknown):asserts rows is VariantStock {
  const sums=sumVariantStock(p,rows);
  if(!p.stockBySize||GARMENT_SIZES.some(s=>sums[s]!==p.stockBySize[s]))throw Error('Color counts must match the current physical total for each size.');
}
export function hasAllocatedStock(p:Inventory):boolean{
  try {validateAllocation(p,p.stockByColorway);return true;}catch{return false;}
}
export function readVariantStock(p:Inventory,colorId:string,size:GarmentSize):number{
  return hasAllocatedStock(p)&&safeId(colorId)&&Object.hasOwn(p.stockByColorway!,colorId)?p.stockByColorway![colorId][size]??0:0;
}
/** Apply to the product snapshot read inside the caller's Firestore transaction. */
export function adjustVariantStock(p:Inventory,colorId:string,size:GarmentSize,delta:number):{stockByColorway:VariantStock;stockBySize:SizeStock} {
  validateAllocation(p,p.stockByColorway);
  if(!Number.isSafeInteger(delta)||delta===0||!safeId(colorId)||!Object.hasOwn(p.stockByColorway,colorId)||!GARMENT_SIZES.includes(size)) throw Error('Invalid stock adjustment.');
  const value=p.stockByColorway[colorId][size]+delta;
  const stockByColorway={...p.stockByColorway,[colorId]:{...p.stockByColorway[colorId],[size]:value}};
  return {stockByColorway,stockBySize:sumVariantStock(p,stockByColorway)};
}
