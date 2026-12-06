import type { CurrencyCode, GarmentSize } from './data/catalog';

export type ActiveView = 'storefront' | 'orders' | 'inventory';

export interface CartItem {
  productId: string;
  sku: string;
  name: string;
  imageUrl: string;
  size: GarmentSize;
  colorwayId: string;
  colorwayName: string;
  colorwayHex: string;
  colorwayFilter: string;
  unitPriceUsd: number;
  weightGrams: number;
  quantity: number;
}

export interface ShippingAddress {
  line1: string;
  city: string;
  postalCode: string;
  countryCode: string;
  countryName: string;
}

export interface CarrierRate {
  id: 'dhl_express' | 'fedex_priority' | 'ups_expedited';
  carrier: 'DHL Express' | 'FedEx' | 'UPS';
  serviceName: string;
  etaDays: string;
  priceUsd: number;
  priceLocal: number;
  dutyUsd: number;
  dutyLocal: number;
  freeApplied: boolean;
  trackingPrefix: string;
}

export interface ShippingQuoteResponse {
  countryCode: string;
  countryName: string;
  postalCode: string;
  currency: CurrencyCode;
  fxRate: number;
  totalWeightGrams: number;
  subtotalLocal: number;
  freeShippingThresholdLocal: number;
  rates: CarrierRate[];
}

export interface PaymentConfig {
  stripeMode: 'live' | 'sandbox';
  paypalMode: 'live' | 'sandbox';
  freeShippingThresholdUsd: number;
}

export type OrderStatus = 'confirmed' | 'packed' | 'shipped' | 'delivered';

export interface OrderLineItem {
  productId: string;
  sku: string;
  name: string;
  size: GarmentSize;
  colorwayName: string;
  quantity: number;
  unitPriceLocal: number;
  imageUrl: string;
}

export interface OrderRecord {
  id: string;
  orderNumber: string;
  userId: string;
  customerEmail: string;
  customerName: string;
  shippingAddress: ShippingAddress;
  carrierName: string;
  trackingCode: string;
  currency: CurrencyCode;
  subtotalLocal: number;
  shippingLocal: number;
  dutyLocal: number;
  totalLocal: number;
  paymentProvider: 'stripe' | 'paypal';
  paymentMode: 'live' | 'sandbox';
  paymentReference: string;
  status: OrderStatus;
  items: OrderLineItem[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface InventoryLogRecord {
  id: string;
  productId: string;
  productName: string;
  size: GarmentSize;
  delta: number;
  newStock: number;
  reason: 'order_purchase' | 'admin_adjust' | 'admin_restock';
  actorUid: string;
  actorEmail: string;
  createdAt?: unknown;
}
