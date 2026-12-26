/** Ready messages for greeting cards, by occasion. The first one of every card is its sample text. */
import { sampleContent } from "@freedomscan/studio/compose/registry";
import type { PageLang } from "./lang.ts";

/** Traditional, Simplified, English. */
type Row = readonly [string, string, string];

const MORE: Record<string, readonly Row[]> = {
  "card-spring-festival": [
    ["舊歲千般皆如意，新年萬事定稱心。祝您闔家平安，歲歲常歡。", "旧岁千般皆如意，新年万事定称心。祝您阖家平安，岁岁常欢。", "May the year open with good news and end with a full table."],
    ["新的一年，願您身體健康、笑口常開，想做的事都順順利利。", "新的一年，愿您身体健康、笑口常开，想做的事都顺顺利利。", "Good health, easy days and many reasons to laugh in the new year."],
    ["感謝您一年來的支持與照顧，祝您新春大吉，事業興旺。", "感谢您一年来的支持与照顾，祝您新春大吉，事业兴旺。", "Thank you for your trust this past year. We wish you a prosperous new one."],
  ],
  "card-lantern-festival": [
    ["一碗湯圓，一盞燈，一家人。元宵佳節，願你心裡明亮。", "一碗汤圆，一盏灯，一家人。元宵佳节，愿你心里明亮。", "One bowl of sweet dumplings, one lantern, everyone at home."],
    ["月圓燈明，願你所盼皆有回音，所念皆在身旁。", "月圆灯明，愿你所盼皆有回音，所念皆在身旁。", "First full moon of the year: may what you hope for find its way to you."],
    ["猜對了燈謎也猜不完好運，祝元宵節快樂。", "猜对了灯谜也猜不完好运，祝元宵节快乐。", "May luck be the one riddle you never have to solve."],
  ],
  "card-dragon-boat": [
    ["一縷艾香，一份牽掛。願家人平安，日日清爽。", "一缕艾香，一份牵挂。愿家人平安，日日清爽。", "A little mugwort at the door and good health for everyone inside."],
    ["端午時節，鹹粽甜粽都好，最重要的是一起吃。", "端午时节，咸粽甜粽都好，最重要的是一起吃。", "Sweet or savoury, rice dumplings taste best when we share them."],
    ["願你如龍舟破浪，一路向前，也記得歇一歇。", "愿你如龙舟破浪，一路向前，也记得歇一歇。", "Row hard, rest well, and enjoy the summer."],
  ],
  "card-mid-autumn": [
    ["月是中秋分外明，願您闔家團圓，幸福美滿。", "月是中秋分外明，愿您阖家团圆，幸福美满。", "A bright moon, a full plate and the whole family around one table."],
    ["今晚抬頭看看月亮，我也在看。", "今晚抬头看看月亮，我也在看。", "Look up tonight. I am looking too."],
    ["感謝一路有您，敬祝中秋佳節愉快，平安如意。", "感谢一路有您，敬祝中秋佳节愉快，平安如意。", "With thanks for your support, we wish you a peaceful Mid-Autumn Festival."],
  ],
  "card-mothers-day": [
    ["媽媽，您辛苦了。今天請您什麼都不要做，好好休息。", "妈妈，您辛苦了。今天请您什么都不要做，好好休息。", "Mum, today you do nothing at all. We have got this."],
    ["長大以後才懂，家裡的燈為什麼總是亮著。媽媽，我愛您。", "长大以后才懂，家里的灯为什么总是亮着。妈妈，我爱您。", "Only later did I understand why the light at home was always on. I love you."],
    ["願歲月溫柔，把您給我們的愛，都還給您。", "愿岁月温柔，把您给我们的爱，都还给您。", "May the years be as gentle with you as you have been with us."],
  ],
  "card-fathers-day": [
    ["爸，您話不多，可是我都記得。父親節快樂。", "爸，您话不多，可是我都记得。父亲节快乐。", "You never said much, Dad, and I remember all of it."],
    ["小時候您牽著我走，以後換我陪您慢慢走。", "小时候您牵着我走，以后换我陪您慢慢走。", "You once held my hand to cross the road. Now we walk side by side."],
    ["謝謝爸爸，修好過我的玩具，也撐起過我的天空。", "谢谢爸爸，修好过我的玩具，也撑起过我的天空。", "Thank you for fixing my toys and for holding up the sky."],
  ],
  "card-teachers-day": [
    ["一支粉筆，寫下我們的從前與以後。老師，謝謝您。", "一支粉笔，写下我们的从前与以后。老师，谢谢您。", "You answered every question, and taught us to ask better ones."],
    ["謝謝您相信每一個還沒發光的孩子。", "谢谢您相信每一个还没发光的孩子。", "Thank you for believing in us before we did."],
    ["桃李不言，下自成蹊。祝老師節日愉快，身體健康。", "桃李不言，下自成蹊。祝老师节日愉快，身体健康。", "With gratitude and warm wishes for your health and happiness."],
  ],
  "card-birthday": [
    ["又長大一歲，願你眼裡有光，心裡有糖。", "又长大一岁，愿你眼里有光，心里有糖。", "Another year wiser. Here is to cake first and everything else later."],
    ["祝您福如東海，壽比南山，兒孫滿堂，笑口常開。", "祝您福如东海，寿比南山，儿孙满堂，笑口常开。", "Wishing you good health, good company and many happy years to come."],
    ["生日快樂！今天的願望，我幫你一起想辦法實現。", "生日快乐！今天的愿望，我帮你一起想办法实现。", "Make a wish. I will help with the rest."],
  ],
  "card-wedding": [
    ["往後餘生，風雪是你，平淡是你。\n敬備薄酌，恭候光臨。", "往后余生，风雪是你，平淡是你。\n敬备薄酌，恭候光临。", "We found each other. Now come and dance with us."],
    ["我們決定一起走更遠的路，希望出發這天有你在場。", "我们决定一起走更远的路，希望出发这天有你在场。", "We are taking the long road together, and we would love you there at the start."],
    ["謹訂於良辰吉日舉行婚禮，敬邀您闔府光臨。", "谨订于良辰吉日举行婚礼，敬邀您阖府光临。", "The pleasure of your company is requested at our wedding."],
  ],
  "card-full-month": [
    ["我來到這個世界一個月了，謝謝你們等我。", "我来到这个世界一个月了，谢谢你们等我。", "One month old and already in charge of the house."],
    ["小小的手，大大的幸福。備薄酒，請您一起來看看我。", "小小的手，大大的幸福。备薄酒，请您一起来看看我。", "Small hands, big happiness. Come and say hello."],
    ["我們家多了一個人，也多了好多笑聲。", "我们家多了一个人，也多了好多笑声。", "There is one more of us now, and twice as much laughter."],
  ],
  "card-housewarming": [
    ["搬家囉！鍋子已經熱好，就等你來。", "搬家啦！锅已经热好，就等你来。", "We have moved. The kettle is on, come and see."],
    ["門前有樹，窗裡有燈，敬邀您來新家小聚。", "门前有树，窗里有灯，敬邀您来新家小聚。", "A tree at the door, a light in the window, and a seat for you."],
    ["恭賀喬遷之喜，願新居四季平安，福氣盈門。", "恭贺乔迁之喜，愿新居四季平安，福气盈门。", "May your new home be full of light, laughter and good friends."],
  ],
  "card-opening": [
    ["我們開門了。歡迎進來坐坐，不買也沒關係。", "我们开门了。欢迎进来坐坐，不买也没关系。", "Our doors are open. Come in and look around."],
    ["籌備許久，終於和您見面。開幕期間備有小禮，敬請光臨。", "筹备许久，终于和您见面。开业期间备有小礼，敬请光临。", "Months of work, one happy day. A small gift is waiting for our first guests."],
    ["恭賀開幕，生意興隆，財源廣進。", "恭贺开业，生意兴隆，财源广进。", "Congratulations on your opening. May every day be a busy one."],
  ],
  "card-graduation": [
    ["恭喜畢業！從今以後，考卷由你自己出題。", "恭喜毕业！从今以后，考卷由你自己出题。", "No more exams. From here on you write the questions."],
    ["謝謝這幾年一起熬過的夜、笑過的事。各自精彩，後會有期。", "谢谢这几年一起熬过的夜、笑过的事。各自精彩，后会有期。", "Thank you for the late nights and the loud laughs. See you out there."],
    ["你的努力我們都看見了，為你感到驕傲。", "你的努力我们都看见了，为你感到骄傲。", "We saw how hard you worked, and we are so proud of you."],
  ],
  "card-thank-you": [
    ["一句謝謝太短，但我是認真的。", "一句谢谢太短，但我是认真的。", "Two small words, and I mean both of them."],
    ["承蒙關照，銘感於心。祝您一切順心。", "承蒙关照，铭感于心。祝您一切顺心。", "Thank you for your kindness and your time. It made a real difference."],
    ["因為有你，這件事才能做成。謝謝。", "因为有你，这件事才能做成。谢谢。", "It worked because of you. Thank you."],
  ],
  "card-christmas": [
    ["冬天會冷，但你不會是一個人。聖誕快樂。", "冬天会冷，但你不会是一个人。圣诞快乐。", "It is cold outside, and there is always room in here."],
    ["願你的襪子裡有驚喜，新年裡有好消息。", "愿你的袜子里有惊喜，新年里有好消息。", "Surprises in your stocking and good news in the new year."],
    ["感謝這一年的相伴，祝佳節愉快，新年順利。", "感谢这一年的相伴，祝佳节愉快，新年顺利。", "Season's greetings, and thank you for a good year together."],
  ],
  "card-new-year": [
    ["新的一年，多一點喜歡的事，少一點趕路。", "新的一年，多一点喜欢的事，少一点赶路。", "More of what you love this year, and a little less rushing."],
    ["辭舊迎新，感謝您一年來的信任，期待新的一年繼續同行。", "辞旧迎新，感谢您一年来的信任，期待新的一年继续同行。", "Thank you for a year of trust. We look forward to the next one with you."],
    ["願你平安、健康，還有很多說走就走的假期。", "愿你平安、健康，还有很多说走就走的假期。", "Health, peace, and a few holidays you did not plan."],
  ],
  "card-valentine": [
    ["今天的花會謝，明天的早餐我來做。", "今天的花会谢，明天的早餐我来做。", "The flowers will fade. Breakfast tomorrow is on me."],
    ["我喜歡現在的我們，也期待以後的我們。", "我喜欢现在的我们，也期待以后的我们。", "I like who we are, and I cannot wait to meet who we will be."],
    ["世界很吵，你是我最安靜的地方。", "世界很吵，你是我最安静的地方。", "The world is loud. You are my quiet place."],
  ],
  "card-good-morning": [
    ["慢慢來，今天也會是好的一天。", "慢慢来，今天也会是好的一天。", "Take it slowly. Today will be kind."],
    ["早起的光很好，你也是。", "早起的光很好，你也是。", "The light is good this morning, and so are you."],
    ["天氣轉涼，出門記得多加件衣服。", "天气转凉，出门记得多加件衣服。", "It is getting cooler. Take a jacket with you."],
  ],
  "card-invitation": [
    ["謹訂於下列時間舉行活動，敬請撥冗蒞臨指導。", "谨订于下列时间举行活动，敬请拨冗莅临指导。", "We request the pleasure of your company at the time and place below."],
    ["一場小聚，幾道家常菜，想請你一起來。", "一场小聚，几道家常菜，想请你一起来。", "A small gathering, home cooking, and a seat with your name on it."],
    ["期待與您相見。席位有限，敬請提前回覆。", "期待与您相见。席位有限，敬请提前回复。", "We look forward to seeing you. Seats are limited, so please let us know."],
  ],
  "card-award": [
    ["品學兼優，表現傑出，特頒此狀，以資鼓勵。", "品学兼优，表现突出，特发此状，以资鼓励。", "For outstanding work and a fine example to others."],
    ["勤奮認真，進步顯著，特此表揚。", "勤奋认真，进步显著，特此表扬。", "For steady effort and remarkable progress."],
    ["熱心服務，樂於助人，堪為同學表率，特頒此狀。", "热心服务，乐于助人，堪为同学表率，特发此状。", "For kindness, reliability and always being ready to help."],
  ],
};

const COLUMN: Record<PageLang, 0 | 1 | 2> = { "zh-Hant": 0, "zh-Hans": 1, en: 2 };

/** Messages to choose from, the sample's first. */
export function phrases(card: string, lang: PageLang): string[] {
  const first = sampleContent<{ message?: string }>(card, lang).message;
  const more = (MORE[card] ?? []).map((row) => row[COLUMN[lang]]);
  return first ? [first, ...more] : more;
}
