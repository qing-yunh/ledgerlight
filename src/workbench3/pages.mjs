
import { appPage } from './review.mjs';
import { endPage, loanPage, payoutPage } from './loan-pages.mjs';
import { infoPage } from './info-pages.mjs';

const ONE_APP = { app: appPage, payout: payoutPage, loan: loanPage, end: endPage };

export function renderPage(W, parts, h) {
  if (Object.hasOwn(ONE_APP, parts[0])) {
    if (!W.current) return h.noScenario();
    if (!W.state()) return h.unreadableOpen();
    return ONE_APP[parts[0]](W, decodeURIComponent(parts[1] ?? ''), h);
  }
  if (parts[0] === 'policy' || parts[0] === 'data') return infoPage(parts[0], h.takeFlash() + h.noticeHtml());
  return `<main><div class="wrap">${h.takeFlash()}${h.noticeHtml()}
    <h1 style="margin-top:6px">Page not found</h1>
    <p class="meta" role="status">There is no page at this address.</p>
    <p><a class="btn btn-quiet btn-sm" href="#/queue">Back to the work queue</a></p>
  </div></main>`;
}
