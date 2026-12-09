import {METRICS} from '../src/privacy/events.ts';
import {page} from './pages.ts';
import {metricsFor,today} from './analytics.ts';
import type {Settings} from './routes.ts';

export async function analyticsView(cfg:Settings) {
  const store=metricsFor(cfg);
  const rows=store?await store.recent(today()):[];
  const content=!store?'<p>Measurement is disabled. No events are being collected.</p>':rows.length===0?'<p>No opted-in events in the last 30 days.</p>':
    '<table><caption>Storefront events by UTC date</caption><thead><tr><th scope="col">Date</th><th scope="col">Showroom views</th><th scope="col">Garment inspections</th><th scope="col">Items added</th></tr></thead><tbody>'+
    rows.map(r=>'<tr><th scope="row">'+new Date(r.day*86400000).toISOString().slice(0,10)+'</th>'+METRICS.map(k=>'<td>'+Number(r[k])+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
  return page('Store analytics','<section><small>Last 30 days · UTC</small><h1>Store analytics</h1><p>Counts reflect actions by visitors who allowed measurement. They are not unique people, paid orders or conversion rates.</p>'+content+'<p><a href="/admin/settings">Back to Settings</a></p></section>');
}
