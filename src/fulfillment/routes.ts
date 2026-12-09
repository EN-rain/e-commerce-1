import type {Express} from 'express';
import type {Firestore} from 'firebase-admin/firestore';
import {getSoraiaFirestore,requireStockStaff} from '../../studio/firebaseRuntime.ts';
import {makeOrderNotice} from './notices.ts';
export const validOrderId=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,140}$/.test(s);
export const validTracking=(s:unknown):s is string=>typeof s==='string'&&/^[a-z\d][a-z\d -]{4,68}[a-z\d]$/i.test(s);
type ShipStatus='packed'|'shipped'|'delivered';
type Input={status:ShipStatus;trackingCode?:string};
class TransitionError extends Error {constructor(public statusCode:number,message:string){super(message)}}
export function checkTransition(current:Record<string,any>,input:Input){
 const expected:Record<string,string>={confirmed:'packed',packed:'shipped',shipped:'delivered'};
 if(!Object.values(expected).includes(input.status))throw new TransitionError(400,'Unknown dispatch state.');
 if(current.status===input.status){if(input.status==='shipped'&&input.trackingCode!==current.trackingCode)throw new TransitionError(409,'Shipment tracking differs.');return false}
 if(expected[current.status]!==input.status)throw new TransitionError(409,'Order has changed. Refresh the dispatch queue.');
 if(input.status==='shipped'&&!validTracking(input.trackingCode))throw new TransitionError(400,'Enter the tracking number from the actual carrier label.');
 return true;
}
export async function changeDispatch(db:Firestore,uid:string,id:string,input:Input){
 const order=db.doc('orders/'+id),staff=db.doc('admins/'+uid),session=db.doc('checkoutSessions/'+id);
 await db.runTransaction(async tx=>{
  const [auth,o,s]=await tx.getAll(staff,order,session);
  if(!auth.exists)throw new TransitionError(403,'Staff access required.');
  if(!o.exists||!s.exists)throw new TransitionError(404,'Verified checkout order not found.');
  const data=o.data()!; if(s.data()?.state!=='confirmed')throw new TransitionError(409,'This order is not available for dispatch.');
  if(!checkTransition(data,input))return;
  const stamp=new Date();
  tx.update(order,{status:input.status,updatedAt:stamp,...(input.status==='shipped'?{trackingCode:input.trackingCode}:{} )});
  tx.create(db.doc('fulfillmentAudit/'+id+'_'+input.status),{orderId:id,status:input.status,actorUid:uid,at:stamp});
  if(input.status==='shipped'){const mail=makeOrderNotice(id,'shipped',data.customerEmail);tx.create(db.doc('mailOutbox/'+mail.id),mail.data)}
 });
}
export function mountFulfillment(app:Express){
 app.post('/api/fulfillment/orders/:id/status',async(req,res)=>{
  try{
   const staff=await requireStockStaff(req),id=req.params.id;if(!validOrderId(id))throw new TransitionError(400,'Invalid order number.');
   const body=req.body||{};await changeDispatch(await getSoraiaFirestore(),staff.uid,id,{status:body.status,trackingCode:typeof body.trackingCode==='string'?body.trackingCode.trim():undefined});res.set('Cache-Control','no-store').sendStatus(204);
  }catch(e:any){const status=e?.statusCode??e?.status;const code=[400,401,403,404,409,429,503].includes(status)?status:503;res.status(code).json({error:e instanceof TransitionError?e.message:code===401||code===403?'Staff access required.':'Fulfillment is unavailable.'});}
 });
}
