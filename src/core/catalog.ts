/**
 * The general activity set: what people commonly do in a day, with the category they usually belong to,
 * a typical length, and the hours they usually happen. It is only a starting point, shown after what the
 * person actually does and always alongside "type your own". Nothing here is saved unless it is picked.
 */
export interface CommonActivity {
  name: string;
  /** Turkish name, shown when the interface language is Turkish and matched in either language. */
  tr: string;
  /** Name of one of the default categories. */
  category: string;
  typicalMin: number;
  /** Clock hour ranges (start inclusive, end exclusive) when this is most likely. Wraps past midnight when from > to. */
  hours: [number, number][];
  aliases?: string[];
}

const allDay: [number, number][] = [[7, 22]];

export const COMMON: CommonActivity[] = [
  // Work and study
  { name: 'Deep work', tr: 'Odaklı çalışma', category: 'Work', typicalMin: 90, hours: [[8, 12], [14, 18]], aliases: ['focus', 'coding', 'working'] },
  { name: 'Emails', tr: 'E-postalar', category: 'Work', typicalMin: 20, hours: [[8, 10], [13, 15], [16, 18]], aliases: ['email', 'inbox', 'mail', 'eposta'] },
  { name: 'Meeting', tr: 'Toplantı', category: 'Meetings', typicalMin: 45, hours: [[9, 17]], aliases: ['call', 'standup', 'sync'] },
  { name: 'Planning', tr: 'Planlama', category: 'Work', typicalMin: 20, hours: [[7, 10], [17, 19]], aliases: ['plan', 'organising'] },
  { name: 'Studying', tr: 'Ders çalışma', category: 'Learning', typicalMin: 60, hours: [[9, 12], [14, 17], [19, 22]], aliases: ['study', 'homework', 'course', 'ders'] },
  { name: 'Reading', tr: 'Kitap okuma', category: 'Reading', typicalMin: 30, hours: [[6, 9], [20, 24]], aliases: ['book', 'okuma', 'kitap'] },
  { name: 'Writing', tr: 'Yazı yazma', category: 'Creative', typicalMin: 45, hours: [[7, 12], [20, 23]], aliases: ['journal', 'yazma'] },
  // Body and health
  { name: 'Workout', tr: 'Spor', category: 'Exercise', typicalMin: 45, hours: [[6, 9], [17, 21]], aliases: ['gym', 'exercise', 'training', 'antrenman'] },
  { name: 'Walk', tr: 'Yürüyüş', category: 'Exercise', typicalMin: 30, hours: [[6, 9], [12, 14], [17, 21]], aliases: ['walking', 'yuruyus'] },
  { name: 'Run', tr: 'Koşu', category: 'Exercise', typicalMin: 35, hours: [[6, 9], [17, 20]], aliases: ['running', 'jog', 'kosu'] },
  { name: 'Meditation', tr: 'Meditasyon', category: 'Health', typicalMin: 15, hours: [[5, 9], [21, 24]], aliases: ['mindfulness'] },
  { name: 'Doctor', tr: 'Doktor', category: 'Health', typicalMin: 60, hours: [[9, 17]], aliases: ['appointment', 'clinic'] },
  // Food
  { name: 'Breakfast', tr: 'Kahvaltı', category: 'Rest', typicalMin: 25, hours: [[6, 10]], aliases: ['kahvalti'] },
  { name: 'Lunch', tr: 'Öğle yemeği', category: 'Rest', typicalMin: 40, hours: [[11, 15]], aliases: ['ogle yemegi'] },
  { name: 'Dinner', tr: 'Akşam yemeği', category: 'Social', typicalMin: 50, hours: [[17, 22]], aliases: ['supper', 'aksam yemegi'] },
  { name: 'Coffee break', tr: 'Kahve molası', category: 'Rest', typicalMin: 10, hours: [[9, 12], [14, 17]], aliases: ['tea', 'break', 'cay', 'mola'] },
  { name: 'Cooking', tr: 'Yemek yapma', category: 'Household', typicalMin: 40, hours: [[6, 9], [11, 14], [17, 20]], aliases: ['cook', 'meal prep'] },
  // Home
  { name: 'Cleaning', tr: 'Temizlik', category: 'Household', typicalMin: 30, hours: [[9, 12], [16, 20]], aliases: ['chores', 'tidying', 'dishes'] },
  { name: 'Laundry', tr: 'Çamaşır', category: 'Household', typicalMin: 20, hours: [[8, 12], [17, 21]], aliases: ['camasir'] },
  { name: 'Shopping', tr: 'Alışveriş', category: 'Household', typicalMin: 45, hours: [[10, 20]], aliases: ['groceries', 'market', 'alisveris'] },
  // People
  { name: 'Family time', tr: 'Aile zamanı', category: 'Social', typicalMin: 60, hours: [[17, 23]], aliases: ['family', 'aile'] },
  { name: 'Friends', tr: 'Arkadaşlar', category: 'Social', typicalMin: 90, hours: [[17, 24]], aliases: ['hangout', 'social', 'arkadas'] },
  { name: 'Phone call', tr: 'Telefon görüşmesi', category: 'Social', typicalMin: 15, hours: [[9, 22]], aliases: ['call', 'telefon'] },
  // Travel
  { name: 'Commute', tr: 'Yolculuk', category: 'Travel', typicalMin: 30, hours: [[6, 9], [16, 19]], aliases: ['driving', 'bus', 'travel', 'yol'] },
  // Leisure
  { name: 'Watching something', tr: 'Film / dizi', category: 'Entertainment', typicalMin: 60, hours: [[19, 24]], aliases: ['tv', 'movie', 'series', 'netflix', 'film', 'dizi'] },
  { name: 'Gaming', tr: 'Oyun', category: 'Entertainment', typicalMin: 60, hours: [[18, 24]], aliases: ['games', 'oyun'] },
  { name: 'Social media', tr: 'Sosyal medya', category: 'Entertainment', typicalMin: 15, hours: allDay, aliases: ['scrolling', 'instagram', 'twitter'] },
  { name: 'Music / hobby', tr: 'Müzik / hobi', category: 'Creative', typicalMin: 45, hours: [[17, 23]], aliases: ['guitar', 'piano', 'drawing', 'hobby', 'hobi'] },
  // Admin
  { name: 'Finances', tr: 'Finans işleri', category: 'Finance', typicalMin: 20, hours: [[9, 21]], aliases: ['bills', 'budget', 'banking', 'fatura'] },
  { name: 'Errands', tr: 'İşler', category: 'Personal', typicalMin: 30, hours: [[9, 18]], aliases: ['admin', 'paperwork'] },
  { name: 'Getting ready', tr: 'Hazırlanma', category: 'Personal', typicalMin: 30, hours: [[5, 9], [17, 20]], aliases: ['shower', 'morning routine', 'dus'] },
  // Rest
  { name: 'Nap', tr: 'Şekerleme', category: 'Rest', typicalMin: 25, hours: [[12, 17]], aliases: ['rest', 'sekerleme'] },
  { name: 'Sleep', tr: 'Uyku', category: 'Rest', typicalMin: 450, hours: [[21, 3]], aliases: ['sleeping', 'bedtime', 'uyku'] },
];

/** 1 inside a likely hour, a little less next to one, and a low baseline otherwise. */
export function hourWeight(a: Pick<CommonActivity, 'hours'>, hour: number): number {
  const inside = (h: number): boolean => a.hours.some(([f, t]) => (f <= t ? h >= f && h < t : h >= f || h < t));
  if (inside(hour)) return 1;
  if (inside((hour + 1) % 24) || inside((hour + 23) % 24)) return 0.35;
  return 0.04;
}

/** Hours the activity is usually done in. A narrow window ("breakfast") says more about the moment than a broad one ("emails"). */
export function windowHours(a: Pick<CommonActivity, 'hours'>): number {
  return a.hours.reduce((n, [f, t]) => n + (f <= t ? t - f : 24 - f + t), 0);
}
