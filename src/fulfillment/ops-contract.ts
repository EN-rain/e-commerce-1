// Read-only staff views, with no address, email, payment reference, job payload or label URL.
export const OPS_VIEWS={
  payments:{label:'Payment alerts',hint:'Latest recorded exceptions, not a count of unresolved cases. Match the order with the payment provider and private checkout record. Do not dispatch an order on hold.'},
  mailReview:{label:'Receipts needing review',hint:'Check the email provider and the private job before retrying. An accepted message is not proof of inbox delivery.'},
  mailLate:{label:'Overdue receipt work',hint:'Due for at least 15 minutes. Check the dispatch worker schedule and sending domain; do not blindly send a second receipt.'},
  taxReview:{label:'Tax records needing review',hint:'Check the original sale and any reversal with the merchant’s accounting records before retrying.'},
  taxLate:{label:'Overdue tax work',hint:'Due for at least 15 minutes. Check the tax worker schedule and configuration.'},
  labelReview:{label:'Uncertain label purchases',hint:'Check the carrier portal before buying again or handing over a parcel. This screen cannot purchase postage.'},
  labelReserved:{label:'Label purchases awaiting confirmation',hint:'A reservation can be an in-flight purchase, not a failure. Check the carrier portal if it persists; do not buy another label.'},
} as const;
export type OpsView=keyof typeof OPS_VIEWS;
export type OpsEntry={reference:string|null; summary:string; at:number|null};
export type OpsPage={view:OpsView; checkedAt:number; entries:OpsEntry[]; next:string|null; more:boolean};
export const isOpsView=(v:unknown):v is OpsView=>typeof v==='string'&&Object.hasOwn(OPS_VIEWS,v);
