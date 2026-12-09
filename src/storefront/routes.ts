export const productPath = (id:string) => '/products/'+encodeURIComponent(id);
export function routeFromPath(path:string) {
  const clean = path.replace(/\/+$/,'') || '/';
  const found = clean.match(/^\/products\/([^/]+)$/);
  let product:string|null=null;
  try {if(found) product=decodeURIComponent(found[1]);}catch {/* invalid URL */}
  return {view: clean==='/orders' ? 'orders' as const : clean==='/inventory' ? 'inventory' as const : 'storefront' as const,
    product, productPage: !!found, invalid: !['/','/orders','/inventory'].includes(clean) && !found};
}
