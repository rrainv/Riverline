import { loc } from '../../i18n';
import type { LearnConceptId } from '../../engine-api';
import type { GtoConceptId } from './gtoConcepts';

/** One concept in everyday words: what it is, how to use it at the table, and the usual slip. */
export interface PlainGuide {
  readonly what: string;
  readonly table: string;
  readonly mistake: string;
}

type Words = readonly [en: string, ru: string, he: string];

const GUIDE: Record<LearnConceptId | GtoConceptId, readonly [Words, Words, Words]> = {
  pot_odds: [
    [
      'A call has a price. Divide what you pay by the pot after you pay, and you get the share of hands you must win.',
      'У колла есть цена. Разделите то, что платите, на банк после вашего колла: это доля раздач, которую нужно выигрывать.',
      'לקריאה יש מחיר. חלקו את מה שאתם משלמים בקופה שאחרי התשלום, וזה החלק מהפעמים שצריך לנצח.',
    ],
    [
      'When you face a bet, work out the price first. Then ask whether your hand wins that often.',
      'Когда против вас ставят, сначала посчитайте цену. Потом спросите себя, выигрывает ли ваша рука так часто.',
      'כשמהמרים נגדכם, חשבו קודם את המחיר. אחר כך שאלו אם היד שלכם מנצחת בתדירות הזו.',
    ],
    [
      'Forgetting to add your own call to the pot, which makes the price look worse than it is.',
      'Забыть добавить свой колл в банк: тогда цена кажется хуже, чем есть.',
      'לשכוח להוסיף את הקריאה שלכם לקופה, ואז המחיר נראה גרוע ממה שהוא.',
    ],
  ],
  equity: [
    [
      'How often your hand would win if all the remaining cards were dealt now, with ties counted as half.',
      'Как часто ваша рука выиграла бы, если открыть все оставшиеся карты сейчас. Ничья считается за половину.',
      'באיזו תדירות היד שלכם הייתה מנצחת אם היו נחשפים עכשיו כל הקלפים. תיקו נספר כחצי.',
    ],
    [
      'With one card to come, each card that helps you is worth about 2%. With two to come, about 4%.',
      'Если впереди одна карта, каждый аут даёт около 2%. Если две, около 4%.',
      'כשנשאר קלף אחד, כל קלף שעוזר שווה בערך 2%. כשנשארו שניים, בערך 4%.',
    ],
    [
      'Treating equity as money won. Later bets can take that share away from you.',
      'Считать эквити выигранными деньгами. Следующие ставки могут отобрать эту долю.',
      'להתייחס לאקוויטי ככסף שכבר ניצחתם. הימורים בהמשך יכולים לקחת את החלק הזה.',
    ],
  ],
  ranges: [
    [
      'All the hands a player could have here, not one guess at their two cards.',
      'Все руки, которые могут быть у игрока в этой ситуации, а не одна догадка о двух картах.',
      'כל הידיים שיכולות להיות לשחקן במצב הזה, ולא ניחוש אחד לגבי שני קלפים.',
    ],
    [
      'Start wide before the flop, then remove the hands that would not have played each street this way.',
      'До флопа начните широко, а затем на каждой улице убирайте руки, которые так бы не сыграли.',
      'התחילו רחב לפני הפלופ, ובכל רחוב הורידו ידיים שלא היו משחקות כך.',
    ],
    [
      'Putting an opponent on exactly one hand and playing against it.',
      'Посадить соперника на одну конкретную руку и играть против неё.',
      'להצמיד ליריב יד אחת בדיוק ולשחק נגדה.',
    ],
  ],
  blockers: [
    [
      'A card you hold cannot be in their hand. That removes some of their combinations.',
      'Карта у вас в руке не может быть у соперника. Значит, часть его комбинаций невозможна.',
      'קלף שאצלכם לא יכול להיות אצל היריב. לכן חלק מהצירופים שלו לא אפשריים.',
    ],
    [
      'Before a big bluff, check whether your cards block the hands that would call.',
      'Перед крупным блефом проверьте, блокируют ли ваши карты руки, которые бы заколлировали.',
      'לפני בלוף גדול, בדקו אם הקלפים שלכם חוסמים את הידיים שהיו קוראות.',
    ],
    [
      'Treating a blocker as proof. It only shifts the odds a little.',
      'Считать блокер доказательством. Он лишь немного смещает шансы.',
      'להתייחס לחוסם כאל הוכחה. הוא רק מזיז מעט את הסיכויים.',
    ],
  ],
  position: [
    [
      'Who acts after you. The fewer players behind, the more you know when you decide.',
      'Кто ходит после вас. Чем меньше игроков позади, тем больше вы знаете в момент решения.',
      'מי משחק אחריכם. ככל שיש פחות שחקנים מאחור, אתם יודעים יותר כשמחליטים.',
    ],
    [
      'Play more hands on the button and fewer from the first seats.',
      'На баттоне играйте больше рук, с ранних позиций меньше.',
      'שחקו יותר ידיים בכפתור ופחות מהמושבים הראשונים.',
    ],
    [
      'Playing the same hands from every seat.',
      'Играть одни и те же руки с любой позиции.',
      'לשחק את אותן ידיים מכל מושב.',
    ],
  ],
  spr: [
    [
      'The stack left compared with the pot. It says how many bets are still possible.',
      'Оставшийся стек по отношению к банку. Показывает, сколько ставок ещё возможно.',
      'הערימה שנשארה לעומת הקופה. זה אומר כמה הימורים עוד אפשריים.',
    ],
    [
      'Small numbers make one pair worth playing for stacks. Large numbers reward sets and strong draws.',
      'При малом значении с одной парой можно играть на стек. При большом выигрывают сеты и сильные дро.',
      'מספר קטן מאפשר לשחק זוג אחד על כל הערימה. מספר גדול מתגמל סטים ודרוז חזקים.',
    ],
    [
      'Looking only at stack size and not at the pot.',
      'Смотреть только на стек и не смотреть на банк.',
      'להסתכל רק על גודל הערימה ולא על הקופה.',
    ],
  ],
  bluffing: [
    [
      'A bet with a weak hand that wins when the others fold.',
      'Ставка со слабой рукой, которая выигрывает, когда остальные пасуют.',
      'הימור עם יד חלשה שמנצח כשהאחרים מקפלים.',
    ],
    [
      'A half pot bluff needs folds one time in three. A pot sized bluff needs them half the time.',
      'Блефу в полбанка нужны фолды в одном случае из трёх. Блефу в банк: в половине случаев.',
      'בלוף של חצי קופה צריך קיפול פעם אחת מתוך שלוש. בלוף בגודל הקופה צריך בחצי מהפעמים.',
    ],
    [
      'Bluffing a player who never folds.',
      'Блефовать против игрока, который никогда не пасует.',
      'לבלף שחקן שאף פעם לא מקפל.',
    ],
  ],
  value: [
    [
      'A bet with a strong hand so that weaker hands pay you.',
      'Ставка с сильной рукой, чтобы вам заплатили более слабые руки.',
      'הימור עם יד חזקה כדי שידיים חלשות יותר ישלמו לכם.',
    ],
    [
      'Name a worse hand that would call. If you cannot, checking is often better.',
      'Назовите руку слабее, которая заколлирует. Если не можете, чек часто лучше.',
      'תנו שם ליד חלשה יותר שהייתה קוראת. אם אין כזו, בדרך כלל עדיף צ׳ק.',
    ],
    [
      'Checking a strong hand because you fear the one hand that beats it.',
      'Чекать сильную руку из страха перед единственной рукой, которая её бьёт.',
      'לעשות צ׳ק עם יד חזקה מפחד מהיד האחת שמנצחת אותה.',
    ],
  ],
  multiway: [
    [
      'A pot with three or more players. Every extra player makes your hand win less often.',
      'Банк на троих и больше. Каждый лишний игрок снижает шанс вашей руки.',
      'קופה עם שלושה שחקנים או יותר. כל שחקן נוסף מקטין את תדירות הניצחון שלכם.',
    ],
    [
      'Bluff less and want a stronger hand before putting in many chips.',
      'Блефуйте реже и требуйте более сильную руку перед крупными вложениями.',
      'בלפו פחות, ודרשו יד חזקה יותר לפני שמכניסים הרבה צ׳יפים.',
    ],
    [
      'Playing one pair as strongly as you would against one opponent.',
      'Играть одну пару так же уверенно, как против одного соперника.',
      'לשחק זוג אחד בעוצמה כמו מול יריב אחד.',
    ],
  ],
  range_nut_advantage: [
    [
      'Which side holds more of the very strongest hands on this board.',
      'У какой стороны на этой доске больше самых сильных рук.',
      'לאיזה צד יש יותר מהידיים החזקות ביותר על הלוח הזה.',
    ],
    [
      'The side with more of them can bet larger and more often.',
      'Та сторона, у которой их больше, может ставить крупнее и чаще.',
      'הצד שיש לו יותר מהן יכול להמר גדול יותר ולעיתים קרובות יותר.',
    ],
    [
      'Betting big only because you raised before the flop, when the board suits the caller.',
      'Крупно ставить только потому, что вы рейзили до флопа, хотя доска подходит коллеру.',
      'להמר גדול רק כי העליתם לפני הפלופ, כשהלוח מתאים לקורא.',
    ],
  ],
  mdf_indifference: [
    [
      'How much of your range must continue so that a bet with nothing cannot profit at once.',
      'Какая часть диапазона должна продолжать, чтобы ставка с пустой рукой не приносила прибыль сразу.',
      'כמה מהטווח חייב להמשיך כדי שהימור עם כלום לא ירוויח מיד.',
    ],
    [
      'Against half a pot, continue with about two hands in three.',
      'Против ставки в полбанка продолжайте примерно двумя руками из трёх.',
      'מול חצי קופה, המשיכו עם בערך שתי ידיים מתוך שלוש.',
    ],
    [
      'Using it against a player who rarely bluffs. Against them, fold more.',
      'Применять это против игрока, который редко блефует. Против такого пасуйте чаще.',
      'להשתמש בזה מול שחקן שכמעט לא מבלף. מולו קפלו יותר.',
    ],
  ],
  node_locking: [
    [
      'You fix how one player acts at one point, then solve for the best answer to that habit.',
      'Вы фиксируете действие игрока в одной точке и решаете, как лучше всего ответить на эту привычку.',
      'מקבעים איך שחקן פועל בנקודה אחת, ואז פותרים את התשובה הטובה ביותר להרגל הזה.',
    ],
    [
      'Use it when you have seen a clear habit, such as never raising the river.',
      'Используйте, когда вы видели явную привычку, например никогда не рейзить на ривере.',
      'השתמשו כשראיתם הרגל ברור, למשל לא להעלות אף פעם בריבר.',
    ],
    [
      'Locking a habit you guessed from two hands.',
      'Фиксировать привычку, угаданную по двум раздачам.',
      'לקבע הרגל שניחשתם משתי ידיים.',
    ],
  ],
  icm_bubble: [
    [
      'In a tournament, chips you can lose are worth more than chips you can win.',
      'В турнире фишки, которые можно проиграть, стоят дороже фишек, которые можно выиграть.',
      'בטורניר, צ׳יפים שאפשר להפסיד שווים יותר מצ׳יפים שאפשר לזכות בהם.',
    ],
    [
      'Near the money, call all ins with stronger hands than the price alone suggests.',
      'Возле денег коллируйте олл-ины более сильными руками, чем подсказывает одна цена.',
      'ליד הכסף, קראו אול אין עם ידיים חזקות ממה שהמחיר לבדו מציע.',
    ],
    [
      'Playing the bubble as if it were a cash game.',
      'Играть на баббле как в кэш-игре.',
      'לשחק בבועה כאילו זה משחק קאש.',
    ],
  ],
  depth_limited_gto: [
    [
      'The solver looks a limited way ahead and estimates what the later streets are worth.',
      'Солвер считает вперёд на ограниченную глубину и оценивает стоимость следующих улиц.',
      'הסולבר מסתכל קדימה עד עומק מסוים ומעריך כמה שווים הרחובות הבאים.',
    ],
    [
      'Read a flop answer as a close estimate. Turn and river answers are solved in full.',
      'Ответ по флопу это близкая оценка. Тёрн и ривер решаются полностью.',
      'תשובה לפלופ היא הערכה קרובה. טרן וריבר נפתרים במלואם.',
    ],
    [
      'Reading a difference of a few percent as if it mattered.',
      'Придавать значение разнице в несколько процентов.',
      'להתייחס להבדל של כמה אחוזים כאל משהו משמעותי.',
    ],
  ],
};

export function plainGuide(id: LearnConceptId | GtoConceptId): PlainGuide {
  const [what, table, mistake] = GUIDE[id];
  return { what: loc(...what), table: loc(...table), mistake: loc(...mistake) };
}
