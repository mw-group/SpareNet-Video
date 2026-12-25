// The notice required by the Act on Specified Commercial Transactions, in the same shape as the other legal
// pages. The Japanese text is the original; the others are translations for reading.

import type { LegalDoc, LegalLang } from './types';

export const TOKUSHOHO: Record<LegalLang, LegalDoc> = {
  ja: {
    title: '特定商取引法に基づく表記',
    intro: [],
    sections: [
      { h: '販売事業者', p: ['株式会社Ｍｅｔａｗａｒｅ'] },
      { h: '代表者', p: ['代表取締役 神仲俊明'] },
      { h: '所在地', p: ['〒150-0001 東京都渋谷区神宮前六丁目23番4号 桑野ビル2階'] },
      { h: '電話番号', p: ['048-211-9274（受付時間：平日10:00〜18:00）', 'お問い合わせは、なるべくメールでお願いいたします。'] },
      { h: 'メールアドレス', p: ['info@metaware.group'] },
      { h: 'サービスの名称', p: ['{name}（AI による動画制作サービス）'] },
      { h: '販売価格', p: ['残高の購入画面に表示する金額（米ドル建て）です。制作の各工程の料金は、実行の前に画面に表示します。'] },
      { h: '商品代金以外の必要料金', p: ['インターネット接続に必要な通信料は、お客様のご負担となります。米ドル以外の通貨でお支払いの場合、カード会社所定の換算レートおよび手数料が適用されることがあります。'] },
      { h: '支払方法', p: ['クレジットカード（Stripe による決済）'] },
      { h: '支払時期', p: ['ご購入の手続きが完了した時点でお支払いが確定します。'] },
      { h: '提供時期', p: ['決済の完了後、直ちに残高に反映されます。'] },
      { h: '返品・キャンセル', p: ['サービスの性質上、購入後のキャンセルおよび払戻しはお受けできません。ただし、法令に定めがある場合および当社の責めに帰すべき事由がある場合を除きます。', '生成が失敗した場合、および生成結果がご期待と異なる場合も、その工程の料金は返還しません。詳しくは利用規約をご覧ください。'] },
      { h: '動作環境', p: ['最新版の Google Chrome、Safari、Microsoft Edge、Firefox'] },
    ],
    foot: ['2026年12月25日　制定'],
  },
  zh: {
    title: '基于特定商业交易法的标示',
    intro: ['本页是日文原文的参考译文，以日文版为准。'],
    sections: [
      { h: '销售者', p: ['株式会社Ｍｅｔａｗａｒｅ'] },
      { h: '代表人', p: ['代表取締役 神仲俊明'] },
      { h: '所在地', p: ['〒150-0001 東京都渋谷区神宮前六丁目23番4号 桑野ビル2階'] },
      { h: '电话', p: ['048-211-9274（受理时间：工作日 10:00〜18:00）', '咨询请尽量使用邮件。'] },
      { h: '邮箱', p: ['info@metaware.group'] },
      { h: '服务名称', p: ['{name}（AI 视频制作服务）'] },
      { h: '销售价格', p: ['以余额购买页面显示的金额（美元）为准。制作各步骤的费用在执行前显示在页面上。'] },
      { h: '价款以外的必要费用', p: ['上网所需的通信费由用户承担。以美元以外的货币付款时，可能适用发卡机构规定的汇率和手续费。'] },
      { h: '支付方式', p: ['信用卡（通过 Stripe 结算）'] },
      { h: '支付时间', p: ['购买手续完成时付款即确定。'] },
      { h: '提供时间', p: ['结算完成后立即计入余额。'] },
      { h: '退货与取消', p: ['由于服务的性质，购买后不接受取消和退款。但法令另有规定以及因本公司的责任导致的情况除外。', '生成失败或生成结果与预期不同时，该步骤的费用也不退还。详情请见使用条款。'] },
      { h: '使用环境', p: ['最新版的 Google Chrome、Safari、Microsoft Edge、Firefox'] },
    ],
    foot: ['2026年12月25日　制定'],
  },
  en: {
    title: 'Notice under the Act on Specified Commercial Transactions',
    intro: ['This page is a translation for reference. The Japanese text prevails.'],
    sections: [
      { h: 'Seller', p: ['株式会社Ｍｅｔａｗａｒｅ (Metaware Inc.)'] },
      { h: 'Representative', p: ['代表取締役 神仲俊明'] },
      { h: 'Address', p: ['〒150-0001 東京都渋谷区神宮前六丁目23番4号 桑野ビル2階'] },
      { h: 'Telephone', p: ['048-211-9274 (weekdays 10:00–18:00, Japan time)', 'Please contact us by e-mail where possible.'] },
      { h: 'E-mail', p: ['info@metaware.group'] },
      { h: 'Name of the service', p: ['{name} (a video production service using AI)'] },
      { h: 'Price', p: ['The amount shown on the page where balance is bought (in US dollars). The price of each production step is shown on the page before it is run.'] },
      { h: 'Costs other than the price', p: ['The cost of your internet connection is yours to bear. When you pay in a currency other than US dollars, the exchange rate and fees of your card issuer may apply.'] },
      { h: 'Payment method', p: ['Credit card (processed by Stripe)'] },
      { h: 'Time of payment', p: ['Payment is final when the purchase is completed.'] },
      { h: 'Time of delivery', p: ['The balance is added immediately after payment is completed.'] },
      { h: 'Returns and cancellation', p: ['Because of the nature of the service, purchases cannot be cancelled or refunded, except where the law provides otherwise or where the cause lies with us.', 'The price of a step is not returned when generation fails or the result differs from what you expected. See the Terms of Use for details.'] },
      { h: 'Supported browsers', p: ['The latest versions of Google Chrome, Safari, Microsoft Edge and Firefox'] },
    ],
    foot: ['Established 25 December 2026'],
  },
};
