export const METRICS = ['showroom_view', 'garment_inspection', 'item_added'] as const;
export type Metric = (typeof METRICS)[number];
export const isMetric = (v: unknown): v is Metric => METRICS.some(metric => metric === v);
