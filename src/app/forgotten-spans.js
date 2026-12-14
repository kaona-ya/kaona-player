// « Tes classiques oubliés » by period (Lucas, 3 Nov.: not the same songs every time): what he played a lot two months
// ago, six months ago, a year ago, or further back, and not since. Home's
// card takes one period a day; the page lets him pick (top-view.js).
import { t as tr } from './i18n.js';

export const SPAN_KEYS = ['2m', '6m', '1y', 'ever'];
export const SPANS = () => SPAN_KEYS.map((k) => [k, tr('topView.span.' + k)]);
export const spanOfDay = (now = Date.now()) => SPAN_KEYS[Math.floor(now / 86400000) % SPAN_KEYS.length];
export const spanLabel = (key) => tr('topView.span.' + (SPAN_KEYS.includes(key) ? key : 'ever'));
