import {test} from 'node:test';
import assert from 'node:assert/strict';
import {INITIAL_CATALOG} from '../src/data/catalog.ts';
import {bagPayload,restoreBag,savedLines} from '../src/storefront/cart-storage.ts';
import {commercePolicyReady} from '../src/storefront/commerce-settings.ts';
import {routeFromPath,productPath} from '../src/storefront/routes.ts';

const p=INITIAL_CATALOG[0], c=p.colorways[0],line={productId:p.id,colorwayId:c.id,size:'M' as const,quantity:1},at=20_000_000_000;
test('bag restores only current color inventory and authoritative product details',()=>{
 const data=JSON.stringify({v:1,at,items:[{...line,quantity:20,unitPriceUsd:0.01,email:'not-persisted'},line,
 {...line,id:'bad',size:'4XL'},{...line,quantity:-1},{...line,colorwayId:'missing'}]});
 const result=restoreBag(savedLines(data,at),[p]);assert.equal(result.length,1);
 assert.equal(result[0].quantity,p.stockByColorway![c.id].M);assert.equal(result[0].unitPriceUsd,p.priceUsd);
 const payload=JSON.parse(bagPayload(result,at));assert.deepEqual(Object.keys(payload.items[0]).sort(),['colorwayId','productId','quantity','size']);
 assert.deepEqual(restoreBag([line],[{...p,stockByColorway:undefined}]),[]);
});
test('invalid, oversized, expired and future bags ignored',()=>{
 for(const raw of ['x','[]','x'.repeat(40000),JSON.stringify({v:1,at:0,items:[line]}),JSON.stringify({v:1,at:at+1,items:[line]})])assert.deepEqual(savedLines(raw,at),[]);
});
test('commerce gate requires reviewed real operator, contact and policies',()=>{
 const env={VITE_PRIVACY_OPERATOR:'Test merchant',VITE_PRIVACY_EMAIL:'privacy@example.test',VITE_PRIVACY_RETENTION_NOTICE:'Fixture retention.',
 VITE_STORE_SUPPORT_EMAIL:'support@example.test',VITE_STORE_ADDRESS:'Test address',VITE_STORE_PHONE:'+1 555 010 0000',VITE_STORE_SHIPPING_NOTICE:'Fixture shipping.',VITE_STORE_RETURNS_NOTICE:'Fixture returns.',VITE_COMMERCE_POLICIES_REVIEWED:'1'};
 assert.equal(commercePolicyReady({}),false);assert.equal(commercePolicyReady(env),true);
 for(const key of Object.keys(env))assert.equal(commercePolicyReady({...env,[key]:''}),false,key);
});
test('product and order deep links decode safely',()=>{
 assert.equal(routeFromPath(productPath(p.id)).product,p.id);
 assert.equal(routeFromPath('/orders/').view,'orders');assert.equal(routeFromPath('/products/%F0%GG').product,null);
});
