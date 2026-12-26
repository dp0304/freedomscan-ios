/**
 * What people ask about their papers, and the words the papers use for it: "how much do I have to pay"
 * stands in a contract as 「甲方按下表分期支付」. With it the phone finds the sentence by itself.
 * Both sides are folded to Simplified characters and small letters.
 */
import { hanFold } from "@freedomscan/core";

export interface Topic {
  /** In the question. */
  ask: RegExp;
  /** In the document. */
  says: RegExp;
  /** A sentence that also has one of these is the better answer. */
  also?: RegExp;
}

export const fold = (s: string): string => hanFold(s).toLowerCase();

const DATE = /\d{4}\s*[年./-]\s*\d{1,2}|\d{1,2}\s*月\s*\d{1,2}|\b(?:jan|feb|mar|apr|may|june?|july?|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2}|\d+[)）]?\s*(?:天|日|个月|年|days?|months?|years?)/;
const AMOUNT = /[¥￥$€£]\s?\d|nt\$|\d\s?元|[万仟佰拾]元|\d[\d,]*\.\d{2}(?!\d)|\b(?:usd|eur|twd|cny|jpy|gbp)\b/;

const TOPICS: readonly Topic[] = [
  { ask: /到期|期满|续约|续签|保固到|保修到|有效|\bends?\b|expire|renew|how long|多久|要做|to do/, says: /到期|期满|届满|有效期|期限|租期|续约|续签|续租|延长|満了|expir\w*|renew\w*|\bterm\b|\bvalid\b|venc\w+|scad\w+|échéance|durée|laufzeit|vigencia/g, also: DATE },
  { ask: /付|钱|缴|费|多少|金额|\bpa(?:y|id)\b|how much|cost|amount|price/, says: /支付|付款|付清|缴纳|缴费|应缴|应付|费用|租金|金额|总额|价款|合计|总计|支払|料金|payment|payable|\bpaid\b|\bfees?\b|amounts?\b|\bprice\b|\btotal\b|\brent\b|importe?|montant|betrag|zahlung/g, also: AMOUNT },
  { ask: /期限|哪天|什么时候|以前|之前|deadline|\bdue\b|\bwhen\b/, says: /期限|截止|之前|以前|日前|日内|前付|期日|到期|deadline|\bdue\b|no later than|\bbefore\b|\bwithin\b/g, also: DATE },
  { ask: /终止|解除|解约|提前|取消|退租|cancel|terminate|end it early/, says: /终止|解除|解约|提前|取消|退租|通知|terminat\w*|cancel\w*|\bnotice\b|withdraw\w*|rescis\w*|résili\w*|kündig\w*/g },
  { ask: /不利|风险|违约|小心|bad for me|risk|unfair/, says: /违约金?|赔偿|责任|不得|负担|罚|滞纳金|不予|放弃|liab\w*|penalt\w*|damages|breach|indemn\w*|waive\w*|forfeit\w*|(?:may|shall) not/g },
  { ask: /押金|保证金|敷金|deposit/, says: /押金|保证金|担保金|敷金|退还|返还|deposits?\b|refund\w*/g, also: AMOUNT },
  { ask: /修|坏|repair|broken/, says: /修缮|维修|修理|修复|送修|损坏|故障|保养|repairs?\b|mainten\w*|defects?\b|damage\w*/g },
  { ask: /税|\btax/, says: /税|\btax\w*|\bvat\b|\bgst\b|\biva\b|mwst/g, also: AMOUNT },
  { ask: /退|换|return|refund/, says: /退货|退款|退换|换货|鉴赏期|返品|returns?\b|refund\w*|exchange\w*/g, also: DATE },
  { ask: /保固|保修|warrant/, says: /保固|保修|保证期|质保|warrant\w*|guarant\w*|garant\w*/g, also: DATE },
  { ask: /保障|理赔|不赔|cover|claim/, says: /保障|承保|给付|理赔|除外|不保|免赔|自付|cover\w*|claims?\b|exclu\w+|deductible|benefits?\b/g },
  { ask: /扣|实领|实发|到手|deduct|paid out/, says: /扣除|代扣|扣缴|应扣|实领|实发|应发|劳保|健保|社保|公积金|所得税|控除|deduct\w*|withh\w*|net pay/g, also: AMOUNT },
  { ask: /手续费|\bfees?\b|charge/, says: /手续费|服务费|年费|利息|\bfees?\b|charges?\b|interest|commission/g, also: AMOUNT },
  { ask: /准备|需要|附件|\bneed/, says: /附件|检附|应附|请附|证明|影本|复印件|正本|携带|备妥|attach\w*|enclos\w*|\brequired\b|copy of|proof of/g },
  { ask: /交到|寄到|哪里|where|handed in/, says: /地址|寄至|寄送|送达|递交|交至|窗口|柜台|邮寄|address|submit\w*|mail to|send to|return to/g },
  { ask: /接下来|下一步|happens next/, says: /回诊|复诊|追踪|随访|服用|用药|预约|建议|follow[- ]?up|appointment|recommend\w*|prescri\w*/g, also: DATE },
  { ask: /要做|to do/, says: /请于|请在|应于|须于|务必|截止|please|\bmust\b|required to|no later than|\bdue\b/g, also: DATE },
  { ask: /重要的金额|amounts and dates/, says: /合计|总计|总额|总金额|期限|到期|生效|\btotal\b|\bdue\b|effective|expir\w*/g, also: AMOUNT },
  { ask: /电话|联络|联系|contact|phone/, says: /电话|手机|联络|联系|传真|邮箱|\btel\b|phone|e-?mail/g },
  { ask: /是谁|对方|甲方|乙方|\bwho (?:is|are)\b/, says: /甲方|乙方|出租人|承租人|委托人|受托人|买方|卖方|负责人|\bparty\b|landlord|tenant|buyer|seller|issued by/g },
];

/** Of a folded question. */
export const topicsOf = (question: string): Topic[] => TOPICS.filter((t) => t.ask.test(question));

/** How much a folded sentence has to say about them; 0: nothing. */
export function saysAbout(sentence: string, topics: readonly Topic[]): number {
  let sum = 0;
  for (const t of topics) {
    const words = new Set(Array.from(sentence.matchAll(t.says), (m) => m[0]));
    if (words.size > 0) sum += Math.min(3, words.size) * 1.1 + (t.also?.test(sentence) ? 1.2 : 0);
  }
  return sum;
}
